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
const AUTO_TAG_BATCH_TIMEOUT_MS = 30_000;
const AUTO_TAG_MAX_EDGE = 360;
const AUTO_TAG_JPEG_QUALITY = 0.68;
const DEFAULT_FAST_BATCH_SIZE = 4;
const DEFAULT_FAST_CONCURRENCY = 2;
const DEFAULT_FAST_DELAY_MS = 250;

export interface AutoTagBatchEntry {
  id: string;
  source: Blob | string;
  categoryLabel?: string;
}

export interface AutoTagBatchItemResult {
  id: string;
  ok: boolean;
  tags: string[];
  cuePrompt: string;
  error?: string;
}

export interface AutoTagBatchResult {
  ok: boolean;
  results: AutoTagBatchItemResult[];
  rateLimited?: boolean;
  error?: string;
}

export interface RunFastBatchAutoTagQueueOptions<T> {
  getId: (item: T) => string;
  getSource: (item: T) => Blob | string | null;
  getCategoryLabel?: (item: T) => string | undefined;
  batchSize?: number;
  concurrency?: number;
  delayMs?: number;
  signal?: AbortSignal;
  onItemTagged: (item: T, result: { tags: string[]; cuePrompt: string }) => Promise<void> | void;
  onProgress?: (progress: AutoTagQueueProgress) => void;
  batchTagger?: (entries: AutoTagBatchEntry[], signal?: AbortSignal) => Promise<AutoTagBatchResult>;
}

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

