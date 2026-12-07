import type { Role } from "./roles";
import { PROGRAMMATEUR_SEES_SAMPLE_PHOTOS } from "./lab-proposals";

/**
 * « Photos du prélèvement » (lot 8, B1 — LOT8-AVANCEMENT.md §3): up to six
 * photos per sample line of a visit — the bottle, the product, the place —
 * taken by the préleveur on his phone. Pure and client-safe: the routes
 * decide with it, the screens read its limits and links, the tests pin it.
 *
 * A photo of a labelled bottle or of the client's premises names the client:
 * the blind bench (TECHNICIEN) never sees one, nor the accounting, the stock
 * or the portal (`sample-photo-guards.test.ts` reads the sources for it).
 * The access model is the signed protocol's (`protocol-photo-access.ts`): a
 * préleveur sees the photos of his own visits only, with the same 404 as
 * `GET /api/series/[id]` for anyone else's.
 */

/** Six photos per line, at most (the laboratory's mock-up, « n / 6 »). */
export const SAMPLE_PHOTO_MAX_PER_LINE = 6;

/** The photo as the phone sends it (1600 px, JPEG q≈0.75: ≈ 150–300 KB). */
export const SAMPLE_PHOTO_MAX_BYTES = 1_500_000;
/** Its thumbnail (320 px, q≈0.7: ≈ 15–30 KB). */
export const SAMPLE_PHOTO_THUMB_MAX_BYTES = 150_000;
/** The whole request, refused (413) before it is parsed when it says more. */
export const SAMPLE_PHOTO_REQUEST_MAX_BYTES = 2_000_000;

/** The pixel bounds the server accepts, each side. */
export const SAMPLE_PHOTO_DIMENSIONS = { min: 64, max: 4096 } as const;
export const SAMPLE_PHOTO_THUMB_DIMENSIONS = { min: 16, max: 640 } as const;

/** The roles that may ever see the photos — the préleveur his own visits only. */
const VIEW_ROLES: readonly Role[] = [
  "PRELEVEUR",
  "RECEPTIONNISTE",
  "VALIDATEUR",
  "DIRECTION",
  "GESTIONNAIRE",
  "ADMIN",
  // Lot 8, Q3: the responsable des paramètres, once the laboratory says so.
  ...(PROGRAMMATEUR_SEES_SAMPLE_PHOTOS ? (["PROGRAMMATEUR"] as const) : []),
];

/** The roles that add or delete a photo: the préleveur (own visit, until the reception), the reception, the administrator. */
export const SAMPLE_PHOTO_EDIT_ROLES = ["PRELEVEUR", "RECEPTIONNISTE", "ADMIN"] as const satisfies readonly Role[];

/** Whether a role may ever see a « Photo du prélèvement ». Never the bench, the accounting, the stock, the portal. */
export function canSeeSamplePhotos(role: Role): boolean {
  return VIEW_ROLES.includes(role);
}

export type SamplePhotoAccess = "ALLOWED" | "FORBIDDEN" | "NOT_FOUND";

/**
 * The decision for one viewer and one série: FORBIDDEN (403) for a role that
 * never sees the photos, NOT_FOUND (404) for a préleveur's look at another
 * préleveur's visit — not his, so it does not exist for him.
 */
export function samplePhotoAccess(
  viewer: { id: string; role: Role },
  serie: { createdById: string }
): SamplePhotoAccess {
  if (!canSeeSamplePhotos(viewer.role)) return "FORBIDDEN";
  if (viewer.role === "PRELEVEUR" && serie.createdById !== viewer.id) return "NOT_FOUND";
  return "ALLOWED";
}

/** The message a préleveur reads once the série is received. */
export const SAMPLE_PHOTO_LOCKED_MESSAGE =
  "La série est réceptionnée : les photos ne se modifient plus ici. Remettez les photos non envoyées à la réception du laboratoire.";

export type SamplePhotoRefusal = { status: 400 | 403 | 404 | 409; error: string };

/**
 * Why this person may not add or delete a photo on this série, or null.
 * The préleveur: his own visit (404 otherwise), until the reception (409);
 * the reception and the administrator: always; anyone else: 403. A deposit
 * at the counter has no « Photos du prélèvement » (400).
 */
export function samplePhotoEditRefusal(
  viewer: { id: string; role: Role },
  serie: { createdById: string; receivedAt: Date | string | null; kind: string }
): SamplePhotoRefusal | null {
  if (!(SAMPLE_PHOTO_EDIT_ROLES as readonly Role[]).includes(viewer.role)) {
    return { status: 403, error: "Accès refusé." };
  }
  if (viewer.role === "PRELEVEUR" && serie.createdById !== viewer.id) {
    return { status: 404, error: "Série introuvable." };
  }
  if (serie.kind !== "VISITE") {
    return { status: 400, error: "Les photos du prélèvement accompagnent les visites, pas les dépôts au comptoir." };
  }
  if (viewer.role === "PRELEVEUR" && serie.receivedAt !== null) {
    return { status: 409, error: SAMPLE_PHOTO_LOCKED_MESSAGE };
  }
  return null;
}

