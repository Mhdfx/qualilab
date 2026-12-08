import type { Prisma } from "@/generated/prisma/client";
import { parseDilution } from "./dilution";

/**
 * A bench sheet opened before a colleague saved on it (re-ask 2.13, C3 —
 * the review of 23/10).
 *
 * `PUT …/results` takes the whole sheet on every « Enregistrer »: the grid on
 * screen is the truth. With « Reprendre », a sample may go from A to B and
 * back to A; a tab A left open before (another bench PC) is still editable,
 * and its « Enregistrer » would write its stale lines — B's reading shown
 * empty there — over what B saved, under A's name. So:
 *
 * - the sheet says when it was rendered (`loadedAt`, the server's time) and
 *   the save is refused (409 `SHEET_SAVED_BY_COLLEAGUE`) when someone else
 *   saved a line of the sample since (`savedSince`, `sheetSavedRefusal`) —
 *   and since lot 9 when the viewer did, from another tab or another
 *   device (409 `SHEET_SAVED_ELSEWHERE`): a technician with the sheet open
 *   on a tablet and on a PC lost the first reading under the second's empty
 *   line. The sheet's own saves never count: each answer gives the save's
 *   instant (`savedAt`), the basis of the sheet's next save;
 * - the refusal re-renders the page, and the sheet follows the server on
 *   every line the viewer did not change since it was laid out
 *   (`followServer`) — the colleague's reading appears with « Saisi par » —
 *   while what the viewer typed is kept, never lost. A line both changed
 *   keeps the viewer's typing and is named (`overlapNotice`): their next
 *   « Enregistrer » replaces the colleague's reading knowingly, the
 *   journal keeping who had typed it (RESULTS_SAVED.replaced).
 *
 * Pure, so the route, the sheet and the tests read the same rule.
 */

export const SHEET_SAVED_BY_COLLEAGUE =
  "Un collègue a enregistré des résultats sur cette fiche depuis que vous l'avez ouverte : rien n'a été enregistré. La fiche affiche maintenant ses résultats et garde votre saisie ; vérifiez-la, puis enregistrez de nouveau.";

/** The same refusal when the other save was the viewer's own, from another tab or device (lot 9). */
export const SHEET_SAVED_ELSEWHERE =
  "Vous avez enregistré des résultats sur cette fiche depuis un autre onglet ou un autre appareil après l'ouverture de celle-ci : rien n'a été enregistré. La fiche affiche maintenant ces résultats et garde votre saisie ; vérifiez-la, puis enregistrez de nouveau.";

/**
 * The basis a sheet's save carries: its rendering (`loadedAt`), or its own
 * last save when later — a save of this sheet is no conflict for its next
 * one, even before the refresh it triggers arrives.
 */
export function saveBasis(loadedAt: string, lastSavedAt: string | null): string {
  return lastSavedAt !== null && new Date(lastSavedAt).getTime() > new Date(loadedAt).getTime() ? lastSavedAt : loadedAt;
}

/** Both refusals of a sheet saved over since it was rendered. */
export function isSheetSavedRefusal(message: string): boolean {
  return message === SHEET_SAVED_BY_COLLEAGUE || message === SHEET_SAVED_ELSEWHERE;
}

/**
 * The `loadedAt` a save carries: the instant its sheet was rendered. Null
 * when absent (a save from a script or an older tab: no check, as before);
 * "invalid" when it cannot be read — the route answers 400.
 */
export function sheetLoadedAt(raw: unknown): Date | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "invalid";
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? "invalid" : at;
}

/**
 * The lines saved on the sample after the sheet's basis (its rendering, or
 * its own last save): a line keeps its author and time unless its typing
 * changed (D-09), so a line written since is a reading the sheet never
 * showed — whoever wrote it, the viewer included from another tab.
 */
export function savedSince(sampleId: string, loadedAt: Date): Prisma.ResultWhereInput {
  return { sampleId, enteredAt: { gt: loadedAt } };
}

/**
 * The refusal for the authors of the lines saved since (`savedSince`): a
 * colleague's reading first, else the viewer's own from elsewhere; null
 * when nothing was saved since.
 */
export function sheetSavedRefusal(authors: readonly (string | null)[], userId: string): string | null {
  if (authors.length === 0) return null;
  return authors.some((author) => author !== userId) ? SHEET_SAVED_BY_COLLEAGUE : SHEET_SAVED_ELSEWHERE;
}

/** A line of the sheet as far as following the server goes: what the viewer types on it. */
export type SheetLine = {
  parameterId: string;
  /** May the viewer type it — a line they may not always follows the server. */
  editable: boolean;
  perUnit: boolean;
  value: string;
  note: string;
  workStatus: string;
  manualConform: boolean | null;
  units: string[];
  /** The dilution read at, as typed (lot 3B, J4); absent on a sheet without one. */
  dilution?: string;
  /** The factor an empty dilution means (the programme's, else the catalogue's), as the bench reads it. */
  calcFactor?: number;
  /** The unit chosen on a surface counted in UFC (lot 5A, J6 (b)); absent on a line whose unit is computed. */
  chosenUnit?: string;
};

