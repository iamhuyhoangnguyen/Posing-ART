import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Dices,
  Image,
  Loader2,
  Maximize,
  Save,
  ScanSearch,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { AIAnalysisResponse, PhotoRecord } from "../types";
import { googleLensSearchUrl } from "../utils/googleLens";
import {
  MAX_CUE_PROMPT_LENGTH,
  normalizeCuePrompt,
  normalizePoseTags,
  POSE_TAG_GROUPS,
} from "../utils/poseTags";
import { blobToDataUrl } from "../utils/cloudSync";
import { createThumbnailBlob } from "../utils/imageProcessing";
import { serverUrl } from "../services/apiUrl";
import { GhostCameraOverlay } from "./GhostCameraOverlay";

export interface GalleryViewerItem {
  key: string;
  stableKey: string;
  url: string;
  similarImageUrl?: string;
  cloudId?: string;
  localPhoto?: PhotoRecord;
  tags?: string[];
  cuePrompt?: string;
  canDelete: boolean;
}

interface GalleryLightboxProps {
  items: GalleryViewerItem[];
  activeIndex: number;
  slideDirection: number;
  categoryLabel?: string;
  isAdminSessionVerified: boolean;
  isCueCardOpen: boolean;
  onSetCueCardOpen: (open: boolean) => void;
  onMove: (direction: -1 | 1) => void;
  onRandom: () => void;
  onClose: () => void;
  onDeleteCurrent: () => void;
  shotlistKeys: Set<string>;
  capturedKeys: Set<string>;
  onSetAsCover?: (imageUrl: string) => void | Promise<void>;
  onUpdateItemMetadata?: (
    item: GalleryViewerItem,
    patch: { tags: string[]; cuePrompt: string },
  ) => Promise<{ notice?: string; isWarning?: boolean } | void> | { notice?: string; isWarning?: boolean } | void;
}

function touchDistance(t1: React.Touch, t2: React.Touch): number {
  return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
}

