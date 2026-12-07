import { linePhotosHref, type LinePhotoSummary } from "./sample-photos";

/**
 * Sends one « Photo du prélèvement » (lot 8, B2 — browser): the photo and
 * its thumbnail, already compressed on the phone, as `multipart/form-data`
 * to `POST /api/series/[id]/lines/[line]/photos`. One photo per request
 * (≤ 2 MB, under nginx's limit), one after the other: a weak network sends
 * what it can, and a failure is retried alone.
 */

export type UploadResult =
  | { ok: true; photo: LinePhotoSummary }
  | { ok: false; status: number; error: string };

export async function uploadLinePhoto(
  serieId: string,
  lineNumber: number,
  photo: { full: Blob; thumb: Blob }
): Promise<UploadResult> {
  const body = new FormData();
  body.append("file", photo.full, "photo.jpg");
  body.append("thumb", photo.thumb, "vignette.jpg");
  try {
    const response = await fetch(linePhotosHref(serieId, lineNumber), { method: "POST", body });
    const data = (await response.json().catch(() => null)) as (LinePhotoSummary & { error?: string }) | null;
    if (!response.ok || !data) {
      return { ok: false, status: response.status, error: data?.error ?? "L'envoi de la photo a échoué. Réessayez." };
    }
    return { ok: true, photo: data };
  } catch {
    return { ok: false, status: 0, error: "Réseau indisponible : la photo n'est pas partie. Réessayez." };
  }
}
