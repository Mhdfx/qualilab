import { applyCalcFactor, parseLabValue, type ParsedValue, type ReadingSign } from "./result-value";
import {
  aboveBelowLimit,
  applyUnitFactor,
  parseUnitReadingOf,
  summariseReadings,
  type UnitReading,
} from "./interpretation";
import { repetitionLabel } from "./series";
import { NO_CRITERION_NO_INTERPRETATION } from "./lab-proposals";
import { suggestConformityOf, suggestUnitsConformityOf } from "./contamination-alert";

/**
 * How a line of the bench reads — pure, shared by the entry screen
 * (`ResultEntryForm`), its page and the submission (`POST …/results/submit`),
 * so that what the screen asks for is what the server checks.
 */

/**
 * The unit a line is read in: its criterion's (the family's sampling plan,
 * « /1 g » for Salmonella on raw poultry), else the parameter's — the unit
 * the bench sheet, the stored result, the validation page and the report
 * print (Q40, 16/10).
 */
export function benchUnit(plan: { unit: string | null } | null | undefined, parameterUnit: string | null): string | null {
  return plan?.unit ?? parameterUnit;
}

/**
 * Whether the bench may ask « Conforme / Non conforme » on a line judged
 * against the parameter's own limit (no criterion): always while it has a
 * limit; without one, only when the switch J3 is off (28/10, 2.11 : « si on
 * n'a pas de critère, nous ne faisons pas d'interprétation »). The screen,
 * the save (`PUT …/results`) and the submission read this one rule.
 */
export function manualChoiceOffered(
  limitValue: number | null | undefined,
  noCriterionNoInterpretation: boolean = NO_CRITERION_NO_INTERPRETATION
): boolean {
  return (limitValue !== null && limitValue !== undefined) || !noCriterionNoInterpretation;
}

/**
 * The conformity stored for a line without criterion: the reading's own
 * (`suggestConformity`, `suggestUnitsConformity`), and the technician's choice
 * only where the bench offers one (`manualChoiceOffered`) — a stale page or a
 * forged request can no longer judge a line without criterion nor limit.
 */
export function limitConformity(
  suggested: boolean | null,
  chosen: unknown,
  limitValue: number | null | undefined,
  noCriterionNoInterpretation: boolean = NO_CRITERION_NO_INTERPRETATION
): boolean | null {
  return suggested ?? (manualChoiceOffered(limitValue, noCriterionNoInterpretation) && typeof chosen === "boolean" ? chosen : null);
}

/** A line judged against the parameter's own limit — no criterion. */
export type LimitReading = {
  /** The final reading (the worst unit when read per unit); null while nothing is typed. */
  parsed: ParsedValue | null;
  /** The conformity the reading decides on its own; null when it cannot. */
  suggested: boolean | null;
  /** « > x » below the limit: why the conformity cannot be computed. */
  undecided: string | null;
  /**
   * The technician chooses « Conforme » / « Non conforme »: the reading is
   * meaningful but not a number (« Présence », « Indénombrable » without a
   * limit, a text the engine cannot read on a single value), or a « > x »
   * below the limit. Never on a line without limit while J3 is on
   * (`manualChoiceOffered`): it is « sans interprétation ».
   */
  needsManual: boolean;
};

/** The readings of a line read per unit, the dilution applied as the server applies it. */
export type UnitsRead = {
  readings: UnitReading[];
  /** How many repetitions hold something. */
  typedUnits: number;
  /** Repetitions typed in a notation the engine cannot read (« abc »): R1, R4… */
  unreadable: string[];
};

export function benchUnits(units: string[], factor: number, options: ReadingSign = {}): UnitsRead {
  const readings = units.map((unit) => applyUnitFactor(parseUnitReadingOf(unit, options), factor));
  return {
    readings,
    typedUnits: readings.filter((reading) => reading.kind !== "empty").length,
    // A reading the engine cannot parse is neither a count nor an absence:
    // it must be retyped, never silently dropped.
    unreadable: readings.flatMap((reading, index) => (reading.kind === "unreadable" ? [repetitionLabel(index + 1)] : [])),
  };
}

/**
 * One value against the parameter's limit. The suggestion compares the
 * FINAL value — the reading × the factor — exactly as `PUT …/results`
 * stores it.
 */
export function valueAgainstLimit(
  value: string,
  factor: number,
  limitValue: number | null | undefined,
  noCriterionNoInterpretation: boolean = NO_CRITERION_NO_INTERPRETATION,
  options: ReadingSign = {}
): LimitReading {
  const text = value.trim();
  if (!text) return { parsed: null, suggested: null, undecided: null, needsManual: false };
  const parsed = applyCalcFactor(parseLabValue(text, options), factor);
  // A germ shown against a limit ≤ 0 is non conforme on its own (J6 review, 21/11).
  const suggested = suggestConformityOf(text, parsed, limitValue);
  const undecided =
    parsed.kind === "above" && suggested === null
      ? aboveBelowLimit([applyUnitFactor(parseUnitReadingOf(text, options), factor)], limitValue)
      : null;
  return {
    parsed,
    suggested,
    undecided,
    needsManual:
      manualChoiceOffered(limitValue, noCriterionNoInterpretation) &&
      suggested === null &&
      (parsed.numeric === null || undecided !== null),
  };
}

/**
 * Every unit against the parameter's limit: the worst one decides. The
 * technician decides only once every repetition typed reads — a decision
 * taken earlier must not outlive the reading it was about.
 */
