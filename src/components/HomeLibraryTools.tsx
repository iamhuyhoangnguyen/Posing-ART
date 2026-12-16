import React, { useEffect, useMemo, useState } from "react";
import { ChevronRight, Search, Tag, X } from "lucide-react";
import type { CategoryItem, PhotoRecord } from "../types";
import { normalizeVietnamese } from "../utils/vietnameseSearch";
import { ALL_POSE_TAGS, matchesSelectedTags } from "../utils/poseTags";
import { getAllPhotos } from "../utils/db";
import { categoryGalleryKey } from "../utils/categoryGallery";

interface HomeLibraryToolsProps {
  kyyeuCategories: CategoryItem[];
  canhanCategories: CategoryItem[];
  onOpenCategory: (section: "kyyeu" | "canhan", categoryIndex: number) => void;
  onOpenCategoryPhoto?: (
    section: "kyyeu" | "canhan",
    categoryIndex: number,
    photo: PhotoRecord,
  ) => void;
}

interface MatchedTagPhoto {
  photo: PhotoRecord;
  section: "kyyeu" | "canhan";
  categoryIndex: number;
  categoryLabel: string;
}

export const HomeLibraryTools: React.FC<HomeLibraryToolsProps> = ({
  kyyeuCategories,
  canhanCategories,
  onOpenCategory,
  onOpenCategoryPhoto,
}) => {
  const [query, setQuery] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [localPhotos, setLocalPhotos] = useState<PhotoRecord[]>([]);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);

  const results = useMemo(() => {
    const normalized = normalizeVietnamese(query);
    if (!normalized) return [];
    return ([
      ...kyyeuCategories.map((category, categoryIndex) => ({ section: "kyyeu" as const, category, categoryIndex })),
      ...canhanCategories.map((category, categoryIndex) => ({ section: "canhan" as const, category, categoryIndex })),
    ]).filter(({ category }) =>
      normalizeVietnamese(category.label).includes(normalized) ||
      normalizeVietnamese(category.description || "").includes(normalized)
    ).slice(0, 30);
  }, [query, kyyeuCategories, canhanCategories]);

  // Load local IndexedDB photos lazily whenever the user selects at least 1 Smart Tag on Home
  useEffect(() => {
    if (selectedTags.length === 0) {
      setLocalPhotos([]);
      return;
    }
    let cancelled = false;
    let loading = false;
    let needsReload = false;

    const loadPhotos = (showSpinner: boolean) => {
      if (loading) {
        needsReload = true;
        return;
      }
      loading = true;
      if (showSpinner) setIsLoadingPhotos(true);
      void getAllPhotos()
        .then((photos) => {
          if (!cancelled) setLocalPhotos(photos);
        })
        .catch(() => {
          if (!cancelled && showSpinner) setLocalPhotos([]);
        })
        .finally(() => {
          loading = false;
          if (!cancelled && showSpinner) setIsLoadingPhotos(false);
          if (!cancelled && needsReload) {
            needsReload = false;
            loadPhotos(false);
          }
        });
    };

    loadPhotos(true);
    const handleRefresh = () => {
      if (!cancelled) loadPhotos(false);
    };
    window.addEventListener("posing_photo_metadata_updated", handleRefresh);
    window.addEventListener("cloud_photo_saved", handleRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("posing_photo_metadata_updated", handleRefresh);
      window.removeEventListener("cloud_photo_saved", handleRefresh);
    };
  }, [selectedTags.length]);

  const categoryByGalleryKey = useMemo(() => {
    const map = new Map<string, { section: "kyyeu" | "canhan"; categoryIndex: number; label: string }>();
    kyyeuCategories.forEach((cat, idx) => {
      map.set(categoryGalleryKey("kyyeu", cat.id), { section: "kyyeu", categoryIndex: idx, label: cat.label });
    });
    canhanCategories.forEach((cat, idx) => {
      map.set(categoryGalleryKey("canhan", cat.id), { section: "canhan", categoryIndex: idx, label: cat.label });
    });
    return map;
  }, [kyyeuCategories, canhanCategories]);

  const matchedTagPhotos = useMemo<MatchedTagPhoto[]>(() => {
    if (selectedTags.length === 0) return [];
    const matched: MatchedTagPhoto[] = [];
    for (const photo of localPhotos) {
      if (!matchesSelectedTags(photo.tags, selectedTags)) continue;
      const target = categoryByGalleryKey.get(photo.poseKey);
      if (!target) continue;
      matched.push({
        photo,
        section: target.section,
        categoryIndex: target.categoryIndex,
        categoryLabel: target.label,
      });
      if (matched.length >= 24) break;
    }
    return matched;
  }, [localPhotos, selectedTags, categoryByGalleryKey]);

  const previewItems = useMemo(
    () =>
      matchedTagPhotos.map((entry) => ({
        ...entry,
        thumbUrl: URL.createObjectURL(entry.photo.thumbBlob || entry.photo.blob),
      })),
    [matchedTagPhotos],
  );

  useEffect(() => {
    return () => {
      previewItems.forEach((item) => URL.revokeObjectURL(item.thumbUrl));
    };
  }, [previewItems]);

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    );
  };

  return (
    <div className="space-y-2">
      <label className="relative block">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Tìm tên chủ đề hoặc danh mục..."
          aria-label="Tìm tên chủ đề hoặc danh mục"
          className="w-full rounded-xl border border-zinc-200 bg-white py-3 pl-10 pr-3 text-xs outline-none focus:border-amber-500 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>

      {/* Quick Smart Tags horizontal filter bar on Home */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <Tag className="h-3 w-3 text-amber-500" />
          <span>Tag:</span>
        </span>
        {selectedTags.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedTags([])}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300"
          >
            <X className="h-3 w-3" />
            <span>Xóa ({selectedTags.length})</span>
          </button>
        )}
        {ALL_POSE_TAGS.map((tag) => {
          const active = selectedTags.includes(tag.id);
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => toggleTag(tag.id)}
              aria-pressed={active}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                active
                  ? "bg-amber-500 text-zinc-950 shadow-2xs"
                  : "border border-zinc-200 bg-white text-zinc-600 hover:border-amber-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
              }`}
            >
              {tag.label}
            </button>
          );
        })}
      </div>

      {/* Cross-category Smart Tag photo results */}
      {selectedTags.length > 0 && (
        <div
          className="rounded-2xl border border-zinc-200 bg-white p-2.5 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900"
          aria-label="Kết quả ảnh lọc theo Smart Tag"
        >
          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
            <span className="text-[11px] font-extrabold text-zinc-700 dark:text-zinc-200">
              {isLoadingPhotos
                ? "Đang tìm ảnh theo tag..."
                : `Ảnh khớp tag (${previewItems.length})`}
            </span>
            <button
              type="button"
              onClick={() => setSelectedTags([])}
              className="text-[11px] font-bold text-amber-600 hover:underline dark:text-amber-400"
            >
              Đóng
            </button>
          </div>
          {!isLoadingPhotos && previewItems.length > 0 ? (
            <div className="grid grid-cols-3 gap-2 max-h-64 overflow-y-auto">
              {previewItems.map((item) => (
                <button
                  key={`home-tag-${item.photo.id}`}
                  type="button"
                  onClick={() => {
                    if (onOpenCategoryPhoto) {
                      onOpenCategoryPhoto(item.section, item.categoryIndex, item.photo);
                    } else {
                      onOpenCategory(item.section, item.categoryIndex);
                    }
                  }}
                  className="group relative aspect-square overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 text-left dark:border-zinc-800 dark:bg-zinc-800"
                >
                  <img
                    src={item.thumbUrl}
                    alt={item.categoryLabel}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pb-1.5 pt-4">
                    <span className="block truncate text-[10px] font-bold text-white">
                      {item.categoryLabel}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          ) : !isLoadingPhotos ? (
            <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Chưa có ảnh nào gắn đủ các tag đang chọn. Mở ảnh trong danh mục và bấm “Tag / Chỉ mẫu” để gắn tag.
            </p>
          ) : null}
        </div>
      )}

      {query.trim() && (
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900" role="listbox" aria-label="Kết quả tìm chủ đề">
          {results.map(({ section, category, categoryIndex }) => (
            <button key={`${section}-${category.id}`} type="button" onClick={() => onOpenCategory(section, categoryIndex)} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-amber-50 dark:hover:bg-zinc-800">
              <span className="min-w-0"><span className="block truncate text-xs font-bold">{category.label}</span><span className="text-[10px] text-zinc-500">{section === "kyyeu" ? "Kỷ Yếu" : "Concept"} · {category.images?.length || 0} ảnh</span></span><ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
            </button>
          ))}
          {results.length === 0 && <p className="px-3 py-4 text-center text-xs text-zinc-500">Không tìm thấy chủ đề hoặc danh mục.</p>}
        </div>
      )}
    </div>
  );
};
