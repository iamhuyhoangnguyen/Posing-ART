// Client-side Cloud Drive Sync manager
// Coordinates synchronization between local IndexedDB and server-backed Cloud Drive
import {
  getAllPhotos,
  getPhotosForPose,
  openDatabase,
  updatePhotoCloudState,
  updateLocalPhotoMedia,
  updateLocalPhotoMetadata,
  deletePhotosForPoses,
  deletePhotosByCloudIds,
  remapPhotosToCategoryGalleries,
} from "./db";
import { normalizeCuePrompt, normalizePoseTags } from "./poseTags";
import { compressPhotoBlob, createThumbnailBlob } from "./imageProcessing";
import { safeSetLocalStorage } from "./safeStorage";
import { getAdminToken } from "./adminAuth";
import { getCurrentUser, refreshCurrentUserSession } from "./userAuth";
import { serverUrl } from "../services/apiUrl";
import { purgeLocalRecordsForTopic } from "../services/syncService";
import { INITIAL_DATA_CANHAN, INITIAL_DATA_KYYEU } from "../data/posesData";
import { createLegacyPoseKeyMap } from "./categoryGallery";

export interface CloudPhotoItem {
  id: string;
  localPhotoId?: string;
  poseKey: string;
  legacyPoseKey?: string;
  note?: string;
  tags?: string[];
  cuePrompt?: string;
  uploadedBy?: string;
  uploaderRole?: "admin" | "member";
  status?: "approved";
  createdAt: number;
  imageVersion?: number;
}

export interface CloudSyncResponse {
  success: boolean;
  photos: CloudPhotoItem[];
  customPoses: any[];
  customCategories: any[];
  deletedCategories?: Array<{ section: "kyyeu" | "canhan"; categoryId: string; poseKeys: string[] }>;
  deletedPoseKeys?: string[];
  deletedPhotoIds?: string[];
  updatedAt: number;
}

const CLOUD_FETCH_TIMEOUT_MS = 25_000;
const inFlightCloudIds = new Set<string>();

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = CLOUD_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const parentSignal = init.signal;
  let onParentAbort: (() => void) | undefined;

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      onParentAbort = () => controller.abort(parentSignal.reason);
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener("abort", onParentAbort);
    }
  }
}

/**
 * Converts a Blob to a Base64 data URL
 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Uploads a photo to Cloud Drive
 * Photos from every authenticated account are shared immediately.
 */
export async function uploadPhotoToCloud(
  poseKey: string,
  blobOrDataUrl: Blob | string,
  note?: string,
  uploadedBy?: string,
  uploaderRole?: "admin" | "member",
  localPhotoId?: string,
  expectedUserId?: string,
  tags?: string[],
  cuePrompt?: string,
): Promise<{ success: boolean; cloudId?: string }> {
  try {
    const user = getCurrentUser();
    if (!user?.token || (expectedUserId && user.id !== expectedUserId)) return { success: false };
    const compressedPhoto = await compressPhotoBlob(blobOrDataUrl);
    const dataUrl = await blobToDataUrl(compressedPhoto);
    const normalizedTags = normalizePoseTags(tags);
    const normalizedCuePrompt = normalizeCuePrompt(cuePrompt);

    const upload = (token: string) => fetchWithTimeout(serverUrl("/api/cloud/upload-photo"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        poseKey,
        dataUrl,
        note: note || "",
        ...(normalizedTags.length ? { tags: normalizedTags } : {}),
        ...(normalizedCuePrompt ? { cuePrompt: normalizedCuePrompt } : {}),
        uploadedBy: uploadedBy || "Người dùng",
        uploaderRole: uploaderRole || "member",
        status: "approved",
        localPhotoId,
      }),
    });
    let res = await upload(user.token);
    if (res.status === 401) {
      const refreshedUser = await refreshCurrentUserSession(user);
      if (refreshedUser?.token && refreshedUser.id === user.id) {
        res = await upload(refreshedUser.token);
      }
    }

    if (res.ok) {
      const json = await res.json();
      return { success: true, cloudId: json.photo?.id };
    }
    return { success: false };
  } catch (err) {
    console.warn("Cloud upload deferred or offline:", err);
    return { success: false };
  }
}

const photoUploadsInFlight = new Set<number>();

