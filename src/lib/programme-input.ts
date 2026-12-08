import type { Family, LineKind, ProgrammePriority, SampleStatus, SampleType } from "@/generated/prisma/enums";
import { ANALYSIS_FAMILY_LABELS, SAMPLE_STATUS_LABELS } from "./labels";
import { familyOfTwin, type SampleTwin } from "./sample-code";
import { PROGRAMMABLE_STATUSES } from "./sample-status";
import { MAX_UNITS } from "./series";

/**
 * The programme d'analyse as the responsable des paramètres sends it
 * (PROGRAMME.md §5) — validated here, once, before any write.
 *
 * Pure: the route loads the referential the rules need (the types visible
 * to the client, the parameters of the nature's category, the norm versions
 * of each parameter) and this decides. Every rule gives a message in
 * French; the first failure stops the check.
 *
 * The programme assigns nobody (« prise en charge libre », 13/10 —
 * PROGRAMME.md §10): it chooses the analyses, their norm versions and
 * dilutions, the priority, the promised date, the test portion and the
 * instructions. Confirming puts the line in the shared « À prendre » list
 * of the bench, where a technician takes it (`bench-access.ts`). A
 * `technicianId` still sent — a sheet opened before the change — is ignored,
 * never refused, as `validateReception` does since 08/10: the programme goes
 * through, without a technician.
 *
 * RETOUR-LABO-06-10.md §5 (V3, Q49 by default): the fine nature (cosmetics,
 * supplements, oils…) is chosen here, never by the préleveur — the payload
 * may name another active nature of the SAME family as the line's (the other
 * family is another sample, with its own code « …M » / « …P »). The
 * parameters are then those of the new nature's category. Since 16/10
 * (Q129 — RETOUR-LABO-16-10.md F9) the « Autres analyses » natures of the
 * same kind of sample are open too (« Analyse sensorielle » of a food), and
 * back (`programmeNatureFamilies`).
 */

export const PROGRAMME_PRIORITIES: readonly ProgrammePriority[] = ["NORMALE", "URGENTE"];

/** How far in the past a due date may be: two clocks rarely agree to the minute. */
export const DUE_AT_TOLERANCE_MS = 5 * 60_000;
/** The furthest a « délai de rendu » may be set: a year (« +010000-01-01 » overflowed the column, a 500). */
export const DUE_AT_MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;
/** `Sample.testPortion` VARCHAR(60). */
export const MAX_TEST_PORTION = 60;
/** `Sample.programmeNote` TEXT — a screen's worth, not a document. */
export const MAX_PROGRAMME_NOTE = 4000;
/** `SampleParameter.note` VARCHAR(191). */
export const MAX_PARAMETER_NOTE = 191;
/** `SampleParameter.dilutionFactor` DECIMAL(12, 4): eight integer digits. */
export const MAX_DILUTION_FACTOR = 99_999_999;

export type ProgrammeParameter = {
  parameterId: string;
  normVersionId: string | null;
  dilutionFactor: number | null;
  note: string | null;
};

/** A nature as the programme reads it — the referential's `natures` carry the same fields. */
export type ProgrammeNatureRef = {
  id: string;
  label: string;
  family: Family;
  /** The category the nature maps to: it becomes `Sample.type` and decides the parameters offered. */
  legacyType: SampleType;
  /** The kind of sample the nature is for: a change keeps the line's kind (a food stays a food). */
  defaultLineKind?: LineKind;
  active: boolean;
};

export type ProgrammeInput = {
  /** True = « Confirmer le programme »; false = a draft, or an edit of a confirmed one. */
  confirm: boolean;
  /** The line's nature after the write: the current one unless the request names another. */
  natureId: string;
  productTypeId: string | null;
  parameterIds: string[];
  unitCount: number;
  testPortion: string | null;
  priority: ProgrammePriority;
  dueAt: Date | null;
  programmeNote: string | null;
  /** One entry per programmed parameter, in `parameterIds` order. */
  parameters: ProgrammeParameter[];
};

