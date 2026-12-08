import { ImageIcon } from "lucide-react";
import { samplePhotoHref, type LinePhotoSummary } from "@/lib/sample-photos";

/**
 * The thumbnails of one line's « Photos du prélèvement » (lot 8, B3),
 * read-only: each opens the full image in a new tab (journalled there,
 * SAMPLE_PHOTO_VIEWED). No client code: the validation page renders it on
 * the server; `SavedLinePhotos` reuses its tile. The page decides first
 * whether the role sees photos at all (`canSeeSamplePhotos`).
 */

export const THUMB_TILE = "relative block h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200 sm:h-24 sm:w-24";

export function PhotoThumbLink({ photo, label }: { photo: Pick<LinePhotoSummary, "id">; label: string }) {
  return (
    <a
      href={samplePhotoHref(photo.id)}
      target="_blank"
      rel="noopener noreferrer"
      className={`${THUMB_TILE} transition hover:ring-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- served by the API (private, never cached), no optimizer */}
      <img src={samplePhotoHref(photo.id, "thumb")} alt={label} loading="lazy" className="h-full w-full object-cover" />
      <span className="sr-only"> — s&apos;ouvre dans un nouvel onglet</span>
    </a>
  );
}

/** « Photo 2 de l'échantillon 3 ». */
export function photoLabel(lineNumber: number, index: number): string {
  return `Photo ${index + 1} de l'échantillon ${lineNumber}`;
}

export function LinePhotoThumbs({
  lineNumber,
  photos,
  title = "Photos du prélèvement",
  emptyText,
}: {
  lineNumber: number;
  photos: readonly LinePhotoSummary[];
  title?: string;
  /** Shown when the line has no photo; nothing at all when absent. */
  emptyText?: string;
}) {
  if (photos.length === 0 && !emptyText) return null;
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
        {title} ({photos.length})
      </p>
      {photos.length === 0 ? (
        <p className="mt-1 text-sm text-slate-500">{emptyText}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label={`${title} — échantillon ${lineNumber}`}>
          {photos.map((photo, index) => (
            <li key={photo.id}>
              <PhotoThumbLink photo={photo} label={photoLabel(lineNumber, index)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
