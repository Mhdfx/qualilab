import { Camera } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { lineDesignation } from "@/components/preleveur/visit-types";
import { photosByLine, type LinePhotoSummary } from "@/lib/sample-photos";
import type { AirMethod, LineKind, SurfaceState } from "@/generated/prisma/enums";
import { SavedLinePhotos } from "./SavedLinePhotos";

/**
 * « Photos du prélèvement » of a whole visit, line by line, on the
 * reception's série page (lot 8, B3): the préleveur's photos open full size
 * in a new tab; the reception and the administrator may add or delete one
 * at any time (`canEdit`, decided by the page with `canEditSamplePhotos`).
 */
export function SeriePhotosCard({
  serieId,
  lines,
  photos,
  canEdit,
}: {
  serieId: string;
  /** One entry per line (the twins of a line share it). */
  lines: {
    lineNumber: number;
    lineKind: LineKind;
    produit: string | null;
    surfaceLabel: string | null;
    personName: string | null;
    surfaceState: SurfaceState | null;
    airMethod: AirMethod | null;
    airExposureMin: number | null;
  }[];
  photos: readonly LinePhotoSummary[];
  canEdit: boolean;
}) {
  const byLine = photosByLine(photos);
  return (
    <Card className="mt-5 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
        <Camera className="h-4 w-4" aria-hidden="true" />
        Photos du prélèvement ({photos.length})
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Prises par le préleveur sur place. Une photo s&apos;ouvre en grand dans un nouvel onglet.
      </p>
      <ul className="mt-3 space-y-3">
        {lines.map((line) => (
          <li key={line.lineNumber}>
            <p className="text-sm font-medium text-slate-800">
              Échantillon {line.lineNumber} <span className="font-normal text-slate-500">· {lineDesignation(line)}</span>
            </p>
            <SavedLinePhotos serieId={serieId} lineNumber={line.lineNumber} initial={byLine[line.lineNumber] ?? []} canEdit={canEdit} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