/** Upload unsynced IndexedDB photos with stable IDs so retries cannot create duplicate cloud photos. */
export async function syncPendingLocalPhotos(): Promise<number> {
  const currentUser = getCurrentUser();
  if (!currentUser?.token) return 0;
  let uploaded = 0;
  const photos = await getAllPhotos();
  for (const photo of photos) {
    if (photo.cloudId || photoUploadsInFlight.has(photo.id)) continue;
    if (photo.ownerUserId && photo.ownerUserId !== currentUser.id) continue;
    const syncId = photo.syncId || (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `photo-${photo.id}-${photo.createdAt}`);
    if (!photo.syncId || !photo.ownerUserId) {
      await updatePhotoCloudState(photo.id, syncId, undefined, currentUser.id);
    }
    photoUploadsInFlight.add(photo.id);
    try {
      const result = await uploadPhotoToCloud(
        photo.poseKey,
        photo.blob,
        photo.note,
        photo.uploadedBy,
        photo.uploaderRole,
        syncId,
        currentUser.id,
        photo.tags,
        photo.cuePrompt,
      );
      if (result.success && result.cloudId) {
        await updatePhotoCloudState(photo.id, syncId, result.cloudId);
        // If background auto-tag wrote tags/cuePrompt while the image upload was in flight, sync them now.
        if (!photo.tags?.length || !photo.cuePrompt) {
          const latest = (await getPhotosForPose(photo.poseKey)).find((item) => item.id === photo.id);
          if (latest && (latest.tags?.length || latest.cuePrompt)) {
            void updateCloudPhotoMetadata(result.cloudId, {
              ...(latest.tags?.length ? { tags: latest.tags } : {}),
              ...(latest.cuePrompt ? { cuePrompt: latest.cuePrompt } : {}),
            });
          }
        }
        window.dispatchEvent(new CustomEvent("cloud_photo_saved", { detail: { poseKey: photo.poseKey } }));
        uploaded += 1;
      }
    } catch (err) {
      console.warn("Photo upload deferred; it will retry after the next connection:", err);
    } finally {
      photoUploadsInFlight.delete(photo.id);
    }
  }
  return uploaded;
}

/**
 * Best-effort sync of photo metadata (tags, cuePrompt, note) to Cloud Drive.
 * Never throws so local edits remain intact when offline or unauthenticated.
 */
