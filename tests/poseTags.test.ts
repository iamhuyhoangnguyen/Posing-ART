import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALL_POSE_TAGS,
  getPoseTagLabel,
  matchesSelectedTags,
  MAX_CUE_PROMPT_LENGTH,
  normalizeCuePrompt,
  normalizePoseTags,
  POSE_TAG_GROUPS,
} from "../src/utils/poseTags";

test("POSE_TAG_GROUPS defines 4 photography groups with 13 standard tags", () => {
  assert.equal(POSE_TAG_GROUPS.length, 4);
  assert.equal(ALL_POSE_TAGS.length, 13);
  assert.equal(getPoseTagLabel("dung"), "Đứng");
  assert.equal(getPoseTagLabel("can-mat"), "Cận mặt");
  assert.equal(getPoseTagLabel("cap-doi"), "Cặp đôi");
  assert.equal(getPoseTagLabel("nguoc-sang"), "Ngược sáng");
  assert.equal(getPoseTagLabel("custom-tag"), "custom-tag");
});

test("normalizePoseTags deduplicates, trims, lowercases, and drops invalid values", () => {
  assert.deepEqual(normalizePoseTags(["  Dung ", "ngoai-troi", "DUNG", "", "   "]), [
    "dung",
    "ngoai-troi",
  ]);
  assert.deepEqual(normalizePoseTags(undefined), []);
});

test("normalizeCuePrompt collapses whitespace and caps length to MAX_CUE_PROMPT_LENGTH", () => {
  assert.equal(
    normalizeCuePrompt("  Nghiêng   vai 45°,\n  cằm hạ nhẹ  "),
    "Nghiêng vai 45°, cằm hạ nhẹ",
  );
  const longText = "a".repeat(MAX_CUE_PROMPT_LENGTH + 50);
  assert.equal(normalizeCuePrompt(longText).length, MAX_CUE_PROMPT_LENGTH);
});

test("matchesSelectedTags enforces AND semantics", () => {
  assert.equal(matchesSelectedTags(undefined, []), true);
  assert.equal(matchesSelectedTags(undefined, ["dung"]), false);
  assert.equal(matchesSelectedTags(["dung", "ngoai-troi", "1-nguoi"], ["dung", "ngoai-troi"]), true);
  assert.equal(matchesSelectedTags(["dung", "ngoai-troi"], ["dung", "trong-nha"]), false);
});

test("server.ts exposes PATCH /api/cloud/photo/:id/metadata guarded by requireUser and withStoreMutation", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");
  const routeMatch = source.match(/app\.patch\("\/api\/cloud\/photo\/:id\/metadata"[\s\S]*?\n\}\)\);/);
  assert.ok(routeMatch, "Expected PATCH /api/cloud/photo/:id/metadata route");
  assert.match(routeMatch[0], /requireUser\(req, res\)/);
  assert.match(routeMatch[0], /withStoreMutation/);
  assert.match(routeMatch[0], /user\.role !== "admin" && !isOwner/);
});
