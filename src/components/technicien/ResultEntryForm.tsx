"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Save,
  Send,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  HelpCircle,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { VerdictBadge } from "@/components/samples/VerdictBadge";
import { NEGATIVE_READING_MESSAGE, factoredText, isNegativeReading, singleValueEntry, type ParsedValue } from "@/lib/result-value";
import { hasLimit, judgeUnits, type Plan, type Verdict as PlanVerdict } from "@/lib/interpretation";
import { benchUnits, manualChoiceOffered, unitsAgainstLimit, unreadableSensitiveReading, valueAgainstLimit } from "@/lib/bench-reading";
import { dilutionText, parseDilution } from "@/lib/dilution";
import { applyQuickEntry, quickEntries, type QuickEntry } from "@/lib/quick-entries";
import { repetitionLabel } from "@/lib/series";
import { formatDecimal } from "@/lib/labels";
import { MAX_SURFACE_OBJECT } from "@/lib/result-unit";
import { lostSampleHolder } from "@/lib/take-over";
import { SHEET_SAVED_ELSEWHERE, followServer, isSheetSavedRefusal, overlapNotice, saveBasis, sheetDirty } from "@/lib/take-over-sheet";
import { INTERNAL_NOTE_HINT, INTERNAL_NOTE_LABEL, showsNoteField } from "@/lib/result-note";
import { useUnsavedChanges } from "@/components/ui/unsaved-changes";
import type { ResultWorkStatus } from "@/generated/prisma/enums";

export type ParameterLine = {
  parameterId: string;
  name: string;
  /** The criterion's unit, else the parameter's (`benchUnit`); on a surface whose unit is chosen, the stored one. */
  unit: string | null;
  /**
   * The units offered on a surface counted in UFC (lot 5A, J6 (b) —
   * `surfaceUnitChoices`): absent or empty on a line whose unit is computed.
   */
  unitChoices?: string[];
  /** The unit chosen on such a line, as typed — prefilled with `unit`; the save stores it. */
  chosenUnit?: string;
  threshold: string | null;
  limitValue: number | null;
  /**
   * The parameter is read in °C (`signedReadingUnit`): a reading below zero
   * is a figure there, refused everywhere else (lot 9 and its review).
   */
  signed?: boolean;
  /**
   * The multiplier the programme applies to the raw reading (its dilution,
   * else the catalogue's factor) — 1 means none. The technician's own
   * dilution (`dilution`) replaces it when typed (J4).
   */
  calcFactor: number;
  /**
   * « Dilution lue » as typed (lot 3B, J4 — 28/10, 2.12): prefilled with the
   * stored one, else the programme's (`dilutionText`), modifiable; the save
   * stores it only when it differs from the programme's.
   */
  dilution: string;
  value: string;
  note: string;
  workStatus: ResultWorkStatus;
  /** Only used when the value cannot be read as a number. */
  manualConform: boolean | null;
  /**
   * A sensitive germ (`alertOnExceed`): read without criterion nor limit, its
   * alert rests on the reading alone (O-12) — a text the engine cannot read
   * is refused (`unreadableSensitiveReading`).
   */
  sensitive: boolean;
  /** Read per unit (R1 … Rn) rather than as one value. */
  perUnit: boolean;
  /** The criterion of the sample's product type (CRITERES.md): null = none. */
  plan: Plan | null;
  planLabel: string | null;
  normLabel: string | null;
  /** One reading per unit taken when `perUnit`. */
  units: string[];
  /**
   * May this technician type the line? Any line of a free sample (the first
   * save takes it) or of one they hold; a parameter a legacy programme handed
   * to a colleague stays read-only (`canEnterParameter`, PROGRAMME.md §10.4).
   */
  editable: boolean;
  /** The technician in charge of the line, named when it is not me. */
  technicianName: string | null;
  /** The method note of the programme d'analyse, if any. */
  methodNote: string | null;
  /**
   * « Saisi par X le … » — who typed the stored reading, and when
   * (`enteredByText`, D-09): null on a line nothing is saved on. Read from
   * the server's sheet on every render, never from the typing, so it
   * follows each save.
   */
  enteredBy: string | null;
};

type ResultEntryFormProps = {
  sampleId: string;
  canEdit: boolean;
  initialLines: ParameterLine[];
  /**
   * When the server rendered `initialLines` (ISO, server time): every
   * `router.refresh()` brings a new one. The save sends it, so a colleague's
   * reading saved since is never written over by this sheet (409
   * `SHEET_SAVED_BY_COLLEAGUE`, re-ask 2.13).
   */
  loadedAt: string;
  /**
   * A colleague's sample, opened read-only: who holds it. The page says it
   * once, above the sheet, so no line repeats « lecture seule ».
   */
  heldBy?: string | null;
  /**
   * Why « Soumettre » is closed though the sheet is editable — the admin
   * standing in on a sample nobody took (the server refuses it, 409).
   */
  submitBlocked?: string | null;
};

/** What `PUT …/results` answers once the sheet is saved. */
type SaveAnswer = { status: string; saved: number; taken: boolean; savedAt?: string };

