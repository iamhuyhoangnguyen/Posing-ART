import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  encodeR2Path,
  fetchObjectFromR2,
  fetchWithTimeout as r2FetchWithTimeout,
  MAX_R2_FETCH_BYTES,
} from "../src/server/r2Storage";
import {
  getLocalCachedRecords,
  OFFLINE_SYNC_BATCH_SIZE,
  performFullSync,
  syncRecord,
} from "../src/services/syncService";
import { openDatabase } from "../src/utils/db";
import { fetchWithTimeout as cloudFetchWithTimeout } from "../src/utils/cloudSync";

test("encodeR2Path encodes AWS SigV4 reserved characters !, ', (, ), * and preserves path slashes", () => {
  assert.equal(
    encodeR2Path("my-bucket", "photos/img!(1)'test*.jpg"),
    "/my-bucket/photos/img%21%281%29%27test%2A.jpg",
  );
  assert.equal(
    encodeR2Path("bucket!name", "a/b c(d).png"),
    "/bucket%21name/a/b%20c%28d%29.png",
  );
});

test("r2Storage fetchWithTimeout aborts slow requests and fetchObjectFromR2 guards oversized responses", async () => {
  const originalFetch = globalThis.fetch;
  const savedEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET,
  };

  try {
    globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason || new Error("Aborted"));
        });
      })) as typeof fetch;

    await assert.rejects(
      () => r2FetchWithTimeout("https://example.com/slow", {}, 25),
      /timed out/i,
    );

    process.env.R2_ACCOUNT_ID = "acc123";
    process.env.R2_ACCESS_KEY_ID = "key123";
    process.env.R2_SECRET_ACCESS_KEY = "sec123";
    process.env.R2_BUCKET = "posing-art";

    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(MAX_R2_FETCH_BYTES + 1),
        },
      })) as typeof fetch;

    const oversizedResult = await fetchObjectFromR2("photos/too-big.jpg");
    assert.equal(oversizedResult, null);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("server.ts handles unhandledRejection, uncaughtException, SIGTERM/SIGINT graceful shutdown, and calls uploadBufferToR2 outside withStoreMutation", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");

  assert.match(source, /process\.on\(["']unhandledRejection["']/);
  assert.match(source, /process\.on\(["']uncaughtException["']/);
  assert.match(source, /process\.on\(["']SIGTERM["']/);
  assert.match(source, /process\.on\(["']SIGINT["']/);
  assert.match(source, /httpServer\s*=\s*app\.listen\(/);
  assert.match(source, /mongoClient\.close\(\)/);
  assert.match(source, /10_000[\s\S]*?unref/);

  const uploadRoute = source.match(/app\.post\("\/api\/cloud\/upload-photo"[\s\S]*?\n\}\)\);/);
  assert.ok(uploadRoute, "Expected POST /api/cloud/upload-photo route");
  const uploadBody = uploadRoute[0];
  const r2Idx = uploadBody.indexOf("uploadBufferToR2(");
  const mutationIdx = uploadBody.indexOf("withStoreMutation(");
  assert.ok(r2Idx >= 0 && mutationIdx > r2Idx, "Expected uploadBufferToR2 to execute before withStoreMutation");
  assert.match(uploadBody, /deleteObjectFromR2\(uploadedR2Key\)/);
});

test("syncService.ts re-reads localCache before merging and pushes offlineQueue in batches of max 200", async () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  } as Storage;

  const dispatchedEvents: string[] = [];
  const mockWindow = {
    dispatchEvent: (evt: Event) => {
      dispatchedEvents.push(evt.type);
      return true;
    },
    addEventListener: () => {},
  } as unknown as Window & typeof globalThis;

  try {
    Object.defineProperty(globalThis, "localStorage", { value: mockLocalStorage, configurable: true });
    Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true });

    const payload = Buffer.from(JSON.stringify({
      sub: "user_1",
      role: "member",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })).toString("base64url");
    const validToken = `${payload}.sig`;
    mockLocalStorage.setItem("posing_art_current_user", JSON.stringify({
      id: "user_1",
      username: "tester",
      name: "Tester",
      role: "member",
      authType: "credentials",
      token: validToken,
    }));

    const queuedRecords = Array.from({ length: 450 }, (_, idx) => ({
      id: `rec_${idx}`,
      userId: "user_1",
      type: "favorite",
      data: { poseKey: `pose_${idx}`, isFavorite: true },
      createdAt: 1000 + idx,
      updatedAt: 1000 + idx,
    }));
    mockLocalStorage.setItem("posing_art_offline_sync_queue", JSON.stringify(queuedRecords));

    const postBatchSizes: number[] = [];
    let concurrentWriteDone = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/api/user/sync") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        postBatchSizes.push(Array.isArray(body.records) ? body.records.length : 0);
        return new Response(JSON.stringify({ serverTime: Date.now(), accepted: [] }), { status: 200 });
      }
      if (url.includes("/api/user/sync?userId=")) {
        // Simulate a concurrent syncRecord() write happening while GET /api/user/sync is in flight
        if (!concurrentWriteDone) {
          concurrentWriteDone = true;
          await syncRecord("setting", "concurrent_key", { key: "theme", value: "dark" });
        }
        return new Response(JSON.stringify({
          records: [
            {
              id: "server_only",
              userId: "user_1",
              type: "setting",
              data: { key: "lang", value: "vi" },
              createdAt: 500,
              updatedAt: 500,
            },
          ],
        }), { status: 200 });
      }
      if (url.endsWith("/api/user/record") && init?.method === "POST") {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const result = await performFullSync();
    assert.equal(result.success, true);
    assert.equal(OFFLINE_SYNC_BATCH_SIZE, 200);
    assert.deepEqual(postBatchSizes, [200, 200, 50]);
    assert.equal(result.syncedOfflineCount, 450);

    const cached = getLocalCachedRecords("user_1");
    assert.ok(cached["concurrent_key"], "Expected concurrent syncRecord write to survive performFullSync merge");
    assert.ok(cached["server_only"], "Expected server record to be merged into localCache");
    assert.ok(dispatchedEvents.includes("cloud_records_synced"));
  } finally {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, "localStorage", { value: originalLocalStorage, configurable: true });
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  }
});

test("cloudSync.ts provides fetchWithTimeout and deduplicates concurrent cloudId inserts", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const parentController = new AbortController();
    globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason || new Error("Aborted"));
        });
      })) as typeof fetch;

    const promise = cloudFetchWithTimeout("https://example.com/cloud", { signal: parentController.signal }, 5000);
    parentController.abort(new Error("parent-aborted"));
    await assert.rejects(() => promise, /parent-aborted/);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const cloudSyncPath = path.resolve(process.cwd(), "src", "utils", "cloudSync.ts");
  const source = fs.readFileSync(cloudSyncPath, "utf8");
  assert.match(source, /inFlightCloudIds\s*=\s*new Set<string>\(\)/);
  assert.match(source, /inFlightCloudIds\.delete\(/);
  assert.match(source, /item\.cloudId\s*===\s*cp\.id/);
  assert.match(source, /item\.cloudId\s*===\s*cloudId/);
  const rawFetchCalls = source.match(/\bfetch\(/g) || [];
  assert.equal(rawFetchCalls.length, 1, "Expected raw fetch() only inside fetchWithTimeout helper");
});

test("db.ts keeps DB_VERSION = 1, guards missing indexedDB, and handles onblocked/onabort", async () => {
  await assert.rejects(
    () => openDatabase(),
    /IndexedDB không khả dụng/,
  );

  const dbPath = path.resolve(process.cwd(), "src", "utils", "db.ts");
  const source = fs.readFileSync(dbPath, "utf8");
  assert.match(source, /const DB_VERSION\s*=\s*1;/);
  assert.match(source, /request\.onblocked\s*=/);
  assert.match(source, /tx\.onabort\s*=/);
});