/** The families in the order the protocol lists them. */
const NATURE_FAMILY_ORDER: readonly Family[] = ["MICRO", "CHIMIE", "AUTRE"];

/**
 * The families a line's nature may move to on the programme sheet (16/10,
 * Q129 — RETOUR-LABO-16-10.md F9), in the protocol's order.
 *
 * - From microbiology or physico-chemistry: that family (Q49 by default —
 *   the other one is another sample, « …M » / « …P », or a box the
 *   préleveur did not tick) plus « Autres analyses », where the laboratory
 *   files the sensory analysis of a food.
 * - From « Autres analyses »: back to the family the line was split for,
 *   read from its code's letter (« …M » → microbiology, « …P » →
 *   physico-chemistry, `twinOfCode`); a single-sample line (bare code, or an
 *   older « QL-… » code) back to the domain it came from (`home`, read from
 *   the journal by `natureHomeFromJournal`) — its reception checks (one
 *   container, the delay of that domain) were made for it, so MICRO →
 *   sensory → CHIMIE in two saves never bypasses Q49. Both only when the
 *   journal knows none (a line created on « Autres analyses »).
 *
 * The code and the N° de contrôle never change: only the nature does. The
 * line's kind of sample still bounds the choice (a water line never reaches
 * the sensory nature of a food — `resolveProgrammeNature`).
 */
export function programmeNatureFamilies(currentFamily: Family, twin: SampleTwin | null, home: Family | null = null): Family[] {
  const homes: Family[] =
    currentFamily !== "AUTRE"
      ? [currentFamily]
      : twin
        ? [familyOfTwin(twin)]
        : home && home !== "AUTRE"
          ? [home]
          : ["MICRO", "CHIMIE"];
  return NATURE_FAMILY_ORDER.filter((family) => family === "AUTRE" || homes.includes(family));
}

/** One change of nature as the programme journals it (`metadata.nature`, newest first). */
export type NatureChange = { before: string; after: string };

/**
 * The domain a line on « Autres analyses » came from: walking the journal's
 * changes of nature back from the current one (through other natures of
 * « Autres analyses »), the first nature of microbiology or physico-chemistry.
 * Null when the line was never moved there.
 */
export function natureHomeFromJournal(
  changes: readonly NatureChange[],
  currentNatureId: string,
  familyOf: ReadonlyMap<string, Family>
): Family | null {
  let target = currentNatureId;
  for (const change of changes) {
    if (change.after !== target) continue;
    const family = familyOf.get(change.before);
    if (!family) return null;
    if (family !== "AUTRE") return family;
    target = change.before;
  }
  return null;
}

/** Why a nature of another family is refused, and where to look instead. */
function otherFamilyMessage(currentFamily: Family, allowed: readonly Family[]): string {
  const homes = allowed
    .filter((family) => family !== "AUTRE")
    .map((family) => ANALYSIS_FAMILY_LABELS[family].toLowerCase())
    .join(" ou ");
  return currentFamily === "AUTRE"
    ? `Choisissez une nature des autres analyses ou du domaine de l'échantillon (${homes}) : l'autre domaine fait l'objet d'un autre échantillon.`
    : `Choisissez une nature du même domaine (${homes}) ou des autres analyses : l'autre domaine fait l'objet d'un autre échantillon.`;
}

/** A `SampleParameter` row as the programme writes it. */
export type ProgrammeParameterRow = ProgrammeParameter & {
  sampleId: string;
  /** A legacy per-analysis technician (before 13/10), carried over; never chosen here. */
  technicianId: string | null;
};

/**
 * The `SampleParameter` rows a programme writes — they are replaced as a
 * block. The programme assigns nobody, but a line programmed before 13/10
 * may hold a technician per analysis (`legacy`: the line's current rows, read
 * inside the write's transaction, under the Sample row lock). An analysis
 * kept keeps its technician; an analysis added starts with none and belongs
 * to whoever holds the sample (`parameterTechnicianId`); an analysis removed
 * leaves with its technician. Only « Libérer » clears a legacy technician:
 * a programme edit never takes a line away from the person working it.
 */
