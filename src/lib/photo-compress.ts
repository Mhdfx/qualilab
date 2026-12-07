/**
 * A phone photo made ready to send (lot 8, B2 — browser only): turned the
 * right way up (the EXIF orientation applied), shrunk to 1600 px on its
 * longest side, re-encoded as JPEG (q 0.75 ≈ 150–300 KB), with a 320 px
 * thumbnail (q 0.7 ≈ 15–30 KB). Blobs, never data URIs (no base64 cost on a
 * weak network). Re-encoding through a canvas also drops every metadata —
 * the GPS position included —, and turns a PNG, a WebP or an iPhone HEIC
 * the browser can decode into a JPEG. A file the browser cannot decode
 * (HEIC on Android Chrome, a document) raises `PhotoUnreadableError`.
 */

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.75;
export const THUMB_MAX_SIDE = 320;
export const THUMB_QUALITY = 0.7;

export const PHOTO_UNREADABLE_MESSAGE =
  "Photo illisible : choisissez une photo (JPEG, PNG ou WebP) prise avec l'appareil ou depuis la galerie.";

export class PhotoUnreadableError extends Error {
  constructor() {
    super(PHOTO_UNREADABLE_MESSAGE);
    this.name = "PhotoUnreadableError";
  }
}

export type CompressedPhoto = { full: Blob; thumb: Blob; width: number; height: number };

type Drawable = { source: CanvasImageSource; width: number; height: number; release: () => void };

/** The size that fits `max` on the longest side, never enlarged. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Decoded with its EXIF orientation applied: `createImageBitmap`, else an <img> (older Safari). */
async function decode(file: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Fall through to the <img> path: some browsers refuse the options bag.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new PhotoUnreadableError();
    // A decoded <img> already honours the orientation (`image-orientation: from-image`, the CSS default).
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new PhotoUnreadableError();
  }
}

function encode(source: Drawable, size: { width: number; height: number }, quality: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new PhotoUnreadableError());
  // A transparent PNG would turn black in a JPEG: white behind it.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source.source, 0, 0, size.width, size.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new PhotoUnreadableError())), "image/jpeg", quality);
  });
}

/** The photo and its thumbnail, ready for `POST /api/series/[id]/lines/[line]/photos`. */
export async function compressPhoto(file: Blob): Promise<CompressedPhoto> {
  const drawable = await decode(file);
  try {
    const size = fitWithin(drawable.width, drawable.height, PHOTO_MAX_SIDE);
    const [full, thumb] = await Promise.all([
      encode(drawable, size, PHOTO_QUALITY),
      encode(drawable, fitWithin(drawable.width, drawable.height, THUMB_MAX_SIDE), THUMB_QUALITY),
    ]);
    return { full, thumb, width: size.width, height: size.height };
  } finally {
    drawable.release();
  }
}
