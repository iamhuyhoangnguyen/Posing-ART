import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  safeGetLocalStorage,
  safeRemoveLocalStorage,
  safeSetLocalStorage,
  STORAGE_QUOTA_WARNING_EVENT,
} from "../src/utils/safeStorage";
import { matchesVietnameseQuery, normalizeVietnamese } from "../src/utils/vietnameseSearch";
import {
  CAPTURED_STORAGE_KEY,
  getStableGalleryItemKey,
  readCaptured,
  readShotlist,
  resetCapturedSession,
  SHOTLIST_STORAGE_KEY,
  toggleCapturedItem,
  toggleShotlistItem,
} from "../src/utils/shotlistStorage";
import { resolveServerLwwTimestamp } from "../src/utils/lwwTimestamp";

function installMockStorage(options?: { throwQuotaOnSet?: boolean }) {
  const store = new Map<string, string>();
  const events: Array<{ type: string; detail?: unknown }> = [];

  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.throwQuotaOnSet) {
        const err = Object.assign(new Error("Quota exceeded"), {
          name: "QuotaExceededError",
          code: 22,
        });
        throw err;
      }
      store.set(key, String(value));
    },
  };

  const prevLocalStorage = (globalThis as any).localStorage;
  const prevWindow = (globalThis as any).window;
  const prevCustomEvent = (globalThis as any).CustomEvent;

  (globalThis as any).localStorage = mockStorage;
  (globalThis as any).CustomEvent = class MockCustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  (globalThis as any).window = {
    dispatchEvent(event: { type: string; detail?: unknown }) {
      events.push(event);
      return true;
    },
  };

  return {
    store,
    events,
    restore() {
      (globalThis as any).localStorage = prevLocalStorage;
      (globalThis as any).window = prevWindow;
      (globalThis as any).CustomEvent = prevCustomEvent;
    },
  };
}

test("safeStorage reads, writes, removes, and handles QuotaExceededError without throwing", () => {
  const env = installMockStorage();
  try {
    const res = safeSetLocalStorage("k1", "v1");
    assert.equal(res.ok, true);
    assert.equal(safeGetLocalStorage("k1"), "v1");
    assert.equal(safeRemoveLocalStorage("k1"), true);
    assert.equal(safeGetLocalStorage("k1"), null);
  } finally {
    env.restore();
  }

  const quotaEnv = installMockStorage({ throwQuotaOnSet: true });
  try {
    const res = safeSetLocalStorage("big_key", "payload");
    assert.equal(res.ok, false);
    assert.equal(res.quotaExceeded, true);
    assert.equal(quotaEnv.events.length, 1);
    assert.equal(quotaEnv.events[0].type, STORAGE_QUOTA_WARNING_EVENT);
    assert.deepEqual(quotaEnv.events[0].detail, { key: "big_key" });
  } finally {
    quotaEnv.restore();
  }
});

test("vietnameseSearch normalizes accents and đ/Đ accurately", () => {
  assert.equal(normalizeVietnamese("Đơn Nữ Kỷ Yếu — Áo Dài"), "don nu ky yeu — ao dai");
  assert.equal(normalizeVietnamese("  ĐƯỜNG PHỐ SÀI GÒN  "), "duong pho sai gon");
  assert.equal(matchesVietnameseQuery("Đôi Bạn Thân", "doi ban"), true);
  assert.equal(matchesVietnameseQuery("Sân Vườn Nàng Thơ", "nang tho"), true);
  assert.equal(matchesVietnameseQuery("Áo Cử Nhân", "studio"), false);
});

test("shotlistStorage uses stable keys and resets only captured state", () => {
  assert.equal(
    getStableGalleryItemKey({ id: "local:42", cloudId: "cloud_photo_123", localPhoto: { syncId: "sync_1" } }),
    "cloud:cloud_photo_123",
  );
  assert.equal(
    getStableGalleryItemKey({ id: "local:42", localPhoto: { cloudId: "cloud_photo_999", syncId: "sync_2" } }),
    "cloud:cloud_photo_999",
  );
  assert.equal(
    getStableGalleryItemKey({ id: "local:42", localPhoto: { syncId: "uuid-stable-1" } }),
    "sync:uuid-stable-1",
  );
  assert.equal(getStableGalleryItemKey({ id: "image:static-1" }), "image:static-1");

  const env = installMockStorage();
  try {
    toggleShotlistItem("cloud:p1");
    toggleShotlistItem("cloud:p2");
    assert.deepEqual([...readShotlist()], ["cloud:p1", "cloud:p2"]);

    toggleShotlistItem("cloud:p1");
    assert.deepEqual([...readShotlist()], ["cloud:p2"]);

    toggleCapturedItem("cloud:p2");
    toggleCapturedItem("sync:p3");
    assert.deepEqual([...readCaptured()], ["cloud:p2", "sync:p3"]);

    resetCapturedSession();
    assert.equal(readCaptured().size, 0);
    // Shotlist MUST remain intact after resetting captured session
    assert.deepEqual([...readShotlist()], ["cloud:p2"]);
    assert.ok(env.store.has(SHOTLIST_STORAGE_KEY));
    assert.equal(env.store.get(CAPTURED_STORAGE_KEY), "[]");
  } finally {
    env.restore();
  }
});

