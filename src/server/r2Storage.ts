import { createHash, createHmac } from "crypto";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl?: string;
}

export function getR2Config(): R2Config | null {
  const accountId = (process.env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = (process.env.R2_BUCKET || "").trim();
  const rawPublicUrl = (process.env.R2_PUBLIC_URL || "").trim();
  const publicUrl = rawPublicUrl ? rawPublicUrl.replace(/\/+$/, "") : undefined;

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    ...(publicUrl ? { publicUrl } : {}),
  };
}

export function isR2Enabled(): boolean {
  return getR2Config() !== null;
}

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

export function buildR2ObjectKey(photoId: string, mime: string): string {
  const safeId = photoId.trim().replace(/[^A-Za-z0-9._-]/g, "_") || `photo_${Date.now()}`;
  const normalizedMime = (mime || "").split(";")[0].trim().toLowerCase();
  const ext = MIME_TO_EXT[normalizedMime] || "jpg";
  return `photos/${safeId}.${ext}`;
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeR2Path(bucket: string, key: string): string {
  const encodedBucket = encodeURIComponent(bucket);
  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/${encodedBucket}/${encodedKey}`;
}

function signR2Request(options: {
  config: R2Config;
  method: "GET" | "PUT" | "DELETE";
  key: string;
  payload: Buffer;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const { config, method, key, payload, contentType } = options;
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = encodeR2Path(config.bucket, key);
  const url = `https://${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";
  const payloadHash = sha256Hex(payload);

  const headerEntries: Array<[string, string]> = [
    ["host", host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (contentType) {
    headerEntries.push(["content-type", contentType]);
  }
  headerEntries.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = headerEntries.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = headerEntries.map(([k]) => k).join(";");

  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers: Record<string, string> = {
    Authorization: authorization,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  return { url, headers };
}

export async function uploadBufferToR2(
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ key: string; publicUrl?: string }> {
  const config = getR2Config();
  if (!config) {
    throw new Error("Cloudflare R2 is not configured.");
  }

  const { url, headers } = signR2Request({
    config,
    method: "PUT",
    key,
    payload: buffer,
    contentType,
  });

  const response = await fetch(url, {
    method: "PUT",
    headers,
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`R2 upload failed (${response.status}): ${detail.slice(0, 200)}`);
  }

  return {
    key,
    ...(config.publicUrl ? { publicUrl: `${config.publicUrl}/${key}` } : {}),
  };
}

export async function fetchObjectFromR2(
  key: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const config = getR2Config();
  if (!config) return null;

  const { url, headers } = signR2Request({
    config,
    method: "GET",
    key,
    payload: Buffer.alloc(0),
  });

  const response = await fetch(url, {
    method: "GET",
    headers,
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`R2 fetch failed (${response.status})`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const contentType = response.headers.get("content-type")?.split(";")[0].trim() || "image/jpeg";
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
  };
}

export async function deleteObjectFromR2(key: string): Promise<boolean> {
  const config = getR2Config();
  if (!config || !key) return false;

  try {
    const { url, headers } = signR2Request({
      config,
      method: "DELETE",
      key,
      payload: Buffer.alloc(0),
    });

    const response = await fetch(url, {
      method: "DELETE",
      headers,
    });

    return response.ok || response.status === 404;
  } catch (err) {
    console.warn("[R2] Best-effort delete failed:", err);
    return false;
  }
}
