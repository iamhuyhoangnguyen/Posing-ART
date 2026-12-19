import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CategoryGalleryImage, PhotoRecord } from "../types";
import { getPhotosForPose } from "../utils/db";

export interface GalleryPhotoUrlEntry {
  photo: PhotoRecord;
  url: string;
}

export interface OfflineDownloadProgress {
  done: number;
  total: number;
}

export interface UseCategoryGalleryOptions {
  galleryKey: string;
  isCategoryDetailOpen: boolean;
  categoryImages?: CategoryGalleryImage[];
  isOffline: boolean;
  onRefreshPhotoCounts: () => Promise<void>;
}

/**
 * Manages IndexedDB photos, object URL lifecycle, and offline download state
 * for the currently open category gallery.
 */
export function useCategoryGallery({
  galleryKey,
  isCategoryDetailOpen,
  categoryImages,
  isOffline,
  onRefreshPhotoCounts,
}: UseCategoryGalleryOptions) {
  const [flatGalleryPhotos, setFlatGalleryPhotos] = useState<PhotoRecord[]>([]);
  const [isDownloadingCategoryOffline, setIsDownloadingCategoryOffline] = useState(false);
  const [offlineDownloadProgress, setOfflineDownloadProgress] = useState<OfflineDownloadProgress | null>(null);

  const onRefreshPhotoCountsRef = useRef(onRefreshPhotoCounts);
  onRefreshPhotoCountsRef.current = onRefreshPhotoCounts;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const categoryImagesKey = useMemo(
    () =>
      categoryImages
        ?.map((image) => `${image.id}:${image.photoId ?? ""}`)
        .join("|") ?? "",
    [categoryImages],
  );

  useEffect(() => {
    let cancelled = false;
    if (!galleryKey || !isCategoryDetailOpen) {
      setFlatGalleryPhotos([]);
      return;
    }
    void getPhotosForPose(galleryKey).then((photos) => {
      if (!cancelled && isMountedRef.current) setFlatGalleryPhotos(photos);
    });
    return () => {
      cancelled = true;
    };
  }, [galleryKey, isCategoryDetailOpen, categoryImagesKey]);

  useEffect(() => {
    if (!galleryKey || !isCategoryDetailOpen) return;
    let cancelled = false;
    const refresh = () => {
      if (!isCategoryDetailOpen || cancelled) return;
      void getPhotosForPose(galleryKey).then((photos) => {
        if (cancelled || !isMountedRef.current) return;
        setFlatGalleryPhotos(photos);
      });
    };
    const handleMetadataUpdated = (event: Event) => {
      if (!isCategoryDetailOpen || cancelled) return;
      const detail = (event as CustomEvent<{ poseKey?: string }>).detail;
      if (!detail?.poseKey || detail.poseKey === galleryKey) {
        refresh();
      }
    };
    window.addEventListener("cloud_photo_saved", refresh);
    window.addEventListener("posing_photo_metadata_updated", handleMetadataUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("cloud_photo_saved", refresh);
      window.removeEventListener("posing_photo_metadata_updated", handleMetadataUpdated);
    };
  }, [galleryKey, isCategoryDetailOpen]);

  const refreshCategoryGalleryPhotos = useCallback(async () => {
    await onRefreshPhotoCountsRef.current();
    if (!galleryKey) return;
    const photos = await getPhotosForPose(galleryKey);
    if (isMountedRef.current) setFlatGalleryPhotos(photos);
  }, [galleryKey]);

  const galleryPhotoUrls = useMemo<GalleryPhotoUrlEntry[]>(
    () =>
      flatGalleryPhotos.map((photo) => ({
        photo,
        url: URL.createObjectURL(photo.thumbBlob || photo.blob),
      })),
    [flatGalleryPhotos],
  );

  useEffect(
    () => () => {
      galleryPhotoUrls.forEach(({ url }) => URL.revokeObjectURL(url));
    },
    [galleryPhotoUrls],
  );

  const currentCategoryCloudPhotoIds = useMemo(() => {
    if (!categoryImages?.length) return [];
    return [
      ...new Set(
        categoryImages
          .map((image) => image.photoId)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ];
  }, [categoryImages]);

  const currentCategoryOfflineReadyCount = useMemo(() => {
    if (!currentCategoryCloudPhotoIds.length) return flatGalleryPhotos.length;
    const localIds = new Set(
      flatGalleryPhotos.map((photo) => photo.cloudId).filter((id): id is string => Boolean(id)),
    );
    return currentCategoryCloudPhotoIds.filter((id) => localIds.has(id)).length;
  }, [currentCategoryCloudPhotoIds, flatGalleryPhotos]);

  const isCurrentCategoryOfflineComplete =
    currentCategoryCloudPhotoIds.length > 0 &&
    currentCategoryOfflineReadyCount >= currentCategoryCloudPhotoIds.length;

  const handleDownloadCategoryForOffline = useCallback(async () => {
    if (!galleryKey || !currentCategoryCloudPhotoIds.length || isDownloadingCategoryOffline || isOffline) return;
    setIsDownloadingCategoryOffline(true);
    setOfflineDownloadProgress({
      done: 0,
      total: currentCategoryCloudPhotoIds.length - currentCategoryOfflineReadyCount,
    });
    try {
      const { downloadCategoryForOffline } = await import("../utils/cloudSync");
      await downloadCategoryForOffline(galleryKey, currentCategoryCloudPhotoIds, (done, total) => {
        if (isMountedRef.current) setOfflineDownloadProgress({ done, total });
      });
      await refreshCategoryGalleryPhotos();
    } catch (error) {
      if (isMountedRef.current) {
        window.alert(error instanceof Error ? error.message : "Không thể tải danh mục về thiết bị.");
      }
    } finally {
      if (isMountedRef.current) {
        setIsDownloadingCategoryOffline(false);
        setOfflineDownloadProgress(null);
      }
    }
  }, [
    galleryKey,
    currentCategoryCloudPhotoIds,
    currentCategoryOfflineReadyCount,
    isDownloadingCategoryOffline,
    isOffline,
    refreshCategoryGalleryPhotos,
  ]);

  return {
    flatGalleryPhotos,
    setFlatGalleryPhotos,
    galleryPhotoUrls,
    refreshCategoryGalleryPhotos,
    currentCategoryCloudPhotoIds,
    currentCategoryOfflineReadyCount,
    isCurrentCategoryOfflineComplete,
    isDownloadingCategoryOffline,
    offlineDownloadProgress,
    handleDownloadCategoryForOffline,
  };
}
