import { espaceInit, type Espace } from "@/lib/capacity";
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
  | { ok: false; status: number; error: string; permanent: boolean };

/**
 * Whether the server's refusal will come back on every resend: a 4xx — the
 * line already holds six photos (409), the série received (409), a photo it
 * cannot read or whose thumbnail is too small (400), too large (413), a
 * visit gone (404), a role refused (403). Not: the network (0), the server
 * (5xx), a session to open again (401), a timeout (408), too many requests (429).
 */
export function isPermanentPhotoRefusal(status: number): boolean {
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

/** Shown under a refusal that will never pass: the photo can only leave the phone. */
export const PHOTO_NEVER_ACCEPTED_HINT = "Cette photo ne sera jamais acceptée : retirez-la de ce téléphone.";

export async function uploadLinePhoto(
  serieId: string,
  lineNumber: number,
  photo: { full: Blob; thumb: Blob },
  /** Lot 9: the space the screen works in (the préleveur's keeps his own-visit rules). */
  espace?: Espace
): Promise<UploadResult> {
  const body = new FormData();
  body.append("file", photo.full, "photo.jpg");
  body.append("thumb", photo.thumb, "vignette.jpg");
  const init: RequestInit = { method: "POST", body };
  try {
    const response = await fetch(linePhotosHref(serieId, lineNumber), espace ? espaceInit(espace, init) : init);
    const data = (await response.json().catch(() => null)) as (LinePhotoSummary & { error?: string }) | null;
    if (!response.ok || !data) {
      return {
        ok: false,
        status: response.status,
        error: data?.error ?? "L'envoi de la photo a échoué. Réessayez.",
        permanent: isPermanentPhotoRefusal(response.status),
      };
    }
    return { ok: true, photo: data };
  } catch {
    return { ok: false, status: 0, error: "Réseau indisponible : la photo n'est pas partie. Réessayez.", permanent: false };
  }
}
