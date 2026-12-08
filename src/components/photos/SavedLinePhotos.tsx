"use client";

import { espaceInit, type Espace } from "@/lib/capacity";
import { useState } from "react";
import { AlertTriangle, Camera, Loader2, RotateCw, Trash2 } from "lucide-react";
import { compressPhoto, PHOTO_UNREADABLE_MESSAGE } from "@/lib/photo-compress";
import {
  SAMPLE_PHOTO_FULL_MESSAGE,
  SAMPLE_PHOTO_MAX_PER_LINE,
  samplePhotoHref,
  type LinePhotoSummary,
} from "@/lib/sample-photos";
import { PHOTO_NEVER_ACCEPTED_HINT, uploadLinePhoto } from "@/lib/sample-photo-upload";
import { deleteStoredPhotos, type StoredPhoto } from "@/lib/visit-draft-store";
import { PhotoCaptureButtons } from "./PhotoCapture";
import { BlobThumb } from "./BlobThumb";
import { PhotoThumbLink, photoLabel } from "./LinePhotoThumbs";

/**
 * The « Photos du prélèvement » of one line of a saved visit (lot 8, B2/B3):
 * the préleveur's visit page and the reception's série. The photos on the
 * server open full size in a new tab; with `canEdit`, a photo is added
 * (compressed on the phone, sent at once) or deleted (after a confirmation).
 *
 * `pending`: the préleveur's photos of this line still on his phone (taken
 * in the form, not sent — `visit-draft-store.ts`). « Réessayer » sends them;
 * once the série is received the server refuses him, and the screen says to
 * hand them to the reception instead. « Retirer de ce téléphone » (two taps)
 * is always offered — a photo the server will never accept (the line full,
 * a thumbnail too small) would otherwise stay on the phone for good.
 */

type Local = { photo: StoredPhoto; state: "idle" | "sending" | "failed"; error?: string; permanent?: boolean };

