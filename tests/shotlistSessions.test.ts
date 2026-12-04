import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ACTIVE_SHOTLIST_SESSION_KEY,
  createShotlistSession,
  DEFAULT_SESSION_ID,
  deleteShotlistSession,
  getActiveSessionId,
  getShotlistSessions,
  renameShotlistSession,
  resetSessionCaptured,
  setActiveSessionId,
  SHOTLIST_SESSIONS_KEY,
  toggleSessionCapturedItem,
  toggleSessionShotlistItem,
} from "../src/services/shotlistSessionService";
import { CAPTURED_STORAGE_KEY, SHOTLIST_STORAGE_KEY } from "../src/utils/shotlistStorage";

function installMockBrowserEnv(initialStorage?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initialStorage || {}));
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
      store.set(key, String(value));
    },
  };

  const prevLocalStorage = (globalThis as any).localStorage;
  const prevWindow = (globalThis as any).window;
  (globalThis as any).localStorage = mockStorage;
  (globalThis as any).window = {
    dispatchEvent() {
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    store,
    restore() {
      (globalThis as any).localStorage = prevLocalStorage;
      (globalThis as any).window = prevWindow;
    },
  };
}

test("auto-migrates legacy posing_shotlist_v1 and posing_captured_v1 into default session with zero data loss", () => {
  const env = installMockBrowserEnv({
    [SHOTLIST_STORAGE_KEY]: JSON.stringify(["cloud:p1", "cloud:p2"]),
    [CAPTURED_STORAGE_KEY]: JSON.stringify(["cloud:p1"]),
  });
  try {
    const sessions = getShotlistSessions();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, DEFAULT_SESSION_ID);
    assert.deepEqual(sessions[0].itemKeys, ["cloud:p1", "cloud:p2"]);
    assert.deepEqual(sessions[0].capturedKeys, ["cloud:p1"]);
    assert.equal(getActiveSessionId(), DEFAULT_SESSION_ID);
    assert.ok(env.store.has(SHOTLIST_SESSIONS_KEY));
    assert.equal(env.store.get(ACTIVE_SHOTLIST_SESSION_KEY), DEFAULT_SESSION_ID);
  } finally {
    env.restore();
  }
});

test("supports creating, renaming, switching, deleting sessions and blocks deleting the last session", () => {
  const env = installMockBrowserEnv();
  try {
    const initial = getShotlistSessions();
    assert.equal(initial.length, 1);

    // Cannot delete the last remaining session
    const blocked = deleteShotlistSession(initial[0].id);
    assert.equal(blocked.deleted, false);
    assert.equal(blocked.sessions.length, 1);

    // Create a second session
    const second = createShotlistSession("Kỷ yếu 12A1", "20/05/2026");
    assert.equal(second.name, "Kỷ yếu 12A1");
    assert.equal(second.shootDate, "20/05/2026");
    assert.equal(getActiveSessionId(), second.id);
    assert.equal(getShotlistSessions().length, 2);

    // Rename second session
    const renamed = renameShotlistSession(second.id, "Kỷ yếu 12A1 - Sáng", "21/05/2026");
    assert.ok(renamed);
    assert.equal(renamed.name, "Kỷ yếu 12A1 - Sáng");
    assert.equal(renamed.shootDate, "21/05/2026");

    // Switch back to default session
    const switched = setActiveSessionId(DEFAULT_SESSION_ID);
    assert.ok(switched);
    assert.equal(getActiveSessionId(), DEFAULT_SESSION_ID);

    // Delete second session
    const deleted = deleteShotlistSession(second.id);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.sessions.length, 1);
    assert.equal(deleted.activeSessionId, DEFAULT_SESSION_ID);
  } finally {
    env.restore();
  }
});

test("resetSessionCaptured clears only capturedKeys of the target session and preserves itemKeys & other sessions", () => {
  const env = installMockBrowserEnv();
  try {
    const first = getShotlistSessions()[0];
    toggleSessionShotlistItem(first.id, "cloud:a1");
    toggleSessionCapturedItem(first.id, "cloud:a1");

    const second = createShotlistSession("Ngoại cảnh Đà Lạt");
    toggleSessionShotlistItem(second.id, "cloud:b1");
    toggleSessionShotlistItem(second.id, "cloud:b2");
    toggleSessionCapturedItem(second.id, "cloud:b1");

    // Reset captured ONLY on second session
    const resetResult = resetSessionCaptured(second.id);
    assert.ok(resetResult);
    assert.deepEqual(resetResult.itemKeys, ["cloud:b1", "cloud:b2"]);
    assert.deepEqual(resetResult.capturedKeys, []);

    // First session remains completely intact
    const all = getShotlistSessions();
    const firstAfter = all.find((s) => s.id === first.id)!;
    assert.deepEqual(firstAfter.itemKeys, ["cloud:a1"]);
    assert.deepEqual(firstAfter.capturedKeys, ["cloud:a1"]);

    // Legacy mirror reflects active session (second)
    assert.deepEqual(JSON.parse(env.store.get(SHOTLIST_STORAGE_KEY) || "[]"), ["cloud:b1", "cloud:b2"]);
    assert.deepEqual(JSON.parse(env.store.get(CAPTURED_STORAGE_KEY) || "[]"), []);
  } finally {
    env.restore();
  }
});

test("server.ts exposes POST /api/public/shotlist (auth) and GET /api/public/shotlist/:token (public read-only)", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");

  const postMatch = source.match(/app\.post\("\/api\/public\/shotlist"[\s\S]*?\n\}\)\);/);
  assert.ok(postMatch, "Expected POST /api/public/shotlist route");
  assert.match(postMatch[0], /requireUser\(req, res\)/);
  assert.match(postMatch[0], /withStoreMutation/);

  const getMatch = source.match(/app\.get\("\/api\/public\/shotlist\/:token"[\s\S]*?\n\}\);/);
  assert.ok(getMatch, "Expected GET /api/public/shotlist/:token route");
  assert.doesNotMatch(getMatch[0], /requireUser\(/, "GET /api/public/shotlist/:token must be public read-only");
});