export const GalleryLightbox: React.FC<GalleryLightboxProps> = ({
  items,
  activeIndex,
  slideDirection,
  categoryLabel,
  isAdminSessionVerified,
  isCueCardOpen,
  onSetCueCardOpen,
  onMove,
  onRandom,
  onClose,
  onDeleteCurrent,
  shotlistKeys,
  capturedKeys,
  onSetAsCover,
  onUpdateItemMetadata,
}) => {
  const currentItem = items[activeIndex];
  const [showCueControls, setShowCueControls] = useState(true);
  const [isGhostCameraOpen, setIsGhostCameraOpen] = useState(false);
  const [showMetadataDrawer, setShowMetadataDrawer] = useState(false);
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [draftCuePrompt, setDraftCuePrompt] = useState("");
  const [isSavingMetadata, setIsSavingMetadata] = useState(false);
  const [metadataNotice, setMetadataNotice] = useState<{
    text: string;
    tone: "success" | "warning" | "error";
  } | null>(null);
  const [isGeneratingCue, setIsGeneratingCue] = useState(false);
  const [cueAiError, setCueAiError] = useState("");
  const [isSettingCover, setIsSettingCover] = useState(false);
  const [coverSaved, setCoverSaved] = useState(false);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fullUrlMap, setFullUrlMap] = useState<Record<string, string>>({});

  // Touch & gesture refs
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const panStartRef = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const panMovedRef = useRef(false);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<number>(0);
  const gestureMovedRef = useRef(false);

  // Full-resolution ObjectURL window ±1, revoked independently from the thumbnail grid.
  useEffect(() => {
    if (!items.length) {
      setFullUrlMap({});
      return;
    }
    const len = items.length;
    const windowIndices = new Set<number>([
      activeIndex,
      (activeIndex - 1 + len) % len,
      (activeIndex + 1) % len,
    ]);
    const nextMap: Record<string, string> = {};
    const createdUrls: string[] = [];
    for (const idx of windowIndices) {
      const item = items[idx];
      if (item?.localPhoto?.blob) {
        const fullUrl = URL.createObjectURL(item.localPhoto.blob);
        nextMap[item.key] = fullUrl;
        createdUrls.push(fullUrl);
      }
    }
    setFullUrlMap(nextMap);
    return () => {
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [activeIndex, items]);

  // Reset zoom & pan whenever switching image or item key changes
  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, [activeIndex, currentItem?.key]);

  const itemTags = currentItem?.tags ?? currentItem?.localPhoto?.tags;
  const itemCuePrompt = currentItem?.cuePrompt ?? currentItem?.localPhoto?.cuePrompt;
  const prevItemKeyRef = useRef<string | undefined>(undefined);
  const showMetadataDrawerRef = useRef(showMetadataDrawer);
  showMetadataDrawerRef.current = showMetadataDrawer;

  // Sync draft tags & cuePrompt when switching image, or when item metadata updates while drawer is closed
  useEffect(() => {
    const itemKeyChanged = prevItemKeyRef.current !== currentItem?.key;
    prevItemKeyRef.current = currentItem?.key;

    if (itemKeyChanged) {
      setDraftTags(normalizePoseTags(itemTags));
      setDraftCuePrompt(normalizeCuePrompt(itemCuePrompt));
      setMetadataNotice(null);
      setCueAiError("");
      setCoverSaved(false);
      return;
    }

    if (!showMetadataDrawerRef.current) {
      setDraftTags(normalizePoseTags(itemTags));
      setDraftCuePrompt(normalizeCuePrompt(itemCuePrompt));
    }
  }, [currentItem?.key, itemTags, itemCuePrompt]);

  if (!currentItem) return null;

  const activeUrl = fullUrlMap[currentItem.key] || currentItem.url;
  const isInShotlist = shotlistKeys.has(currentItem.stableKey);
  const isCaptured = capturedKeys.has(currentItem.stableKey);
  const currentTags = normalizePoseTags(currentItem.tags ?? currentItem.localPhoto?.tags);
  const currentCuePrompt = normalizeCuePrompt(currentItem.cuePrompt ?? currentItem.localPhoto?.cuePrompt);
  const canEditMetadata = Boolean(onUpdateItemMetadata && (currentItem.localPhoto || currentItem.cloudId));

  const toggleDraftTag = (tagId: string) => {
    setDraftTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
    setMetadataNotice(null);
  };

  const handleSaveMetadata = async () => {
    if (!onUpdateItemMetadata || !canEditMetadata || isSavingMetadata) return;
    setIsSavingMetadata(true);
    setMetadataNotice(null);
    try {
      const result = await onUpdateItemMetadata(currentItem, {
        tags: normalizePoseTags(draftTags),
        cuePrompt: normalizeCuePrompt(draftCuePrompt),
      });
      if (result && typeof result === "object" && result.notice) {
        setMetadataNotice({
          text: result.notice,
          tone: result.isWarning ? "warning" : "success",
        });
      } else {
        setMetadataNotice({ text: "Đã lưu", tone: "success" });
      }
    } catch (error) {
      setMetadataNotice({
        text: error instanceof Error && error.message ? error.message : "Lưu thất bại",
        tone: "error",
      });
    } finally {
      setIsSavingMetadata(false);
    }
  };

  const handleSetCurrentAsCover = async () => {
    if (!onSetAsCover || !currentItem || isSettingCover) return;
    setIsSettingCover(true);
    try {
      let coverUrl = currentItem.url;
      if (currentItem.cloudId) {
        const imageVersion = currentItem.localPhoto?.imageVersion;
        coverUrl = serverUrl(
          `/api/cloud/photo/${encodeURIComponent(currentItem.cloudId)}/image${imageVersion ? `?v=${imageVersion}` : ""}`,
        );
      } else if (currentItem.localPhoto) {
        const compressedBlob =
          (await createThumbnailBlob(currentItem.localPhoto.blob, 480, 0.78)) ||
          currentItem.localPhoto.thumbBlob ||
          currentItem.localPhoto.blob;
        coverUrl = await blobToDataUrl(compressedBlob);
      }
      await onSetAsCover(coverUrl);
      setCoverSaved(true);
    } catch (error) {
      console.error("Không thể đặt làm ảnh bìa:", error);
    } finally {
      setIsSettingCover(false);
    }
  };

  const handleGenerateAiCue = async () => {
    if (isGeneratingCue) return;
    setIsGeneratingCue(true);
    setCueAiError("");
    setMetadataNotice(null);
    try {
      let dataUrl = "";
      if (currentItem.localPhoto?.blob) {
        dataUrl = await blobToDataUrl(currentItem.localPhoto.blob);
      } else {
        const res = await fetch(activeUrl);
        if (!res.ok) throw new Error("Không tải được ảnh để gửi AI.");
        dataUrl = await blobToDataUrl(await res.blob());
      }
      const response = await fetch(serverUrl("/api/ai/analyze-pose"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: dataUrl,
          category: categoryLabel || "Tạo dáng",
          contextNotes:
            "Rút gọn thành 1 câu hô chỉ mẫu ngắn gọn (dưới 120 ký tự) để nhiếp ảnh gia đọc to cho người mẫu làm theo ngay tại hiện trường.",
        }),
      });
      const json = (await response.json().catch(() => ({}))) as AIAnalysisResponse;
      if (!response.ok || !json.success) {
        throw new Error(json.error || "AI chưa thể gợi ý câu chỉ mẫu lúc này.");
      }
      const rawCandidate =
        json.structured?.immediateFixes?.[0]?.modelAction ||
        json.structured?.threeSecondRule ||
        json.structured?.quickSummary ||
        (json.analysis || "")
          .split(/\r?\n/)
          .map((line) => line.replace(/^[-*#\d.\s]+/, "").trim())
          .find((line) => line.length >= 8) ||
        "";
      const suggestion = normalizeCuePrompt(rawCandidate);
      if (!suggestion) {
        throw new Error("AI không trả về câu gợi ý hợp lệ.");
      }
      setDraftCuePrompt(suggestion);
    } catch (error) {
      setCueAiError(error instanceof Error ? error.message : "Không thể gọi AI gợi ý.");
    } finally {
      setIsGeneratingCue(false);
    }
  };

  const toggleDoubleTapZoom = () => {
    if (scale > 1.05) {
      setScale(1);
      setPan({ x: 0, y: 0 });
    } else {
      setScale(2.2);
      setPan({ x: 0, y: 0 });
    }
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    gestureMovedRef.current = false;
    panMovedRef.current = false;
    if (event.touches.length === 2) {
      pinchStartDistRef.current = touchDistance(event.touches[0], event.touches[1]);
      pinchStartScaleRef.current = scale;
      panStartRef.current = null;
      swipeStartRef.current = null;
      return;
    }
    if (event.touches.length === 1) {
      const touch = event.touches[0];
      if (scale > 1.05) {
        panStartRef.current = { x: touch.clientX, y: touch.clientY, originX: pan.x, originY: pan.y };
        swipeStartRef.current = null;
      } else {
        swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
        panStartRef.current = null;
      }
    }
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (event.touches.length === 2 && pinchStartDistRef.current !== null) {
      gestureMovedRef.current = true;
      const dist = touchDistance(event.touches[0], event.touches[1]);
      const nextScale = Math.min(3, Math.max(1, pinchStartScaleRef.current * (dist / pinchStartDistRef.current)));
      setScale(nextScale);
      if (nextScale <= 1.02) {
        setPan({ x: 0, y: 0 });
      }
      return;
    }
    if (event.touches.length === 1 && panStartRef.current && scale > 1.05) {
      const touch = event.touches[0];
      const dx = touch.clientX - panStartRef.current.x;
      const dy = touch.clientY - panStartRef.current.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        gestureMovedRef.current = true;
        panMovedRef.current = true;
      }
      const maxOffset = (scale - 1) * 220;
      setPan({
        x: Math.max(-maxOffset, Math.min(maxOffset, panStartRef.current.originX + dx)),
        y: Math.max(-maxOffset, Math.min(maxOffset, panStartRef.current.originY + dy)),
      });
    }
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>, cueMode: boolean) => {
    if (pinchStartDistRef.current !== null && event.touches.length < 2) {
      pinchStartDistRef.current = null;
      if (scale <= 1.04) {
        setScale(1);
        setPan({ x: 0, y: 0 });
      }
      return;
    }
    if (panStartRef.current) {
      const start = panStartRef.current;
      const wasPanMoved = panMovedRef.current;
      panStartRef.current = null;
      panMovedRef.current = false;
      const touch = event.changedTouches[0];
      if (!wasPanMoved && touch) {
        const deltaX = touch.clientX - start.x;
        const deltaY = touch.clientY - start.y;
        if (Math.abs(deltaX) < 12 && Math.abs(deltaY) < 12) {
          const now = Date.now();
          if (now - lastTapRef.current < 280) {
            lastTapRef.current = 0;
            gestureMovedRef.current = true;
            toggleDoubleTapZoom();
          } else {
            lastTapRef.current = now;
          }
        }
      }
      return;
    }
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;

    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;

    // Lock swipe navigation while zoomed in
    if (scale > 1.05) return;

    if (cueMode && deltaY > 75 && Math.abs(deltaY) > Math.abs(deltaX)) {
      gestureMovedRef.current = true;
      onSetCueCardOpen(false);
      return;
    }
    if (Math.abs(deltaX) >= 45 && Math.abs(deltaX) > Math.abs(deltaY) && items.length > 1) {
      gestureMovedRef.current = true;
      onMove(deltaX < 0 ? 1 : -1);
      return;
    }

    // Double-tap zoom detection
    if (Math.abs(deltaX) < 12 && Math.abs(deltaY) < 12) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        gestureMovedRef.current = true;
        toggleDoubleTapZoom();
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const imageTransformStyle: React.CSSProperties = {
    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
    touchAction: scale > 1.05 ? "none" : "pan-y",
  };

  const cueImageTransformStyle: React.CSSProperties = {
    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
    touchAction: "none",
  };

  const handleRequestClose = () => {
    if (isGhostCameraOpen) {
      setIsGhostCameraOpen(false);
      return;
    }
    onClose();
  };

  const stopBarPropagation = {
    onClick: (event: React.SyntheticEvent) => event.stopPropagation(),
    onDoubleClick: (event: React.SyntheticEvent) => event.stopPropagation(),
    onTouchStart: (event: React.TouchEvent) => event.stopPropagation(),
    onTouchMove: (event: React.TouchEvent) => event.stopPropagation(),
    onTouchEnd: (event: React.TouchEvent) => event.stopPropagation(),
  };

  const renderPrimaryNavBar = (
    onCloseAction: () => void,
    closeAriaLabel: string,
    maxWidthClass: string,
  ) => (
    <div
      className={`flex w-full ${maxWidthClass} items-stretch gap-1.5 rounded-2xl border border-white/20 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-md touch-manipulation`}
      {...stopBarPropagation}
    >
      <button
        type="button"
        disabled={items.length <= 1}
        onClick={() => onMove(-1)}
        aria-label="Ảnh trước"
        className="flex min-h-12 flex-[1.35] flex-col items-center justify-center gap-0.5 rounded-xl py-3 text-xs font-extrabold text-white transition-colors hover:bg-white/10 active:bg-white/15 disabled:opacity-35"
      >
        <ChevronLeft className="h-5 w-5" />
        <span>Trước</span>
      </button>

      <button
        type="button"
        disabled={items.length <= 1}
        onClick={onRandom}
        aria-label="Ảnh ngẫu nhiên"
        className="flex min-h-12 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-3 px-1 text-[11px] sm:text-xs font-bold text-amber-200 transition-colors hover:bg-white/10 active:bg-white/15 disabled:opacity-35"
      >
        <Dices className="h-5 w-5" />
        <span className="whitespace-nowrap">Ngẫu nhiên</span>
      </button>

      <button
        type="button"
        disabled={items.length <= 1}
        onClick={() => onMove(1)}
        aria-label="Ảnh tiếp theo"
        className="flex min-h-12 flex-[1.35] flex-col items-center justify-center gap-0.5 rounded-xl py-3 text-xs font-extrabold text-white transition-colors hover:bg-white/10 active:bg-white/15 disabled:opacity-35"
      >
        <ChevronRight className="h-5 w-5" />
        <span>Sau</span>
      </button>

      <button
        type="button"
        onClick={onCloseAction}
        aria-label={closeAriaLabel}
        className="flex min-h-12 flex-[0.9] flex-col items-center justify-center gap-0.5 rounded-xl bg-white/10 py-3 text-[11px] sm:text-xs font-bold text-white transition-colors hover:bg-white/20 active:bg-white/25"
      >
        <X className="h-5 w-5" />
        <span>Đóng</span>
      </button>
    </div>
  );

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-3 sm:p-4 select-none"
        role="dialog"
        aria-modal="true"
        aria-label="Xem ảnh trong gallery"
        onClick={() => {
          if (gestureMovedRef.current) {
            gestureMovedRef.current = false;
            return;
          }
          if (scale <= 1.05) handleRequestClose();
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={(event) => handleTouchEnd(event, false)}
        onTouchCancel={() => {
          pinchStartDistRef.current = null;
          panStartRef.current = null;
          panMovedRef.current = false;
          swipeStartRef.current = null;
        }}
      >
        {/* Top counter & status */}
        <div className="absolute top-3 inset-x-4 z-20 flex items-center justify-between pointer-events-none">
          <div className="flex items-center gap-1.5">
            {isCaptured && (
              <span className="rounded-full bg-emerald-600/90 px-2.5 py-1 text-[11px] font-bold text-white shadow">
                ✓ Đã chụp
              </span>
            )}
            {isInShotlist && (
              <span className="rounded-full bg-amber-500/90 px-2.5 py-1 text-[11px] font-bold text-zinc-950 shadow">
                Shotlist
              </span>
            )}
            {scale > 1.05 && (
              <span className="rounded-full bg-zinc-800/85 px-2.5 py-1 text-[11px] font-bold text-white">
                {scale.toFixed(1)}x
              </span>
            )}
          </div>
          {items.length > 1 && (
            <span className="rounded-full bg-zinc-800/85 px-3 py-1 text-xs font-semibold text-white">
              {activeIndex + 1} / {items.length}
            </span>
          )}
        </div>

        {/* Main Image */}
        <div
          className="flex flex-1 w-full items-center justify-center overflow-hidden pb-24 pt-10"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={toggleDoubleTapZoom}
        >
          <motion.img
            key={currentItem.key}
            src={activeUrl}
            alt="Ảnh tham khảo trong danh mục"
            initial={{ opacity: 0, x: slideDirection * 32 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            style={imageTransformStyle}
            className="max-h-[calc(100dvh-10.5rem)] max-w-full rounded-xl object-contain transition-transform duration-100"
            draggable={false}
          />
        </div>

        {/* Bottom Thumb Zone (1-Hand Ergonomic Controls) */}
        <div
          className="absolute inset-x-2.5 z-20 flex flex-col items-center gap-1.5 sm:inset-x-6"
          style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
        >
          {/* Expandable Smart Tag & Cue Prompt Drawer */}
          {showMetadataDrawer && canEditMetadata && (
            <div
              className="w-full max-w-xl max-h-[46dvh] overflow-y-auto rounded-2xl border border-white/15 bg-zinc-950/95 p-3 text-white shadow-2xl backdrop-blur-md space-y-2.5"
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onTouchStart={(event) => event.stopPropagation()}
              onTouchMove={(event) => event.stopPropagation()}
              onTouchEnd={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
                  Gắn Tag & Câu hô chỉ mẫu
                </span>
                <button
                  type="button"
                  onClick={() => setShowMetadataDrawer(false)}
                  aria-label="Đóng ngăn gắn tag"
                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Smart Tag Groups */}
              <div className="space-y-1.5">
                {POSE_TAG_GROUPS.map((group) => (
                  <div key={group.id} className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    <span className="shrink-0 text-[10px] font-bold text-zinc-400 min-w-[58px]">
                      {group.label}:
                    </span>
                    {group.tags.map((tag) => {
                      const active = draftTags.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() => toggleDraftTag(tag.id)}
                          aria-pressed={active}
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                            active
                              ? "bg-amber-400 text-zinc-950"
                              : "border border-white/15 bg-white/5 text-zinc-200 hover:bg-white/15"
                          }`}
                        >
                          {tag.label}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              {/* Cue Prompt 1-line input + AI Suggest */}
              <div className="space-y-1.5 pt-1 border-t border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="lightbox-cue-prompt" className="text-[10px] font-bold text-zinc-300">
                    Câu hô chỉ mẫu ({draftCuePrompt.length}/{MAX_CUE_PROMPT_LENGTH})
                  </label>
                  <button
                    type="button"
                    disabled={isGeneratingCue}
                    onClick={() => void handleGenerateAiCue()}
                    className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-violet-500 disabled:opacity-60"
                  >
                    {isGeneratingCue ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>{isGeneratingCue ? "Đang gợi ý..." : "AI gợi ý 1 câu"}</span>
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id="lightbox-cue-prompt"
                    type="text"
                    maxLength={MAX_CUE_PROMPT_LENGTH}
                    value={draftCuePrompt}
                    onChange={(event) => {
                      setDraftCuePrompt(event.target.value);
                      setMetadataNotice(null);
                    }}
                    placeholder="VD: Nghiêng vai 45°, tay trái vén tóc, cằm hạ nhẹ nhìn 2 giờ..."
                    className="min-w-0 flex-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-2 text-xs text-white placeholder-zinc-400 outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    disabled={isSavingMetadata}
                    onClick={() => void handleSaveMetadata()}
                    className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3 text-xs font-extrabold text-zinc-950 hover:bg-amber-300 disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{isSavingMetadata ? "Đang lưu..." : "Lưu"}</span>
                  </button>
                </div>
                {cueAiError && (
                  <p className="text-[11px] font-medium text-rose-300">{cueAiError}</p>
                )}
                {metadataNotice && (
                  <p
                    className={`text-[11px] font-bold ${
                      metadataNotice.tone === "error"
                        ? "text-rose-300"
                        : metadataNotice.tone === "warning"
                        ? "text-amber-300"
                        : "text-emerald-300"
                    }`}
                  >
                    {metadataNotice.text}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Compact Cue Prompt preview strip in Lightbox when drawer is closed */}
          {!showMetadataDrawer && currentCuePrompt && (
            <div className="w-full max-w-xl rounded-xl border border-amber-400/40 bg-zinc-950/95 px-3 py-1.5 text-center text-xs font-semibold text-amber-100 shadow-2xl backdrop-blur-md">
              “{currentCuePrompt}”
            </div>
          )}

          {/* Compact secondary row: Cue card, Tag/Cue Drawer, Google Lens, Admin Delete */}
          <div className="flex w-full max-w-xl flex-wrap items-center justify-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowCueControls(true);
                onSetCueCardOpen(true);
              }}
              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/20 bg-zinc-950/95 px-2.5 text-[11px] font-bold text-white shadow-2xl backdrop-blur-md hover:bg-white/15"
            >
              <Maximize className="h-3.5 w-3.5" />
              <span>Cue card</span>
            </button>
            <button
              type="button"
              onClick={() => setIsGhostCameraOpen(true)}
              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/20 bg-zinc-950/95 px-2.5 text-[11px] font-bold text-white shadow-2xl backdrop-blur-md hover:bg-white/15"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Soi camera</span>
            </button>
            {canEditMetadata && (
              <button
                type="button"
                onClick={() => setShowMetadataDrawer((open) => !open)}
                aria-expanded={showMetadataDrawer}
                className={`inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold shadow-2xl backdrop-blur-md transition-colors ${
                  showMetadataDrawer || currentTags.length > 0 || currentCuePrompt
                    ? "border-amber-400/70 bg-zinc-950/95 text-amber-200 hover:bg-amber-500/30"
                    : "border-white/20 bg-zinc-950/95 text-white hover:bg-white/15"
                }`}
              >
                <Tag className="h-3.5 w-3.5" />
                <span>
                  Tag / Chỉ mẫu{currentTags.length > 0 ? ` (${currentTags.length})` : ""}
                </span>
              </button>
            )}
            {onSetAsCover && (
              <button
                type="button"
                disabled={isSettingCover}
                onClick={() => void handleSetCurrentAsCover()}
                className={`inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold shadow-2xl backdrop-blur-md transition-colors disabled:opacity-60 ${
                  coverSaved
                    ? "border-emerald-400/70 bg-emerald-950/90 text-emerald-200"
                    : "border-white/20 bg-zinc-950/95 text-white hover:bg-white/15"
                }`}
              >
                <Image className="h-3.5 w-3.5" />
                <span>{coverSaved ? "Đã đặt bìa ✓" : "Đặt làm bìa"}</span>
              </button>
            )}
            {currentItem.similarImageUrl && (
              <a
                href={googleLensSearchUrl(currentItem.similarImageUrl)}
                target="_blank"
                rel="noopener noreferrer"
                title="Tìm ảnh tương tự trên toàn web bằng Google Lens"
                aria-label="Tìm ảnh tương tự trên toàn web bằng Google Lens"
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl border border-white/20 bg-zinc-950/95 px-2.5 text-[11px] font-bold text-white shadow-2xl backdrop-blur-md hover:bg-white/15"
              >
                <ScanSearch className="h-3.5 w-3.5" />
                <span>Tìm tương tự</span>
              </a>
            )}
            {currentItem.canDelete && isAdminSessionVerified && (
              <button
                type="button"
                onClick={onDeleteCurrent}
                className="inline-flex min-h-9 items-center justify-center gap-1 rounded-xl bg-rose-600/90 px-2.5 text-[11px] font-bold text-white hover:bg-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa</span>
              </button>
            )}
          </div>

          {/* Primary 1-hand thumb bar */}
          {renderPrimaryNavBar(handleRequestClose, "Đóng ảnh", "max-w-xl")}
        </div>
      </div>

      {/* Fullscreen Cue Card Mode */}
      {isCueCardOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black select-none"
          style={{ touchAction: "none" }}
          role="dialog"
          aria-modal="true"
          aria-label="Chế độ Cue card toàn màn hình. Chạm để ẩn hiện nút, vuốt ngang đổi ảnh, vuốt xuống để thoát."
          onClick={(event) => {
            if (gestureMovedRef.current) {
              gestureMovedRef.current = false;
              return;
            }
            if ((event.target as HTMLElement).closest("button")) return;
            setShowCueControls((v) => !v);
          }}
          onDoubleClick={toggleDoubleTapZoom}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={(event) => handleTouchEnd(event, true)}
          onTouchCancel={() => {
            pinchStartDistRef.current = null;
            panStartRef.current = null;
            panMovedRef.current = false;
            swipeStartRef.current = null;
          }}
        >
          <motion.img
            key={`cue-${currentItem.key}`}
            src={activeUrl}
            alt="Cue card ảnh tham khảo"
            initial={{ opacity: 0.7 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16 }}
            style={cueImageTransformStyle}
            className="h-[100dvh] w-screen object-contain transition-transform duration-100"
            draggable={false}
          />

          {/* Cue Card bottom overlay: Cue Prompt strip + controls */}
          {(showCueControls || Boolean(currentCuePrompt)) && (
            <div
              className="absolute inset-x-3 z-20 flex flex-col items-center gap-2"
              style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onTouchStart={(event) => event.stopPropagation()}
              onTouchMove={(event) => event.stopPropagation()}
              onTouchEnd={(event) => event.stopPropagation()}
            >
              {currentCuePrompt && (
                <div className="w-full max-w-md rounded-2xl border border-amber-400/40 bg-zinc-950/95 px-3.5 py-2 text-center text-xs sm:text-sm font-bold leading-snug text-amber-100 shadow-2xl backdrop-blur-md">
                  “{currentCuePrompt}”
                </div>
              )}

              {showCueControls &&
                renderPrimaryNavBar(() => onSetCueCardOpen(false), "Thoát chế độ Cue card", "max-w-md")}
            </div>
          )}
        </div>
      )}
      {/* Ghost Pose Camera Overlay */}
      <GhostCameraOverlay
        isOpen={isGhostCameraOpen}
        imageUrl={activeUrl}
        poseLabel={categoryLabel}
        cuePrompt={currentCuePrompt || undefined}
        onClose={() => setIsGhostCameraOpen(false)}
      />
    </>
  );
};
