import { serverUrl } from "./apiUrl";
import { createThumbnailBlob } from "../utils/imageProcessing";
import { sanitizeAutoTagResult } from "../utils/poseTags";

export interface AutoTagResult {
  ok: boolean;
  tags: string[];
  cuePrompt: string;
  rateLimited?: boolean;
  error?: string;
}

export interface AutoTagQueueProgress {
  done: number;
  total: number;
  tagged: number;
  failed: number;
  rateLimited: boolean;
}

export interface AutoTagQueueSummary extends AutoTagQueueProgress {
  aborted: boolean;
}

export interface RunAutoTagQueueOptions<T> {
  getSource: (item: T) => Blob | string | null;
  categoryLabel?: string;
  delayMs?: number;
  signal?: AbortSignal;
  onTagged: (item: T, result: { tags: string[]; cuePrompt: string }) => Promise<void> | void;
  onProgress?: (progress: AutoTagQueueProgress) => void;
  tagger?: (source: Blob | string, categoryLabel?: string, signal?: AbortSignal) => Promise<AutoTagResult>;
}

const DEFAULT_DELAY_MS = 600;
const AUTO_TAG_REQUEST_TIMEOUT_MS = 25_000;
const AUTO_TAG_MAX_EDGE = 480;
const AUTO_TAG_JPEG_QUALITY = 0.72;

function isNavigatorOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      ("name" in error && (error as { name?: string }).name === "AbortError"),
  );
}

async function encodeBlobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Không thể đọc dữ liệu ảnh"));
      reader.readAsDataURL(blob);
    });
  }
  const buffer = Buffer.from(await blob.arrayBuffer());
  const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

async function sourceToCompactDataUrl(source: Blob | string, signal?: AbortSignal): Promise<string> {
  let blob: Blob;
  if (source instanceof Blob) {
    blob = source;
  } else {
    const trimmed = typeof source === "string" ? source.trim() : "";
    if (!trimmed) {
      throw new Error("Nguồn ảnh trống.");
    }
    if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(trimmed) && typeof document === "undefined") {
      return trimmed;
    }
    const res = await fetch(trimmed, { signal });
    if (!res.ok) {
      throw new Error(`Không thể tải ảnh (${res.status}).`);
    }
    blob = await res.blob();
  }

  const resized = await createThumbnailBlob(blob, AUTO_TAG_MAX_EDGE, AUTO_TAG_JPEG_QUALITY);
  return encodeBlobToDataUrl(resized || blob);
}

export async function autoTagPhotoSource(
  source: Blob | string,
  categoryLabel?: string,
  signal?: AbortSignal,
): Promise<AutoTagResult> {
  if (signal?.aborted) {
    return { ok: false, tags: [], cuePrompt: "", error: "Đã hủy." };
  }
  if (isNavigatorOffline()) {
    return { ok: false, tags: [], cuePrompt: "", error: "Thiết bị đang ngoại tuyến." };
  }

  const requestController = new AbortController();
  let timedOut = false;
  const onParentAbort = () => requestController.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeoutId = setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, AUTO_TAG_REQUEST_TIMEOUT_MS);

  try {
    const imageDataUrl = await sourceToCompactDataUrl(source, requestController.signal);
    if (!/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(imageDataUrl)) {
      return { ok: false, tags: [], cuePrompt: "", error: "Định dạng ảnh không được hỗ trợ." };
    }

    const res = await fetch(serverUrl("/api/ai/auto-tag-pose"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageDataUrl,
        ...(categoryLabel ? { categoryLabel } : {}),
      }),
      signal: requestController.signal,
    });

    const payload = (await res.json().catch(() => ({}))) as {
      tags?: unknown;
      cuePrompt?: unknown;
      rateLimited?: boolean;
      error?: string;
    };

    if (res.status === 429 || payload.rateLimited === true) {
      return {
        ok: false,
        tags: [],
        cuePrompt: "",
        rateLimited: true,
        error: payload.error || "AI tạm chạm giới hạn quota, vui lòng thử lại sau ít phút",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        tags: [],
        cuePrompt: "",
        error: payload.error || `AI gắn tag thất bại (${res.status}).`,
      };
    }

    const sanitized = sanitizeAutoTagResult({
      tags: payload.tags,
      cuePrompt: payload.cuePrompt,
    });

    return {
      ok: true,
      tags: sanitized.tags,
      cuePrompt: sanitized.cuePrompt,
    };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, tags: [], cuePrompt: "", error: "Đã dừng." };
    }
    if (timedOut) {
      return { ok: false, tags: [], cuePrompt: "", error: "AI phản hồi quá thời gian chờ (25s)." };
    }
    if (isAbortError(error)) {
      return { ok: false, tags: [], cuePrompt: "", error: "Đã dừng." };
    }
    return {
      ok: false,
      tags: [],
      cuePrompt: "",
      error: error instanceof Error ? error.message : "Không thể kết nối AI gắn tag.",
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runAutoTagQueue<T>(
  items: T[],
  options: RunAutoTagQueueOptions<T>,
): Promise<AutoTagQueueSummary> {
  const total = items.length;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const tagger = options.tagger ?? autoTagPhotoSource;
  let done = 0;
  let tagged = 0;
  let failed = 0;
  let rateLimited = false;

  const emitProgress = () => {
    options.onProgress?.({ done, total, tagged, failed, rateLimited });
  };

  if (total === 0) {
    emitProgress();
    return { done, total, tagged, failed, rateLimited, aborted: Boolean(options.signal?.aborted) };
  }

  for (let i = 0; i < items.length; i += 1) {
    if (options.signal?.aborted) {
      break;
    }
    if (isNavigatorOffline()) {
      rateLimited = true;
      emitProgress();
      break;
    }

    const item = items[i];
    const source = options.getSource(item);
    if (!source) {
      failed += 1;
      done += 1;
      emitProgress();
    } else {
      try {
        const result = await tagger(source, options.categoryLabel, options.signal);
        if (options.signal?.aborted && !result.ok) {
          break;
        }
        if (result.rateLimited) {
          rateLimited = true;
          failed += 1;
          done += 1;
          emitProgress();
          break;
        }
        if (result.ok && (result.tags.length > 0 || result.cuePrompt.length > 0)) {
          await options.onTagged(item, {
            tags: result.tags,
            cuePrompt: result.cuePrompt,
          });
          tagged += 1;
          done += 1;
          emitProgress();
        } else {
          failed += 1;
          done += 1;
          emitProgress();
        }
      } catch (error) {
        if (isAbortError(error) || options.signal?.aborted) {
          break;
        }
        failed += 1;
        done += 1;
        emitProgress();
      }
    }

    if (i < items.length - 1) {
      if (options.signal?.aborted) break;
      if (isNavigatorOffline()) {
        rateLimited = true;
        emitProgress();
        break;
      }
      await waitWithAbort(delayMs, options.signal);
    }
  }

  return {
    done,
    total,
    tagged,
    failed,
    rateLimited,
    aborted: Boolean(options.signal?.aborted),
  };
}
