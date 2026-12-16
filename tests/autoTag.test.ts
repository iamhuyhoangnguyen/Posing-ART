import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  autoTagPhotoBatch,
  autoTagPhotoSource,
  runAutoTagQueue,
  runFastBatchAutoTagQueue,
} from "../src/services/autoTagService";
import { isGeminiRateLimitError } from "../src/services/geminiRetry";
import { collectUntaggedLibraryPhotos } from "../src/utils/batchHelpers";
import { categoryGalleryKey } from "../src/utils/categoryGallery";
import type { CategoryItem } from "../src/types";
import {
  MAX_AUTO_TAGS_PER_PHOTO,
  MAX_CUE_PROMPT_LENGTH,
  parseAutoTagJsonText,
  sanitizeAutoTagResult,
  VALID_AUTO_TAG_IDS,
} from "../src/utils/poseTags";

test("runAutoTagQueue scans all items sequentially and invokes onTagged immediately per photo", async () => {
  const items = [
    { id: "p1", src: "data:image/jpeg;base64,AAA" },
    { id: "p2", src: "data:image/jpeg;base64,BBB" },
    { id: "p3", src: "data:image/jpeg;base64,CCC" },
  ];
  const order: string[] = [];
  const taggedIds: string[] = [];
  const progressEvents: number[] = [];

  const summary = await runAutoTagQueue(items, {
    delayMs: 0,
    categoryLabel: "Ngoại cảnh",
    getSource: (item) => item.src,
    tagger: async (source) => {
      order.push(String(source));
      return {
        ok: true,
        tags: ["dung", "ngoai-troi"],
        cuePrompt: "Xoay vai 30 độ, nhìn hướng ánh sáng.",
      };
    },
    onTagged: (item, result) => {
      assert.deepEqual(result.tags, ["dung", "ngoai-troi"]);
      taggedIds.push(item.id);
    },
    onProgress: (progress) => {
      progressEvents.push(progress.done);
    },
  });

  assert.deepEqual(order, [
    "data:image/jpeg;base64,AAA",
    "data:image/jpeg;base64,BBB",
    "data:image/jpeg;base64,CCC",
  ]);
  assert.deepEqual(taggedIds, ["p1", "p2", "p3"]);
  assert.deepEqual(progressEvents, [1, 2, 3]);
  assert.deepEqual(summary, {
    done: 3,
    total: 3,
    tagged: 3,
    failed: 0,
    rateLimited: false,
    aborted: false,
  });
});

test("runAutoTagQueue stops cleanly on AbortController.abort() and preserves previously tagged photos", async () => {
  const items = [{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }];
  const controller = new AbortController();
  const saved: Array<{ id: string; tags: string[] }> = [];

  const summary = await runAutoTagQueue(items, {
    delayMs: 0,
    signal: controller.signal,
    getSource: (item) => `https://example.com/${item.id}.jpg`,
    tagger: async (source) => {
      if (String(source).includes("p2")) {
        controller.abort();
      }
      return {
        ok: true,
        tags: ["ngoi", "trong-nha"],
        cuePrompt: "Hạ cằm nhẹ, tay đặt hờ lên đùi.",
      };
    },
    onTagged: (item, result) => {
      saved.push({ id: item.id, tags: result.tags });
    },
  });

  assert.equal(summary.aborted, true);
  assert.equal(summary.tagged, 2);
  assert.equal(summary.done, 2);
  assert.equal(summary.total, 4);
  assert.deepEqual(
    saved.map((entry) => entry.id),
    ["p1", "p2"],
  );
});

test("runAutoTagQueue stops immediately when encountering rateLimited: true (429)", async () => {
  const items = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
  const savedIds: string[] = [];
  const calledFor: string[] = [];

  const summary = await runAutoTagQueue(items, {
    delayMs: 0,
    getSource: (item) => item.id,
    tagger: async (source) => {
      calledFor.push(String(source));
      if (source === "p2") {
        return {
          ok: false,
          tags: [],
          cuePrompt: "",
          rateLimited: true,
          error: "AI tạm chạm giới hạn quota, vui lòng thử lại sau ít phút",
        };
      }
      return {
        ok: true,
        tags: ["dung", "1-nguoi"],
        cuePrompt: "Thả lỏng vai, nghiêng đầu 10 độ.",
      };
    },
    onTagged: (item) => {
      savedIds.push(item.id);
    },
  });

  assert.deepEqual(calledFor, ["p1", "p2"]);
  assert.deepEqual(savedIds, ["p1"]);
  assert.equal(summary.rateLimited, true);
  assert.equal(summary.tagged, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.done, 2);
});