test("resolveServerLwwTimestamp prevents future client clocks from exceeding serverNow", () => {
  const serverNow = 1_750_000_000_000;

  // Future client timestamp without clientTime is clamped to serverNow
  assert.equal(resolveServerLwwTimestamp(serverNow + 600_000, serverNow), serverNow);

  // Normal past timestamp without clientTime is preserved
  assert.equal(resolveServerLwwTimestamp(serverNow - 5_000, serverNow), serverNow - 5_000);

  // Fast client clock (+1h) with clientTime is normalized into server clock domain
  const fastClientNow = serverNow + 3_600_000;
  assert.equal(resolveServerLwwTimestamp(fastClientNow - 10_000, serverNow, fastClientNow), serverNow - 10_000);

  // Slow client clock (-1h) with clientTime is normalized into server clock domain
  const slowClientNow = serverNow - 3_600_000;
  assert.equal(resolveServerLwwTimestamp(slowClientNow - 10_000, serverNow, slowClientNow), serverNow - 10_000);

  // Invalid incoming timestamp falls back to serverNow
  assert.equal(resolveServerLwwTimestamp(0, serverNow), serverNow);
  assert.equal(resolveServerLwwTimestamp(Number.NaN, serverNow), serverNow);
});

test("server.ts keeps single DELETE /api/cloud/pose/:id route, immutable Cache-Control guard, and persists deletedPhotoIds", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");

  const deletePoseRoutes = source.match(/app\.delete\(\s*["']\/api\/cloud\/pose\/:id["']/g) || [];
  assert.equal(deletePoseRoutes.length, 1, "Expected exactly one DELETE /api/cloud/pose/:id route");

  assert.match(
    source,
    /isImmutableVersioned[\s\S]*?public, max-age=31536000, immutable/,
    "Expected guarded Cache-Control: public, max-age=31536000, immutable",
  );
  assert.match(
    source,
    /Boolean\(photo\.imageVersion\)[\s\S]*?req\.query\.v === String\(photo\.imageVersion\)/,
    "Expected immutable Cache-Control to require matching photo.imageVersion and req.query.v",
  );
  assert.match(
    source,
    /persistMongoStore[\s\S]*?deletedPhotoIds:/,
    "Expected persistMongoStore to persist deletedPhotoIds in metadata collection",
  );
});

test("server.ts takes saveStore snapshot inside saveQueue and blocks image/svg+xml in /image endpoint", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");

  const saveStoreMatch = source.match(/function saveStore\(\): Promise<void> \{[\s\S]*?\n\}/);
  assert.ok(saveStoreMatch, "Expected saveStore() definition");
  const saveStoreBody = saveStoreMatch[0];
  const queueIdx = saveStoreBody.indexOf("saveQueue.then");
  const snapshotIdx = saveStoreBody.indexOf("structuredClone(cloudStore)");
  assert.ok(queueIdx >= 0 && snapshotIdx > queueIdx, "Expected structuredClone(cloudStore) inside saveQueue.then callback");

  const imageRouteMatch = source.match(/app\.get\("\/api\/cloud\/photo\/:id\/image"[\s\S]*?\n\}\)\);/);
  assert.ok(imageRouteMatch, "Expected GET /api/cloud/photo/:id/image route");
  const imageRouteBody = imageRouteMatch[0];
  assert.match(
    imageRouteBody,
    /image\\\/\(\?:jpeg\|jpg\|png\|webp\|gif\|avif\)/,
    "Expected /api/cloud/photo/:id/image to restrict MIME types to safe raster formats (blocking image/svg+xml)",
  );
});

test("exportImport.ts escapes script-breaking '<' as \\u003c and uses escapeHtml in HTML export", () => {
  const exportImportPath = path.resolve(process.cwd(), "src", "utils", "exportImport.ts");
  const source = fs.readFileSync(exportImportPath, "utf8");

  assert.match(
    source,
    /JSON\.stringify\(kyyeuData\)\.replace\(\/<\/g,\s*"\\\\u003c"\)/,
    "Expected kyyeuData JSON in HTML export to escape '<' as \\u003c",
  );
  assert.match(
    source,
    /JSON\.stringify\(canhanData\)\.replace\(\/<\/g,\s*"\\\\u003c"\)/,
    "Expected canhanData JSON in HTML export to escape '<' as \\u003c",
  );
  assert.match(
    source,
    /function escapeHtml\(value\)/,
    "Expected escapeHtml helper in offline HTML export",
  );
});