export function SavedLinePhotos({
  serieId,
  lineNumber,
  initial,
  canEdit,
  lockedText,
  pendingLockedText,
  pending = [],
  onPendingGone,
  espace,
}: {
  serieId: string;
  lineNumber: number;
  initial: readonly LinePhotoSummary[];
  canEdit: boolean;
  /** Why the photos are read-only here (shown under them when `canEdit` is false). */
  lockedText?: string;
  /** What to do with the photos still on the phone once read-only (« remettez-les à la réception »). */
  pendingLockedText?: string;
  pending?: readonly StoredPhoto[];
  /** A pending photo sent or removed: the parent forgets it. */
  onPendingGone?: (key: string) => void;
  /** Lot 9: the space the screen works in, declared to the server (`ESPACE_HEADER`). */
  espace?: Espace;
}) {
  const [photos, setPhotos] = useState<LinePhotoSummary[]>([...initial]);
  const [local, setLocal] = useState<Record<string, Omit<Local, "photo">>>({});
  const [adding, setAdding] = useState(0);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const remaining = SAMPLE_PHOTO_MAX_PER_LINE - photos.length - adding;

  async function send(photo: { full: Blob; thumb: Blob }): Promise<{ ok: boolean; error?: string; permanent?: boolean }> {
    const result = await uploadLinePhoto(serieId, lineNumber, photo, espace);
    if (!result.ok) return { ok: false, error: result.error, permanent: result.permanent };
    // The same photo sent again answers the one already stored (idempotent): listed once.
    setPhotos((list) => [...list.filter((p) => p.id !== result.photo.id), result.photo].sort((a, b) => a.slot - b.slot));
    return { ok: true };
  }

  async function addFiles(files: File[], refused: number) {
    setError(refused > 0 ? SAMPLE_PHOTO_FULL_MESSAGE : "");
    setAdding((n) => n + files.length);
    for (const file of files) {
      try {
        const compressed = await compressPhoto(file).catch(() => null);
        if (!compressed) {
          setError(PHOTO_UNREADABLE_MESSAGE);
          continue;
        }
        const result = await send(compressed);
        if (!result.ok) setError(result.error ?? "L'envoi de la photo a échoué. Réessayez.");
      } finally {
        setAdding((n) => n - 1);
      }
    }
  }

  async function retry(photo: StoredPhoto) {
    setLocal((all) => ({ ...all, [photo.key]: { state: "sending" } }));
    const result = await send(photo);
    if (result.ok) {
      await deleteStoredPhotos([photo.key]);
      onPendingGone?.(photo.key);
      setLocal((all) => {
        const next = { ...all };
        delete next[photo.key];
        return next;
      });
      return;
    }
    setLocal((all) => ({ ...all, [photo.key]: { state: "failed", error: result.error, permanent: result.permanent } }));
  }

  async function forget(photo: StoredPhoto) {
    await deleteStoredPhotos([photo.key]);
    onPendingGone?.(photo.key);
  }

  async function remove(id: string) {
    setDeleting(id);
    setError("");
    try {
      const response = await fetch(
        samplePhotoHref(id),
        espace ? espaceInit(espace, { method: "DELETE" }) : { method: "DELETE" }
      );
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setError(data?.error ?? "La suppression a échoué. Réessayez.");
        return;
      }
      setPhotos((list) => list.filter((photo) => photo.id !== id));
      setConfirming(null);
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setDeleting(null);
    }
  }

  const titleId = `saved-photos-${serieId}-${lineNumber}`;
  return (
    <section aria-labelledby={titleId} className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id={titleId} className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
          Photos du prélèvement
        </h3>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
          {photos.length} / {SAMPLE_PHOTO_MAX_PER_LINE}
        </span>
      </div>

      {photos.length > 0 || adding > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={`Photos de l'échantillon ${lineNumber}`}>
          {photos.map((photo, index) => (
            <li key={photo.id} className="relative">
              <PhotoThumbLink photo={photo} label={photoLabel(lineNumber, index)} />
              {canEdit && confirming !== photo.id && (
                <button
                  type="button"
                  onClick={() => setConfirming(photo.id)}
                  className="absolute -right-2 -top-2 inline-flex h-11 w-11 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-rose-600 shadow ring-1 ring-slate-200">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="sr-only">Supprimer la {photoLabel(lineNumber, index).toLocaleLowerCase("fr")}</span>
                </button>
              )}
              {canEdit && confirming === photo.id && (
                <div
                  role="group"
                  aria-label={`Supprimer la ${photoLabel(lineNumber, index).toLocaleLowerCase("fr")} ?`}
                  className="mt-1 flex w-20 flex-col gap-1 sm:w-24"
                >
                  <button
                    type="button"
                    onClick={() => void remove(photo.id)}
                    disabled={deleting === photo.id}
                    className="min-h-[44px] rounded-lg bg-rose-600 px-2 text-xs font-semibold text-white transition hover:bg-rose-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-60"
                  >
                    {deleting === photo.id ? "Suppression…" : "Supprimer"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(null)}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    Garder
                  </button>
                </div>
              )}
            </li>
          ))}
          {adding > 0 && (
            <li className="flex h-20 w-20 items-center justify-center rounded-xl bg-white ring-1 ring-slate-200 sm:h-24 sm:w-24">
              <Loader2 className="h-5 w-5 animate-spin text-slate-400 motion-reduce:animate-none" aria-hidden="true" />
              <span className="sr-only">Envoi de la photo…</span>
            </li>
          )}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-slate-500">Aucune photo.</p>
      )}

      {pending.length > 0 && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="flex items-start gap-2 font-medium">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {pending.length} photo{pending.length > 1 ? "s" : ""} encore sur ce téléphone, non envoyée{pending.length > 1 ? "s" : ""}.
          </p>
          {!canEdit && (pendingLockedText ?? lockedText) && <p className="mt-1 text-xs">{pendingLockedText ?? lockedText}</p>}
          <ul className="mt-2 flex flex-wrap gap-3">
            {pending.map((photo, index) => {
              const state = local[photo.key];
              return (
                <li key={photo.key} className="flex w-24 flex-col gap-1">
                  <BlobThumb blob={photo.thumb} alt={`Photo non envoyée ${index + 1} de l'échantillon ${lineNumber}`} />
                  {canEdit && !(state?.state === "failed" && state.permanent) && (
                    <button
                      type="button"
                      onClick={() => void retry(photo)}
                      disabled={state?.state === "sending"}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-amber-400 bg-white px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                    >
                      <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                      {state?.state === "sending" ? "Envoi…" : "Réessayer"}
                    </button>
                  )}
                  <button
                    type="button"
                    // Two taps: the photo exists nowhere else.
                    onClick={() => (confirming === photo.key ? void forget(photo) : setConfirming(photo.key))}
                    disabled={state?.state === "sending"}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                  >
                    {confirming === photo.key ? "Confirmer le retrait" : "Retirer de ce téléphone"}
                  </button>
                  {state?.state === "failed" && (
                    <p role="alert" className="text-xs text-rose-700">
                      {state.error}
                      {state.permanent && ` ${PHOTO_NEVER_ACCEPTED_HINT}`}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {canEdit ? (
        <div className="mt-3">
          <PhotoCaptureButtons idPrefix={`saved-${serieId}-${lineNumber}`} remaining={remaining} onFiles={(files, refused) => void addFiles(files, refused)} />
        </div>
      ) : (
        lockedText && pending.length === 0 && <p className="mt-2 text-xs text-slate-500">{lockedText}</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-600">
          {error}
        </p>
      )}
    </section>
  );
}
