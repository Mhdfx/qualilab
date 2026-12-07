import type { Cadre, SamplerKind } from "@/generated/prisma/enums";
import type { PickedClient } from "@/components/commercial/ClientPicker";
import type { OnssaDraft } from "@/lib/onssa-control";
import type { StoredPhoto } from "@/lib/visit-draft-store";
import type { LineDraft, PendingPhoto } from "./visit-types";

/**
 * The préleveur's visit as kept on the phone (lot 8, B2 — `visit-draft-store.ts`
 * writes it, `VisitForm` reads it back). Pure: what is kept, whether there
 * is anything worth keeping, and the lines rebuilt with their photos.
 */

/** Bumped when the shape changes: a draft of another version is not restored. */
export const VISIT_DRAFT_VERSION = 1;

export type VisitDraftForm = {
  version: number;
  client: PickedClient | null;
  siteId: string;
  interlocutor: string;
  startedAt: string;
  endedAt: string;
  samplerKind: SamplerKind;
  samplerName: string;
  clientReference: string;
  notes: string;
  cadre: Cadre | null;
  cadreNote: string;
  onssa: OnssaDraft;
  /** The lines without their photos (kept on their own, by line key). */
  lines: Omit<LineDraft, "photos">[];
};

/** The lines as kept: their photos left out (stored one by one as they are taken). */
export function linesWithoutPhotos(lines: readonly LineDraft[]): Omit<LineDraft, "photos">[] {
  return lines.map((line) => {
    const { photos: _photos, ...rest } = line;
    void _photos;
    return rest;
  });
}

/** What the préleveur typed on a line (a field a new line starts with does not count). */
function lineTyped(line: Omit<LineDraft, "photos">): boolean {
  return [
    line.produit,
    line.lieu,
    line.numeroLot,
    line.productionDate,
    line.expiryDate,
    line.productTemperature,
    line.ambientTemperature,
    line.surfaceLabel,
    line.personName,
    line.remarks,
  ].some((value) => value.trim() !== "");
}

/**
 * Whether the form holds anything worth restoring: a client, a typed field,
 * a second line, a photo. A form just opened is not kept — « Brouillon
 * restauré » must not greet every new visit.
 */
export function draftHasContent(form: VisitDraftForm, photoCount = 0): boolean {
  return (
    photoCount > 0 ||
    form.client !== null ||
    form.cadre !== null ||
    [form.interlocutor, form.endedAt, form.samplerName, form.clientReference, form.notes].some((value) => value.trim() !== "") ||
    form.lines.length > 1 ||
    form.lines.some(lineTyped)
  );
}

/** A kept draft this version of the form can read back. */
export function readableDraft(value: unknown): VisitDraftForm | null {
  if (!value || typeof value !== "object") return null;
  const form = value as Partial<VisitDraftForm>;
  if (form.version !== VISIT_DRAFT_VERSION || !Array.isArray(form.lines) || form.lines.length === 0) return null;
  return form as VisitDraftForm;
}

/** The kept lines with their photos back, in the order they were taken; a photo of a line no longer there is dropped. */
export function restoreLines(
  lines: readonly Omit<LineDraft, "photos">[],
  photos: readonly Pick<StoredPhoto, "key" | "lineKey" | "full" | "thumb" | "width" | "height" | "takenAt">[]
): LineDraft[] {
  return lines.map((line) => {
    const own: PendingPhoto[] = photos
      .filter((photo) => photo.lineKey === line.key)
      .sort((a, b) => a.takenAt - b.takenAt)
      .map(({ key, full, thumb, width, height, takenAt }) => ({ key, full, thumb, width, height, takenAt }));
    return own.length > 0 ? { ...line, photos: own } : { ...line };
  });
}

/** How many photos the lines hold (a restored draft's). */
export function photosOfLines(lines: readonly Pick<LineDraft, "photos">[]): number {
  return lines.reduce((sum, line) => sum + (line.photos?.length ?? 0), 0);
}

/**
 * The end of « La visite en cours a été retrouvée sur ce téléphone (…) »:
 * the photos only when some came back — never « photos comprises » when the
 * phone could not keep them.
 */
export function restoredDraftText(photos: number): string {
  if (photos <= 0) return "";
  return photos === 1 ? ", avec 1 photo retrouvée" : `, avec ${photos} photos retrouvées`;
}

/** « Échantillon N » of each line key — the line number the server gives (`serie-create.ts`: index + 1). */
export function lineNumbersByKey(lines: readonly Pick<LineDraft, "key">[]): Record<string, number> {
  return Object.fromEntries(lines.map((line, index) => [line.key, index + 1]));
}