export function programmeParameterRows(
  sampleId: string,
  parameters: readonly ProgrammeParameter[],
  legacy: Iterable<{ parameterId: string; technicianId: string | null }>
): ProgrammeParameterRow[] {
  const holders = new Map<string, string>();
  for (const row of legacy) {
    if (row.technicianId) holders.set(row.parameterId, row.technicianId);
  }
  return parameters.map((parameter) => ({
    sampleId,
    parameterId: parameter.parameterId,
    technicianId: holders.get(parameter.parameterId) ?? null,
    normVersionId: parameter.normVersionId,
    dilutionFactor: parameter.dilutionFactor,
    note: parameter.note,
  }));
}

export type ProgrammeContext = {
  /** The line's current status: only RECU and PROGRAMME accept a programme. */
  status: SampleStatus;
  clientId: string;
  /**
   * The line's current nature and its family — a change stays in that
   * family or goes to « Autres analyses », and back (Q129,
   * `programmeNatureFamilies`).
   */
  natureId: string;
  natureFamily: Family;
  /** The kind of sample the current nature is for: the new nature must be for the same kind. */
  natureLineKind?: LineKind;
  /**
   * The letter of the line's code (« …M » / « …P », `twinOfCode`), null for
   * a single sample or an older code: the family a line on « Autres
   * analyses » goes back to.
   */
  twin: SampleTwin | null;
  /**
   * For a single-sample line on « Autres analyses »: the domain it came from
   * (`natureHomeFromJournal`) — the only one it may go back to. Null when
   * unknown (never moved, or a code with its letter).
   */
  natureHome?: Family | null;
  /**
   * The natures the request may name: at least the active ones of the
   * families the line may take and the requested one, so a refusal can say
   * why (unknown, archived, other family).
   */
  natures: readonly ProgrammeNatureRef[];
  /** The product types the request names (the rule checks activity and visibility). */
  productTypes: { id: string; clientId: string | null; active: boolean }[];
  /**
   * The parameters the line may be given — those of the category of the
   * nature it will have: the requested one when the request changes it
   * (`resolveProgrammeNature` tells the route which).
   */
  parameterIds: readonly string[];
  /** The names of the parameters the request names, to say which one is refused. */
  parameterNames?: Readonly<Record<string, string>>;
  /** The norm versions each parameter may be programmed with. */
  normVersionIds: Record<string, readonly string[]>;
  /** Injected by the tests; the wall clock otherwise. */
  now?: Date;
};

export type NatureResolution =
  | {
      ok: true;
      /** The line's nature after the write. */
      natureId: string;
      /** The requested nature when it differs from the current one, null otherwise. */
      changed: ProgrammeNatureRef | null;
    }
  | { ok: false; error: string };

/**
 * The nature a request asks for (Q49 by default, Q129): absent, empty or the
 * current one = no change; otherwise an active nature of a family the line
 * may take (`programmeNatureFamilies`) and of the same kind of sample.
 * The route calls it first to know which category's parameters to load;
 * `validateProgramme` calls it again, so the rule lives in one place.
 */
