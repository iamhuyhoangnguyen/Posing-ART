import type { CategoryItem } from "../types";
import { categoryGalleryKey } from "./categoryGallery";
import type { CategoryPrioritySection } from "./categoryPriority";
import { normalizePoseTags } from "./poseTags";

export interface PinnedOfflineTarget {
  section: CategoryPrioritySection;
  categoryId: string;
  label: string;
  poseKey: string;
  photoIds: string[];
}

/**
 * Collects pinned categories that have at least one cloud photoId,
 * preserving the user's pinned ordering.
 */
export function collectPinnedCategoriesOfflineTargets(
  pinnedKeys: string[],
  kyyeuData: CategoryItem[],
  canhanData: CategoryItem[],
): PinnedOfflineTarget[] {
  if (!Array.isArray(pinnedKeys) || pinnedKeys.length === 0) return [];

  const kyyeuById = new Map(kyyeuData.map((cat) => [cat.id, cat]));
  const canhanById = new Map(canhanData.map((cat) => [cat.id, cat]));
  const seenKeys = new Set<string>();
  const targets: PinnedOfflineTarget[] = [];

  for (const rawKey of pinnedKeys) {
    if (typeof rawKey !== "string" || seenKeys.has(rawKey)) continue;
    const colonIdx = rawKey.indexOf(":");
    if (colonIdx <= 0) continue;

    const section = rawKey.slice(0, colonIdx);
    const categoryId = rawKey.slice(colonIdx + 1);
    if ((section !== "kyyeu" && section !== "canhan") || !categoryId) continue;

    const category = section === "kyyeu" ? kyyeuById.get(categoryId) : canhanById.get(categoryId);
    if (!category) continue;

    const photoIds = [
      ...new Set(
        (category.images || [])
          .map((image) => image.photoId)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ];
    if (photoIds.length === 0) continue;

    seenKeys.add(rawKey);
    targets.push({
      section,
      categoryId: category.id,
      label: category.label,
      poseKey: categoryGalleryKey(section, category.id),
      photoIds,
    });
  }

  return targets;
}

/**
 * Merges new tags into existing photo tags without removing existing ones,
 * normalizing and deduplicating via normalizePoseTags.
 */
export function mergeBatchTags(
  existingTags: string[] | undefined,
  tagsToAdd: string[],
): string[] {
  return normalizePoseTags([...(existingTags || []), ...tagsToAdd]);
}
