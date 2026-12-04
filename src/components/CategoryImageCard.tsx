import React from "react";
import type { CategoryItem } from "../types";
import { Image as ImageIcon } from "lucide-react";
import { OfflineImage } from "./OfflineImage";
import { AdminItemActionsMenu } from "./AdminItemActionsMenu";

interface CategoryImageCardProps {
  category: CategoryItem;
  coverImage?: string;
  galleryImageCount?: number;
  offlineReadyCount?: number;
  isActive: boolean;
  onSelect: () => void;
  isAdmin?: boolean;
  onDelete?: () => void;
  onRename?: () => void;
  onChangeCover?: () => void;
  onShare?: () => void;
  onDownload?: () => void;
}

/** Shared image-backed category selector used by both Kỷ Yếu and Concept. */
export const CategoryImageCard: React.FC<CategoryImageCardProps> = ({
  category,
  coverImage,
  galleryImageCount = 0,
  offlineReadyCount,
  isActive,
  onSelect,
  isAdmin = false,
  onDelete,
  onRename,
  onChangeCover,
  onShare,
  onDownload,
}) => {
  const staticImageCount = category.images?.filter((image) => !image.photoId).length || 0;
  const cloudPhotoCount = category.images?.filter((image) => Boolean(image.photoId)).length || 0;
  const totalCategoryImages = staticImageCount + Math.max(cloudPhotoCount, galleryImageCount);
  const offlineCount = offlineReadyCount ?? galleryImageCount;
  const offlineTarget = Math.max(cloudPhotoCount, offlineCount);
  const isOfflineComplete = offlineTarget > 0 && offlineCount >= offlineTarget;
  const resolvedCoverImage = coverImage || category.coverImage || category.images?.find((img) => img.imageUrl)?.imageUrl || "";
  const placeholderFallback = (
    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-zinc-200 to-zinc-300 dark:from-zinc-800 dark:to-zinc-950">
      <ImageIcon className="h-9 w-9 text-zinc-400/70" />
    </div>
  );
  return (
  <div className="relative">
  <button
    type="button"
    onClick={onSelect}
    aria-pressed={isActive}
    className={`group relative w-full h-36 sm:h-40 rounded-2xl overflow-hidden text-left transition-all duration-200 border cursor-pointer active:scale-[0.99] ${
      isActive
        ? "border-2 border-amber-500 ring-2 ring-amber-500/30 shadow-md"
        : "border-zinc-200 dark:border-zinc-800 opacity-95 hover:opacity-100 hover:shadow-md"
    }`}
  >
    {resolvedCoverImage ? (
      <OfflineImage
        src={resolvedCoverImage}
        alt={category.label}
        loading="lazy"
        className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
        wrapperClassName="absolute inset-0"
        fallback={placeholderFallback}
      />
    ) : (
      placeholderFallback
    )}
    <div
      className={`absolute inset-0 transition-colors ${
        isActive
          ? "bg-gradient-to-t from-black/95 via-black/45 to-amber-950/20"
          : "bg-gradient-to-t from-black/90 via-black/45 to-transparent"
      }`}
    />

    <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
      {offlineTarget > 0 && (
        <span
          className={`px-2 py-1 rounded-full backdrop-blur-md text-[10px] font-bold border ${
            isOfflineComplete
              ? "bg-emerald-600/80 text-white border-emerald-300/30"
              : "bg-black/60 text-amber-200 border-white/15"
          }`}
          title={isOfflineComplete ? "Đã lưu đủ ảnh offline trên thiết bị" : `Đã lưu offline ${Math.min(offlineCount, offlineTarget)}/${offlineTarget} ảnh`}
        >
          {isOfflineComplete ? "✓ Offline" : `Offline ${Math.min(offlineCount, offlineTarget)}/${offlineTarget}`}
        </span>
      )}
      <span className="px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md text-[11px] font-bold text-white border border-white/15">
        {totalCategoryImages} ảnh
      </span>
    </div>
    <div className="absolute bottom-3 left-3 right-3 text-white">
      <div className={`text-sm sm:text-base font-extrabold leading-tight ${isActive ? "text-amber-300" : "text-white"}`}>
        {category.label}
      </div>
      <div className="text-[11px] sm:text-xs text-zinc-200 line-clamp-2 mt-1 opacity-95">
        {category.description || `${category.images?.filter((image) => !image.photoId).length || 0} ảnh để bạn tham khảo`}
      </div>
    </div>
  </button>
  {isAdmin && onDelete && onRename && onChangeCover && onShare && onDownload && (
    <AdminItemActionsMenu label={category.label} onDelete={onDelete} onRename={onRename} onChangeCover={onChangeCover} onShare={onShare} onDownload={onDownload} />
  )}
  </div>
  );
};
