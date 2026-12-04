import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeCategoryPriorityKey,
  MAX_RECENT_CATEGORIES,
  PINNED_CATEGORIES_KEY,
  RECENT_CATEGORIES_KEY,
  readPinnedCategories,
  readRecentCategories,
  recordCategoryVisit,
  sortCategoriesByPriority,
  togglePinnedCategory,
} from "../src/utils/categoryPriority";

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

  const prevLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { localStorage?: Storage }).localStorage = mockStorage;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent() {
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    store,
    restore() {
      (globalThis as { localStorage?: Storage }).localStorage = prevLocalStorage;
      (globalThis as { window?: unknown }).window = prevWindow;
    },
  };
}

test("togglePinnedCategory pins newest first, persists to localStorage, and unpins on second toggle", () => {
  const env = installMockBrowserEnv();
  try {
    assert.deepEqual(readPinnedCategories(), []);

    const firstPin = togglePinnedCategory("kyyeu", "ao-dai");
    assert.deepEqual(firstPin, ["kyyeu:ao-dai"]);

    const secondPin = togglePinnedCategory("kyyeu", "nhom-ban");
    assert.deepEqual(secondPin, ["kyyeu:nhom-ban", "kyyeu:ao-dai"]);

    const thirdPin = togglePinnedCategory("canhan", "studio");
    assert.deepEqual(thirdPin, ["canhan:studio", "kyyeu:nhom-ban", "kyyeu:ao-dai"]);

    // Verify persistence in localStorage
    const rawSaved = env.store.get(PINNED_CATEGORIES_KEY);
    assert.ok(rawSaved);
    assert.deepEqual(JSON.parse(rawSaved), ["canhan:studio", "kyyeu:nhom-ban", "kyyeu:ao-dai"]);
    assert.deepEqual(readPinnedCategories(), ["canhan:studio", "kyyeu:nhom-ban", "kyyeu:ao-dai"]);

    // Unpin middle item
    const afterUnpin = togglePinnedCategory("kyyeu", "nhom-ban");
    assert.deepEqual(afterUnpin, ["canhan:studio", "kyyeu:ao-dai"]);
    assert.deepEqual(readPinnedCategories(), ["canhan:studio", "kyyeu:ao-dai"]);
  } finally {
    env.restore();
  }
});

test("recordCategoryVisit saves timestamps, updates latest visit, and caps at 40 entries", () => {
  const env = installMockBrowserEnv();
  try {
    const afterFirst = recordCategoryVisit("kyyeu", "cat-1", 1000);
    assert.equal(afterFirst["kyyeu:cat-1"], 1000);

    const afterSecond = recordCategoryVisit("kyyeu", "cat-2", 2000);
    assert.equal(afterSecond["kyyeu:cat-2"], 2000);

    // Re-visiting cat-1 updates timestamp above cat-2
    const afterRevisit = recordCategoryVisit("kyyeu", "cat-1", 3000);
    assert.equal(afterRevisit["kyyeu:cat-1"], 3000);
    assert.equal(afterRevisit["kyyeu:cat-2"], 2000);

    const rawSaved = env.store.get(RECENT_CATEGORIES_KEY);
    assert.ok(rawSaved);
    assert.deepEqual(readRecentCategories(), {
      "kyyeu:cat-1": 3000,
      "kyyeu:cat-2": 2000,
    });

    // Insert 45 total entries -> retains only 40 newest
    for (let i = 1; i <= 45; i++) {
      recordCategoryVisit("canhan", `c-${i}`, 10_000 + i);
    }
    const capped = readRecentCategories();
    assert.equal(Object.keys(capped).length, MAX_RECENT_CATEGORIES);
    assert.equal(capped[makeCategoryPriorityKey("canhan", "c-45")], 10_045);
    assert.equal(capped[makeCategoryPriorityKey("kyyeu", "cat-1")], undefined);
  } finally {
    env.restore();
  }
});

test("sortCategoriesByPriority orders Pinned -> Recent -> Original order without losing items", () => {
  const categories = [
    { id: "a", label: "A" },
    { id: "b", label: "B" },
    { id: "c", label: "C" },
    { id: "d", label: "D" },
    { id: "e", label: "E" },
    { id: "f", label: "F" },
  ];
  const snapshot = categories.map((item) => item.id);

  // Pin "e" first, then "c" (so "c" is newest pinned -> "c" before "e")
  // Recent: "d" (newest, 5000), "b" (2000), and "e" (9999 - pinned stays in pinned tier)
  const pinnedKeys = ["kyyeu:c", "kyyeu:e", "canhan:other"];
  const recentMap: Record<string, number> = {
    "kyyeu:e": 9999,
    "kyyeu:d": 5000,
    "kyyeu:b": 2000,
    "canhan:other": 8000,
  };

  const sorted = sortCategoriesByPriority("kyyeu", categories, pinnedKeys, recentMap);

  assert.deepEqual(
    sorted.map((item) => item.id),
    ["c", "e", "d", "b", "a", "f"],
  );
  // Original array must not be mutated and no elements lost
  assert.deepEqual(categories.map((item) => item.id), snapshot);
  assert.equal(sorted.length, categories.length);
});
