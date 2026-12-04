export const STORAGE_QUOTA_WARNING_EVENT = "posing_storage_quota_warning";

export interface SafeSetStorageResult {
  ok: boolean;
  quotaExceeded?: boolean;
  error?: unknown;
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

export function safeSetLocalStorage(key: string, value: string): SafeSetStorageResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch (error) {
    const quotaExceeded = isQuotaExceededError(error);
    if (quotaExceeded && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(STORAGE_QUOTA_WARNING_EVENT, { detail: { key } }));
    }
    console.warn(`[safeStorage] Failed to write localStorage key "${key}":`, error);
    return { ok: false, quotaExceeded, error };
  }
}

export function safeGetLocalStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn(`[safeStorage] Failed to read localStorage key "${key}":`, error);
    return null;
  }
}

export function safeRemoveLocalStorage(key: string): boolean {
  try {
    localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.warn(`[safeStorage] Failed to remove localStorage key "${key}":`, error);
    return false;
  }
}