export function resolveProgrammeNature(
  raw: unknown,
  ctx: Pick<ProgrammeContext, "natureId" | "natureFamily" | "natureLineKind" | "twin" | "natureHome" | "natures">
): NatureResolution {
  const requested =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).natureId
      : undefined;
  if (requested === undefined || requested === null || requested === "" || requested === ctx.natureId) {
    return { ok: true, natureId: ctx.natureId, changed: null };
  }
  if (typeof requested !== "string") return { ok: false, error: "Nature d'analyse invalide." };

  const nature = ctx.natures.find((candidate) => candidate.id === requested);
  if (!nature) return { ok: false, error: "Nature d'analyse inconnue." };
  const allowed = programmeNatureFamilies(ctx.natureFamily, ctx.twin, ctx.natureHome ?? null);
  if (!allowed.includes(nature.family)) {
    return { ok: false, error: otherFamilyMessage(ctx.natureFamily, allowed) };
  }
  if (ctx.natureLineKind && nature.defaultLineKind && nature.defaultLineKind !== ctx.natureLineKind) {
    return {
      ok: false,
      error: `La nature « ${nature.label} » concerne un autre type d'échantillon : choisissez une nature de ce type.`,
    };
  }
  if (!nature.active) {
    return { ok: false, error: `La nature « ${nature.label} » est archivée : choisissez-en une autre.` };
  }
  return { ok: true, natureId: nature.id, changed: nature };
}

/** « L'analyse « Salmonella » n'existe pas… », or a count when several are refused. */
function outsideCategoryMessage(
  outside: string[],
  names: Readonly<Record<string, string>> | undefined,
  changed: ProgrammeNatureRef | null
): string {
  const where = changed ? `la nature « ${changed.label} »` : "cette nature";
  const named = outside.flatMap((id) => (names?.[id] ? [`« ${names[id]} »`] : []));
  const subject =
    outside.length === 1
      ? named.length === 1
        ? `L'analyse ${named[0]} n'existe pas`
        : "Une des analyses demandées n'existe pas"
      : `${outside.length} analyses demandées n'existent pas`;
  const list = outside.length > 1 && named.length > 0 ? ` (${named.join(", ")})` : "";
  // After a change of nature, say the way out: drop them or keep the nature.
  const remedy = changed
    ? ` : ${outside.length === 1 ? "retirez-la" : "retirez-les"} ou gardez la nature actuelle.`
    : ".";
  return `${subject}${list} pour ${where}${remedy}`;
}

export type ProgrammeValidation =
  | { ok: true; value: ProgrammeInput }
  | { ok: false; error: string; httpStatus: 400 | 409 };

const fail = (error: string, httpStatus: 400 | 409 = 400): ProgrammeValidation => ({
  ok: false,
  error,
  httpStatus,
});

/** A trimmed string, or null for empty / absent. Non-strings are refused upstream. */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** An identifier, or null for empty / absent. */
function optionalId(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  return typeof value === "string" ? value : undefined;
}

/** An integer from a number or a typed string; null when it is not one. */
function integer(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) return Number.parseInt(value, 10);
  return null;
}

