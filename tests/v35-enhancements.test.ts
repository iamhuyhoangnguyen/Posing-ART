import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { CategoryItem } from "../src/types";
import {
  collectPinnedCategoriesOfflineTargets,
  mergeBatchTags,
} from "../src/utils/batchHelpers";

test("mergeBatchTags preserves existing tags, adds new tags, normalizes and deduplicates", () => {
  assert.deepEqual(
    mergeBatchTags(["dung", "ngoai-troi"], ["  NGOAI-TROI ", "Can-Mat", "cap-doi"]),
    ["dung", "ngoai-troi", "can-mat", "cap-doi"],
  );

  assert.deepEqual(
    mergeBatchTags(undefined, ["  ngoi ", "", "   ", "ngoi"]),
    ["ngoi"],
  );

  assert.deepEqual(
    mergeBatchTags(["1-nguoi", "trong-nha"], []),
    ["1-nguoi", "trong-nha"],
  );
});

test("collectPinnedCategoriesOfflineTargets collects pinned Kỷ Yếu & Concept categories with cloud photos and skips unpinned or empty ones", () => {
  const kyyeuData: CategoryItem[] = [
    {
      id: "kyyeu-nu",
      label: "Đơn Nữ",
      poses: [],
      images: [
        { id: "s1", imageUrl: "/static-1.jpg" },
        { id: "c1", photoId: "cloud_k1" },
        { id: "c2", photoId: "cloud_k2" },
        { id: "c2-dup", photoId: "cloud_k2" },
      ],
    },
    {
      id: "kyyeu-empty",
      label: "Chỉ có ảnh tĩnh",
      poses: [],
      images: [{ id: "s2", imageUrl: "/static-2.jpg" }],
    },
    {
      id: "kyyeu-unpinned",
      label: "Chưa ghim",
      poses: [],
      images: [{ id: "c3", photoId: "cloud_k3" }],
    },
  ];

  const canhanData: CategoryItem[] = [
    {
      id: "canhan-cafe",
      label: "Quán Cafe",
      poses: [],
      images: [{ id: "c4", photoId: "cloud_c1" }],
    },
    {
      id: "canhan-unpinned",
      label: "Sân Thượng",
      poses: [],
      images: [{ id: "c5", photoId: "cloud_c2" }],
    },
  ];

  const targets = collectPinnedCategoriesOfflineTargets(
    [
      "canhan:canhan-cafe",
      "kyyeu:kyyeu-empty",
      "kyyeu:kyyeu-nu",
      "kyyeu:non-existent",
    ],
    kyyeuData,
    canhanData,
  );

  assert.deepEqual(targets, [
    {
      section: "canhan",
      categoryId: "canhan-cafe",
      label: "Quán Cafe",
      poseKey: "category-gallery:v3:canhan:canhan-cafe",
      photoIds: ["cloud_c1"],
    },
    {
      section: "kyyeu",
      categoryId: "kyyeu-nu",
      label: "Đơn Nữ",
      poseKey: "category-gallery:v3:kyyeu:kyyeu-nu",
      photoIds: ["cloud_k1", "cloud_k2"],
    },
  ]);
});

test("PwaUpdateBanner.tsx uses registerSW from virtual:pwa-register and cleans up visibilitychange listener", () => {
  const bannerPath = path.resolve(process.cwd(), "src", "components", "PwaUpdateBanner.tsx");
  const source = fs.readFileSync(bannerPath, "utf8");

  assert.match(
    source,
    /import\s*\{\s*registerSW\s*\}\s*from\s*["']virtual:pwa-register["']/,
    "Expected PwaUpdateBanner to import registerSW from virtual:pwa-register",
  );
  assert.match(
    source,
    /registerSW\(\{[\s\S]*?immediate:\s*true[\s\S]*?onNeedRefresh\(\)[\s\S]*?onRegisteredSW\(/,
    "Expected registerSW to configure immediate, onNeedRefresh, and onRegisteredSW",
  );
  assert.match(
    source,
    /document\.addEventListener\(["']visibilitychange["']/,
    "Expected PwaUpdateBanner to register visibilitychange listener",
  );
  assert.match(
    source,
    /document\.removeEventListener\(["']visibilitychange["']/,
    "Expected PwaUpdateBanner to clean up visibilitychange listener on unmount",
  );
});
