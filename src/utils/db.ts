import { PhotoRecord } from "../types";
import { getCurrentUser } from "./userAuth";
import { compressPhotoBlob, createThumbnailBlob } from "./imageProcessing";
import { normalizeCuePrompt, normalizePoseTags } from "./poseTags";

const DB_NAME = "PosingArtDB";
const DB_VERSION = 1;
const STORE_NAME = "photos";
export const MAX_PHOTOS_PER_TOPIC = 100;

export class PhotoLimitError extends Error {
  constructor() {
    super(`Mỗi chủ đề lưu tối đa ${MAX_PHOTOS_PER_TOPIC} ảnh.`);
    this.name = "PhotoLimitError";
  }
}

let dbInstance: IDBDatabase | null = null;
const DB_OPEN_TIMEOUT_MS = 10_000;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB không khả dụng trong môi trường hiện tại."));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (blockedTimer) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
    };
    const settleResolve = (db: IDBDatabase) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(db);
    };
    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err || "Không thể mở IndexedDB.")));
    };

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: "id",
          autoIncrement: true,
        });
        store.createIndex("poseKey", "poseKey", { unique: false });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };

    request.onblocked = () => {
      console.warn("[IndexedDB] Database open is blocked by another connection.");
      if (!blockedTimer) {
        blockedTimer = setTimeout(() => {
          settleReject(new Error("IndexedDB đang bị khóa bởi kết nối khác quá lâu."));
        }, DB_OPEN_TIMEOUT_MS);
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      db.onclose = () => {
        if (dbInstance === db) dbInstance = null;
      };
      db.onversionchange = () => {
        db.close();
        if (dbInstance === db) dbInstance = null;
      };
      if (settled) {
        db.close();
        return;
      }
      dbInstance = db;
      settleResolve(db);
    };

    request.onerror = (event) => {
      const err = (event.target as IDBOpenDBRequest).error;
      console.error("IndexedDB error:", err);
      settleReject(err || new Error("IndexedDB open error"));
    };
  });
}

export async function addPhoto(
  poseKey: string,
  blob: Blob | File,
  note?: string,
  cloudId?: string,
  extra?: {
    uploadedBy?: string;
    uploaderRole?: "admin" | "member";
    reservedImageCount?: number;
  }
): Promise<number> {
  const [id] = await addPhotos(poseKey, [blob], note, cloudId, extra);
  return id;
}