/** A decimal from a number or a typed string (« 10,5 »); null when it is not one. */
function decimal(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const normalised = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(normalised)) return null;
  const parsed = Number(normalised);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateProgramme(raw: unknown, ctx: ProgrammeContext): ProgrammeValidation {
  if (!PROGRAMMABLE_STATUSES.includes(ctx.status)) {
    return fail(
      `Le programme ne peut plus être modifié : l'échantillon est « ${SAMPLE_STATUS_LABELS[ctx.status]} ».`,
      409
    );
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return fail("Requête invalide.");
  }
  const input = raw as Record<string, unknown>;

  const confirm = input.confirm === undefined ? false : input.confirm;
  if (typeof confirm !== "boolean") return fail("Requête invalide : « confirm » doit être vrai ou faux.");
  // A confirmed programme stays confirmed: an edit may not empty it.
  const confirming = confirm || ctx.status === "PROGRAMME";

  // ---- Nature (Q49: the fine nature, within the line's family; Q129) -----
  const nature = resolveProgrammeNature(input, ctx);
  if (!nature.ok) return fail(nature.error);

  // ---- Analyses -----------------------------------------------------------
  if (!Array.isArray(input.parameterIds)) return fail("La liste des analyses est invalide.");
  const parameterIds: string[] = [];
  for (const id of input.parameterIds) {
    if (typeof id !== "string" || !id) return fail("La liste des analyses est invalide.");
    if (!parameterIds.includes(id)) parameterIds.push(id);
  }
  const allowedParameters = new Set(ctx.parameterIds);
  const outside = parameterIds.filter((id) => !allowedParameters.has(id));
  if (outside.length > 0) return fail(outsideCategoryMessage(outside, ctx.parameterNames, nature.changed));
  if (confirming && parameterIds.length === 0) {
    return fail("Choisissez au moins une analyse avant de confirmer le programme.");
  }

  // ---- Product type -------------------------------------------------------
  const productTypeRef = optionalId(input.productTypeId);
  if (productTypeRef === undefined) return fail("Famille de produits invalide.");
  let productTypeId: string | null = null;
  if (productTypeRef) {
    const type = ctx.productTypes.find((candidate) => candidate.id === productTypeRef);
    if (!type || !type.active || (type.clientId !== null && type.clientId !== ctx.clientId)) {
      return fail("Famille de produits inconnue pour ce client.");
    }
    productTypeId = type.id;
  }

  // ---- Numbers ------------------------------------------------------------
  const unitCount = integer(input.unitCount);
  if (unitCount === null || unitCount < 1 || unitCount > MAX_UNITS) {
    return fail(`Le nombre d'unités doit être un entier entre 1 et ${MAX_UNITS}.`);
  }
  const testPortion = optionalText(input.testPortion);
  if (testPortion === undefined) return fail("La prise d'essai est invalide.");
  if (testPortion && testPortion.length > MAX_TEST_PORTION) {
    return fail(`La prise d'essai est trop longue (${MAX_TEST_PORTION} caractères maximum).`);
  }

  // ---- Organisation -------------------------------------------------------
  // `input.technicianId` is deliberately not read (13/10, « prise en charge
  // libre »): the technician takes the line at the bench. A sheet opened
  // before the change still sends one — ignored, never refused, as
  // `validateReception` does with the reception's.
  const priority: unknown =
    input.priority === undefined || input.priority === null ? "NORMALE" : input.priority;
  if (!(PROGRAMME_PRIORITIES as readonly unknown[]).includes(priority)) return fail("Priorité inconnue.");

  let dueAt: Date | null = null;
  if (input.dueAt !== undefined && input.dueAt !== null && input.dueAt !== "") {
    if (typeof input.dueAt !== "string") return fail("Le délai de rendu est invalide.");
    const parsed = new Date(input.dueAt);
    if (Number.isNaN(parsed.getTime())) return fail("Le délai de rendu est invalide.");
    const now = ctx.now ?? new Date();
    if (parsed.getTime() < now.getTime() - DUE_AT_TOLERANCE_MS) {
      return fail("Le délai de rendu ne peut pas être dans le passé.");
    }
    if (parsed.getTime() > now.getTime() + DUE_AT_MAX_AHEAD_MS) {
      return fail("Le délai de rendu est trop lointain (un an au plus).");
    }
    dueAt = parsed;
  }

  const programmeNote = optionalText(input.programmeNote);
  if (programmeNote === undefined) return fail("Les consignes sont invalides.");
  if (programmeNote && programmeNote.length > MAX_PROGRAMME_NOTE) {
    return fail(`Les consignes sont trop longues (${MAX_PROGRAMME_NOTE} caractères maximum).`);
  }

  // ---- Per-parameter settings --------------------------------------------
  if (input.parameters !== undefined && !Array.isArray(input.parameters)) {
    return fail("Les réglages par analyse sont invalides.");
  }
  const settings = new Map<string, ProgrammeParameter>();
  for (const entry of (input.parameters ?? []) as unknown[]) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return fail("Les réglages par analyse sont invalides.");
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.parameterId !== "string" || !row.parameterId) {
      return fail("Les réglages par analyse sont invalides.");
    }
    // The settings of an analysis that is not programmed carry nothing.
    if (!parameterIds.includes(row.parameterId)) continue;
    if (settings.has(row.parameterId)) return fail("Une analyse apparaît deux fois dans les réglages.");
    // `row.technicianId` is not read either: an analysis is no longer handed
    // to anyone. A legacy one keeps its technician (`programmeParameterRows`).

    const normVersionId = optionalId(row.normVersionId);
    if (normVersionId === undefined) return fail("Version de norme invalide.");
    if (normVersionId && !(ctx.normVersionIds[row.parameterId] ?? []).includes(normVersionId)) {
      return fail("Version de norme inconnue pour cette analyse.");
    }

    let dilutionFactor: number | null = null;
    if (row.dilutionFactor !== undefined && row.dilutionFactor !== null && row.dilutionFactor !== "") {
      const parsed = decimal(row.dilutionFactor);
      if (parsed === null || parsed <= 0 || parsed > MAX_DILUTION_FACTOR) {
        return fail("Le facteur de dilution doit être un nombre supérieur à 0.");
      }
      dilutionFactor = Math.round(parsed * 10_000) / 10_000;
      if (dilutionFactor <= 0) return fail("Le facteur de dilution doit être un nombre supérieur à 0.");
    }

    const note = optionalText(row.note);
    if (note === undefined) return fail("La note de méthode est invalide.");
    if (note && note.length > MAX_PARAMETER_NOTE) {
      return fail(`La note de méthode est trop longue (${MAX_PARAMETER_NOTE} caractères maximum).`);
    }

    settings.set(row.parameterId, {
      parameterId: row.parameterId,
      normVersionId,
      dilutionFactor,
      note,
    });
  }
  const parameters = parameterIds.map(
    (parameterId) =>
      settings.get(parameterId) ?? {
        parameterId,
        normVersionId: null,
        dilutionFactor: null,
        note: null,
      }
  );

  return {
    ok: true,
    value: {
      confirm,
      natureId: nature.natureId,
      productTypeId,
      parameterIds,
      unitCount,
      testPortion,
      priority: priority as ProgrammePriority,
      dueAt,
      programmeNote,
      parameters,
    },
  };
}