/** Whether the screen offers « Ajouter » / « Supprimer » to this person on this série. */
export function canEditSamplePhotos(
  viewer: { id: string; role: Role },
  serie: { createdById: string; receivedAt: Date | string | null; kind: string }
): boolean {
  return samplePhotoEditRefusal(viewer, serie) === null;
}

/** The line number of the URL (« Échantillon N »): a whole number 1–999, else null. */
export function parseLineNumber(value: string): number | null {
  if (!/^[1-9]\d{0,2}$/.test(value)) return null;
  return Number(value);
}

/** The first free slot of a line (1..6), or null when the line holds six photos. */
export function nextFreeSlot(used: readonly number[]): number | null {
  for (let slot = 1; slot <= SAMPLE_PHOTO_MAX_PER_LINE; slot += 1) {
    if (!used.includes(slot)) return slot;
  }
  return null;
}

/** The message of the seventh photo. */
export const SAMPLE_PHOTO_FULL_MESSAGE = `${SAMPLE_PHOTO_MAX_PER_LINE} photos maximum par échantillon.`;

export type SamplePhotoSize = "thumb" | "full";

/** The one path every screen uses for a photo (the full image opens in a new tab). */
export function samplePhotoHref(photoId: string, size: SamplePhotoSize = "full"): string {
  const base = `/api/sample-photos/${encodeURIComponent(photoId)}`;
  return size === "thumb" ? `${base}?size=thumb` : base;
}

/** The upload path of one line. */
export function linePhotosHref(serieId: string, lineNumber: number): string {
  return `/api/series/${encodeURIComponent(serieId)}/lines/${lineNumber}/photos`;
}

/** One photo as a screen shows it (JSON-ready: the date as an ISO string). */
export type LinePhotoSummary = {
  id: string;
  lineNumber: number;
  slot: number;
  width: number;
  height: number;
  createdAt: string;
};

/** The photos grouped by line number, for a page that lists the lines. */
export function photosByLine(photos: readonly LinePhotoSummary[]): Record<number, LinePhotoSummary[]> {
  const out: Record<number, LinePhotoSummary[]> = {};
  for (const photo of photos) (out[photo.lineNumber] ??= []).push(photo);
  return out;
}

// ---- the stored file --------------------------------------------------------

/** A photo's id: generated by the server (lowercase letters and digits) — never user input. */
export const PHOTO_ID = /^[a-z0-9]{20,40}$/;

/** « AAAA/MM/<id> »: where the photo's two files live under SAMPLE_PHOTO_DIR. */
export function photoStorageKey(id: string, at: Date): string {
  if (!PHOTO_ID.test(id)) throw new Error("invalid photo id");
  const year = String(at.getUTCFullYear()).padStart(4, "0");
  const month = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `${year}/${month}/${id}`;
}

/** A storage key exactly as `photoStorageKey` writes it (nothing else is ever joined to the folder). */
export const STORAGE_KEY = /^\d{4}\/(0[1-9]|1[0-2])\/[a-z0-9]{20,40}$/;

// ---- the JPEG bytes ------------------------------------------------------------

export type JpegInfo = { ok: true; width: number; height: number } | { ok: false; error: string };

const NOT_A_JPEG = "Le fichier n'est pas une photo JPEG valide.";

/** The SOF markers of the JPEGs a phone or a canvas writes: baseline, extended, progressive (Huffman). */
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2]);
/** Every other SOF (lossless, arithmetic, hierarchical): refused. */
const OTHER_SOF_MARKERS = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

type Segment = { marker: number; start: number; end: number };

/**
 * The header segments of a JPEG, from SOI to SOS included (`start` at the
 * 0xFF of the marker, `end` past the segment), or null when the structure
 * is broken. The entropy-coded data after SOS is not walked.
 */
function headerSegments(bytes: Uint8Array): { segments: Segment[]; scanStart: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const segments: Segment[] = [];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    // Fill bytes (0xFF 0xFF …) before a marker are allowed.
    let j = i + 1;
    while (j < bytes.length && bytes[j] === 0xff) j += 1;
    if (j >= bytes.length) return null;
    const marker = bytes[j];
    // Markers without a length: TEM, RST0–7. SOI / EOI here: broken.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      segments.push({ marker, start: i, end: j + 1 });
      i = j + 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) return null;
    if (j + 2 >= bytes.length) return null;
    const length = (bytes[j + 1] << 8) | bytes[j + 2];
    if (length < 2) return null;
    const end = j + 1 + length;
    if (end > bytes.length) return null;
    segments.push({ marker, start: i, end });
    if (marker === 0xda) return { segments, scanStart: end };
    i = end;
  }
  return null;
}

