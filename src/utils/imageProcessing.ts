const SUPPORTED_UPLOAD_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageBlob(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement on older WebViews / Safari where createImageBitmap fails or rejects options.
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("Image decoding is unavailable in this environment");
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("HTMLImageElement failed to decode image"));
      element.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

export async function compressPhotoBlob(
  input: Blob | string,
  maxEdge = 1200,
  quality = 0.75,
): Promise<Blob> {
  const source = typeof input === "string" ? await (await fetch(input)).blob() : input;
  if (typeof document === "undefined") {
    return source;
  }
  let decoded: DecodedImage | undefined;
  try {
    decoded = await decodeImageBlob(source);
    const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(decoded.width * scale));
    canvas.height = Math.max(1, Math.round(decoded.height * scale));
    const context = canvas.getContext("2d");
    if (!context) {
      console.warn("[Photo upload compression] Canvas context unavailable; uploading original", {
        mime: source.type,
        inputBytes: source.size,
        width: decoded.width,
        height: decoded.height,
      });
      return source;
    }
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!compressed) {
      console.warn("[Photo upload compression] JPEG encoding failed; uploading original", {
        mime: source.type,
        inputBytes: source.size,
        width: decoded.width,
        height: decoded.height,
      });
      return source;
    }
    const isSupportedUploadMime = SUPPORTED_UPLOAD_MIME_TYPES.has((source.type || "").toLowerCase());
    const keptOriginal = isSupportedUploadMime && compressed.size >= source.size;
    const output = keptOriginal ? source : compressed;
    console.info("[Photo upload compression] Completed", {
      inputMime: source.type || "unknown",
      outputMime: output.type || "unknown",
      inputBytes: source.size,
      encodedBytes: compressed.size,
      uploadBytes: output.size,
      originalDimensions: `${decoded.width}x${decoded.height}`,
      outputDimensions: `${canvas.width}x${canvas.height}`,
      keptOriginal,
    });
    return output;
  } catch (error) {
    console.warn("[Photo upload compression] Could not decode or compress; uploading original", {
      mime: source.type,
      inputBytes: source.size,
      error,
    });
    return source;
  } finally {
    decoded?.cleanup();
  }
}

export async function createThumbnailBlob(
  input: Blob,
  maxEdge = 360,
  quality = 0.72,
): Promise<Blob | undefined> {
  if (typeof document === "undefined") {
    return undefined;
  }
  let decoded: DecodedImage | undefined;
  try {
    decoded = await decodeImageBlob(input);
    const scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(decoded.width * scale));
    canvas.height = Math.max(1, Math.round(decoded.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    const thumb = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    return thumb || undefined;
  } catch (error) {
    console.warn("[Thumbnail generation] Failed to create thumbnail:", error);
    return undefined;
  } finally {
    decoded?.cleanup();
  }
}