export async function updateCloudPhotoMetadata(
  cloudId: string,
  patch: { tags?: string[]; cuePrompt?: string; note?: string },
): Promise<boolean> {
  try {
    if (!cloudId) return false;
    if (typeof navigator !== "undefined" && !navigator.onLine) return false;
    const user = getCurrentUser();
    if (!user?.token) return false;

    const payload: { tags?: string[]; cuePrompt?: string; note?: string } = {};
    if (patch.tags !== undefined) payload.tags = normalizePoseTags(patch.tags);
    if (patch.cuePrompt !== undefined) payload.cuePrompt = normalizeCuePrompt(patch.cuePrompt);
    if (patch.note !== undefined) payload.note = patch.note;

    const send = (token: string) =>
      fetchWithTimeout(serverUrl(`/api/cloud/photo/${encodeURIComponent(cloudId)}/metadata`), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

    let res = await send(user.token);
    if (res.status === 401) {
      const refreshedUser = await refreshCurrentUserSession(user);
      if (refreshedUser?.token && refreshedUser.id === user.id) {
        res = await send(refreshedUser.token);
      }
    }
    return res.ok;
  } catch (err) {
    console.warn("Cloud photo metadata sync deferred:", err);
    return false;
  }
}

/**
 * Reject / Delete a photo from Cloud Drive (STRICTLY REQUIRES ADMIN)
 */
export async function deletePhotoFromCloud(cloudId: string): Promise<boolean> {
  try {
    const token = getAdminToken();
    const res = await fetchWithTimeout(serverUrl(`/api/cloud/photo/${encodeURIComponent(cloudId)}`), {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token || (getCurrentUser()?.role === "admin" ? getCurrentUser()?.token : "") || ""}`,
      },
    });
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      throw new Error(typeof result.error === "string" ? result.error : `Không thể xóa ảnh trên Cloud Drive (${res.status}).`);
    }
    return res.ok;
  } catch (err) {
    console.error("Cloud photo delete error:", err);
    throw err instanceof Error ? err : new Error("Không thể xóa ảnh trên Cloud Drive.");
  }
}

/**
 * Upload a custom pose/category to Cloud Drive (Free for all)
 */
export async function addCustomPoseToCloud(section: string, categoryId: string, pose: any): Promise<boolean> {
  try {
    const user = getCurrentUser();
    if (!user?.token) return false;
    const res = await fetchWithTimeout(serverUrl("/api/cloud/add-pose"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({ section, categoryId, pose }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Full bi-directional sync between local IndexedDB and Cloud Drive
 * Downloads photos from Cloud Drive to local device so they work offline!
 */
type CloudSyncResult = {
  connected: boolean;
  downloaded: number;
  uploaded: number;
  totalCloudPhotos: number;
};

let cloudSyncInFlight: Promise<CloudSyncResult> | null = null;

export function performCloudSync(): Promise<CloudSyncResult> {
  if (cloudSyncInFlight) return cloudSyncInFlight;
  cloudSyncInFlight = performCloudSyncInternal().finally(() => {
    cloudSyncInFlight = null;
  });
  return cloudSyncInFlight;
}

async function performCloudSyncInternal(): Promise<CloudSyncResult> {
  let downloaded = 0;
  let uploaded = 0;
  let totalCloudPhotos = 0;
  let connected = false;

  try {
    // Read topic tombstones before uploading so pending photos from a deleted topic cannot be recreated.
    const res = await fetchWithTimeout(serverUrl("/api/cloud/sync"));
    if (!res.ok) {
      return { connected: false, downloaded: 0, uploaded, totalCloudPhotos: 0 };
    }
    connected = true;

    const cloudData: CloudSyncResponse = await res.json();
    window.dispatchEvent(new CustomEvent("cloud_user_categories_synced", {
      detail: { categories: (cloudData.customCategories || []).filter((item: any) => item?.kind === "userCategory" && item.category) },
    }));
    const legacyPoseKeyMap = createLegacyPoseKeyMap(
      [
        { section: "kyyeu", categories: INITIAL_DATA_KYYEU },
        { section: "canhan", categories: INITIAL_DATA_CANHAN },
      ],
      cloudData.customPoses || [],
    );
    for (const photo of cloudData.photos || []) {
      if (photo.legacyPoseKey && photo.poseKey.startsWith("category-gallery:v3:")) {
        legacyPoseKeyMap.set(photo.legacyPoseKey, photo.poseKey);
      }
    }
    await remapPhotosToCategoryGalleries(legacyPoseKeyMap);
    window.dispatchEvent(new CustomEvent("cloud_library_renames", {
      detail: { renames: (cloudData.customCategories || []).filter((item: any) => item?.kind === "libraryRename") },
    }));
    window.dispatchEvent(new CustomEvent("cloud_category_galleries_synced", {
      detail: { galleries: (cloudData.customCategories || []).filter((item: any) => item?.kind === "categoryGallery") },
    }));
    totalCloudPhotos = cloudData.photos?.length || 0;

    const deletedCategories = cloudData.deletedCategories || [];
    safeSetLocalStorage("posing_deleted_categories", JSON.stringify(deletedCategories));
    const deletedPoseKeys = [...new Set(deletedCategories.flatMap((category) => category.poseKeys || []))];
    if (deletedPoseKeys.length) await deletePhotosForPoses(deletedPoseKeys);
    for (const category of deletedCategories) {
      purgeLocalRecordsForTopic(category.section, category.categoryId, category.poseKeys || []);
    }
    const individuallyDeletedPoseKeys = cloudData.deletedPoseKeys || [];
    if (individuallyDeletedPoseKeys.length) {
      let localDeleted: string[] = [];
      try {
        const parsed = JSON.parse(localStorage.getItem("posing_deleted_pose_keys") || "[]");
        if (Array.isArray(parsed)) {
          localDeleted = parsed.filter((key): key is string => typeof key === "string");
        }
      } catch {
        localDeleted = [];
      }
      safeSetLocalStorage("posing_deleted_pose_keys", JSON.stringify([...new Set([...localDeleted, ...individuallyDeletedPoseKeys])]));
      await deletePhotosForPoses(individuallyDeletedPoseKeys);
      window.dispatchEvent(new CustomEvent("cloud_poses_synced", { detail: { deletedPoseKeys: individuallyDeletedPoseKeys } }));
    }
    const deletedPhotoIds = cloudData.deletedPhotoIds || [];
    if (deletedPhotoIds.length) {
      await deletePhotosByCloudIds(deletedPhotoIds);
    }
    for (const poseKey of deletedPoseKeys) localStorage.removeItem(`done-${poseKey}`);
    window.dispatchEvent(new CustomEvent("cloud_categories_synced", { detail: { deletedCategories } }));

    // Retry remaining local photos with stable IDs so retries cannot create duplicate cloud photos.
    uploaded = await syncPendingLocalPhotos();

    // 2. Get local photos
    const localPhotos = await getAllPhotos();
    const localByCloudId = new Map(
      localPhotos
        .filter((photo): photo is typeof photo & { cloudId: string } => Boolean(photo.cloudId))
        .map((photo) => [photo.cloudId, photo]),
    );

    // 3. Download photos from Cloud that aren't yet in local IndexedDB or have a newer imageVersion
    if (cloudData.photos && cloudData.photos.length > 0) {
      // Backfill cloud tags & cuePrompt onto already-cached local photos when missing locally.
      for (const cp of cloudData.photos) {
        const existingLocal = localByCloudId.get(cp.id);
        if (!existingLocal) continue;
        const cloudTags = normalizePoseTags(cp.tags);
        const cloudCue = normalizeCuePrompt(cp.cuePrompt);
        const patch: { tags?: string[]; cuePrompt?: string } = {};
        if (cloudTags.length > 0 && (!existingLocal.tags || existingLocal.tags.length === 0)) {
          patch.tags = cloudTags;
        }
        if (cloudCue && !existingLocal.cuePrompt) {
          patch.cuePrompt = cloudCue;
        }
        if (patch.tags !== undefined || patch.cuePrompt !== undefined) {
          await updateLocalPhotoMetadata(existingLocal.id, patch);
          if (patch.tags !== undefined) existingLocal.tags = patch.tags;
          if (patch.cuePrompt !== undefined) existingLocal.cuePrompt = patch.cuePrompt;
        }
      }

      const db = await openDatabase();
      const pendingPhotos = cloudData.photos.filter((photo) => {
        const localPhoto = localByCloudId.get(photo.id);
        if (!localPhoto) return true;
        return photo.imageVersion != null && photo.imageVersion !== localPhoto.imageVersion;
      });
      let nextPhotoIndex = 0;
      const downloadWorker = async () => {
        while (nextPhotoIndex < pendingPhotos.length) {
          const cp = pendingPhotos[nextPhotoIndex++];
          if (inFlightCloudIds.has(cp.id)) continue;
          inFlightCloudIds.add(cp.id);
          try {
            const contentRes = await fetchWithTimeout(serverUrl(`/api/cloud/photo/${encodeURIComponent(cp.id)}/content`));
            if (!contentRes.ok) throw new Error(`Cloud photo content request failed (${contentRes.status})`);
            const contentData = await contentRes.json() as { photo?: { dataUrl?: string; tags?: string[]; cuePrompt?: string } };
            if (!contentData.photo?.dataUrl) throw new Error("Cloud photo response did not include image data");
            const photoRes = await fetchWithTimeout(contentData.photo.dataUrl);
            const blob = await photoRes.blob();
            const thumbBlob = await createThumbnailBlob(blob);
            const normalizedTags = normalizePoseTags(contentData.photo.tags ?? cp.tags);
            const normalizedCuePrompt = normalizeCuePrompt(contentData.photo.cuePrompt ?? cp.cuePrompt);
            const existingLocal = localByCloudId.get(cp.id);
            if (existingLocal) {
              await updateLocalPhotoMedia(existingLocal.id, blob, thumbBlob, cp.imageVersion);
              existingLocal.blob = blob;
              existingLocal.thumbBlob = thumbBlob;
              existingLocal.imageVersion = cp.imageVersion;
              downloaded++;
            } else {
              const inserted = await new Promise<boolean>((resolve, reject) => {
                const tx = db.transaction("photos", "readwrite");
                const store = tx.objectStore("photos");
                const checkReq = store.index("poseKey").getAll(cp.poseKey);
                let didInsert = false;
                checkReq.onsuccess = () => {
                  const existingInDb = (checkReq.result as Array<{ cloudId?: string }> | undefined)
                    ?.some((item) => item.cloudId === cp.id);
                  if (existingInDb) {
                    didInsert = false;
                    return;
                  }
                  const req = store.add({
                    poseKey: cp.poseKey,
                    blob,
                    thumbBlob,
                    note: cp.note || "",
                    ...(normalizedTags.length ? { tags: normalizedTags } : {}),
                    ...(normalizedCuePrompt ? { cuePrompt: normalizedCuePrompt } : {}),
                    createdAt: cp.createdAt || Date.now(),
                    cloudId: cp.id,
                    imageVersion: cp.imageVersion,
                    syncId: typeof crypto !== "undefined" && "randomUUID" in crypto
                      ? crypto.randomUUID()
                      : `cloud-${cp.id}`,
                  });
                  req.onsuccess = () => { didInsert = true; };
                  req.onerror = () => reject(req.error);
                };
                checkReq.onerror = () => reject(checkReq.error);
                tx.oncomplete = () => resolve(didInsert);
                tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
                tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
              });
              if (inserted) {
                downloaded++;
              }
              localByCloudId.set(cp.id, {
                id: -1,
                poseKey: cp.poseKey,
                blob,
                thumbBlob,
                note: cp.note || "",
                ...(normalizedTags.length ? { tags: normalizedTags } : {}),
                ...(normalizedCuePrompt ? { cuePrompt: normalizedCuePrompt } : {}),
                createdAt: cp.createdAt || Date.now(),
                cloudId: cp.id,
                imageVersion: cp.imageVersion,
              });
            }
          } catch (e) {
            console.warn("Failed caching cloud photo to indexeddb", e);
          } finally {
            inFlightCloudIds.delete(cp.id);
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, pendingPhotos.length) }, () => downloadWorker()),
      );
    }

    // 4. Also merge custom categories / poses from Cloud into localStorage if any
    if (cloudData.customPoses && cloudData.customPoses.length > 0) {
      // Handled in App.tsx merge logic
    }
  } catch (err) {
    console.warn("Cloud sync paused (offline mode)", err);
  }

  return { connected, downloaded, uploaded, totalCloudPhotos };
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { void performCloudSync(); });
  window.addEventListener("auth_state_changed", () => { void performCloudSync(); });
}

const offlineDownloadInFlight = new Map<string, Promise<{ downloaded: number; failed: number }>>();

export function downloadCategoryForOffline(
  poseKey: string,
  photoIds: string[],
  onProgress?: (done: number, total: number) => void,
  expectedVersions?: Record<string, number | undefined>,
): Promise<{ downloaded: number; failed: number }> {
  const existingTask = offlineDownloadInFlight.get(poseKey);
  if (existingTask) return existingTask;

  const task = downloadCategoryForOfflineInternal(poseKey, photoIds, onProgress, expectedVersions).finally(() => {
    if (offlineDownloadInFlight.get(poseKey) === task) {
      offlineDownloadInFlight.delete(poseKey);
    }
  });
  offlineDownloadInFlight.set(poseKey, task);
  return task;
}

async function downloadCategoryForOfflineInternal(
  poseKey: string,
  photoIds: string[],
  onProgress?: (done: number, total: number) => void,
  expectedVersions?: Record<string, number | undefined>,
): Promise<{ downloaded: number; failed: number }> {
  const uniqueIds = [...new Set(photoIds.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (!uniqueIds.length) {
    onProgress?.(0, 0);
    return { downloaded: 0, failed: 0 };
  }

  const allLocalPhotos = await getAllPhotos();
  const localByCloudId = new Map(
    allLocalPhotos
      .filter((photo): photo is typeof photo & { cloudId: string } => Boolean(photo.cloudId))
      .map((photo) => [photo.cloudId, photo]),
  );
  const idsToDownload = uniqueIds.filter((id) => {
    const localPhoto = localByCloudId.get(id);
    if (!localPhoto) return true;
    const expectedVersion = expectedVersions?.[id];
    return expectedVersion != null && expectedVersion !== localPhoto.imageVersion;
  });
  if (!idsToDownload.length) {
    onProgress?.(0, 0);
    return { downloaded: 0, failed: 0 };
  }

  const db = await openDatabase();
  let downloaded = 0;
  let failed = 0;
  let processed = 0;
  let nextIndex = 0;
  const total = idsToDownload.length;
  onProgress?.(0, total);

  const worker = async () => {
    while (nextIndex < idsToDownload.length) {
      const cloudId = idsToDownload[nextIndex++];
      if (inFlightCloudIds.has(cloudId)) {
        processed += 1;
        onProgress?.(processed, total);
        continue;
      }
      inFlightCloudIds.add(cloudId);
      try {
        const contentRes = await fetchWithTimeout(serverUrl(`/api/cloud/photo/${encodeURIComponent(cloudId)}/content`));
        if (!contentRes.ok) throw new Error(`Cloud photo content request failed (${contentRes.status})`);
        const contentData = await contentRes.json() as {
          photo?: {
            dataUrl?: string;
            imageVersion?: number;
            note?: string;
            tags?: string[];
            cuePrompt?: string;
            createdAt?: number;
            uploadedBy?: string;
            uploaderRole?: "admin" | "member";
          };
        };
        if (!contentData.photo?.dataUrl) throw new Error("Cloud photo response did not include image data");
        const photoRes = await fetchWithTimeout(contentData.photo.dataUrl);
        const blob = await photoRes.blob();
        const thumbBlob = await createThumbnailBlob(blob);
        const normalizedTags = normalizePoseTags(contentData.photo.tags);
        const normalizedCuePrompt = normalizeCuePrompt(contentData.photo.cuePrompt);
        const existingLocal = localByCloudId.get(cloudId);
        if (existingLocal) {
          if (contentData.photo.imageVersion !== existingLocal.imageVersion) {
            await updateLocalPhotoMedia(existingLocal.id, blob, thumbBlob, contentData.photo.imageVersion);
            existingLocal.blob = blob;
            existingLocal.thumbBlob = thumbBlob;
            existingLocal.imageVersion = contentData.photo.imageVersion;
            downloaded += 1;
          }
        } else {
          const inserted = await new Promise<boolean>((resolve, reject) => {
            const tx = db.transaction("photos", "readwrite");
            const store = tx.objectStore("photos");
            const checkReq = store.index("poseKey").getAll(poseKey);
            let didInsert = false;
            checkReq.onsuccess = () => {
              const existingInDb = (checkReq.result as Array<{ cloudId?: string }> | undefined)
                ?.some((item) => item.cloudId === cloudId);
              if (existingInDb) {
                didInsert = false;
                return;
              }
              const req = store.add({
                poseKey,
                blob,
                thumbBlob,
                note: contentData.photo?.note || "",
                ...(normalizedTags.length ? { tags: normalizedTags } : {}),
                ...(normalizedCuePrompt ? { cuePrompt: normalizedCuePrompt } : {}),
                createdAt: contentData.photo?.createdAt || Date.now(),
                uploadedBy: contentData.photo?.uploadedBy,
                uploaderRole: contentData.photo?.uploaderRole,
                cloudId,
                imageVersion: contentData.photo?.imageVersion,
                syncId: typeof crypto !== "undefined" && "randomUUID" in crypto
                  ? crypto.randomUUID()
                  : `cloud-${cloudId}`,
              });
              req.onsuccess = () => { didInsert = true; };
              req.onerror = () => reject(req.error);
            };
            checkReq.onerror = () => reject(checkReq.error);
            tx.oncomplete = () => resolve(didInsert);
            tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
            tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
          });
          if (inserted) {
            downloaded += 1;
          }
        }
      } catch (error) {
        failed += 1;
        console.warn(`[Offline Download] Failed to cache photo ${cloudId}:`, error);
      } finally {
        inFlightCloudIds.delete(cloudId);
        processed += 1;
        onProgress?.(processed, total);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, idsToDownload.length) }, () => worker()));
  return { downloaded, failed };
}

/**
 * Check Cloud Server Status
 */
export async function getCloudStatus(): Promise<{
  connected: boolean;
  photosCount: number;
  updatedAt?: number;
}> {
  try {
    const res = await fetchWithTimeout(serverUrl("/api/cloud/status"), { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      return {
        connected: true,
        photosCount: json.photosCount || 0,
        updatedAt: json.updatedAt,
      };
    }
    return { connected: false, photosCount: 0 };
  } catch {
    return { connected: false, photosCount: 0 };
  }
}
