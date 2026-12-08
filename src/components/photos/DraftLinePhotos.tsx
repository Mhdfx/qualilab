"use client";

import { useState } from "react";
import { Camera, Loader2, Trash2, X } from "lucide-react";
import { compressPhoto, PHOTO_UNREADABLE_MESSAGE } from "@/lib/photo-compress";
import { SAMPLE_PHOTO_FULL_MESSAGE, SAMPLE_PHOTO_MAX_PER_LINE } from "@/lib/sample-photos";
import type { PendingPhoto } from "@/components/preleveur/visit-types";
import { newKey } from "@/components/preleveur/visit-types";
import { PhotoCaptureButtons } from "./PhotoCapture";
import { BlobThumb } from "./BlobThumb";
import { photoLabel } from "./LinePhotoThumbs";

/**
 * « Photos du prélèvement n / 6 » of one sample of the visit form (lot 8,
 * B2), under « Remarques / composition » as the laboratory's mock-up puts
 * it. Each photo chosen is compressed on the phone (`photo-compress.ts`)
 * and handed to the form, which keeps it on the phone until the visit is
 * saved, then sends it. Nothing leaves the phone from here.
 *
 * Removing one takes two taps — the bin, then « Retirer » over the photo —
 * as « Retirer de ce téléphone » after the save: the photo exists nowhere
 * else, and the bin sits on the corner of the thumbnail.
 */
export function DraftLinePhotos({
  lineKey,
  lineNumber,
  photos,
  onAdd,
  onRemove,
  onBeforeCapture,
}: {
  lineKey: string;
  lineNumber: number;
  photos: readonly PendingPhoto[];
  onAdd: (photo: PendingPhoto) => void;
  onRemove: (key: string) => void;
  onBeforeCapture?: () => void;
}) {
  const [preparing, setPreparing] = useState(0);
  const [error, setError] = useState("");
  /** The photo whose bin was tapped: « Retirer » now covers it. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const remaining = SAMPLE_PHOTO_MAX_PER_LINE - photos.length - preparing;

  async function addFiles(files: File[], refused: number) {
    setError(refused > 0 ? `${refused} photo${refused > 1 ? "s" : ""} non ajoutée${refused > 1 ? "s" : ""} : ${SAMPLE_PHOTO_FULL_MESSAGE}` : "");
    setPreparing((n) => n + files.length);
    for (const file of files) {
      try {
        const compressed = await compressPhoto(file);
        onAdd({ key: newKey(), ...compressed, takenAt: Date.now() });
      } catch {
        setError(PHOTO_UNREADABLE_MESSAGE);
      } finally {
        setPreparing((n) => n - 1);
      }
    }
  }

  const titleId = `photos-title-${lineKey}`;
  return (
    <section aria-labelledby={titleId} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Camera className="h-4 w-4 text-slate-500" aria-hidden="true" />
          Photos du prélèvement
        </h3>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200" aria-label={`${photos.length} photo${photos.length > 1 ? "s" : ""} sur ${SAMPLE_PHOTO_MAX_PER_LINE}`}>
          {photos.length} / {SAMPLE_PHOTO_MAX_PER_LINE}
        </span>
      </div>
      <PhotoCaptureButtons
        idPrefix={`photo-${lineKey}`}
        remaining={remaining}
        onFiles={(files, refused) => void addFiles(files, refused)}
        onBeforeCapture={onBeforeCapture}
      />
      {(photos.length > 0 || preparing > 0) && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label={`Photos de l'échantillon ${lineNumber}`}>
          {photos.map((photo, index) => {
            const label = photoLabel(lineNumber, index).toLocaleLowerCase("fr");
            const asked = confirming === photo.key;
            return (
              <li key={photo.key} className="relative">
                <BlobThumb blob={photo.thumb} alt={photoLabel(lineNumber, index)} />
                {asked && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(null);
                      onRemove(photo.key);
                    }}
                    className="absolute inset-0 inline-flex items-center justify-center rounded-xl bg-rose-600/90 px-1 text-xs font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
                  >
                    Retirer
                    <span className="sr-only"> la {label} (confirmer)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirming(asked ? null : photo.key)}
                  aria-expanded={asked}
                  className="absolute -right-2 -top-2 inline-flex h-11 w-11 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-rose-600 shadow ring-1 ring-slate-200">
                    {asked ? <X className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  </span>
                  <span className="sr-only">{asked ? `Garder la ${label}` : `Retirer la ${label}`}</span>
                </button>
              </li>
            );
          })}
          {preparing > 0 && (
            <li className="flex h-20 w-20 items-center justify-center rounded-xl bg-white ring-1 ring-slate-200 sm:h-24 sm:w-24">
              <Loader2 className="h-5 w-5 animate-spin text-slate-400 motion-reduce:animate-none" aria-hidden="true" />
            </li>
          )}
        </ul>
      )}
      <p role="status" className="sr-only">
        {preparing > 0 ? "Préparation de la photo…" : ""}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-600">
          {error}
        </p>
      )}
    </section>
  );
}
