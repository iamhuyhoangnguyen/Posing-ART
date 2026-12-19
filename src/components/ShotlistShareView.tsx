import React, { useEffect, useState } from "react";
import { Calendar, Camera, ChevronLeft, ChevronRight, Loader2, Sparkles, Tag, X } from "lucide-react";
import { serverUrl } from "../services/apiUrl";
import { getPoseTagLabel } from "../utils/poseTags";

interface SharedShotlistPhoto {
  id: string;
  url: string;
  note?: string;
  cuePrompt?: string;
  tags?: string[];
  imageVersion?: number;
}

interface SharedShotlistData {
  name: string;
  shootDate?: string;
  createdAt?: number;
  photos: SharedShotlistPhoto[];
}

interface ShotlistShareViewProps {
  token: string;
}

export const ShotlistShareView: React.FC<ShotlistShareViewProps> = ({ token }) => {
  const [data, setData] = useState<SharedShotlistData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(serverUrl(`/api/public/shotlist/${encodeURIComponent(token)}`), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Không tìm thấy danh sách tạo dáng này.");
        }
        return json as SharedShotlistData;
      })
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setError(err instanceof Error ? err.message : "Không thể tải Shotlist.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [token]);

  useEffect(() => {
    if (activeIndex === null || !data?.photos.length) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveIndex(null);
      if (event.key === "ArrowLeft") {
        setActiveIndex((idx) => (idx === null ? null : (idx - 1 + data.photos.length) % data.photos.length));
      }
      if (event.key === "ArrowRight") {
        setActiveIndex((idx) => (idx === null ? null : (idx + 1) % data.photos.length));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, data?.photos.length]);

  const activePhoto = activeIndex !== null && data ? data.photos[activeIndex] : null;

  return (
    <div className="min-h-screen bg-[#faf9f6] text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/90 px-4 py-3.5 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-amber-600 dark:text-amber-400">
              <Camera className="h-3.5 w-3.5" />
              <span>POSING ART • SHOTLIST BUỔI CHỤP</span>
            </div>
            <h1 className="mt-0.5 truncate text-lg sm:text-xl font-black tracking-tight">
              {data?.name || "Danh sách tạo dáng tham khảo"}
            </h1>
            {data && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                {data.shootDate && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-0.5 font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    <Calendar className="h-3 w-3 text-amber-500" />
                    {data.shootDate}
                  </span>
                )}
                <span className="font-semibold">{data.photos.length} dáng tham khảo</span>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl p-4 pb-16">
        {loading && (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-zinc-500">
            <Loader2 className="h-7 w-7 animate-spin text-amber-500" />
            <p className="text-xs font-semibold">Đang tải danh sách tạo dáng...</p>
          </div>
        )}

        {!loading && error && (
          <div className="rounded-3xl border border-rose-200 bg-rose-50 p-8 text-center dark:border-rose-900 dark:bg-rose-950/50">
            <p className="text-sm font-bold text-rose-700 dark:text-rose-200">{error}</p>
            <p className="mt-1 text-xs text-rose-600/80 dark:text-rose-300/80">
              Link Shotlist có thể đã hết hạn hoặc không còn tồn tại.
            </p>
          </div>
        )}

        {!loading && !error && data && data.photos.length === 0 && (
          <div className="rounded-3xl border border-zinc-200 bg-white p-10 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-sm font-bold text-zinc-700 dark:text-zinc-200">
              Shotlist này hiện chưa có ảnh nào.
            </p>
          </div>
        )}

        {!loading && !error && data && data.photos.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {data.photos.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setActiveIndex(index)}
                className="group relative overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-xs transition-transform active:scale-[0.98] dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="aspect-[3/4] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800">
                  <img
                    src={serverUrl(photo.url)}
                    alt={`Dáng tham khảo ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                    className="public-share-image h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs">
                  #{index + 1}
                </span>
                {(photo.cuePrompt || (photo.tags && photo.tags.length > 0)) && (
                  <div className="space-y-1 p-2.5">
                    {photo.cuePrompt && (
                      <p className="line-clamp-2 text-[11px] font-semibold leading-snug text-zinc-800 dark:text-zinc-200">
                        “{photo.cuePrompt}”
                      </p>
                    )}
                    {photo.tags && photo.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {photo.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                          >
                            {getPoseTagLabel(tag)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </button>
            ))}
          </div>
        )}
      </main>

      {/* Fullscreen Photo Viewer for Client / Model */}
      {activePhoto && data && activeIndex !== null && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4 select-none"
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh tạo dáng chi tiết"
          onClick={() => setActiveIndex(null)}
        >
          <div className="absolute inset-x-4 top-3 z-20 flex items-center justify-between">
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white backdrop-blur-md">
              {activeIndex + 1} / {data.photos.length}
            </span>
            <button
              type="button"
              onClick={() => setActiveIndex(null)}
              aria-label="Đóng ảnh"
              className="rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div
            className="flex flex-1 w-full items-center justify-center overflow-hidden py-12"
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={serverUrl(activePhoto.url)}
              alt={`Dáng ${activeIndex + 1}`}
              className="public-share-image max-h-[72dvh] max-w-full rounded-xl object-contain"
              draggable={false}
            />
          </div>

          <div
            className="w-full max-w-lg space-y-2 pb-2"
            onClick={(event) => event.stopPropagation()}
          >
            {activePhoto.cuePrompt && (
              <div className="flex items-start gap-2 rounded-2xl border border-amber-400/35 bg-zinc-900/90 px-3.5 py-2.5 text-amber-100">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <p className="text-xs sm:text-sm font-bold leading-snug">
                  “{activePhoto.cuePrompt}”
                </p>
              </div>
            )}

            {activePhoto.tags && activePhoto.tags.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-zinc-400" />
                {activePhoto.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-zinc-100"
                  >
                    {getPoseTagLabel(tag)}
                  </span>
                ))}
              </div>
            )}

            {data.photos.length > 1 && (
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((idx) => (idx === null ? null : (idx - 1 + data.photos.length) % data.photos.length))
                  }
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-bold text-white hover:bg-white/20"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Trước</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((idx) => (idx === null ? null : (idx + 1) % data.photos.length))
                  }
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-bold text-white hover:bg-white/20"
                >
                  <span>Sau</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
