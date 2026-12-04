import { safeGetLocalStorage, safeSetLocalStorage } from "./safeStorage";

export const SHOTLIST_STORAGE_KEY = "posing_shotlist_v1";
export const CAPTURED_STORAGE_KEY = "posing_captured_v1";

export interface StableGalleryKeySource {
  id: string;
  cloudId?: string;
  localPhoto?: {
    cloudId?: string;
    syncId?: string;
  };
}

/** Stable identifier for shotlist/captured state across backup/restore & sync.
 *  Never falls back to volatile autoIncrement IndexedDB numeric `id`. */
export function getStableGalleryItemKey(item: StableGalleryKeySource): string {
  if (item.cloudId) return `cloud:${item.cloudId}`;
  if (item.localPhoto?.cloudId) return `cloud:${item.localPhoto.cloudId}`;
  if (item.localPhoto?.syncId) return `sync:${item.localPhoto.syncId}`;
  return item.id;
}

function readKeySet(storageKey: string): Set<string> {
  const raw = safeGetLocalStorage(storageKey);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string" && entry.length > 0));
  } catch {
    return new Set();
  }
}

function writeKeySet(storageKey: string, keys: Set<string>): void {
  safeSetLocalStorage(storageKey, JSON.stringify([...keys]));
}

export function readShotlist(): Set<string> {
  return readKeySet(SHOTLIST_STORAGE_KEY);
}

export function toggleShotlistItem(key: string): Set<string> {
  const next = readShotlist();
  if (next.has(key)) next.delete(key);
  else next.add(key);
  writeKeySet(SHOTLIST_STORAGE_KEY, next);
  return next;
}

export function readCaptured(): Set<string> {
  return readKeySet(CAPTURED_STORAGE_KEY);
}

export function toggleCapturedItem(key: string): Set<string> {
  const next = readCaptured();
  if (next.has(key)) next.delete(key);
  else next.add(key);
  writeKeySet(CAPTURED_STORAGE_KEY, next);
  return next;
}

/** Resets ONLY the captured session checklist; preserves Shotlist and all photos. */
export function resetCapturedSession(): Set<string> {
  const empty = new Set<string>();
  writeKeySet(CAPTURED_STORAGE_KEY, empty);
  return empty;
}
