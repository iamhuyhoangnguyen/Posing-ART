import React, { useCallback, useState, useEffect, useMemo, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { motion } from "framer-motion";
import {
  X,
  CheckCircle2,
  Plus,
  Trash2,
  Sparkles,
  Maximize2,
  Star,
  ExternalLink,
  Copy,
  Check,
  ShieldAlert,
  Clipboard,
  MoreVertical,
  Download,
  Share2,
  CheckSquare,
  Square,
} from "lucide-react";
import { PoseItem, PhotoRecord, UserAccount } from "../types";
import { getPhotosForPose, addPhoto, addPhotos, deletePhoto, updateLocalPhotoMetadata, MAX_PHOTOS_PER_TOPIC, PhotoLimitError } from "../utils/db";
import { runAutoTagQueue } from "../services/autoTagService";
import { pickImageFiles, saveImageToDevice, shareImageToDevice } from "../services/platformService";
import {
  getPinterestSearchUrl,
  getRednoteSearchUrl,
  getInspirationSearchQuery,
} from "../utils/inspirationLinks";
import { InspirationSearchLink } from "./InspirationSearchLink";
import { getCurrentUser, isCurrentUserAdmin } from "../utils/userAuth";
import { serverUrl } from "../services/apiUrl";

interface PoseModalProps {
  pose: PoseItem | null;
  categoryName: string;
  isCategoryGallery?: boolean;
  isAdminVerified?: boolean;
  reservedImageCount?: number;
  poseKey: string;
  onClose: () => void;
  onOpenAdvisor: (pose: PoseItem, category: string, initialPhoto?: string) => void;
  onPhotosUpdated: () => void;
  onSetAsCover?: (photoUrl: string) => void;
}

export const PoseModal: React.FC<PoseModalProps> = ({
  pose,
  categoryName,
  isCategoryGallery = false,
  isAdminVerified = false,
  reservedImageCount = 0,
  poseKey,
  onClose,
  onOpenAdvisor,
  onPhotosUpdated,
  onSetAsCover,
}) => {
  const supportsFileDrop = Capacitor.getPlatform() === "web";
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [lightboxPhotoIndex, setLightboxPhotoIndex] = useState<number | null>(null);
  const lightboxTouchStartX = useRef<number | null>(null);
  const [copiedQuery, setCopiedQuery] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(getCurrentUser());
  const [pasteToast, setPasteToast] = useState<string | null>(null);
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<number>>(() => new Set());
  const [openPhotoMenuId, setOpenPhotoMenuId] = useState<number | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [autoTagProgress, setAutoTagProgress] = useState<{ done: number; total: number } | null>(null);
  const isMountedRef = useRef(true);
  const timeoutsRef = useRef<Set<number>>(new Set());
  const fileDragDepth = useRef(0);

  const scheduleTimeout = useCallback((fn: () => void, delayMs: number) => {
    const id = window.setTimeout(() => {
      timeoutsRef.current.delete(id);
      if (isMountedRef.current) {
        fn();
      }
    }, delayMs);
    timeoutsRef.current.add(id);
    return id;
  }, []);
  const photosWithUrls = useMemo(
    () => photos.map((photo) => ({ photo, url: URL.createObjectURL(photo.thumbBlob || photo.blob) })),
    [photos],
  );

  useEffect(() => () => photosWithUrls.forEach(({ url }) => URL.revokeObjectURL(url)), [photosWithUrls]);

  const [lightboxFullUrl, setLightboxFullUrl] = useState<string | null>(null);
  useEffect(() => {
    if (lightboxPhotoIndex === null) {
      setLightboxFullUrl(null);
      return;
    }
    const target = photos[lightboxPhotoIndex];
    if (!target?.blob) {
      setLightboxFullUrl(null);
      return;
    }
    const fullUrl = URL.createObjectURL(target.blob);
    setLightboxFullUrl(fullUrl);
    return () => {
      URL.revokeObjectURL(fullUrl);
    };
  }, [lightboxPhotoIndex, photos]);

  useEffect(() => {
    setCurrentUser(getCurrentUser());
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      timeoutsRef.current.forEach((id) => window.clearTimeout(id));
      timeoutsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (lightboxPhotoIndex === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight" && photosWithUrls.length > 1) setLightboxPhotoIndex((index) => index === null ? null : (index + 1) % photosWithUrls.length);
      if (event.key === "ArrowLeft" && photosWithUrls.length > 1) setLightboxPhotoIndex((index) => index === null ? null : (index - 1 + photosWithUrls.length) % photosWithUrls.length);
      if (event.key === "Escape") setLightboxPhotoIndex(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lightboxPhotoIndex, photosWithUrls.length]);

  const loadPhotos = useCallback(async () => {
    try {
      if (isMountedRef.current) setLoading(true);
      const items = await getPhotosForPose(poseKey);
      if (isMountedRef.current) setPhotos(items);
    } catch (err) {
      console.error("Error loading photos:", err);
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  }, [poseKey]);

  useEffect(() => {
    if (poseKey) {
      void loadPhotos();
    }
  }, [poseKey, loadPhotos]);

  const handleAddSinglePhotoRef = useRef<(file: File | Blob) => Promise<void>>(async () => {});

  // High-Quality Copy-Paste Image Handler (Ctrl+V)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            try {
              await handleAddSinglePhotoRef.current(file);
              if (isMountedRef.current) {
                setPasteToast("✓ Đã dán ảnh chất lượng cao thành công!");
              }
            } catch (error) {
              if (isMountedRef.current) {
                setPasteToast(error instanceof PhotoLimitError
                  ? `Chủ đề đã đạt giới hạn ${MAX_PHOTOS_PER_TOPIC} ảnh. Hãy xóa bớt ảnh trước khi thêm.`
                  : "Không thể lưu ảnh. Hãy kiểm tra dung lượng thiết bị rồi thử lại.");
              }
            }
            if (isMountedRef.current) {
              scheduleTimeout(() => setPasteToast(null), 3500);
            }
          }
        }
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [poseKey, currentUser, categoryName, isCategoryGallery, reservedImageCount, scheduleTimeout]);

  const triggerBackgroundAutoTag = (addedIds: number[], targetPoseKey: string, targetCategoryName: string) => {
    if (!addedIds.length || (typeof navigator !== "undefined" && !navigator.onLine)) return;

    const controller = new AbortController();
    const handleOffline = () => controller.abort();
    window.addEventListener("offline", handleOffline);

    void (async () => {
      try {
        const latestPhotos = await getPhotosForPose(targetPoseKey);
        const addedSet = new Set(addedIds);
        const targets = latestPhotos.filter(
          (photo) => addedSet.has(photo.id) && (!photo.tags || photo.tags.length === 0),
        );
        if (!targets.length || controller.signal.aborted) return;

        if (isMountedRef.current) {
          setAutoTagProgress({ done: 0, total: targets.length });
        }
        window.dispatchEvent(
          new CustomEvent("posing_background_autotag_status", {
            detail: { poseKey: targetPoseKey, active: true, done: 0, total: targets.length },
          }),
        );

        await runAutoTagQueue(targets, {
          categoryLabel: targetCategoryName,
          signal: controller.signal,
          getSource: (photo) => photo.thumbBlob || photo.blob,
          onTagged: async (photo, result) => {
            const nextCuePrompt = photo.cuePrompt || result.cuePrompt;
            const updated = await updateLocalPhotoMetadata(photo.id, {
              tags: result.tags,
              cuePrompt: nextCuePrompt,
            });
            if (updated && isMountedRef.current) {
              setPhotos((prev) =>
                prev.map((item) =>
                  item.id === updated.id
                    ? { ...item, tags: updated.tags, cuePrompt: updated.cuePrompt }
                    : item,
                ),
              );
            }
            const targetCloudId = updated?.cloudId || photo.cloudId;
            if (targetCloudId) {
              import("../utils/cloudSync")
                .then(({ updateCloudPhotoMetadata }) =>
                  updateCloudPhotoMetadata(targetCloudId, {
                    tags: updated?.tags ?? result.tags,
                    cuePrompt: updated?.cuePrompt ?? nextCuePrompt,
                  }),
                )
                .catch(() => {});
            }
            window.dispatchEvent(
              new CustomEvent("posing_photo_metadata_updated", {
                detail: { poseKey: targetPoseKey },
              }),
            );
          },
          onProgress: (progress) => {
            if (progress.rateLimited || controller.signal.aborted) {
              if (isMountedRef.current) setAutoTagProgress(null);
              window.dispatchEvent(
                new CustomEvent("posing_background_autotag_status", {
                  detail: { poseKey: targetPoseKey, active: false, done: progress.done, total: progress.total },
                }),
              );
              return;
            }
            if (isMountedRef.current) {
              setAutoTagProgress({ done: progress.done, total: progress.total });
            }
            window.dispatchEvent(
              new CustomEvent("posing_background_autotag_status", {
                detail: { poseKey: targetPoseKey, active: true, done: progress.done, total: progress.total },
              }),
            );
          },
        });
      } catch {
        // Silent background fail-safe so offline/transient errors never disturb photo upload UX
      } finally {
        window.removeEventListener("offline", handleOffline);
        if (isMountedRef.current) {
          setAutoTagProgress(null);
        }
        window.dispatchEvent(
          new CustomEvent("posing_background_autotag_status", {
            detail: { poseKey: targetPoseKey, active: false, done: 0, total: 0 },
          }),
        );
      }
    })();
  };

  const handleAddSinglePhoto = async (file: File | Blob) => {
    const user = getCurrentUser();
    const isAdmin = isCurrentUserAdmin();
    const uploaderRole = isAdmin ? "admin" : "member";
    const uploadedBy = user ? user.name : "Tài khoản con";
    const addedId = await addPhoto(poseKey, file, undefined, undefined, {
      uploadedBy,
      uploaderRole,
      reservedImageCount: isCategoryGallery ? reservedImageCount : 0,
    });

    await loadPhotos();
    onPhotosUpdated();
    triggerBackgroundAutoTag([addedId], poseKey, categoryName);
  };
  handleAddSinglePhotoRef.current = handleAddSinglePhoto;

  const handleUploadFiles = async (files: File[]) => {
    if (!files.length || uploadProgress) return;
    const invalidFiles = files.filter((file) => !file.type.startsWith("image/"));
    if (invalidFiles.length) {
      setPasteToast(`Chỉ nhận file ảnh. File không hợp lệ: ${invalidFiles.map((file) => file.name).join(", ")}`);
      scheduleTimeout(() => setPasteToast(null), 5000);
      return;
    }
    const oversizedFiles = files.filter((file) => file.size > 10 * 1024 * 1024);
    if (oversizedFiles.length) {
      setPasteToast(`Mỗi ảnh tối đa 10 MB. File vượt giới hạn: ${oversizedFiles.map((file) => file.name).join(", ")}`);
      scheduleTimeout(() => setPasteToast(null), 5000);
      return;
    }
    if (photos.length + files.length > MAX_PHOTOS_PER_TOPIC) {
      setPasteToast(`Mỗi chủ đề lưu tối đa ${MAX_PHOTOS_PER_TOPIC} ảnh. Hiện có ${photos.length} ảnh, bạn đang thêm ${files.length}; hãy chọn ít ảnh hơn hoặc xóa bớt ảnh.`);
      scheduleTimeout(() => setPasteToast(null), 5000);
      return;
    }
    const user = getCurrentUser();
    const isAdmin = isCurrentUserAdmin();
    setUploadProgress({ done: 0, total: files.length });
    try {
      const addedIds = await addPhotos(poseKey, files, undefined, undefined, {
        uploadedBy: user?.name || "Tài khoản con",
        uploaderRole: isAdmin ? "admin" : "member",
        reservedImageCount: isCategoryGallery ? reservedImageCount : 0,
        onProgress: (done, total) => {
          if (isMountedRef.current) setUploadProgress({ done, total });
        },
      });
      await loadPhotos();
      onPhotosUpdated();
      if (isMountedRef.current) {
        setPasteToast(`✓ Đã thêm ${files.length} ảnh vào chủ đề.`);
        scheduleTimeout(() => setPasteToast(null), 4000);
      }
      triggerBackgroundAutoTag(addedIds, poseKey, categoryName);
    } catch (error) {
      console.error("Bulk photo upload failed:", error);
      if (isMountedRef.current) {
        setPasteToast(error instanceof PhotoLimitError
          ? `Mỗi chủ đề lưu tối đa ${MAX_PHOTOS_PER_TOPIC} ảnh. Chủ đề hiện có ${photos.length} ảnh; hãy chọn ít ảnh hơn hoặc xóa bớt ảnh.`
          : "Không thể lưu ảnh. Hãy thử chọn ít ảnh hơn hoặc kiểm tra dung lượng thiết bị.");
        scheduleTimeout(() => setPasteToast(null), 5000);
      }
    } finally {
      if (isMountedRef.current) setUploadProgress(null);
    }
  };

  const handleChoosePhotos = async () => {
    try {
      await handleUploadFiles(await pickImageFiles("gallery"));
    } catch (error) {
      console.error("Image picker failed:", error);
      if (isMountedRef.current) {
        setPasteToast("Không thể mở thư viện ảnh trên thiết bị.");
        scheduleTimeout(() => setPasteToast(null), 4000);
      }
    }
  };

  const hasDraggedFiles = (event: React.DragEvent<HTMLButtonElement>) =>
    supportsFileDrop && (Array.from(event.dataTransfer.types).includes("Files") ||
      ["text/uri-list", "text/html", "text/plain"].some((type) => Array.from(event.dataTransfer.types).includes(type)));
  const handleFileDragEnter = (event: React.DragEvent<HTMLButtonElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    fileDragDepth.current += 1;
    setIsDraggingFiles(true);
  };
  const handleFileDragOver = (event: React.DragEvent<HTMLButtonElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const handleFileDragLeave = (event: React.DragEvent<HTMLButtonElement>) => {
    if (!supportsFileDrop) return;
    event.preventDefault();
    fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
    if (!fileDragDepth.current) setIsDraggingFiles(false);
  };
  const handleFileDrop = (event: React.DragEvent<HTMLButtonElement>) => {
    if (!supportsFileDrop || !hasDraggedFiles(event)) return;
    event.preventDefault();
    fileDragDepth.current = 0;
    setIsDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("image/"));
    if (files.length) {
      void handleUploadFiles(files);
      return;
    }

    const transfer = event.dataTransfer;
    const uriList = transfer.getData("text/uri-list").split(/\r?\n/).map((line) => line.trim()).find((line) => line && !line.startsWith("#"));
    const html = transfer.getData("text/html");
    const htmlUrl = html.match(/<(?:img|source)[^>]+src\s*=\s*["']([^"']+)["']/i)?.[1]
      || html.match(/<a[^>]+href\s*=\s*["']([^"']+)["']/i)?.[1];
    const plain = transfer.getData("text/plain").trim();
    const droppedUrl = (uriList || htmlUrl || plain.match(/https?:\/\/[^\s<>"']+/i)?.[0] || "").replace(/&amp;/gi, "&");
    if (!droppedUrl) {
      setPasteToast("Không tìm thấy ảnh hoặc liên kết ảnh trong nội dung đã thả.");
      scheduleTimeout(() => setPasteToast(null), 4500);
      return;
    }
    void (async () => {
      setPasteToast("Đang tải ảnh từ liên kết…");
      try {
        const response = await fetch(serverUrl("/api/inspiration/fetch-dropped-image"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: droppedUrl }),
        });
        const result = await response.json().catch(() => ({})) as { dataUrl?: string; error?: string };
        if (!response.ok || !result.dataUrl) throw new Error(result.error || `Máy chủ tải ảnh thất bại (${response.status}).`);
        const imageResponse = await fetch(result.dataUrl);
        const blob = await imageResponse.blob();
        const extension = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
        await handleUploadFiles([new File([blob], `dragged-image.${extension}`, { type: blob.type })]);
      } catch (error) {
        if (isMountedRef.current) {
          setPasteToast(error instanceof Error ? `Không thể thêm ảnh từ liên kết: ${error.message}` : "Không thể thêm ảnh từ liên kết đã thả.");
          scheduleTimeout(() => setPasteToast(null), 5500);
        }
      }
    })();
  };

  const photoFileName = (photo: PhotoRecord) => {
    const originalName = photo.blob instanceof File ? photo.blob.name : "";
    const extension = originalName.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".jpg";
    return `posing-${photo.id}${extension}`;
  };

  const downloadPhoto = async (photo: PhotoRecord) => {
    const saved = await saveImageToDevice(photo.blob, photoFileName(photo));
    setOpenPhotoMenuId(null);
    if (!saved) setPasteToast("Không thể tải ảnh xuống thiết bị.");
  };

  const sharePhoto = async (photo: PhotoRecord) => {
    await shareImageToDevice(photo.blob, photoFileName(photo));
    setOpenPhotoMenuId(null);
  };

  const downloadSelectedPhotos = async () => {
    const selected = photos.filter((photo) => selectedPhotoIds.has(photo.id));
    if (!selected.length) return;
    for (const photo of selected) {
      await saveImageToDevice(photo.blob, photoFileName(photo));
    }
    if (isMountedRef.current) {
      setPasteToast(`Đã gửi ${selected.length} ảnh tới thư mục tải xuống.`);
      scheduleTimeout(() => setPasteToast(null), 3500);
    }
  };

  const toggleSelectedPhoto = (photoId: number) => {
    setSelectedPhotoIds((current) => {
      const next = new Set(current);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  };

  const handlePasteButtonClick = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        const clipboardItems = await navigator.clipboard.read();
        for (const item of clipboardItems) {
          const imageType = item.types.find((t) => t.startsWith("image/"));
          if (imageType) {
            const blob = await item.getType(imageType);
            await handleAddSinglePhoto(blob);
            if (isMountedRef.current) {
              setPasteToast("✓ Đã dán ảnh chất lượng cao từ Clipboard thành công!");
              scheduleTimeout(() => setPasteToast(null), 3500);
            }
            return;
          }
        }
      }
      if (isMountedRef.current) {
        setPasteToast("💡 Nhấn Ctrl + V trên bàn phím (hoặc giữ chạm Dán) để dán ảnh trực tiếp!");
        scheduleTimeout(() => setPasteToast(null), 4000);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setPasteToast(error instanceof PhotoLimitError
          ? `Chủ đề đã đạt giới hạn ${MAX_PHOTOS_PER_TOPIC} ảnh. Hãy xóa bớt ảnh trước khi thêm.`
          : "💡 Nhấn phím Ctrl + V trên bàn phím để dán ảnh trực tiếp!");
        scheduleTimeout(() => setPasteToast(null), 4000);
      }
    }
  };

  const executeDeletePhoto = async (photo: PhotoRecord) => {
    if (window.confirm("Bạn có chắc muốn xóa ảnh tham khảo này khỏi máy và Cloud Drive?")) {
      try {
        await deletePhoto(photo.id, photo.cloudId);
        await loadPhotos();
        onPhotosUpdated();
      } catch (error) {
        if (isMountedRef.current) {
          setPermissionNotice(error instanceof Error ? error.message : "Không thể xóa ảnh. Hãy thử lại.");
          scheduleTimeout(() => setPermissionNotice(null), 4500);
        }
      }
    }
  };

  const handleDeletePhotoClick = (photo: PhotoRecord, e: React.MouseEvent) => {
    e.stopPropagation();

    // Check RBAC: Sub-accounts CANNOT delete photos!
    const isAdmin = isAdminVerified;
    if (!isAdmin) {
      setPermissionNotice(
        "Bị từ chối: Tài khoản thành viên không có quyền xóa ảnh trên hệ thống chung."
      );
      scheduleTimeout(() => setPermissionNotice(null), 4500);
      return;
    }

    executeDeletePhoto(photo);
  };

  if (!pose) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-zinc-900 w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 animate-slideUp">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="truncate text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">{categoryName}</p>
            <h2 className="truncate text-base font-extrabold text-zinc-900 dark:text-zinc-100">{pose.title}</h2>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="shrink-0 rounded-full p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4">
          {/* Pinterest & Rednote External Exploration Section */}
          {!isCategoryGallery && <div className="bg-gradient-to-r from-red-50/70 via-rose-50/50 to-amber-50/60 dark:from-zinc-800/80 dark:to-zinc-800/50 border border-red-200/70 dark:border-zinc-700/60 rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-rose-500" />
                Tìm thêm dáng tương tự ngoài ảnh đã tải
              </span>
              <button
                type="button"
                onClick={() => {
                  const q = getInspirationSearchQuery(categoryName, categoryName, pose.title);
                  navigator.clipboard.writeText(`${q.pinterestQuery} | ${q.rednoteQuery}`);
                  setCopiedQuery(true);
                  scheduleTimeout(() => setCopiedQuery(false), 2000);
                }}
                className="text-[10px] font-bold text-rose-700 dark:text-rose-400 bg-rose-100 dark:bg-rose-950/60 px-2 py-0.5 rounded-md flex items-center gap-1 hover:bg-rose-200"
              >
                {copiedQuery ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedQuery ? "Đã chép từ khóa" : "Chép từ khóa"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <InspirationSearchLink
                provider="pinterest"
                href={getPinterestSearchUrl(categoryName, categoryName, pose.title)}
                className="py-2 px-3 rounded-xl bg-[#E60023] hover:bg-[#ad081b] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all text-center"
              >
                <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24">
                  <path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738.098.119.112.224.083.345-.09.375-.291 1.199-.334 1.357-.053.224-.174.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.546.535 6.627 0 12-5.373 12-12 0-6.628-5.373-12-12-12z" />
                </svg>
                <span>Pinterest</span>
                <ExternalLink className="w-3 h-3 opacity-80" />
              </InspirationSearchLink>

              <InspirationSearchLink
                provider="rednote"
                href={getRednoteSearchUrl(categoryName, categoryName, pose.title)}
                title={`Tìm kiếm tiếng Trung: ${getInspirationSearchQuery(categoryName, categoryName, pose.title).rednoteQuery}`}
                className="py-2 px-3 rounded-xl bg-[#FF2442] hover:bg-[#d91934] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all text-center"
              >
                <span className="text-[10px] font-black bg-white/20 px-1 rounded-sm">RED</span>
                <span>Rednote (Tiếng Trung)</span>
                <ExternalLink className="w-3 h-3 opacity-80" />
              </InspirationSearchLink>
            </div>

            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-2 bg-zinc-50 dark:bg-zinc-800/60 p-2 rounded-xl border border-zinc-200/60 dark:border-zinc-700/60 flex items-center justify-between">
              <span className="truncate">
                🇨🇳 Tự động quy đổi tiếng Trung: <strong className="text-zinc-800 dark:text-zinc-200 font-semibold">{getInspirationSearchQuery(categoryName, categoryName, pose.title).rednoteQuery}</strong>
              </span>
            </div>
          </div>}

          {/* Photo Gallery Section */}
          <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-3">
            {/* Feedback Toasts */}
            {pasteToast && (
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
                <span>{pasteToast}</span>
              </div>
            )}
            {permissionNotice && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <ShieldAlert className="w-4 h-4 flex-shrink-0 text-rose-600" />
                <span>{permissionNotice}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider flex items-center gap-1.5">
                {isCategoryGallery ? `Ảnh trong danh mục (${photos.length})` : `Ảnh tham khảo (${photos.length})`}
              </span>

              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {photos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = !selectionMode;
                      setSelectionMode(nextMode);
                      setSelectedPhotoIds(new Set());
                    }}
                    className="text-xs font-bold text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {selectionMode ? "Bỏ chọn" : "Chọn nhiều"}
                  </button>
                )}
                {/* High-Quality Paste button */}
                <button
                  type="button"
                  onClick={handlePasteButtonClick}
                  title="Dán ảnh từ bộ nhớ tạm (hoặc bấm phím Ctrl + V)"
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 px-2.5 py-1.5 rounded-xl border border-blue-200 dark:border-blue-900/50 flex items-center gap-1 active:scale-95 transition-all shadow-2xs"
                >
                  <Clipboard className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Dán ảnh</span> (Ctrl+V)
                </button>

                <button
                  type="button"
                  disabled={Boolean(uploadProgress)}
                  onClick={handleChoosePhotos}
                  className="cursor-pointer text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 disabled:opacity-60 px-3 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/50 flex items-center gap-1 active:scale-95 transition-all shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {uploadProgress ? `Đang tải ${uploadProgress.done}/${uploadProgress.total}...` : "Thêm ảnh"}
                </button>
              </div>
            </div>

            {uploadProgress && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                <div className="flex items-center justify-between gap-2">
                  <span>Đang nén và lưu ảnh vào danh mục…</span>
                  <span className="font-bold">{uploadProgress.done}/{uploadProgress.total}</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-amber-200/80 dark:bg-amber-900/60">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all duration-200"
                    style={{ width: `${Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {autoTagProgress && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50/90 px-3 py-2 text-xs font-semibold text-violet-800 dark:border-violet-800/60 dark:bg-violet-950/50 dark:text-violet-200"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-600 dark:text-violet-400" />
                <span className="truncate">
                  AI đang tự gắn tag ảnh mới ({Math.min(autoTagProgress.done + 1, autoTagProgress.total)}/{autoTagProgress.total})...
                </span>
              </div>
            )}

            {selectionMode && photos.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-zinc-50 dark:bg-zinc-800/70 p-2">
                <button
                  type="button"
                  onClick={() => setSelectedPhotoIds(
                    selectedPhotoIds.size === photos.length
                      ? new Set()
                      : new Set(photos.map((photo) => photo.id)),
                  )}
                  className="text-xs font-semibold text-zinc-700 dark:text-zinc-200 px-2 py-1"
                >
                  {selectedPhotoIds.size === photos.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                </button>
                <span className="text-xs text-zinc-500">Đã chọn {selectedPhotoIds.size}</span>
                <button
                  type="button"
                  onClick={downloadSelectedPhotos}
                  disabled={!selectedPhotoIds.size}
                  className="ml-auto text-xs font-bold text-white bg-amber-500 disabled:opacity-40 px-3 py-1.5 rounded-lg flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Tải ảnh đã chọn
                </button>
              </div>
            )}

            {/* Grid of photos */}
            <div className="grid grid-cols-3 gap-2.5">
              {/* Add card with Paste hint */}
              <button
                type="button"
                disabled={Boolean(uploadProgress)}
                onClick={handleChoosePhotos}
                onDragEnter={supportsFileDrop ? handleFileDragEnter : undefined}
                onDragOver={supportsFileDrop ? handleFileDragOver : undefined}
                onDragLeave={supportsFileDrop ? handleFileDragLeave : undefined}
                onDrop={supportsFileDrop ? handleFileDrop : undefined}
                className={`aspect-square rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-60 transition-colors active:scale-95 text-center p-1 ${isDraggingFiles ? "border-amber-500 bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-300 scale-[1.02]" : "border-zinc-200 dark:border-zinc-800 hover:border-amber-400 dark:hover:border-amber-600 bg-zinc-50 dark:bg-zinc-900/50 text-zinc-400 hover:text-amber-500"}`}
              >
                <Plus className="w-5 h-5" />
                <span className="text-[10px] font-bold">
                  {uploadProgress
                    ? `Đang tải ${uploadProgress.done}/${uploadProgress.total}`
                    : isDraggingFiles
                    ? "Thả ảnh vào đây"
                    : "Thêm ảnh"}
                </span>
                <span className="text-[9px] text-zinc-400">
                  {uploadProgress
                    ? "Vui lòng chờ..."
                    : isDraggingFiles
                    ? "Nhận nhiều ảnh cùng lúc"
                    : supportsFileDrop
                    ? "Chọn hoặc kéo thả nhiều ảnh"
                    : "Chọn nhiều ảnh"}
                </span>
              </button>

              {photosWithUrls.map(({ photo: p, url: imgUrl }, photoIndex) => {
                const isSelected = selectedPhotoIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => selectionMode ? toggleSelectedPhoto(p.id) : setLightboxPhotoIndex(photoIndex)}
                    className={`group relative aspect-square rounded-2xl bg-zinc-100 dark:bg-zinc-800 cursor-pointer shadow-sm border border-zinc-200/50 dark:border-zinc-700/50 ${openPhotoMenuId === p.id ? "z-30" : "z-0"}`}
                  >
                    <img
                      src={imgUrl}
                      alt={isCategoryGallery ? "Ảnh trong danh mục" : "Ảnh tham khảo"}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full rounded-2xl object-cover transition-transform group-hover:scale-105"
                    />
                    {p.cloudId && (
                      <a
                        href={`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(serverUrl(`/api/cloud/photo/${encodeURIComponent(p.cloudId)}/image`))}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        title="Tìm ảnh tương tự trên toàn web bằng Google Lens; không tìm riêng trên Pinterest/RedNote"
                        aria-label="Tìm ảnh tương tự trên toàn web"
                        className="absolute bottom-2 left-2 z-10 rounded-full bg-black/70 px-2 py-1 text-[9px] font-bold text-white shadow backdrop-blur"
                      >Tìm ảnh tương tự</a>
                    )}

                    {selectionMode && (
                      <div className="absolute top-1.5 left-1.5 rounded-md bg-black/60 p-1 text-white">
                        {isSelected ? <CheckSquare className="w-4 h-4 text-amber-300" /> : <Square className="w-4 h-4" />}
                      </div>
                    )}

                    {/* Photo actions menu */}
                    <div className="absolute top-1.5 right-1.5 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {/* Set as cover button */}
                    {onSetAsCover && !isCategoryGallery && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetAsCover(imgUrl);
                          }}
                          title="Đặt ảnh này làm ảnh đại diện"
                          className="p-1 rounded-full bg-black/60 text-white hover:bg-amber-500 transition-colors"
                        >
                          <Star className="w-3 h-3" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setOpenPhotoMenuId(openPhotoMenuId === p.id ? null : p.id)}
                        aria-label="Tùy chọn ảnh"
                        className="p-1 rounded-full bg-black/70 text-white hover:bg-black transition-colors"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {openPhotoMenuId === p.id && (
                        <div className="absolute right-0 top-8 z-50 min-w-36 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 shadow-xl">
                          <button type="button" onClick={() => void downloadPhoto(p)} className="w-full rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2">
                            <Download className="w-3.5 h-3.5" /> Tải ảnh xuống
                          </button>
                          <button type="button" onClick={() => void sharePhoto(p)} className="w-full rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2">
                            <Share2 className="w-3.5 h-3.5" /> Chia sẻ ảnh
                          </button>
                          {isAdminVerified && <button type="button" onClick={(e) => handleDeletePhotoClick(p, e)} title="Xóa ảnh (Quản trị viên)" className="w-full rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2">
                            <Trash2 className="w-3.5 h-3.5" /> Xóa ảnh
                          </button>}
                        </div>
                      )}
                    </div>

                    {/* Quick view icon */}
                    <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                      <Maximize2 className="w-4 h-4 text-white" />
                    </div>
                  </div>
                );
              })}
            </div>

            {photos.length === 0 && !loading && (
              <p className="text-center text-xs text-zinc-400 dark:text-zinc-500 py-3 italic">
                Chưa có ảnh tham khảo. Hãy tải ảnh từ máy, chụp ảnh hoặc dán trực tiếp (Ctrl + V) chất lượng cao!
              </p>
            )}
          </div>

          {!isCategoryGallery && <section className="rounded-2xl border border-violet-200 bg-violet-50/70 p-3.5 dark:border-violet-900/60 dark:bg-violet-950/30">
            <div className="mb-2 flex items-center gap-2 text-sm font-bold text-violet-800 dark:text-violet-200">
              <Sparkles className="h-4 w-4" /> Trợ lý AI
            </div>
            <div>
              <button type="button" onClick={() => { onClose(); onOpenAdvisor(pose, categoryName); }} className="rounded-xl bg-white px-2 py-2.5 text-xs font-semibold text-violet-700 shadow-sm dark:bg-zinc-900 dark:text-violet-300">
                Phân tích dáng
              </button>
            </div>
          </section>}
        </div>
      </div>

      {/* Lightbox Modal */}
      {lightboxPhotoIndex !== null && photosWithUrls[lightboxPhotoIndex] && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-4 animate-fadeIn"
          onClick={() => setLightboxPhotoIndex(null)}
          onTouchStart={(event) => { lightboxTouchStartX.current = event.changedTouches[0]?.clientX ?? null; }}
          onTouchEnd={(event) => {
            const startX = lightboxTouchStartX.current;
            lightboxTouchStartX.current = null;
            const endX = event.changedTouches[0]?.clientX;
            if (startX === null || endX === undefined || Math.abs(endX - startX) < 45 || photosWithUrls.length < 2) return;
            setLightboxPhotoIndex((index) => index === null ? null : endX < startX
              ? (index + 1) % photosWithUrls.length
              : (index - 1 + photosWithUrls.length) % photosWithUrls.length);
          }}
        >
          <button
            onClick={(event) => { event.stopPropagation(); setLightboxPhotoIndex(null); }}
            className="absolute top-4 right-4 p-3 rounded-full bg-zinc-800/80 text-white hover:bg-zinc-700"
          >
            <X className="w-6 h-6" />
          </button>

          {photosWithUrls.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Ảnh trước"
                onClick={(event) => { event.stopPropagation(); setLightboxPhotoIndex((lightboxPhotoIndex - 1 + photosWithUrls.length) % photosWithUrls.length); }}
                className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 rounded-full bg-zinc-800/80 px-4 py-3 text-white hover:bg-zinc-700"
              >‹</button>
              <button
                type="button"
                aria-label="Ảnh tiếp theo"
                onClick={(event) => { event.stopPropagation(); setLightboxPhotoIndex((lightboxPhotoIndex + 1) % photosWithUrls.length); }}
                className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 rounded-full bg-zinc-800/80 px-4 py-3 text-white hover:bg-zinc-700"
              >›</button>
              <span className="absolute top-5 left-1/2 -translate-x-1/2 rounded-full bg-zinc-800/80 px-3 py-1 text-xs font-semibold text-white">
                {lightboxPhotoIndex + 1} / {photosWithUrls.length}
              </span>
            </>
          )}

          <motion.img
            key={lightboxPhotoIndex}
            src={lightboxFullUrl || photosWithUrls[lightboxPhotoIndex].url}
            alt="Phóng to"
            className="max-w-full max-h-[78vh] object-contain rounded-xl shadow-2xl"
            initial={{ opacity: 0, scale: 0.985, x: 10 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
          />
          {photosWithUrls.length > 1 && (
            <div className="mt-3 flex items-center justify-center gap-1.5" onClick={(event) => event.stopPropagation()} aria-label={`Ảnh ${lightboxPhotoIndex + 1} trên ${photosWithUrls.length}`}>
              {photosWithUrls.map((entry, index) => (
                <button
                  key={entry.photo.id}
                  type="button"
                  onClick={() => setLightboxPhotoIndex(index)}
                  aria-label={`Mở ảnh ${index + 1}`}
                  aria-current={index === lightboxPhotoIndex ? "true" : undefined}
                  className={`h-2 rounded-full transition-all ${index === lightboxPhotoIndex ? "w-5 bg-white" : "w-2 bg-white/40 hover:bg-white/70"}`}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
