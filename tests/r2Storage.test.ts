import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { buildR2ObjectKey, getR2Config, isR2Enabled } from "../src/server/r2Storage";

test("isR2Enabled returns false when required R2 env vars are missing and true when configured", () => {
  const keys = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_URL"] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }

  try {
    assert.equal(isR2Enabled(), false);
    assert.equal(getR2Config(), null);

    process.env.R2_ACCOUNT_ID = "acc123";
    process.env.R2_ACCESS_KEY_ID = "key123";
    process.env.R2_SECRET_ACCESS_KEY = "sec123";
    assert.equal(isR2Enabled(), false); // missing R2_BUCKET

    process.env.R2_BUCKET = "posing-art-bucket";
    process.env.R2_PUBLIC_URL = "https://cdn.example.com///";
    assert.equal(isR2Enabled(), true);
    const config = getR2Config();
    assert.ok(config);
    assert.equal(config.publicUrl, "https://cdn.example.com");
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("buildR2ObjectKey maps MIME types to proper extensions and sanitizes photoId", () => {
  assert.equal(buildR2ObjectKey("cloud_photo_123", "image/jpeg"), "photos/cloud_photo_123.jpg");
  assert.equal(buildR2ObjectKey("cloud_photo_124", "image/jpg"), "photos/cloud_photo_124.jpg");
  assert.equal(buildR2ObjectKey("cloud_photo_125", "image/png"), "photos/cloud_photo_125.png");
  assert.equal(buildR2ObjectKey("cloud_photo_126", "image/webp"), "photos/cloud_photo_126.webp");
  assert.equal(buildR2ObjectKey("cloud_photo_127", "image/gif"), "photos/cloud_photo_127.gif");
  assert.equal(buildR2ObjectKey("cloud_photo_128", "image/avif"), "photos/cloud_photo_128.avif");
  assert.equal(buildR2ObjectKey("bad/id?x=1", "image/jpeg"), "photos/bad_id_x_1.jpg");
});

test("server.ts supports R2 Dual-Read, safe MongoDB fallback, and Admin POST /api/cloud/admin/migrate-to-r2", () => {
  const serverPath = path.resolve(process.cwd(), "server.ts");
  const source = fs.readFileSync(serverPath, "utf8");

  // Dual-Read in /content and /image
  const contentRoute = source.match(/app\.get\("\/api\/cloud\/photo\/:id\/content"[\s\S]*?\n\}\)\);/);
  assert.ok(contentRoute, "Expected GET /api/cloud/photo/:id/content route");
  assert.match(contentRoute[0], /photo\.r2Key/);
  assert.match(contentRoute[0], /fetchObjectFromR2/);

  const imageRoute = source.match(/app\.get\("\/api\/cloud\/photo\/:id\/image"[\s\S]*?\n\}\)\);/);
  assert.ok(imageRoute, "Expected GET /api/cloud/photo/:id/image route");
  assert.match(imageRoute[0], /photo\.r2Key/);
  assert.match(imageRoute[0], /fetchObjectFromR2/);

  // Upload fallback to MongoDB Base64 when R2 is disabled or fails
  const uploadRoute = source.match(/app\.post\("\/api\/cloud\/upload-photo"[\s\S]*?\n\}\)\);/);
  assert.ok(uploadRoute, "Expected POST /api/cloud/upload-photo route");
  assert.match(uploadRoute[0], /isR2Enabled\(\)/);
  assert.match(uploadRoute[0], /uploadBufferToR2/);
  assert.match(uploadRoute[0], /storageProvider/);

  // Admin batch migration endpoint
  const migrateRoute = source.match(/app\.post\("\/api\/cloud\/admin\/migrate-to-r2"[\s\S]*?\n\}\)\);/);
  assert.ok(migrateRoute, "Expected POST /api/cloud/admin/migrate-to-r2 route");
  assert.match(migrateRoute[0], /requireAdmin\(req, res\)/);
  assert.match(migrateRoute[0], /\$unset:\s*\{\s*dataUrl:\s*""\s*\}/);
});