/** The stored programme a version is computed from (`programmeOf`, or the same columns read under the lock). */
export type ProgrammeVersionSource = {
  natureId: string;
  productTypeId: string | null;
  unitCount: number;
  testPortion: string | null;
  priority: ProgrammePriority;
  dueAt: Date | string | null;
  programmeNote: string | null;
  parameters: readonly {
    parameterId: string;
    normVersionId: string | null;
    dilutionFactor: { toString(): string } | number | null;
    note: string | null;
  }[];
};

/** Refused PUT: the sheet was loaded before another save of the same programme. */
export const PROGRAMME_CHANGED_MESSAGE =
  "Le programme a été modifié entre-temps (dans un autre onglet ou par un collègue) : rechargez la fiche pour partir de la version enregistrée.";

/**
 * A short fingerprint of a stored programme (lot 9). The sheet receives it
 * with the programme and sends it back with its save: a save made from an
 * older version — a second tab, a colleague — is refused (409) instead of
 * silently putting back the analyses it was loaded with. Order-free (the
 * analyses are sorted); the holder at the bench is not part of it: a
 * « Prendre en charge » meanwhile is no conflict (the route's guard).
 */
export function programmeVersion(programme: ProgrammeVersionSource): string {
  const day = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());
  const factor = (value: ProgrammeVersionSource["parameters"][number]["dilutionFactor"]) =>
    value === null ? null : Number(value.toString());
  const canonical = JSON.stringify([
    programme.natureId,
    programme.productTypeId,
    programme.unitCount,
    programme.testPortion,
    programme.priority,
    day(programme.dueAt),
    programme.programmeNote,
    [...programme.parameters]
      .sort((a, b) => (a.parameterId < b.parameterId ? -1 : a.parameterId > b.parameterId ? 1 : 0))
      .map((p) => [p.parameterId, p.normVersionId, factor(p.dilutionFactor), p.note]),
  ]);
  // FNV-1a, 32 bits twice (two seeds): a fingerprint, not a secret.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < canonical.length; i += 1) {
    const code = canonical.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}-${canonical.length}`;
}
