import { safeGetLocalStorage, safeSetLocalStorage } from "./safeStorage";

export type CategoryPrioritySection = "kyyeu" | "canhan";

export const PINNED_CATEGORIES_KEY = "posing_pinned_categories_v1";
export const RECENT_CATEGORIES_KEY = "posing_recent_categories_v1";
export const MAX_RECENT_CATEGORIES = 40;

export function makeCategoryPriorityKey(
  section: CategoryPrioritySection,
  categoryId: string,
): string {
  return `${section}:${categoryId}`;
}

export function readPinnedCategories(): string[] {
  const raw = safeGetLocalStorage(PINNED_CATEGORIES_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function togglePinnedCategory(
  section: CategoryPrioritySection,
  categoryId: string,
): string[] {
  const key = makeCategoryPriorityKey(section, categoryId);
  const current = readPinnedCategories();
  const next = current.includes(key)
    ? current.filter((item) => item !== key)
    : [key, ...current];
  safeSetLocalStorage(PINNED_CATEGORIES_KEY, JSON.stringify(next));
  return next;
}

function normalizeRecentMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(
      (entry): entry is [string, number] =>
        typeof entry[0] === "string" &&
        entry[0].length > 0 &&
        typeof entry[1] === "number" &&
        Number.isFinite(entry[1]) &&
        entry[1] > 0,
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_RECENT_CATEGORIES);

  return Object.fromEntries(entries);
}

export function readRecentCategories(): Record<string, number> {
  const raw = safeGetLocalStorage(RECENT_CATEGORIES_KEY);
  if (!raw) return {};
  try {
    return normalizeRecentMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function recordCategoryVisit(
  section: CategoryPrioritySection,
  categoryId: string,
  now = Date.now(),
): Record<string, number> {
  const key = makeCategoryPriorityKey(section, categoryId);
  const current = readRecentCategories();
  const timestamp = Number.isFinite(now) && now > 0 ? now : Date.now();
  const next = normalizeRecentMap({
    ...current,
    [key]: timestamp,
  });
  safeSetLocalStorage(RECENT_CATEGORIES_KEY, JSON.stringify(next));
  return next;
}

export function sortCategoriesByPriority<T extends { id: string }>(
  section: CategoryPrioritySection,
  categories: T[],
  pinnedKeys: string[],
  recentMap: Record<string, number>,
): T[] {
  if (categories.length <= 1) return [...categories];

  const pinnedOrder = new Map<string, number>();
  pinnedKeys.forEach((key, index) => {
    if (!pinnedOrder.has(key)) pinnedOrder.set(key, index);
  });

  return categories
    .map((item, originalIndex) => {
      const key = makeCategoryPriorityKey(section, item.id);
      const pinIndex = pinnedOrder.get(key);
      const recentTs = recentMap[key];
      return {
        item,
        originalIndex,
        pinIndex: pinIndex !== undefined ? pinIndex : -1,
        recentTs: typeof recentTs === "number" && Number.isFinite(recentTs) ? recentTs : 0,
      };
    })
    .sort((a, b) => {
      const aPinned = a.pinIndex >= 0;
      const bPinned = b.pinIndex >= 0;
      if (aPinned && bPinned) return a.pinIndex - b.pinIndex;
      if (aPinned) return -1;
      if (bPinned) return 1;

      const aRecent = a.recentTs > 0;
      const bRecent = b.recentTs > 0;
      if (aRecent && bRecent && a.recentTs !== b.recentTs) {
        return b.recentTs - a.recentTs;
      }
      if (aRecent && !bRecent) return -1;
      if (!aRecent && bRecent) return 1;

      return a.originalIndex - b.originalIndex;
    })
    .map((entry) => entry.item);
}