export function unitsAgainstLimit(
  units: string[],
  factor: number,
  limitValue: number | null | undefined,
  noCriterionNoInterpretation: boolean = NO_CRITERION_NO_INTERPRETATION,
  options: ReadingSign = {}
): UnitsRead & LimitReading {
  const read = benchUnits(units, factor, options);
  const summary = summariseReadings(read.readings);
  const parsed = summary.value ? { ...parseLabValue(summary.value, options), numeric: summary.numeric } : null;
  const suggested = suggestUnitsConformityOf(read.readings, limitValue);
  const undecided = suggested === null ? aboveBelowLimit(read.readings, limitValue) : null;
  return {
    ...read,
    parsed,
    suggested,
    undecided,
    needsManual:
      manualChoiceOffered(limitValue, noCriterionNoInterpretation) &&
      read.typedUnits > 0 &&
      read.unreadable.length === 0 &&
      suggested === null &&
      (parsed?.numeric == null || undecided !== null),
  };
}

/** A stored result, as the submission reads it again. */
export type StoredResult = {
  /** The criterion frozen with the result: its verdict decides, never a choice. */
  criterion: unknown;
  conform: boolean | null;
  value: string | null;
  /** The bench reading as typed, when the stored value rewrote it. */
  rawValue: string | null;
  units: { unitIndex: number; rawValue: string }[];
};

/** What the bench sheet opens a line with: the readings as the technician typed them. */
export type StartingReadings = {
  /** R1 … Rn of a line read per unit; empty for a single value. */
  units: string[];
  /** The single value of a line read once. */
  value: string;
};

/**
 * What the bench sheet shows in a line when it opens — always what was
 * typed, never a figure the dilution factor already rewrote, whatever the
 * catalogue did between two saves:
 * - a criterion added (or units taken) after a single value was saved: the
 *   value opens as R1 — an empty grid would erase it at the next save;
 * - a criterion withdrawn after a lone R1 was saved: R1 opens as the single
 *   value — the stored `value` has the factor applied, and the next save
 *   would apply it twice (R1 « 5 » × 10 stored « 50 », saved « 500 »).
 * Several readings stored for a line now read once cannot fit one field:
 * the stored value is shown, as before.
 */
export function benchStartingReadings(
  existing: { value: string | null; rawValue: string | null; units: { unitIndex: number; rawValue: string | null }[] } | null | undefined,
  perUnit: boolean,
  unitCount: number
): StartingReadings {
  const stored = existing?.units ?? [];
  // The single value as typed (`rawValue` when the factor or « 3(-2) »
  // rewrote it).
  const single = existing ? (existing.rawValue ?? existing.value ?? "") : "";
  if (perUnit) {
    const units = Array.from(
      { length: Math.max(1, unitCount) },
      (_, index) => stored.find((unit) => unit.unitIndex === index + 1)?.rawValue ?? ""
    );
    if (stored.length === 0 && single.trim() !== "") units[0] = single;
    return { units, value: single };
  }
  if (stored.length === 1) return { units: [], value: stored[0].rawValue ?? "" };
  return { units: [], value: single };
}

/**
 * A result still waiting for the technician's « Conforme » / « Non
 * conforme »: no criterion, nothing stored, and the reading — read again
 * from what was typed, with the line's factor and limit — is one the screen
 * asks a choice for. The screen keeps « Soumettre » closed on such a line;
 * the submission refuses it too, so a stale page or a forged request never
 * sends an unjudged result to validation (Q78, 16/10).
 */
export function awaitsManualConformity(
  result: StoredResult,
  line: { unitCount: number; factor: number; limitValue: number | null; signed?: boolean }
): boolean {
  if (result.criterion !== null || result.conform !== null) return false;
  const options = { signed: line.signed === true };
  if (line.unitCount > 1) {
    const typed = Array.from(
      { length: line.unitCount },
      (_, index) => result.units.find((unit) => unit.unitIndex === index + 1)?.rawValue ?? ""
    );
    return unitsAgainstLimit(typed, line.factor, line.limitValue, undefined, options).needsManual;
  }
  return valueAgainstLimit(result.rawValue ?? result.value ?? "", line.factor, line.limitValue, undefined, options).needsManual;
}

/**
 * A sensitive germ (`alertOnExceed`) read as one value, with neither
 * criterion nor limit, whose text the engine cannot read (« voir remarque »,
 * « présente ») — while J3 is on. Nobody judges such a line any more, and its
 * contamination alert rests on the reading alone (rule O-12): a text that
 * says neither presence nor absence would leave the alert undecided. Like an
 * unreadable repetition, it must be retyped (« Présence », « Absence », a
 * count) before the sheet leaves the bench: the screen says so and keeps
 * « Soumettre » closed, the submission refuses it.
 *
 * A line in ANOMALIE is no exception (review of lot 3B — hypothèse, à
 * confirmer par R-28): before J3 the technician left such a line through the
 * Conforme / Non conforme choice (C7), which no longer exists here. The
 * technician now decides the reading (« Présence » / « Absence »), the
 * anomaly being described in the note the save already requires; a plate
 * that cannot be read at all stays « En cours » until the analysis is
 * redone. The alert is never left undecided on a sensitive germ.
 */
export function unreadableSensitiveReading(
  value: string | null | undefined,
  line: { limitValue: number | null | undefined; sensitive: boolean; signed?: boolean },
  noCriterionNoInterpretation: boolean = NO_CRITERION_NO_INTERPRETATION
): boolean {
  const text = (value ?? "").trim();
  if (!text || !line.sensitive || manualChoiceOffered(line.limitValue, noCriterionNoInterpretation)) return false;
  return parseUnitReadingOf(text, { signed: line.signed === true }).kind === "unreadable";
}
