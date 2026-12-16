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

export interface LibraryLocalPhotoLike {
  id: number;
  poseKey: string;
  cloudId?: string;
  tags?: string[];
  cuePrompt?: string;
  blob?: Blob | File;
  thumbBlob?: Blob;
}

export interface UntaggedLibraryPhotoItem<TLocal extends LibraryLocalPhotoLike = LibraryLocalPhotoLike> {
  key: string;
  section: CategoryPrioritySection;
  categoryId: string;
  categoryLabel: string;
  poseKey: string;
  cloudId?: string;
  imageUrl?: string;
  localPhoto?: TLocal;
  cuePrompt?: string;
}

/**
 * Collects all untagged photos (local IndexedDB and cloud) across every category
 * in kyyeuData and canhanData, deduplicating local+cloud pairs and skipping photos
 * that already have tags locally or in cloudPhotoMetadataMap.
 */
export function collectUntaggedLibraryPhotos<TLocal extends LibraryLocalPhotoLike>(params: {
  kyyeuData: CategoryItem[];
  canhanData: CategoryItem[];
  localPhotos: TLocal[];
  cloudPhotoMetadataMap?: Record<string, { tags?: string[]; cuePrompt?: string }>;
}): UntaggedLibraryPhotoItem<TLocal>[] {
  const { kyyeuData, canhanData, localPhotos, cloudPhotoMetadataMap } = params;
  const localByPoseKey = new Map<string, TLocal[]>();
  const localByCloudId = new Map<string, TLocal>();

  for (const photo of localPhotos) {
    if (!photo || typeof photo.poseKey !== "string") continue;
    const list = localByPoseKey.get(photo.poseKey);
    if (list) list.push(photo);
    else localByPoseKey.set(photo.poseKey, [photo]);

    if (typeof photo.cloudId === "string" && photo.cloudId.trim()) {
      localByCloudId.set(photo.cloudId.trim(), photo);
    }
  }

  const results: UntaggedLibraryPhotoItem<TLocal>[] = [];
  const sections: Array<{ section: CategoryPrioritySection; categories: CategoryItem[] }> = [
    { section: "kyyeu", categories: kyyeuData },
    { section: "canhan", categories: canhanData },
  ];

  for (const { section, categories } of sections) {
    for (const category of categories) {
      const poseKey = categoryGalleryKey(section, category.id);
      const seenKeys = new Set<string>();

      for (const image of category.images || []) {
        const cloudId =
          typeof image.photoId === "string" && image.photoId.trim()
            ? image.photoId.trim()
            : undefined;
        const localPhoto = cloudId ? localByCloudId.get(cloudId) : undefined;
        if (!localPhoto && !cloudId) continue;

        const key = cloudId ? `photo:${cloudId}` : `local:${localPhoto!.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const cloudMeta = cloudId ? cloudPhotoMetadataMap?.[cloudId] : undefined;
        const effectiveTags =
          (localPhoto?.tags?.length ? localPhoto.tags : undefined) ??
          (cloudMeta?.tags?.length ? cloudMeta.tags : undefined);
        if (effectiveTags && effectiveTags.length > 0) continue;

        results.push({
          key,
          section,
          categoryId: category.id,
          categoryLabel: category.label,
          poseKey,
          cloudId,
          imageUrl: image.imageUrl,
          localPhoto,
          cuePrompt: localPhoto?.cuePrompt || cloudMeta?.cuePrompt,
        });
      }

      for (const photo of localByPoseKey.get(poseKey) || []) {
        const cloudId =
          typeof photo.cloudId === "string" && photo.cloudId.trim()
            ? photo.cloudId.trim()
            : undefined;
        const key = cloudId ? `photo:${cloudId}` : `local:${photo.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const cloudMeta = cloudId ? cloudPhotoMetadataMap?.[cloudId] : undefined;
        const effectiveTags =
          (photo.tags?.length ? photo.tags : undefined) ??
          (cloudMeta?.tags?.length ? cloudMeta.tags : undefined);
        if (effectiveTags && effectiveTags.length > 0) continue;

        results.push({
          key,
          section,
          categoryId: category.id,
          categoryLabel: category.label,
          poseKey,
          cloudId,
          localPhoto: photo,
          cuePrompt: photo.cuePrompt || cloudMeta?.cuePrompt,
        });
      }
    }
  }

  return results;
}