export async function addPhotos(
  poseKey: string,
  blobs: Array<Blob | File>,
  note?: string,
  cloudId?: string,
  extra?: {
    uploadedBy?: string;
    uploaderRole?: "admin" | "member";
    reservedImageCount?: number;
    imageVersion?: number;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<number[]> {
  if (!blobs.length) return [];
  // Compress & generate thumbnails BEFORE opening an IDB transaction to avoid TransactionInactiveError.
  let preparedCount = 0;
  const preparedMedia = await Promise.all(
    blobs.map(async (rawBlob) => {
      const compressed = await compressPhotoBlob(rawBlob);
      const thumbBlob = await createThumbnailBlob(compressed);
      preparedCount += 1;
      extra?.onProgress?.(preparedCount, blobs.length);
      return { blob: compressed, thumbBlob };
    }),
  );
  const db = await openDatabase();
  const uploaderRole = extra?.uploaderRole || getCurrentUser()?.role || "member";
  const currentUser = getCurrentUser();
  const createdAt = Date.now();
  const items: Array<Omit<PhotoRecord, "id">> = preparedMedia.map(({ blob, thumbBlob }, index) => ({
    poseKey,
    syncId: typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `photo-${createdAt}-${index}-${Math.random().toString(36).slice(2)}`,
    blob,
    thumbBlob,
    imageVersion: extra?.imageVersion,
    note: note || "",
    cloudId,
    ownerUserId: currentUser?.id,
    createdAt: createdAt + index,
    uploadedBy: extra?.uploadedBy,
    uploaderRole,
    status: "approved",
  }));

  const ids = await new Promise<number[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const addedIds = new Array<number>(items.length);
    let limitError: PhotoLimitError | null = null;
    const countRequest = store.index("poseKey").count(poseKey);
    countRequest.onsuccess = () => {
      if (countRequest.result + items.length + (extra?.reservedImageCount || 0) > MAX_PHOTOS_PER_TOPIC) {
        limitError = new PhotoLimitError();
        tx.abort();
        return;
      }
      items.forEach((item, index) => {
        const req = store.add(item);
        req.onsuccess = () => { addedIds[index] = req.result as number; };
      });
    };
    countRequest.onerror = () => reject(countRequest.error);
    tx.oncomplete = () => resolve(addedIds);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(limitError || tx.error || new Error("Không thể lưu ảnh vào thiết bị."));
  });

  // Background sync retries this IndexedDB record later if the server is offline.
  if (!cloudId) {
    import("./cloudSync")
      .then(({ syncPendingLocalPhotos }) => syncPendingLocalPhotos())
      .catch((err) => console.warn("Photo sync deferred:", err));
  }

  return ids;
}

export async function updatePhotoCloudState(
  id: number,
  syncId: string,
  cloudId?: string,
  ownerUserId?: string,
): Promise<boolean> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let updated = false;
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result as PhotoRecord | undefined;
      if (!item) {
        updated = false;
        return;
      }
      item.syncId = syncId;
      if (cloudId) item.cloudId = cloudId;
      if (ownerUserId) item.ownerUserId = ownerUserId;
      const putReq = store.put(item);
      putReq.onsuccess = () => { updated = true; };
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function updateLocalPhotoMedia(
  id: number,
  blob: Blob,
  thumbBlob: Blob | undefined,
  imageVersion?: number,
): Promise<boolean> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let updated = false;
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result as PhotoRecord | undefined;
      if (!item) {
        updated = false;
        return;
      }
      item.blob = blob;
      item.thumbBlob = thumbBlob;
      if (imageVersion !== undefined) {
        item.imageVersion = imageVersion;
      }
      const putReq = store.put(item);
      putReq.onsuccess = () => { updated = true; };
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function updateLocalPhotoMetadata(
  id: number,
  patch: { tags?: string[]; cuePrompt?: string; note?: string },
): Promise<PhotoRecord | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let updatedItem: PhotoRecord | null = null;
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result as PhotoRecord | undefined;
      if (!item) {
        updatedItem = null;
        return;
      }
      if (patch.tags !== undefined) {
        item.tags = normalizePoseTags(patch.tags);
      }
      if (patch.cuePrompt !== undefined) {
        item.cuePrompt = normalizeCuePrompt(patch.cuePrompt);
      }
      if (patch.note !== undefined) {
        item.note = String(patch.note);
      }
      const putReq = store.put(item);
      putReq.onsuccess = () => { updatedItem = item; };
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve(updatedItem);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function getPhotosForPose(poseKey: string): Promise<PhotoRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const index = store.index("poseKey");
    const req = index.getAll(poseKey);

    req.onsuccess = () => {
      const records = (req.result || []) as PhotoRecord[];
      // sort by newest first
      records.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(records);
    };
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function getAllPhotos(): Promise<PhotoRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();

    req.onsuccess = () => resolve((req.result || []) as PhotoRecord[]);
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

/** Re-key cached V2 pose photos into their V3 category gallery without deleting any records. */
export async function remapPhotosToCategoryGalleries(keyMap: Map<string, string>): Promise<number> {
  if (!keyMap.size) return 0;
  const photos = await getAllPhotos();
  const toUpdate = photos.filter((photo) => keyMap.has(photo.poseKey) && keyMap.get(photo.poseKey) !== photo.poseKey);
  if (!toUpdate.length) return 0;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const photo of toUpdate) {
      const previousPoseKey = photo.poseKey;
      photo.legacyPoseKey = photo.legacyPoseKey || previousPoseKey;
      photo.poseKey = keyMap.get(previousPoseKey)!;
      store.put(photo);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Không thể chuyển ảnh cũ sang gallery danh mục."));
  });
  return toUpdate.length;
}

export async function deletePhoto(id: number, cloudId?: string): Promise<void> {
  if (cloudId) {
    const { deletePhotoFromCloud } = await import("./cloudSync");
    await deletePhotoFromCloud(cloudId);
  }

  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);

    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });

}