/**
 * What the server decides of a line — which lines the sheet holds and how
 * each one reads — as opposed to what is typed in it. A refresh that brings
 * a new shape (a programme edited while the sheet was open) says so to the
 * technician who was refused; the typing is carried over either way
 * (`followServer`).
 */
function sheetShape(lines: ParameterLine[]): string {
  return JSON.stringify(
    lines.map((line) => [
      line.parameterId,
      line.name,
      line.unit,
      line.unitChoices ?? null,
      line.editable,
      line.technicianName,
      line.perUnit,
      line.units.length,
      line.calcFactor,
      line.planLabel,
      line.normLabel,
      line.threshold,
      line.limitValue,
      line.methodNote,
    ])
  );
}

const WORK_STATUS_LABELS: Record<ResultWorkStatus, string> = {
  EN_COURS: "En cours",
  TERMINE: "Terminé",
  ANOMALIE: "Anomalie",
};

const INPUT =
  "mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm lg:min-h-0 text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50 disabled:text-slate-500";

type Reading = {
  parsed: ParsedValue | null;
  conform: boolean | null;
  needsManual: boolean;
  /** The engine's verdict for a germ read per unit against its criterion. */
  verdict: PlanVerdict | null;
  /** True when that verdict is only indicative (fewer units than the plan's n). */
  indicative: boolean;
  typedUnits: number;
  /** Repetitions typed in a notation the engine cannot read (« abc »): R1, R4… */
  unreadable: string[];
  /** « > x » below the limit: why the conformity cannot be computed. */
  undecided: string | null;
  /**
   * A single value the report prints otherwise than typed — « 3(-2) » →
   * « 3.10² », a reading × its factor — and whether the factor rewrote it.
   */
  stored: { value: string; factored: boolean } | null;
};

const NO_UNREADABLE: string[] = [];

/**
 * The factor a line is read with on screen — the dilution typed (J4), else
 * the programme's — exactly as the save will apply it; null when the
 * dilution typed cannot be read (the save refuses it).
 */
function lineFactor(line: ParameterLine): number | null {
  const typed = parseDilution(line.dilution);
  if (typed === "invalid") return null;
  return typed ?? line.calcFactor;
}

/**
 * A reading typed below zero where none can be (lot 9): refused by the save,
 * never judged. A line read in °C (`signed`) may go below zero.
 */
function negativeLine(line: ParameterLine): boolean {
  if (line.signed) return false;
  return isNegativeReading(line.value) || line.units.some((u) => isNegativeReading(u));
}

/** The unit a line reads in on screen: the one chosen on a surface (J6 (b)), else the server's. */
function shownUnit(line: ParameterLine): string | null {
  if (line.unitChoices && line.unitChoices.length > 0) {
    const chosen = (line.chosenUnit ?? "").replace(/\s+/g, " ").trim();
    return chosen && chosen !== "UFC/" ? chosen : line.unit;
  }
  return line.unit;
}

/** The notations the bench accepts — the help line and the « non reconnue » message. */
const ACCEPTED_NOTATIONS = "1,2.10², < 10, > 3.10⁵, Indénombrable (ou TNTC), Absence, Présence ou 3(-2)";