/**
 * A dilution as the multiplier it means (`parseDilution`): the server writes
 * back « 1/100 » what was typed « 10-2 », « 100 » or « 1:100 » — the same
 * dilution, never a change. A field left empty means the line's own factor
 * (`calcFactor`), which the server then writes out (« 1 », « 1/10 »). Text
 * that is no dilution compares as typed.
 */
function dilutionKey(text: string | undefined, calcFactor?: number): string {
  const typed = (text ?? "").trim();
  const factor = parseDilution(typed) ?? calcFactor ?? null;
  return typeof factor === "number" ? `×${factor}` : typed;
}

/** Whether two dilutions mean the same multiplier, however written (an empty one: `calcFactor`). */
export function sameDilution(a: string | undefined, b: string | undefined, calcFactor?: number): boolean {
  return dilutionKey(a, calcFactor) === dilutionKey(b, calcFactor);
}

/** What is typed on a line, compared as text: a grid grown by empty units holds the same readings. */
function typedOf(line: SheetLine): string {
  const units = line.units.map((unit) => unit.trim());
  while (units.length > 0 && units[units.length - 1] === "") units.pop();
  return JSON.stringify([
    line.value.trim(),
    line.note.trim(),
    line.workStatus,
    line.manualConform,
    units,
    dilutionKey(line.dilution, line.calcFactor),
    (line.chosenUnit ?? "").replace(/\s+/g, " ").trim(),
  ]);
}

/**
 * Whether the sheet holds typing not saved: a line typed on since the server
 * last laid the sheet out (lot 3B, G4 — the guard of « Échantillon précédent
 * / suivant »). Only the lines the viewer may type count.
 */
export function sheetDirty(current: readonly SheetLine[], laid: readonly SheetLine[]): boolean {
  const before = new Map(laid.map((line) => [line.parameterId, line]));
  return current.some((line) => {
    if (!line.editable) return false;
    const origin = before.get(line.parameterId);
    return !origin || typedOf(origin) !== typedOf(line);
  });
}

/**
 * The sheet the server just rendered (`fresh`), with the viewer's typing
 * (`typed`) carried over on each line they changed since the sheet was last
 * laid out (`base`, the server's previous rendering) — and still theirs,
 * read the same way (one value or R1 … Rn). Every other line follows the
 * server: a colleague's reading saved meanwhile appears instead of the
 * stale one. `overlap`: the lines whose typing was kept though the server's
 * reading changed too, and differs from it.
 */
export function followServer<L extends SheetLine>(
  fresh: readonly L[],
  typed: readonly L[],
  base: readonly SheetLine[]
): { lines: L[]; overlap: L[] } {
  const before = new Map(typed.map((line) => [line.parameterId, line]));
  const laid = new Map(base.map((line) => [line.parameterId, line]));
  const overlap: L[] = [];
  const lines = fresh.map((line) => {
    const previous = before.get(line.parameterId);
    const origin = laid.get(line.parameterId);
    if (!previous || !line.editable || previous.perUnit !== line.perUnit) return line;
    // Left as laid out: nothing of the viewer's to keep.
    if (origin && typedOf(previous) === typedOf(origin)) return line;
    const kept = {
      ...line,
      value: previous.value,
      note: previous.note,
      workStatus: previous.workStatus,
      manualConform: previous.manualConform,
      units: line.units.map((unit, index) => previous.units[index] ?? unit),
      // The server's writing of the same dilution (« 1/100 » for « 10-2 ») replaces the typed one.
      ...(previous.dilution !== undefined && !sameDilution(previous.dilution, line.dilution, line.calcFactor)
        ? { dilution: previous.dilution }
        : {}),
      // The unit chosen (J6 (b)) is typing too: kept while the line still offers a choice.
      ...(previous.chosenUnit !== undefined && line.chosenUnit !== undefined ? { chosenUnit: previous.chosenUnit } : {}),
    };
    if (origin && typedOf(line) !== typedOf(origin) && typedOf(line) !== typedOf(kept)) overlap.push(line);
    return kept;
  });
  return { lines, overlap };
}

/** What the sheet adds to the refusal when the viewer's typing was kept on a line the colleague changed too. */
export function overlapNotice(names: readonly string[], elsewhere = false): string | null {
  if (names.length === 0) return null;
  const list = names.join(", ");
  if (elsewhere) {
    return `Votre saisie de cet onglet est gardée sur ${list}, ${names.length > 1 ? "aussi modifiés" : "aussi modifié"} ailleurs : vérifiez-la, elle remplacera l'autre enregistrement.`;
  }
  return names.length > 1
    ? `Votre saisie est gardée sur ${list}, que ce collègue a aussi modifiés : vérifiez-la, elle remplacera ses résultats à l'enregistrement.`
    : `Votre saisie est gardée sur ${list}, que ce collègue a aussi modifié : vérifiez-la, elle remplacera son résultat à l'enregistrement.`;
}