/** Remove cached reference photos locally after an administrator deleted their topic on the server. */
export async function deletePhotosForPoses(poseKeys: string[]): Promise<number> {
  if (!poseKeys.length) return 0;
  const keySet = new Set(poseKeys);
  const photos = await getAllPhotos();
  const ids = photos.filter((photo) => keySet.has(photo.poseKey)).map((photo) => photo.id);
  if (!ids.length) return 0;

  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    ids.forEach((id) => store.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Không thể xóa ảnh đã lưu trên thiết bị."));
  });
  return ids.length;
}

/** Remove cached cloud photos locally after an administrator deleted them on the server.
 *  NEVER deletes local-only records where `cloudId == null`. */
export async function deletePhotosByCloudIds(cloudIds: string[]): Promise<number> {
  if (!cloudIds.length) return 0;
  const idSet = new Set(cloudIds.filter((id): id is string => typeof id === "string" && id.length > 0));
  if (!idSet.size) return 0;
  const photos = await getAllPhotos();
  const idsToDelete = photos
    .filter((photo) => Boolean(photo.cloudId) && idSet.has(photo.cloudId!))
    .map((photo) => photo.id);
  if (!idsToDelete.length) return 0;

  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    idsToDelete.forEach((id) => store.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Không thể xóa ảnh đã xóa trên Cloud."));
  });
  return idsToDelete.length;
}

export async function getPhotoCounts(): Promise<Record<string, number>> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const index = store.index("poseKey");
    const counts: Record<string, number> = {};
    const req = index.openKeyCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(counts);
        return;
      }
      const key = String(cursor.key);
      counts[key] = (counts[key] || 0) + 1;
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function hasPendingLocalPhotos(): Promise<boolean> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(false);
        return;
      }
      const record = cursor.value as PhotoRecord;
      if (!record.cloudId) {
        resolve(true);
        return;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

export async function bulkImportPhotos(
  items: Array<{
    poseKey: string;
    dataUrl: string;
    note?: string;
    tags?: string[];
    cuePrompt?: string;
    createdAt?: number;
    cloudId?: string;
    syncId?: string;
    ownerUserId?: string;
    imageVersion?: number;
  }>
): Promise<number> {
  const db = await openDatabase();
  const existingPhotos = await getAllPhotos();
  const existingCloudIds = new Set(
    existingPhotos.map((p) => p.cloudId).filter((id): id is string => Boolean(id)),
  );
  const existingSyncIds = new Set(
    existingPhotos.map((p) => p.syncId).filter((id): id is string => Boolean(id)),
  );
  let importedCount = 0;

  for (const item of items) {
    try {
      if (item.cloudId && existingCloudIds.has(item.cloudId)) continue;
      if (item.syncId && existingSyncIds.has(item.syncId)) continue;

      // Convert dataUrl to Blob, compress & create thumbnail BEFORE opening the IDB transaction.
      const res = await fetch(item.dataUrl);
      const rawBlob = await res.blob();
      const blob = await compressPhotoBlob(rawBlob);
      const thumbBlob = await createThumbnailBlob(blob);
      const normalizedTags = normalizePoseTags(item.tags);
      const normalizedCuePrompt = normalizeCuePrompt(item.cuePrompt);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.add({
          poseKey: item.poseKey,
          blob,
          thumbBlob,
          note: item.note || "",
          ...(normalizedTags.length ? { tags: normalizedTags } : {}),
          ...(normalizedCuePrompt ? { cuePrompt: normalizedCuePrompt } : {}),
          createdAt: item.createdAt || Date.now(),
          ...(item.cloudId ? { cloudId: item.cloudId } : {}),
          ...(item.syncId ? { syncId: item.syncId } : {}),
          ...(item.ownerUserId ? { ownerUserId: item.ownerUserId } : {}),
          ...(item.imageVersion !== undefined ? { imageVersion: item.imageVersion } : {}),
        });
        req.onsuccess = () => {
          if (item.cloudId) existingCloudIds.add(item.cloudId);
          if (item.syncId) existingSyncIds.add(item.syncId);
          importedCount++;
        };
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
      });
    } catch (e) {
      console.error("Failed to import photo item", e);
    }
  }

  return importedCount;
}

export async function clearAllPhotos(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}