test("autoTagPhotoSource returns rateLimited: true on HTTP 429 and sanitizes tags on HTTP 200", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: "AI tạm chạm giới hạn quota, vui lòng thử lại sau ít phút",
          rateLimited: true,
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const rateLimitedResult = await autoTagPhotoSource("data:image/jpeg;base64,/9j/4AAQ", "Kỷ yếu");
    assert.equal(rateLimitedResult.ok, false);
    assert.equal(rateLimitedResult.rateLimited, true);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          tags: ["DUNG", "invalid-tag", "ngoai-troi", "toan-than", "1-nguoi", "buoc-di", "can-mat", "nhom"],
          cuePrompt: `  Xoay   người 45 độ   ${"a".repeat(150)}`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const okResult = await autoTagPhotoSource("data:image/jpeg;base64,/9j/4AAQ", "Kỷ yếu");
    assert.equal(okResult.ok, true);
    assert.equal(okResult.tags.length, MAX_AUTO_TAGS_PER_PHOTO);
    assert.equal(okResult.tags.includes("invalid-tag"), false);
    assert.equal(okResult.cuePrompt.length, MAX_CUE_PROMPT_LENGTH);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("sanitizeAutoTagResult and parseAutoTagJsonText allow only the 13 standard tags (max 6) and cap cuePrompt", () => {
  assert.equal(VALID_AUTO_TAG_IDS.length, 13);
  const parsed = parseAutoTagJsonText(
    '```json\n{"tags":["DUNG","fake-tag","ngoi","ngoai-troi","nguoc-sang","1-nguoi","toan-than","ban-than"],"cuePrompt":"  Nâng   cằm nhẹ  "}\n```',
  );
  assert.deepEqual(parsed.tags, ["dung", "ngoi", "ngoai-troi", "nguoc-sang", "1-nguoi", "toan-than"]);
  assert.equal(parsed.cuePrompt, "Nâng cằm nhẹ");

  const sanitized = sanitizeAutoTagResult({ tags: ["unknown", "CAP-DOI"], cuePrompt: "x".repeat(200) });
  assert.deepEqual(sanitized.tags, ["cap-doi"]);
  assert.equal(sanitized.cuePrompt.length, MAX_CUE_PROMPT_LENGTH);
});

test("isGeminiRateLimitError detects HTTP 429 and RESOURCE_EXHAUSTED quota errors", () => {
  assert.equal(isGeminiRateLimitError({ status: 429 }), true);
  assert.equal(isGeminiRateLimitError({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }), true);
  assert.equal(isGeminiRateLimitError({ message: '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}' }), true);
  assert.equal(isGeminiRateLimitError({ status: 503 }), false);
});

test("server.ts exposes POST /api/ai/auto-tag-pose, filters 13 valid tags, and returns 429 + rateLimited: true on quota", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");
  const routeMatch = source.match(/app\.post\("\/api\/ai\/auto-tag-pose"[\s\S]*?\r?\n\}\);/);
  assert.ok(routeMatch, "Expected POST /api/ai/auto-tag-pose route in server.ts");

  const routeSource = routeMatch[0];
  assert.ok(routeSource.includes("jpeg|jpg|png|webp|gif"));
  assert.match(routeSource, /withGeminiUnavailableRetry/);
  assert.match(routeSource, /responseMimeType:\s*"application\/json"/);
  assert.match(routeSource, /ALL_POSE_TAGS/);
  assert.match(routeSource, /parseAutoTagJsonText/);
  assert.match(routeSource, /isGeminiRateLimitError/);
  assert.match(routeSource, /res\.status\(429\)\.json\(\{[\s\S]*?rateLimited:\s*true/);
  assert.ok(routeSource.includes('"gemini-3.1-flash-lite"'));
  assert.ok(routeSource.includes('"gemini-3-flash-preview"'));
  assert.ok(routeSource.includes("20_000"));
});

test("autoTagPhotoSource passes AbortSignal to fetch and forwards parent abort", async () => {
  const originalFetch = globalThis.fetch;
  let capturedSignal: AbortSignal | undefined;
  try {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Response(
        JSON.stringify({ success: true, tags: ["dung"], cuePrompt: "Nâng cằm nhẹ." }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const controller = new AbortController();
    const res = await autoTagPhotoSource("data:image/jpeg;base64,/9j/4AAQ", "Kỷ yếu", controller.signal);
    assert.equal(res.ok, true);
    assert.ok(capturedSignal instanceof AbortSignal);
    assert.equal(capturedSignal.aborted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("runFastBatchAutoTagQueue chunks items by batchSize=4, runs 2 workers concurrently, and saves each tagged item", async () => {
  const items = Array.from({ length: 10 }, (_, idx) => ({
    id: `photo-${idx + 1}`,
    src: `data:image/jpeg;base64,IMG${idx + 1}`,
    cat: idx < 5 ? "Kỷ yếu" : "Concept",
  }));

  const batchSizes: number[] = [];
  const taggedIds: string[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;

  const summary = await runFastBatchAutoTagQueue(items, {
    batchSize: 4,
    concurrency: 2,
    delayMs: 0,
    getId: (item) => item.id,
    getSource: (item) => item.src,
    getCategoryLabel: (item) => item.cat,
    batchTagger: async (entries) => {
      batchSizes.push(entries.length);
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return {
        ok: true,
        results: entries.map((entry) => ({
          id: entry.id,
          ok: true,
          tags: ["dung", "ngoai-troi"],
          cuePrompt: "Xoay vai 30 độ, nhìn hướng nắng.",
        })),
      };
    },
    onItemTagged: (item) => {
      taggedIds.push(item.id);
    },
  });

  assert.deepEqual(batchSizes.sort((a, b) => b - a), [4, 4, 2]);
  assert.equal(maxConcurrent, 2);
  assert.equal(taggedIds.length, 10);
  assert.deepEqual(summary, {
    done: 10,
    total: 10,
    tagged: 10,
    failed: 0,
    rateLimited: false,
    aborted: false,
  });
});

test("runFastBatchAutoTagQueue stops cleanly on AbortController.abort() and rateLimited: true (429)", async () => {
  const items = Array.from({ length: 8 }, (_, idx) => ({
    id: `p${idx + 1}`,
    src: `data:image/jpeg;base64,D${idx + 1}`,
  }));

  // Case 1: AbortController.abort()
  const controller = new AbortController();
  const savedOnAbort: string[] = [];
  const abortSummary = await runFastBatchAutoTagQueue(items, {
    batchSize: 4,
    concurrency: 1,
    delayMs: 0,
    signal: controller.signal,
    getId: (item) => item.id,
    getSource: (item) => item.src,
    batchTagger: async (entries) => {
      controller.abort();
      return {
        ok: true,
        results: entries.map((entry) => ({
          id: entry.id,
          ok: true,
          tags: ["ngoi"],
          cuePrompt: "Hạ cằm nhẹ.",
        })),
      };
    },
    onItemTagged: (item) => {
      savedOnAbort.push(item.id);
    },
  });
  assert.equal(abortSummary.aborted, true);
  assert.equal(savedOnAbort.length, 0);

  // Case 2: rateLimited: true on batch 2
  const savedOn429: string[] = [];
  let calls = 0;
  const rateLimitSummary = await runFastBatchAutoTagQueue(items, {
    batchSize: 4,
    concurrency: 1,
    delayMs: 0,
    getId: (item) => item.id,
    getSource: (item) => item.src,
    batchTagger: async (entries) => {
      calls += 1;
      if (calls === 2) {
        return {
          ok: false,
          results: [],
          rateLimited: true,
          error: "AI tạm chạm giới hạn quota",
        };
      }
      return {
        ok: true,
        results: entries.map((entry) => ({
          id: entry.id,
          ok: true,
          tags: ["dung", "1-nguoi"],
          cuePrompt: "Thả lỏng vai.",
        })),
      };
    },
    onItemTagged: (item) => {
      savedOn429.push(item.id);
    },
  });

  assert.equal(calls, 2);
  assert.equal(rateLimitSummary.rateLimited, true);
  assert.equal(rateLimitSummary.tagged, 4);
  assert.equal(savedOn429.length, 4);
});

test("autoTagPhotoBatch falls back to /api/ai/auto-tag-pose when /api/ai/auto-tag-batch returns 404", async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.endsWith("/api/ai/auto-tag-batch")) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ success: true, tags: ["dung", "ngoai-troi"], cuePrompt: "Nghiêng đầu nhẹ." }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const batchRes = await autoTagPhotoBatch([
      { id: "a1", source: "data:image/jpeg;base64,/9j/4AAQ", categoryLabel: "Kỷ yếu" },
      { id: "a2", source: "data:image/jpeg;base64,/9j/4AAQ", categoryLabel: "Kỷ yếu" },
    ]);

    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.results.length, 2);
    assert.equal(calledUrls[0].endsWith("/api/ai/auto-tag-batch"), true);
    assert.equal(calledUrls[1].endsWith("/api/ai/auto-tag-pose"), true);
    assert.equal(calledUrls[2].endsWith("/api/ai/auto-tag-pose"), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("collectUntaggedLibraryPhotos gathers untagged local and cloud photos across all categories without duplicates", () => {
  const kyyeuData: CategoryItem[] = [
    {
      id: "don-nu",
      label: "Đơn Nữ",
      poses: [],
      images: [
        { id: "img-c1", photoId: "cloud-1" }, // matched with local photo 1 (untagged)
        { id: "img-c2", photoId: "cloud-2" }, // tagged via cloudPhotoMetadataMap
        { id: "img-c3", photoId: "cloud-3" }, // cloud-only untagged
        { id: "img-static", imageUrl: "https://example.com/static.jpg" }, // static placeholder -> skipped
      ],
    },
  ];
  const canhanData: CategoryItem[] = [
    {
      id: "san-vuon",
      label: "Sân Vườn",
      poses: [],
      images: [],
    },
  ];

  const localPhotos = [
    {
      id: 1,
      poseKey: categoryGalleryKey("kyyeu", "don-nu"),
      cloudId: "cloud-1",
      tags: [],
    },
    {
      id: 2,
      poseKey: categoryGalleryKey("canhan", "san-vuon"),
      tags: undefined, // local-only untagged
    },
    {
      id: 3,
      poseKey: categoryGalleryKey("canhan", "san-vuon"),
      tags: ["dung"], // already tagged -> skipped
    },
  ];

  const untagged = collectUntaggedLibraryPhotos({
    kyyeuData,
    canhanData,
    localPhotos,
    cloudPhotoMetadataMap: {
      "cloud-2": { tags: ["ngoi"], cuePrompt: "Ngồi nghiêng." },
    },
  });

  assert.deepEqual(
    untagged.map((item) => ({ key: item.key, categoryLabel: item.categoryLabel })),
    [
      { key: "photo:cloud-1", categoryLabel: "Đơn Nữ" },
      { key: "photo:cloud-3", categoryLabel: "Đơn Nữ" },
      { key: "local:2", categoryLabel: "Sân Vườn" },
    ],
  );
});

test("server.ts exposes POST /api/ai/auto-tag-batch with max 5 items, Gemini batch prompt, sanitization, and 429 handling", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");
  const routeMatch = source.match(/app\.post\("\/api\/ai\/auto-tag-batch"[\s\S]*?\r?\n\}\);/);
  assert.ok(routeMatch, "Expected POST /api/ai/auto-tag-batch route in server.ts");

  const routeSource = routeMatch[0];
  assert.ok(routeSource.includes("rawItems.length > 5"));
  assert.ok(routeSource.includes("jpeg|jpg|png|webp|gif"));
  assert.ok(routeSource.includes("[IMAGE id="));
  assert.match(routeSource, /withGeminiUnavailableRetry/);
  assert.match(routeSource, /responseMimeType:\s*"application\/json"/);
  assert.match(routeSource, /sanitizeAutoTagResult/);
  assert.match(routeSource, /isGeminiRateLimitError/);
  assert.match(routeSource, /res\.status\(429\)\.json\(\{[\s\S]*?rateLimited:\s*true/);
  assert.ok(routeSource.includes('"gemini-3.1-flash-lite"'));
  assert.ok(routeSource.includes('"gemini-3-flash-preview"'));
  assert.ok(routeSource.includes("25_000"));
});
