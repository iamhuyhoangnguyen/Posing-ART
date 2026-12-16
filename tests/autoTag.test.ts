import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { autoTagPhotoSource, runAutoTagQueue } from "../src/services/autoTagService";
import { isGeminiRateLimitError } from "../src/services/geminiRetry";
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