export function ResultEntryForm({
  sampleId,
  canEdit,
  initialLines,
  loadedAt,
  heldBy = null,
  submitBlocked = null,
}: ResultEntryFormProps) {
  const router = useRouter();
  const [lines, setLines] = useState<ParameterLine[]>(initialLines);
  // « Ajouter une note » opened on these analyses (2.20 (h), G2).
  const [notesOpened, setNotesOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<"save" | "submit" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // The sample is no longer mine (`refused`): who holds it now, and whether
  // my readings were saved first (the submission refused after its save).
  const [revoked, setRevoked] = useState<{ holder: string; saved: boolean } | null>(null);
  // « Saisi par » follows the server's sheet, not the typing.
  const authors = new Map(initialLines.map((line) => [line.parameterId, line.enteredBy]));
  // The quick-entry buttons (G1) write into the reading last focused on
  // their line — its field and its cursor — else the first empty one.
  const fields = useRef(new Map<string, HTMLInputElement>());
  const [lastField, setLastField] = useState<{ parameterId: string; unitIndex: number | null } | null>(null);
  const fieldKey = (parameterId: string, unitIndex: number | null) => `${parameterId}:${unitIndex ?? "valeur"}`;
  const registerField = (parameterId: string, unitIndex: number | null) => (element: HTMLInputElement | null) => {
    if (element) fields.current.set(fieldKey(parameterId, unitIndex), element);
    else fields.current.delete(fieldKey(parameterId, unitIndex));
  };

  // The page re-renders after every save (`router.refresh()`), each
  // rendering with its `loadedAt`. The lines are this form's state: on a new
  // rendering they follow the server on every line not typed on since the
  // last one, and keep what was typed (`followServer`) — a programme edited
  // meanwhile (409 « … a changé : rechargez la fiche. »), a colleague's
  // reading saved meanwhile (409 `SHEET_SAVED_BY_COLLEAGUE`): the refresh
  // just did it. Adjusted while rendering, as React recommends for state
  // derived from a prop, so no stale sheet is ever painted.
  const [laid, setLaid] = useState({ loadedAt, lines: initialLines });
  // The last save was refused because a colleague — or the viewer, in another
  // tab — saved meanwhile: its refusal; the next rendering names the lines
  // both changed.
  const [colleagueSaved, setColleagueSaved] = useState<string | null>(null);
  // This sheet's own last save (`savedAt`, the server's instant): the basis
  // of its next one with the rendering's — its own lines are never « saved
  // since », another tab's are (lot 9).
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  if (loadedAt !== laid.loadedAt) {
    const followed = followServer(initialLines, lines, laid.lines);
    setLaid({ loadedAt, lines: initialLines });
    setLines(followed.lines);
    if (sheetShape(initialLines) !== sheetShape(laid.lines)) {
      if (error) setError("La fiche a été mise à jour : vérifiez votre saisie, puis enregistrez de nouveau.");
    } else if (colleagueSaved) {
      const overlap = overlapNotice(
        followed.overlap.map((line) => line.name),
        colleagueSaved === SHEET_SAVED_ELSEWHERE
      );
      if (overlap) setError(`${colleagueSaved} ${overlap}`);
    }
    if (colleagueSaved) setColleagueSaved(null);
  }

  // Typing not saved: « Échantillon précédent / suivant » asks first (G4).
  useUnsavedChanges(canEdit && sheetDirty(lines, laid.lines));

  const readings = useMemo<Reading[]>(
    () =>
      lines.map((line) => {
        // An unreadable dilution reads the line as programmed until it is
        // fixed; the line stays incomplete meanwhile (`completed`).
        const factor = lineFactor(line) ?? line.calcFactor;
        if (line.perUnit) {
          // The same engine and the same dilution the server will apply, so
          // the verdict shown while typing is the verdict stored.
          if (line.plan) {
            const { readings: units, typedUnits, unreadable } = benchUnits(line.units, factor, { signed: line.signed });
            const judged = typedUnits > 0 ? judgeUnits(line.plan, units) : null;
            const verdict = judged ? judged.official ?? judged.informal : null;
            return { parsed: null, conform: null, needsManual: false, verdict, indicative: !!judged && !judged.official, typedUnits, unreadable, undecided: null, stored: null };
          }
          // No criterion: the worst unit against the parameter's limit. The
          // technician only decides when the reading is meaningful but not a
          // number (« Présence »), or a « > x » below the limit — the rule the
          // submission checks again (`awaitsManualConformity`).
          const read = unitsAgainstLimit(line.units, factor, line.limitValue, undefined, { signed: line.signed });
          return {
            parsed: read.parsed,
            conform: read.suggested ?? (read.needsManual ? line.manualConform : null),
            needsManual: read.needsManual,
            verdict: null,
            indicative: false,
            typedUnits: read.typedUnits,
            unreadable: read.unreadable,
            undecided: read.undecided,
            stored: null,
          };
        }
        // The suggestion compares the FINAL value — raw reading × factor —
        // and the line shows the text the report will print, both exactly as
        // the server will store them.
        const read = valueAgainstLimit(line.value, factor, line.limitValue, undefined, { signed: line.signed });
        const entry = singleValueEntry(line.value, factor, { signed: line.signed });
        return {
          parsed: read.parsed,
          conform: read.suggested ?? (read.needsManual ? line.manualConform : null),
          needsManual: read.needsManual,
          verdict: null,
          indicative: false,
          typedUnits: 0,
          unreadable: NO_UNREADABLE,
          undecided: read.undecided,
          stored:
            entry.value !== null && entry.rawValue !== null && entry.value !== entry.rawValue
              ? { value: entry.value, factored: factor !== 1 && factoredText(entry.parsed) !== null }
              : null,
        };
      }),
    [lines]
  );

  const completed = lines.filter((line, index) => {
    if (line.workStatus === "EN_COURS") return false;
    if (lineFactor(line) === null) return false;
    if (negativeLine(line)) return false;
    if (!line.perUnit && !line.plan && unreadableSensitiveReading(line.value, line)) return false;
    const reading = readings[index];
    if (line.perUnit && reading.typedUnits < line.units.length) return false;
    if (reading.unreadable.length > 0) return false;
    // A « Non spécifié » criterion gives no verdict: read is enough.
    if (line.plan && !hasLimit(line.plan)) return reading.verdict?.verdict !== "INCOMPLET";
    if (line.plan) return reading.verdict !== null && reading.verdict.verdict !== "INCOMPLET";
    if (line.perUnit) return !(reading.needsManual && reading.conform === null);
    return reading.parsed !== null && !(reading.needsManual && reading.conform === null);
  }).length;
  const allComplete = completed === lines.length && lines.length > 0;

  function update(index: number, patch: Partial<ParameterLine>) {
    setLines((current) =>
      current.map((line, i) => (i === index ? { ...line, ...patch } : line))
    );
    // A revoked sheet keeps saying why it no longer saves.
    if (revoked === null) setError("");
    setNotice("");
  }

  /**
   * A quick-entry button pressed on a line (G1): the reading it writes into
   * — the one last focused on this line, else the first empty one — takes
   * the entry at its cursor, and keeps the focus with the cursor after it.
   */
  function pickQuickEntry(index: number, entry: QuickEntry) {
    const line = lines[index];
    const focused = lastField?.parameterId === line.parameterId ? lastField.unitIndex : undefined;
    const unitIndex = line.perUnit
      ? focused ?? Math.max(0, line.units.findIndex((unit) => unit.trim() === ""))
      : null;
    const current = unitIndex === null ? line.value : line.units[unitIndex] ?? "";
    const element = fields.current.get(fieldKey(line.parameterId, unitIndex));
    const known = element && element.value === current;
    const next = applyQuickEntry(current, known ? element.selectionStart : null, known ? element.selectionEnd : null, entry);
    if (unitIndex === null) update(index, { value: next.value });
    else updateUnit(index, unitIndex, next.value);
    setLastField({ parameterId: line.parameterId, unitIndex });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  }

  function updateUnit(index: number, unitIndex: number, value: string) {
    const line = lines[index];
    const units = [...line.units];
    units[unitIndex] = value;
    update(index, { units });
  }

  function payload() {
    // Only the lines I may type travel: the server refuses a colleague's (403).
    return lines.flatMap((line, index) => {
      if (!line.editable) return [];
      // The unit travels only where it is chosen (J6 (b)); elsewhere the server computes it.
      const unit = line.unitChoices && line.unitChoices.length > 0 ? { unit: line.chosenUnit ?? line.unit ?? "" } : {};
      return [
        line.perUnit
          ? {
              parameterId: line.parameterId,
              units: line.units,
              note: line.note,
              workStatus: line.workStatus,
              conform: line.plan ? undefined : readings[index].conform,
              dilution: line.dilution,
              ...unit,
            }
          : {
              parameterId: line.parameterId,
              value: line.value,
              note: line.note,
              workStatus: line.workStatus,
              conform: readings[index].conform,
              dilution: line.dilution,
              ...unit,
            },
      ];
    });
  }

  /**
   * A refusal because the bench moved under the sheet. The programme
   * changed or the sheet left the bench (409): the reason is shown and the
   * page re-renders, so the sheet follows the new programme (the typing
   * carried over) or turns read-only; so does any other 403 (a parameter a
   * legacy programme handed to a colleague). The sample is no longer mine
   * — a colleague took it over (403, re-ask 2.13) or took it during the
   * save (409 « Déjà pris par X. »), `lostSampleHolder`: a re-render would
   * swap this sheet for the read-only one and lose the typing — so the
   * sheet stays as typed, its buttons closed, until « Recharger la fiche »,
   * for the technician to pass the readings on. `saved`: the refusal is the
   * submission's, after its save went through — the readings are stored
   * under my name, only the submission was refused. A colleague saved on
   * the sheet since it was rendered (409 `SHEET_SAVED_BY_COLLEAGUE`): the
   * re-render shows their readings and keeps the typing (`followServer`).
   */
  function refused(status: number, message: string, saved = false) {
    setError(message);
    const holder = lostSampleHolder(message);
    if (holder !== null) {
      setRevoked({ holder, saved });
      return;
    }
    if (isSheetSavedRefusal(message)) setColleagueSaved(message);
    if (status === 403 || status === 409) router.refresh();
  }

  /** Saves the sheet: the server's answer, or null once the refusal is on screen. */
  async function save(): Promise<SaveAnswer | null> {
    const response = await fetch(`/api/samples/${sampleId}/results`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      // `loadedAt`: the rendering these lines follow (`followServer`), or
      // this sheet's own last save when later.
      body: JSON.stringify({ results: payload(), loadedAt: saveBasis(laid.loadedAt, lastSavedAt) }),
    });
    const data = await response.json();
    if (!response.ok) {
      refused(response.status, data.error ?? "Impossible d'enregistrer les résultats.");
      return null;
    }
    const answer = data as SaveAnswer;
    if (answer.savedAt) setLastSavedAt(answer.savedAt);
    return answer;
  }

  async function handleSave() {
    if (busy) return;
    setBusy("save");
    setError("");
    try {
      const saved = await save();
      if (saved) {
        // The first typed result of a free sample took it (PROGRAMME.md §10.2).
        setNotice(
          saved.taken
            ? "Résultats enregistrés — l'échantillon est maintenant à vous."
            : "Résultats enregistrés. Vous pouvez reprendre plus tard."
        );
        router.refresh();
      }
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmit() {
    if (busy) return;
    setBusy("submit");
    setError("");
    try {
      // Always persist the sheet before submitting it.
      const saved = await save();
      if (!saved) return;

      const response = await fetch(
        `/api/samples/${sampleId}/results/submit`,
        { method: "POST" }
      );
      const data = await response.json();
      if (!response.ok) {
        // The save above went through: only the submission is refused.
        refused(response.status, data.error ?? "Impossible de soumettre les résultats.", true);
        return;
      }
      router.refresh();
      router.push("/technicien");
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <Card className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Saisie des résultats
          </h2>
          <p className="text-sm text-slate-500">
            {completed} / {lines.length} paramètre
            {lines.length > 1 ? "s" : ""} complété
            {completed > 1 ? "s" : ""}
          </p>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Notations acceptées : <span className="font-mono text-slate-600">{ACCEPTED_NOTATIONS}</span>.
        </p>

        <ul className="mt-4 space-y-3">
          {lines.map((line, index) => {
            const reading = readings[index];
            // A parameter a legacy programme handed to a colleague is
            // read-only on my sheet (PROGRAMME.md §10.4).
            const locked = !canEdit || !line.editable;
            const factor = lineFactor(line);
            return (
              <li
                key={line.parameterId}
                className="rounded-xl border border-slate-200 p-3.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-800">
                    {line.name}
                    {/* On a colleague's sample the page says it once, above the sheet. */}
                    {!line.editable && !heldBy && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                        {line.technicianName ? `Paramètre de ${line.technicianName}` : "Paramètre d'un autre technicien"} — lecture seule
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500">
                    {line.plan ? (
                      <>
                        Critère : <span className="font-mono text-slate-700">{line.planLabel}</span>
                        {line.normLabel && <span className="ml-2 text-slate-400">{line.normLabel}</span>}
                      </>
                    ) : (
                      <>
                        {line.limitValue === null && !manualChoiceOffered(line.limitValue)
                          ? "Sans critère — sans interprétation"
                          : `Seuil : ${line.threshold ?? "non défini"}`}
                      </>
                    )}
                    {/* Every line a factor multiplies says so, read per unit or as one value. */}
                    {factor !== null && factor !== 1 && (
                      <span className="ml-2 rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
                        Lu à {dilutionText(factor)} — votre lecture sera multipliée par {formatDecimal(factor, 4)}
                      </span>
                    )}
                  </p>
                </div>
                {line.methodNote && (
                  <p className="mt-1 text-xs text-slate-500">Méthode : {line.methodNote}</p>
                )}
                {/* D-09 at the bench: who typed the stored reading, even after a take-over. */}
                {authors.get(line.parameterId) && (
                  <p className="mt-1 text-xs text-slate-500">{authors.get(line.parameterId)}</p>
                )}

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                  {line.perUnit ? (
                    <fieldset>
                      <legend className="block text-xs font-medium text-slate-600">
                        Lecture par répétition {shownUnit(line) && `(${shownUnit(line)})`} — {line.units.length} unité{line.units.length > 1 ? "s" : ""}
                        {line.plan && line.plan.n !== line.units.length && (
                          <span className="ml-1 text-slate-500">· plan n = {line.plan.n}</span>
                        )}
                      </legend>
                      <div
                        className="mt-1 grid gap-2 overflow-x-auto pb-1"
                        style={{ gridTemplateColumns: `repeat(${Math.min(line.units.length, 5)}, minmax(4.75rem, 1fr))` }}
                      >
                        {line.units.map((unit, unitIndex) => (
                          <label key={unitIndex} className="block">
                            {/* R1 … Rn: the same name on the tube, the bench and the report (Q36). */}
                            <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                              {repetitionLabel(unitIndex + 1)}
                            </span>
                            <input
                              ref={registerField(line.parameterId, unitIndex)}
                              type="text"
                              inputMode="text"
                              aria-label={`${line.name} — ${repetitionLabel(unitIndex + 1)}`}
                              value={unit}
                              onFocus={() => setLastField({ parameterId: line.parameterId, unitIndex })}
                              onChange={(e) => updateUnit(index, unitIndex, e.target.value)}
                              disabled={locked}
                              placeholder={line.plan?.mKind === "ABSENCE" ? "Absence" : line.plan ? "1,2.10²" : "Valeur"}
                              className={INPUT}
                            />
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ) : (
                    <div>
                      <label
                        htmlFor={`value-${line.parameterId}`}
                        className="block text-xs font-medium text-slate-600"
                      >
                        Valeur mesurée {shownUnit(line) && `(${shownUnit(line)})`}
                      </label>
                      <input
                        ref={registerField(line.parameterId, null)}
                        id={`value-${line.parameterId}`}
                        type="text"
                        inputMode="text"
                        value={line.value}
                        onFocus={() => setLastField({ parameterId: line.parameterId, unitIndex: null })}
                        onChange={(e) => update(index, { value: e.target.value })}
                        disabled={locked}
                        placeholder="Ex. : 8,9.10²  ·  < 10  ·  > 3.10⁵  ·  Absence"
                        className={INPUT}
                      />
                      {reading.stored && (
                        <p className="mt-1 text-xs text-violet-700">
                          {reading.stored.factored ? `Valeur finale (lue à ${dilutionText(factor ?? line.calcFactor)}) : ` : "Au rapport : "}
                          <b className="font-mono">{reading.stored.value}</b>
                          {shownUnit(line) ? ` ${shownUnit(line)}` : ""}
                          {reading.stored.factored ? " — c'est elle qui figure au rapport." : "."}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-3">
                  {/* J6 (b), C-1 of 20/11: the unit of a surface, chosen here. */}
                  {line.unitChoices && line.unitChoices.length > 0 && (
                    <SurfaceUnitField
                      parameterId={line.parameterId}
                      name={line.name}
                      choices={line.unitChoices}
                      value={line.chosenUnit ?? line.unit ?? ""}
                      disabled={locked}
                      onChange={(chosenUnit) => update(index, { chosenUnit })}
                    />
                  )}
                  {/* J4 (28/10, 2.12): the dilution read at, prefilled by the programme. */}
                  <div>
                    <label
                      htmlFor={`dilution-${line.parameterId}`}
                      className="block text-xs font-medium text-slate-600"
                    >
                      Dilution lue
                    </label>
                    <input
                      id={`dilution-${line.parameterId}`}
                      type="text"
                      inputMode="text"
                      value={line.dilution}
                      onChange={(e) => update(index, { dilution: e.target.value })}
                      disabled={locked}
                      placeholder={dilutionText(line.calcFactor)}
                      aria-invalid={factor === null}
                      aria-describedby={factor === null ? `dilution-error-${line.parameterId}` : undefined}
                      className={`${INPUT} w-24`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`status-${line.parameterId}`}
                      className="block text-xs font-medium text-slate-600"
                    >
                      Statut
                    </label>
                    <select
                      id={`status-${line.parameterId}`}
                      value={line.workStatus}
                      onChange={(e) =>
                        update(index, {
                          workStatus: e.target.value as ResultWorkStatus,
                        })
                      }
                      disabled={locked}
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50 sm:w-36 lg:min-h-0"
                    >
                      {(
                        Object.keys(WORK_STATUS_LABELS) as ResultWorkStatus[]
                      ).map((status) => (
                        <option key={status} value={status}>
                          {WORK_STATUS_LABELS[status]}
                        </option>
                      ))}
                    </select>
                  </div>
                  </div>
                </div>
                {!locked && (
                  <QuickEntryBar
                    name={line.name}
                    entries={quickEntries(line.plan)}
                    onPick={(entry) => pickQuickEntry(index, entry)}
                  />
                )}
                {factor === null && (
                  <p
                    id={`dilution-error-${line.parameterId}`}
                    role="alert"
                    className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
                  >
                    Dilution non reconnue : écrivez-la « 1/100 », « 10-2 » ou « 100 » (« 1 » sans dilution).
                  </p>
                )}

                {negativeLine(line) ? (
                  <p
                    role="alert"
                    className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{NEGATIVE_READING_MESSAGE}</span>
                  </p>
                ) : !line.perUnit && !line.plan && unreadableSensitiveReading(line.value, line) ? (
                  <p
                    role="alert"
                    className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Lecture non reconnue pour un germe sensible sans critère : écrivez « Présence », « Absence » ou un
                      dénombrement, pour que l&apos;alerte de contamination puisse être décidée.
                      {line.workStatus === "ANOMALIE"
                        ? " Ligne en anomalie : décrivez l’anomalie dans la remarque et tranchez la lecture ; si la boîte ne peut pas être lue, laissez la ligne « En cours » le temps de refaire l’analyse."
                        : null}
                    </span>
                  </p>
                ) : reading.unreadable.length > 0 ? (
                  <p
                    role="alert"
                    className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {reading.unreadable.join(", ")} : lecture non reconnue. Notation attendue : {ACCEPTED_NOTATIONS}.
                    </span>
                  </p>
                ) : line.plan && !hasLimit(line.plan) ? (
                  <p className="mt-2.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    Critère « non spécifié » : le résultat figure au rapport sans verdict.
                  </p>
                ) : line.plan ? (
                  reading.verdict && (
                    <p className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      {reading.indicative && (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 font-semibold text-sky-700 ring-1 ring-sky-200">
                          Indicatif — pas de verdict au rapport
                        </span>
                      )}
                      <VerdictBadge verdict={reading.verdict.verdict} />
                      <span>{reading.verdict.reason}</span>
                    </p>
                  )
                ) : (
                  <Verdict
                    reading={reading}
                    limitValue={line.limitValue}
                    unit={shownUnit(line)}
                    canEdit={!locked}
                    onManual={(conform) => update(index, { manualConform: conform })}
                  />
                )}

                {showsNoteField(line, notesOpened.has(line.parameterId)) ? (
                  <div className="mt-3">
                    <label
                      htmlFor={`note-${line.parameterId}`}
                      className="block text-xs font-medium text-slate-600"
                    >
                      {line.workStatus === "ANOMALIE" ? (
                        <>
                          Description de l&apos;anomalie{" "}
                          <span className="text-rose-600">*</span>
                        </>
                      ) : (
                        INTERNAL_NOTE_LABEL
                      )}
                    </label>
                    <textarea
                      id={`note-${line.parameterId}`}
                      value={line.note}
                      onChange={(e) => update(index, { note: e.target.value })}
                      // Emptying a note being written keeps its field open.
                      onFocus={() => setNotesOpened((opened) => new Set(opened).add(line.parameterId))}
                      disabled={locked}
                      rows={2}
                      aria-describedby={`note-hint-${line.parameterId}`}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50"
                    />
                    <p id={`note-hint-${line.parameterId}`} className="mt-1 text-xs text-slate-500">
                      {INTERNAL_NOTE_HINT}
                    </p>
                  </div>
                ) : (
                  !locked && (
                    <button
                      type="button"
                      onClick={() => setNotesOpened((opened) => new Set(opened).add(line.parameterId))}
                      className="mt-3 inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-medium text-brand transition hover:bg-brand-light focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      + Ajouter une note
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            <p>{error}</p>
            {revoked !== null && (
              <>
                <p className="mt-1">
                  {revoked.saved
                    ? `Vos résultats ont été enregistrés à votre nom, mais l'échantillon n'a pas été soumis : ${revoked.holder} le termine. Rechargez la fiche.`
                    : "Rien n'a été enregistré : votre saisie reste affichée ci-dessus. Notez-la pour la transmettre, puis rechargez la fiche."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    // The page re-renders read-only when the sample is a
                    // colleague's; otherwise the sheet is open again.
                    setRevoked(null);
                    setError("");
                    router.refresh();
                  }}
                  className="mt-2 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  Recharger la fiche
                </button>
              </>
            )}
          </div>
        )}
        {notice && (
          <p
            role="status"
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
          >
            {notice}
          </p>
        )}

        {canEdit && (
          <div className="mt-5 flex flex-col gap-3 sm:flex-row-reverse">
            <PrimaryButton
              type="button"
              onClick={handleSubmit}
              disabled={!!busy || revoked !== null || !allComplete || !!submitBlocked}
              className="sm:flex-1"
              title={
                submitBlocked
                  ? submitBlocked
                  : allComplete
                    ? undefined
                    : "Complétez tous les paramètres avant de soumettre"
              }
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {busy === "submit"
                ? "Soumission…"
                : "Soumettre à la validation"}
            </PrimaryButton>
            <SecondaryButton type="button" onClick={handleSave} disabled={!!busy || revoked !== null}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {busy === "save" ? "Enregistrement…" : "Enregistrer"}
            </SecondaryButton>
          </div>
        )}

        {canEdit && submitBlocked && (
          <p className="mt-2 text-center text-xs text-slate-500 sm:text-right">{submitBlocked}</p>
        )}

        {canEdit && !submitBlocked && !allComplete && (
          <p className="mt-2 text-center text-xs text-slate-500 sm:text-right">
            Tous les paramètres doivent être renseignés et terminés pour
            soumettre{lines.some((line) => !line.editable) ? ", y compris ceux de vos collègues" : ""}.
          </p>
        )}
      </Card>
    </div>
  );
}

/** The select's value for « UFC/ » followed by another object, typed below it. */
const OTHER_OBJECT = "__autre__";

/**
 * « Unité » of a surface counted in UFC (lot 5A, J6 (b) — C-1 of 20/11:
 * « UFC/100 cm² » or « UFC/objet prélevé »): the units the server offers
 * (`surfaceUnitChoices`), and « UFC/ … autre objet » with the object typed
 * beside it. The verdict does not move with it: a surface is judged by its
 * value whatever the unit (J6 (a)). The server checks the unit again
 * (`surfaceUnitChoice`).
 */
function SurfaceUnitField({
  parameterId,
  name,
  choices,
  value,
  disabled,
  onChange,
}: {
  parameterId: string;
  name: string;
  choices: string[];
  value: string;
  disabled: boolean;
  onChange: (unit: string) => void;
}) {
  const offered = choices.find((choice) => choice.toLocaleLowerCase("fr") === value.trim().toLocaleLowerCase("fr"));
  const [other, setOther] = useState(!offered);
  const object = value.replace(/^\s*UFC\s*\/\s*/i, "");
  const selectId = `unit-${parameterId}`;
  const objectId = `unit-object-${parameterId}`;
  return (
    <div>
      <label htmlFor={selectId} className="block text-xs font-medium text-slate-600">
        Unité
      </label>
      <select
        id={selectId}
        value={other ? OTHER_OBJECT : (offered ?? OTHER_OBJECT)}
        onChange={(event) => {
          if (event.target.value === OTHER_OBJECT) {
            setOther(true);
            onChange(`UFC/${offered ? "" : object}`);
          } else {
            setOther(false);
            onChange(event.target.value);
          }
        }}
        disabled={disabled}
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50 sm:w-48"
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
        <option value={OTHER_OBJECT}>UFC/ … autre objet</option>
      </select>
      {other && (
        <>
          <label htmlFor={objectId} className="sr-only">
            {`${name} — objet prélevé (après « UFC/ »)`}
          </label>
          <div className="mt-1.5 flex items-center gap-1 text-sm text-slate-600">
            <span className="font-mono" aria-hidden="true">
              UFC/
            </span>
            <input
              id={objectId}
              type="text"
              value={object}
              maxLength={MAX_SURFACE_OBJECT}
              onChange={(event) => onChange(`UFC/${event.target.value}`)}
              disabled={disabled}
              placeholder="couteau"
              className="min-h-[44px] w-36 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm lg:min-h-0 text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50 disabled:text-slate-500"
            />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The quick-entry buttons of a line (G1, 2.20 (g)): one click per notation,
 * written into the reading being typed. A pressed button never takes the
 * focus from the field (`onMouseDown`), so the cursor stays where it was.
 */
function QuickEntryBar({
  name,
  entries,
  onPick,
}: {
  name: string;
  entries: QuickEntry[];
  onPick: (entry: QuickEntry) => void;
}) {
  return (
    <div role="group" aria-label={`Saisie rapide — ${name}`} className="mt-2 flex flex-wrap gap-2">
      {entries.map((entry) => (
        <button
          key={entry.text}
          type="button"
          aria-label={entry.label}
          title={entry.label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(entry)}
          className="min-h-[44px] min-w-[44px] rounded-md bg-white px-3 py-1 font-mono text-xs font-semibold text-slate-700 ring-1 ring-slate-300 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {entry.text.trim()}
        </button>
      ))}
    </div>
  );
}

/**
 * Conformity is arithmetic, so it is computed rather than asked for — the
 * technician only decides when the entry cannot be read as a number.
 */
function Verdict({
  reading,
  limitValue,
  unit,
  canEdit,
  onManual,
}: {
  reading: Reading;
  limitValue: number | null;
  unit: string | null;
  canEdit: boolean;
  onManual: (conform: boolean) => void;
}) {
  if (!reading.parsed) return null;

  if (reading.needsManual) {
    return (
      <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
        <HelpCircle className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="text-xs text-slate-600">
          {reading.undecided
            ? `${reading.undecided} Sinon, indiquez la conformité :`
            : reading.parsed.kind === "uncountable"
              ? "Indénombrable, sans limite définie — indiquez la conformité :"
              : "Valeur non numérique — indiquez la conformité :"}
        </span>
        <span className="flex gap-1.5">
          <button
            type="button"
            onClick={() => onManual(true)}
            disabled={!canEdit}
            aria-pressed={reading.conform === true}
            className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
              reading.conform === true
                ? "bg-emerald-600 text-white"
                : "bg-white text-slate-600 ring-1 ring-slate-300 hover:bg-slate-100"
            }`}
          >
            Conforme
          </button>
          <button
            type="button"
            onClick={() => onManual(false)}
            disabled={!canEdit}
            aria-pressed={reading.conform === false}
            className={`rounded-md px-2 py-1 text-xs font-semibold transition ${
              reading.conform === false
                ? "bg-rose-600 text-white"
                : "bg-white text-slate-600 ring-1 ring-slate-300 hover:bg-slate-100"
            }`}
          >
            Non conforme
          </button>
        </span>
      </div>
    );
  }

  const numeric = reading.parsed.numeric;
  const kind = reading.parsed.kind;
  const conform = reading.conform;
  // No criterion and no limit: the line is reported « sans interprétation »
  // (28/10, 2.11, J3) — nothing to choose, whatever the reading.
  if (conform === null && limitValue === null && !manualChoiceOffered(limitValue)) {
    return (
      <p className="mt-2.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Sans critère : le résultat figure au rapport sans interprétation.
      </p>
    );
  }
  if (numeric === null && kind !== "uncountable") return null;

  // « 1 800 » with the interface's no-break space (formatDecimal), three
  // decimals at most as before.
  const shown = numeric === null ? "" : `${formatDecimal(numeric, 3)}${unit ? ` ${unit}` : ""}`;
  const readAs =
    kind === "absence"
      ? "lu comme une absence"
      : kind === "below"
        ? "sous le seuil de détection"
        : kind === "uncountable"
          ? "indénombrable"
          : kind === "above"
            ? `lu plus de ${shown}`
            : `lu ${shown}`;

  if (conform === null) {
    return (
      <p className="mt-2.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {readAs} — aucune limite définie pour ce paramètre.
      </p>
    );
  }

  return (
    <p
      className={`mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ${
        conform
          ? "bg-emerald-50 text-emerald-800"
          : "bg-rose-50 text-rose-800"
      }`}
    >
      {conform ? (
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      ) : (
        <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span className="font-semibold">
        {conform ? "Conforme" : "Non conforme"}
      </span>
      <span className="font-normal">
        — {readAs}
        {limitValue !== null &&
          ` · limite ${formatDecimal(limitValue, 3)}${unit ? ` ${unit}` : ""}`}
      </span>
      {!conform && limitValue !== null && (
        <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Dépassement
        </span>
      )}
    </p>
  );
}
