"use client";

import { useCallback } from "react";
import { THUMB_TILE } from "./LinePhotoThumbs";

/**
 * A photo still on the phone (a Blob in memory or in IndexedDB), shown as a
 * thumbnail. The object URL lives exactly as long as the <img>: created when
 * it is attached, revoked when it goes (React 19 ref cleanup) — no URL kept
 * in a state, none leaked when a photo or a line is removed.
 */
export function BlobThumb({ blob, alt }: { blob: Blob; alt: string }) {
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image) return;
      const url = URL.createObjectURL(blob);
      image.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob]
  );
  return (
    <span className={THUMB_TILE}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a Blob on the phone, no optimizer */}
      <img ref={attach} alt={alt} className="h-full w-full object-cover" />
    </span>
  );
}