export async function autoTagPhotoBatch(
  entries: AutoTagBatchEntry[],
  signal?: AbortSignal,
): Promise<AutoTagBatchResult> {
  if (entries.length === 0) {
    return { ok: true, results: [] };
  }
  if (signal?.aborted) {
    return { ok: false, results: [], error: "Đã hủy." };
  }
  if (isNavigatorOffline()) {
    return { ok: false, results: [], error: "Thiết bị đang ngoại tuyến." };
  }

  const requestController = new AbortController();
  let timedOut = false;
  const onParentAbort = () => requestController.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });
  const timeoutId = setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, AUTO_TAG_BATCH_TIMEOUT_MS);

  try {
    const encodedEntries = await Promise.all(
      entries.map(async (entry) => {
        try {
          const imageDataUrl = await sourceToCompactDataUrl(entry.source, requestController.signal);
          if (!/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(imageDataUrl)) {
            return {
              entry,
              imageDataUrl: null,
              error: "Định dạng ảnh không được hỗ trợ.",
            };
          }
          return { entry, imageDataUrl, error: undefined };
        } catch (error) {
          if (requestController.signal.aborted) {
            throw error;
          }
          return {
            entry,
            imageDataUrl: null,
            error: error instanceof Error ? error.message : "Không thể xử lý dữ liệu ảnh.",
          };
        }
      }),
    );

    const preparedItems: Array<{ id: string; imageDataUrl: string; categoryLabel?: string }> = [];
    const failedById = new Map<string, AutoTagBatchItemResult>();

    for (const item of encodedEntries) {
      if (item.imageDataUrl) {
        preparedItems.push({
          id: item.entry.id,
          imageDataUrl: item.imageDataUrl,
          ...(item.entry.categoryLabel ? { categoryLabel: item.entry.categoryLabel } : {}),
        });
      } else {
        failedById.set(item.entry.id, {
          id: item.entry.id,
          ok: false,
          tags: [],
          cuePrompt: "",
          error: item.error || "Không thể xử lý ảnh.",
        });
      }
    }

    if (preparedItems.length === 0) {
      return {
        ok: false,
        results: entries.map((entry) => failedById.get(entry.id)!),
        error: "Không có ảnh hợp lệ trong batch.",
      };
    }

    const res = await fetch(serverUrl("/api/ai/auto-tag-batch"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: preparedItems }),
      signal: requestController.signal,
    });

    if (res.status === 404) {
      // Backward compatibility: older server without /api/ai/auto-tag-batch falls back to single endpoint.
      clearTimeout(timeoutId);
      const fallbackResults: AutoTagBatchItemResult[] = [];
      for (const entry of entries) {
        if (signal?.aborted) break;
        const preFailed = failedById.get(entry.id);
        if (preFailed) {
          fallbackResults.push(preFailed);
          continue;
        }
        const single = await autoTagPhotoSource(entry.source, entry.categoryLabel, signal);
        if (single.rateLimited) {
          return {
            ok: false,
            results: fallbackResults,
            rateLimited: true,
            error: single.error,
          };
        }
        fallbackResults.push({
          id: entry.id,
          ok: single.ok,
          tags: single.tags,
          cuePrompt: single.cuePrompt,
          error: single.error,
        });
      }
      return {
        ok: true,
        results: fallbackResults,
      };
    }

    const payload = (await res.json().catch(() => ({}))) as {
      results?: Array<{ id?: unknown; tags?: unknown; cuePrompt?: unknown }>;
      rateLimited?: boolean;
      error?: string;
    };

    if (res.status === 429 || payload.rateLimited === true) {
      return {
        ok: false,
        results: [],
        rateLimited: true,
        error: payload.error || "AI tạm chạm giới hạn quota, vui lòng thử lại sau ít phút",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        results: [],
        error: payload.error || `AI gắn tag batch thất bại (${res.status}).`,
      };
    }

    const returnedById = new Map<string, AutoTagBatchItemResult>();
    if (Array.isArray(payload.results)) {
      for (const raw of payload.results) {
        const id = typeof raw?.id === "string" ? raw.id.trim() : "";
        if (!id) continue;
        const sanitized = sanitizeAutoTagResult({ tags: raw.tags, cuePrompt: raw.cuePrompt });
        returnedById.set(id, {
          id,
          ok: sanitized.tags.length > 0 || sanitized.cuePrompt.length > 0,
          tags: sanitized.tags,
          cuePrompt: sanitized.cuePrompt,
        });
      }
    }

    const results: AutoTagBatchItemResult[] = entries.map((entry) => {
      const preFailed = failedById.get(entry.id);
      if (preFailed) return preFailed;
      return (
        returnedById.get(entry.id) ?? {
          id: entry.id,
          ok: false,
          tags: [],
          cuePrompt: "",
          error: "Không có kết quả cho ảnh này.",
        }
      );
    });

    return { ok: true, results };
  } catch (error) {
    if (signal?.aborted) {
      return { ok: false, results: [], error: "Đã dừng." };
    }
    if (timedOut) {
      return { ok: false, results: [], error: "AI phản hồi quá thời gian chờ (30s)." };
    }
    if (isAbortError(error)) {
      return { ok: false, results: [], error: "Đã dừng." };
    }
    return {
      ok: false,
      results: [],
      error: error instanceof Error ? error.message : "Không thể kết nối AI gắn tag.",
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

export async function runFastBatchAutoTagQueue<T>(
  items: T[],
  options: RunFastBatchAutoTagQueueOptions<T>,
): Promise<AutoTagQueueSummary> {
  const total = items.length;
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? DEFAULT_FAST_BATCH_SIZE));
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_FAST_CONCURRENCY));
  const delayMs = Math.max(0, options.delayMs ?? DEFAULT_FAST_DELAY_MS);
  const batchTagger = options.batchTagger ?? autoTagPhotoBatch;

  let done = 0;
  let tagged = 0;
  let failed = 0;
  let rateLimited = false;
  let stopped = false;

  const emitProgress = () => {
    options.onProgress?.({ done, total, tagged, failed, rateLimited });
  };

  if (total === 0 || options.signal?.aborted) {
    emitProgress();
    return {
      done,
      total,
      tagged,
      failed,
      rateLimited,
      aborted: Boolean(options.signal?.aborted),
    };
  }

  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    chunks.push(items.slice(i, i + batchSize));
  }

  const workerController = new AbortController();
  const isParentAborted = () => Boolean(options.signal?.aborted);
  const onParentAbort = () => {
    stopped = true;
    workerController.abort();
  };
  options.signal?.addEventListener("abort", onParentAbort, { once: true });

  let nextChunkIndex = 0;

  const worker = async () => {
    while (!stopped && !isParentAborted()) {
      if (isNavigatorOffline()) {
        rateLimited = true;
        stopped = true;
        workerController.abort();
        emitProgress();
        break;
      }

      const chunkIdx = nextChunkIndex++;
      if (chunkIdx >= chunks.length) break;
      const chunk = chunks[chunkIdx];

      const entries: AutoTagBatchEntry[] = [];
      const itemById = new Map<string, T>();
      let immediateFailures = 0;

      for (const item of chunk) {
        const id = options.getId(item);
        const source = options.getSource(item);
        if (!source) {
          immediateFailures += 1;
        } else {
          itemById.set(id, item);
          entries.push({
            id,
            source,
            categoryLabel: options.getCategoryLabel?.(item),
          });
        }
      }

      if (immediateFailures > 0) {
        failed += immediateFailures;
        done += immediateFailures;
        emitProgress();
      }

      if (entries.length > 0 && !stopped && !isParentAborted()) {
        try {
          const batchResult = await batchTagger(entries, workerController.signal);
          if (isParentAborted() && !batchResult.ok) {
            break;
          }
          if (batchResult.rateLimited) {
            rateLimited = true;
            stopped = true;
            workerController.abort();
            failed += entries.length;
            done += entries.length;
            emitProgress();
            break;
          }
          if (!batchResult.ok && batchResult.results.length === 0) {
            failed += entries.length;
            done += entries.length;
            emitProgress();
          } else {
            const resultById = new Map(batchResult.results.map((r) => [r.id, r]));
            for (const entry of entries) {
              if (isParentAborted()) break;
              const item = itemById.get(entry.id);
              const res = resultById.get(entry.id);
              if (item && res && res.ok && (res.tags.length > 0 || res.cuePrompt.length > 0)) {
                try {
                  await options.onItemTagged(item, {
                    tags: res.tags,
                    cuePrompt: res.cuePrompt,
                  });
                  tagged += 1;
                  done += 1;
                  emitProgress();
                } catch (error) {
                  if (isAbortError(error) || isParentAborted()) break;
                  failed += 1;
                  done += 1;
                  emitProgress();
                }
              } else {
                failed += 1;
                done += 1;
                emitProgress();
              }
            }
          }
        } catch (error) {
          if (isAbortError(error) || isParentAborted() || stopped) {
            break;
          }
          failed += entries.length;
          done += entries.length;
          emitProgress();
        }
      }

      if (!stopped && !isParentAborted() && nextChunkIndex < chunks.length && delayMs > 0) {
        await waitWithAbort(delayMs, workerController.signal);
      }
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()),
    );
  } finally {
    options.signal?.removeEventListener("abort", onParentAbort);
  }

  return {
    done,
    total,
    tagged,
    failed,
    rateLimited,
    aborted: isParentAborted(),
  };
}
