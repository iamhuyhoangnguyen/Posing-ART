import React from "react";
import { Bookmark, Camera, CheckCircle2, ScanSearch } from "lucide-react";
import { OfflineImage } from "./OfflineImage";
import { googleLensSearchUrl } from "../utils/googleLens";

interface GalleryImageCardProps {
  imageUrl?: string;
  label: string;
  onOpen: () => void;
  similarImageUrl?: string;
  isInShotlist?: boolean;
  isCaptured?: boolean;
  onToggleShotlist?: () => void;
  onToggleCaptured?: () => void;
}

export const GalleryImageCard: React.FC<GalleryImageCardProps> = ({
  imageUrl,
  label,
  onOpen,
  similarImageUrl,
  isInShotlist = false,
  isCaptured = false,
  onToggleShotlist,
  onToggleCaptured,
}) => (
  <div
    className={`group relative aspect-square overflow-hidden rounded-2xl border bg-zinc-100 shadow-sm dark:bg-zinc-900 ${
      isCaptured
        ? "border-emerald-400/80 dark:border-emerald-600/80"
        : isInShotlist
        ? "border-amber-400/80 dark:border-amber-500/80"
        : "border-zinc-200 dark:border-zinc-800"
    }`}
  >
    <button
      type="button"
      onClick={onOpen}
      className="absolute inset-0 h-full w-full"
      aria-label={`Mở ảnh trong bộ sưu tập ${label}`}
    >
      {imageUrl ? (
        <OfflineImage
          src={imageUrl}
          alt=""
          wrapperClassName="h-full w-full"
          className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${
            isCaptured ? "opacity-80" : ""
          }`}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <div className="flex h-full items-center justify-center">
          <Camera className="h-7 w-7 text-zinc-400" />
        </div>
      )}
    </button>

    {/* Top-left captured badge */}
    {isCaptured && (
      <span className="pointer-events-none absolute top-2 left-2 z-10 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white shadow backdrop-blur">
        ✓ Đã chụp
      </span>
    )}

    {/* Top-right 1-tap Shotlist & Captured buttons */}
    {(onToggleShotlist || onToggleCaptured) && (
      <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
        {onToggleShotlist && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggleShotlist();
            }}
            aria-pressed={isInShotlist}
            aria-label={isInShotlist ? "Bỏ khỏi Shotlist" : "Ghim vào Shotlist"}
            title={isInShotlist ? "Bỏ khỏi Shotlist" : "Ghim vào Shotlist"}
            className={`flex h-7 w-7 items-center justify-center rounded-full border shadow backdrop-blur transition-colors ${
              isInShotlist
                ? "border-amber-300 bg-amber-500 text-zinc-950"
                : "border-white/30 bg-black/55 text-white hover:bg-black/75"
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        )}
        {onToggleCaptured && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToggleCaptured();
            }}
            aria-pressed={isCaptured}
            aria-label={isCaptured ? "Bỏ đánh dấu đã chụp" : "Đánh dấu đã chụp"}
            title={isCaptured ? "Bỏ đánh dấu đã chụp" : "Đánh dấu đã chụp"}
            className={`flex h-7 w-7 items-center justify-center rounded-full border shadow backdrop-blur transition-colors ${
              isCaptured
                ? "border-emerald-300 bg-emerald-500 text-zinc-950"
                : "border-white/30 bg-black/55 text-white hover:bg-black/75"
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    )}

    {similarImageUrl && (
      <a
        href={googleLensSearchUrl(similarImageUrl)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
        title="Tìm ảnh tương tự trên toàn web bằng Google Lens (không tìm riêng trên Pinterest/RedNote)"
        aria-label="Tìm ảnh tương tự trên toàn web bằng Google Lens"
        className="absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-full border border-white/50 bg-black/65 px-2 py-1.5 text-[10px] font-bold text-white shadow backdrop-blur"
      >
        <ScanSearch className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Tìm ảnh tương tự</span>
      </a>
    )}
  </div>
);