/**
 * Whether the bytes are a JPEG the laboratory keeps, and its size in pixels.
 * Refused: anything that does not start with FF D8 FF and end with FF D9 (a
 * PNG, a WebP, an HTML or SVG page renamed, a truncated upload), a header
 * that does not parse, a JPEG kind no phone writes, and a size outside the
 * bounds. Checked on the bytes, never on the declared type or name.
 */
export function sniffJpeg(bytes: Uint8Array, bounds: { min: number; max: number } = SAMPLE_PHOTO_DIMENSIONS): JpegInfo {
  if (bytes.length < 128 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return { ok: false, error: NOT_A_JPEG };
  }
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return { ok: false, error: NOT_A_JPEG };
  const header = headerSegments(bytes);
  if (!header) return { ok: false, error: NOT_A_JPEG };
  const sof = header.segments.find((segment) => SOF_MARKERS.has(segment.marker) || OTHER_SOF_MARKERS.has(segment.marker));
  if (!sof || !SOF_MARKERS.has(sof.marker) || sof.end - sof.start < 10) return { ok: false, error: NOT_A_JPEG };
  const height = (bytes[sof.start + 5] << 8) | bytes[sof.start + 6];
  const width = (bytes[sof.start + 7] << 8) | bytes[sof.start + 8];
  if (width < bounds.min || height < bounds.min || width > bounds.max || height > bounds.max) {
    return {
      ok: false,
      error: `Taille de photo refusée (${width} × ${height} px) : entre ${bounds.min} et ${bounds.max} px de côté.`,
    };
  }
  return { ok: true, width, height };
}

/**
 * Kept from the header: what decodes the image — the quantisation and
 * Huffman tables, the frame, the restart interval — plus APP0 (JFIF, the
 * pixel density) and APP14 (Adobe: the colour transform, without which a
 * CMYK file decodes with wrong colours; it carries no personal data).
 * Dropped: APP1 (EXIF — the GPS position, the phone's model, the date —,
 * XMP), APP2–APP13 and APP15 (ICC, makers' notes, Photoshop IPTC…) and the
 * comments (COM).
 */
function keptSegment(marker: number): boolean {
  if (marker === 0xe0 || marker === 0xee) return true;
  if (marker >= 0xe1 && marker <= 0xef) return false;
  return marker !== 0xfe;
}

/**
 * The JPEG without its metadata (see `keptSegment`): the image data is
 * copied unchanged. The phone's re-encoding already drops them; this makes
 * a direct upload through the API just as clean. Idempotent. Call it on
 * bytes `sniffJpeg` accepted; anything else is returned unchanged.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  const header = headerSegments(bytes);
  if (!header) return bytes;
  const kept = header.segments.filter((segment) => keptSegment(segment.marker));
  const size = 2 + kept.reduce((sum, segment) => sum + (segment.end - segment.start), 0) + (bytes.length - header.scanStart);
  const out = new Uint8Array(size);
  out[0] = 0xff;
  out[1] = 0xd8;
  let at = 2;
  for (const segment of kept) {
    out.set(bytes.subarray(segment.start, segment.end), at);
    at += segment.end - segment.start;
  }
  out.set(bytes.subarray(header.scanStart), at);
  return out;
}

// ---- the orphan sweep -------------------------------------------------------

export type PhotoSweepPlan = {
  /** Files under the folder with no row (a purge, a crash between the file and the row). */
  orphanFiles: string[];
  /** Rows whose full-size file is missing. */
  rowsWithoutFile: { id: string; storageKey: string }[];
  /** Leftover « *.tmp » of an interrupted write. */
  temporaryFiles: string[];
};

/**
 * What `scripts/sweep-sample-photos.ts` reports: `files` are the paths
 * under SAMPLE_PHOTO_DIR (« 2026/12/<id>.jpg », « …thumb.jpg »), with « / ».
 */
export function photoSweepPlan(files: readonly string[], rows: readonly { id: string; storageKey: string }[]): PhotoSweepPlan {
  const expected = new Set(rows.flatMap((row) => [`${row.storageKey}.jpg`, `${row.storageKey}.thumb.jpg`]));
  const present = new Set(files);
  return {
    orphanFiles: files.filter((file) => !file.endsWith(".tmp") && !expected.has(file)).sort(),
    rowsWithoutFile: rows.filter((row) => !present.has(`${row.storageKey}.jpg`)),
    temporaryFiles: files.filter((file) => file.endsWith(".tmp")).sort(),
  };
}
