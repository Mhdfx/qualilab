import { prisma } from "./prisma";
import { AUDIT_ACTIONS, logAudit } from "./audit";
import {
  REPORT_LAYOUT_ALIGNED,
  buildConclusion,
  frozenVersionInForce,
  isUninterpreted,
  uninterpretedSentence,
  germFingerprints,
  germsToRealert,
  printedReceptionAt,
  reportDataFromJson,
  reportDataToJson,
  withSilentCorrection,
  type AlertReading,
  type ReportAmendment,
  type ReportData,
} from "./report-html";
import { renderReportPdf } from "./report-pdf";
import { analysisStart, receptionInstant, reportSampler } from "./report-template";
import { INTERPRETATION_LABELS, indicativeVerdict, legacyFailures, nothingJudged, sampleVerdict, storedPlan, unitStoredDisplay } from "./interpretation";
import { getLabSettings } from "./lab-settings";
import { ALERT_RESULT_WHERE, carriesNoJudgement } from "./contamination-alert";
import { NO_CRITERION_NO_INTERPRETATION } from "./lab-proposals";
import { proposeRegulation } from "./regulation";
import { sendEmail, recipientsFor } from "./email";
import { otherSitesMessage } from "./email-recipients";
import { reportEmail, alertEmail, type AlertRow } from "./emails/templates";
import { getCompany } from "./company-server";
import { drawReportNumber, ensureReportCounter } from "./report-number";
import { reportMethod, reportTechnicianNames } from "./report-programme";
import type { Prisma } from "@/generated/prisma/client";
import type { Interpretation } from "@/generated/prisma/enums";
import { CONTENTION_CODES, retryOnDuplicate } from "./retry-unique";
import { reportDesignation, sampleDesignation } from "./document-html";
import { REOPENED_SAMPLE_FIELDS, REPORT_REOPEN_ROLES, amendmentIssueRefusal, canTransition } from "./sample-status";
import {
  CORRECTION_MESSAGES,
  REOPENED_STATUS,
  amendedNumber,
  correctionPending,
  correctionRefusal,
  lastReplacedData,
  reopenMode,
  reopenRefusal,
  reopensReports,
  traceWithPending,
  traceWithReissue,
} from "./report-amendment";
import { reportVersionSent } from "./report-actions";
import { actorVia, type ActorLike } from "./capacity";
import type { Role } from "./roles";
import { SingleFlight } from "./single-flight";
import { samplingMeansText } from "./sampling-means";
import {
  accreditationLogoDecision,
  accreditationLogoRule,
  conclusionParameterName,
  requestedAccreditationLogo,
  type AccreditationLogoDecision,
} from "./accreditation";
import { freezeReportImages, type IssuedReportImages } from "./report-images";
import { alertCopyRecipients, reportCopyRecipients } from "./alert-copies";
import { loadAlertCopies } from "./alert-copies-server";

/**
 * What follows an approval: the report is issued; it is sent to the client on
 * « Valider et envoyer », or later on « Envoyer au client » — never
 * automatically (16/10, Q92) — and, if a sensitive parameter is over its
 * limit, the contamination alerts run at the approval either way (or at the
 * technical validation, per the lab settings).
 *
 * Alerts are grouped by germ, as in the model the client sent: one message per
 * germ listing every product concerned, not one message per result.
 *
 * Amendments (AMENDEMENT.md): a report is issued once (`createReportFor`,
 * version 0) and every approval after « Rouvrir pour amendement »
 * (`reopenForAmendment`) issues the next version (`amendReportFor`): the
 * same record, `version` + 1, printed « RAP-…-A1 ». Each issue freezes the
 * exact `ReportData` printed in `ReportVersion`.
 */

/** The report's conclusion when a germ was taken on fewer units than its plan. */
export const NO_OFFICIAL_VERDICT =
  "Le nombre d'unités prélevées est inférieur au plan d'échantillonnage : les résultats sont communiqués sans interprétation.";

/** …and when no germ has any criterion to be judged against. */
export const NO_CRITERION = "Les résultats sont communiqués sans interprétation : aucun critère n'est spécifié pour ces paramètres.";

/** The fields `sampleDesignation` reads: « Planche verte — surface nettoyée »,
 *  « Salle — Boîte exposée 45 min » (the plate's duration, 16/10). */
const DESIGNATION_SELECT = {
  lineKind: true,
  produit: true,
  surfaceLabel: true,
  surfaceState: true,
  personName: true,
  airMethod: true,
  airExposureMin: true,
} as const;

/** What the report prints of the sample itself — everything but the report's own fields. */
const REPORT_SAMPLE_SELECT = {
  controlCode: true,
  serie: {
    select: {
      serialNumber: true,
      // The site of the client (a restaurant of a chain): printed under the
      // client — RETOUR-LABO-06-10.md §5, V5.
      site: { select: { name: true } },
      // « Préleveur », and whether the laboratory's sampling procedures apply.
      // The aligned layout prints the préleveur's denomination (lot 1b).
      samplerKind: true,
      samplerName: true,
      samplerUser: { select: { name: true, documentName: true } },
      // A deposit whose sampling time was not declared (C1).
      samplingTimeDeclared: true,
      // « Température glacière à la réception ».
      coolerTemperature: true,
      // « Date et heure de réception » of the aligned layout: the arrival.
      arrivedAt: true,
    },
  },
  ...DESIGNATION_SELECT,
  // The state of the hands, printed after the name — on the report only (K1).
  handsState: true,
  numeroLot: true,
  lieu: true,
  type: true,
  sampledAt: true,
  receivedAt: true,
  // The template PG06/EN03 (version M): the client's dates, the
  // temperatures, the start of the analyses and the issue of this version.
  productionDate: true,
  expiryDate: true,
  productTemperature: true,
  receptionTemperature: true,
  receptionTemperatureSource: true,
  programmedAt: true,
  // The aligned layout's single « Date d'analyse » starts at the bench's take.
  assignedAt: true,
  approvedAt: true,
  user: { select: { name: true, documentName: true } },
  approvedBy: { select: { name: true } },
  client: { select: { name: true, address: true, ice: true } },
  unitCount: true,
  // The programme d'analyse: the norm version retained per parameter.
  parameters: { select: { parameterId: true, normVersion: { select: { label: true } } } },
  results: {
    select: {
      value: true,
      unit: true,
      threshold: true,
      conform: true,
      note: true,
      interpretation: true,
      // With `conform` and `interpretation`: a line nothing judged (J3).
      informalInterpretation: true,
      criterion: true,
      // « Date d'analyse » ends with the last result entered.
      enteredAt: true,
      normVersion: { select: { label: true } },
      units: { select: { rawValue: true, value: true, detected: true }, orderBy: { unitIndex: "asc" } },
      parameter: {
        select: {
          id: true,
          name: true,
          // K4: its accreditation, frozen with each version issued (lot 3C).
          accreditation: true,
          // The parameter's own method: the version in force of a norm
          // its catalogue criteria cite — the last fallback.
          criteria: {
            where: { active: true, normVersion: { is: { current: true } } },
            select: { normVersion: { select: { label: true } } },
            take: 1,
          },
        },
      },
    },
  },
} satisfies Prisma.SampleSelect;

type ReportSample = Prisma.SampleGetPayload<{ select: typeof REPORT_SAMPLE_SELECT }>;

/** The report's own fields, frozen at each issue. */
type ReportFields = {
  conclusion: string | null;
  interpretation: Interpretation | null;
  regulation: string | null;
  technicianName: string | null;
  validatorName: string | null;
  validatedAt: Date | null;
};

const REPORT_SELECT = {
  id: true,
  number: true,
  version: true,
  amendmentPending: true,
  amendmentNote: true,
  amendedAt: true,
  createdAt: true,
  conclusion: true,
  interpretation: true,
  regulation: true,
  technicianName: true,
  validatorName: true,
  validatedAt: true,
} satisfies Prisma.ReportSelect;

type ReportRow = Prisma.ReportGetPayload<{ select: typeof REPORT_SELECT }>;

/** The last instant of a list, or null. */
function latest(dates: (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((last, date) => (date && (!last || date > last) ? date : last), null);
}

/**
 * The `ReportData` of a sample with the given report fields and printed
 * number. `layout` is passed only when a version is issued (`createReportFor`,
 * `amendReportFor`): the version then prints with the aligned layout (lot 1b)
 * — the préleveur's denomination, the arrival, one analysis date — and keeps
 * it. Without it (a report issued before, rendered from the live data) the
 * data are those of 13/10, key for key.
 */
function toReportData(
  sample: ReportSample,
  fields: ReportFields & {
    number: string;
    amendment?: ReportAmendment | null;
    issuedAt?: Date | null;
    layout?: typeof REPORT_LAYOUT_ALIGNED;
    /** At an issue (lot 3C, K4): which of the accreditation logo and the stamp are uploaded, and their archived hash. */
    images?: IssuedReportImages;
    /** At an issue (lot 4A, K10): the box « Logo d'accréditation » of the approval; null = the rule. */
    accreditationLogoChoice?: boolean | null;
  }
): ReportData {
  const programmedNorm = new Map(sample.parameters.map((p) => [p.parameterId, p.normVersion?.label ?? null]));
  const aligned = fields.layout === REPORT_LAYOUT_ALIGNED;

  return {
    number: fields.number,
    controlCode: sample.controlCode,
    serialNumber: sample.serie.serialNumber,
    client: sample.client,
    siteName: sample.serie.site?.name ?? null,
    // « Personne — mains lavées » on a version issued from now on (28/10,
    // 2.1 — K1); a report issued before and rendered from the live data
    // (no `layout`) prints as it did.
    produit: aligned ? reportDesignation(sample) : sampleDesignation(sample),
    lineKind: sample.lineKind,
    numeroLot: sample.numeroLot,
    lieu: sample.lieu,
    type: sample.type,
    sampledAt: sample.sampledAt,
    receivedAt: sample.receivedAt,
    preleveur: reportSampler({
      samplerKind: sample.serie.samplerKind,
      samplerUserName: sample.serie.samplerUser?.name,
      samplerName: sample.serie.samplerName,
      recordedBy: sample.user.name,
      denomination: aligned,
      samplerUserDocumentName: sample.serie.samplerUser?.documentName,
      recordedByDocumentName: sample.user.documentName,
    }),
    technicianName: fields.technicianName,
    validatorName: fields.validatorName,
    approverName: sample.approvedBy?.name ?? null,
    validatedAt: fields.validatedAt,
    conclusion: fields.conclusion ?? "",
    interpretation: fields.interpretation,
    regulation: fields.regulation,
    unitCount: sample.unitCount,
    results: sample.results.map((result) => ({
      parameter: result.parameter.name,
      value: result.value,
      unit: result.unit,
      threshold: result.threshold,
      conform: result.conform,
      // The note of an analysis is INTERNAL since 28/10 (2.20 (h), G2): the
      // bench and the validator read it, a version issued from now on (the
      // aligned layout) never prints it — what is for the client goes in the
      // conclusion. A version issued before keeps its frozen note
      // (`Report.data`), and a report issued before lot 1b, rendered from
      // the live data (no `layout`), prints it as it did — the gate of K1.
      note: aligned ? null : result.note,
      interpretation: result.interpretation,
      // « Méthode » (PROGRAMME.md §6): the programmed version, else the one
      // the result was read under (the criterion's), else the parameter's.
      norm: reportMethod(
        programmedNorm.get(result.parameter.id),
        result.normVersion?.label,
        result.parameter.criteria[0]?.normVersion?.label
      ),
      criterion: storedPlan(result.criterion),
      units: result.units.map((u) => ({ display: unitStoredDisplay(u), value: u.value, detected: u.detected })),
      // No criterion, no limit, no verdict (28/10, 2.11, J3): « Sans
      // interprétation » in the annex. Written only when true, so a judged
      // line keeps the data of before key for key.
      ...(isUninterpreted(result) ? { uninterpreted: true } : {}),
      ...(aligned ? { accreditation: result.parameter.accreditation ?? null } : {}),
    })),
    amendment: fields.amendment ?? null,
    sampledByLab: sample.serie.samplerKind === "QUALILAB",
    samplingTimeDeclared: sample.serie.samplingTimeDeclared,
    airMethod: sample.airMethod,
    airExposureMin: sample.airExposureMin,
    productionDate: sample.productionDate,
    expiryDate: sample.expiryDate,
    productTemperature: sample.productTemperature,
    receptionTemperature: sample.receptionTemperature,
    receptionTemperatureSource: sample.receptionTemperatureSource,
    coolerTemperature: sample.serie.coolerTemperature,
    // The start of the analyses: since lot 1b the bench's take first.
    analysisFrom: aligned ? analysisStart(sample) : sample.programmedAt ?? sample.receivedAt,
    analysisTo: latest(sample.results.map((r) => r.enteredAt)),
    // The approval that issued this version (the frozen version keeps its own).
    issuedAt: fields.issuedAt ?? sample.approvedAt,
    ...(aligned ? { layout: REPORT_LAYOUT_ALIGNED, arrivedAt: sample.serie.arrivedAt } : {}),
    ...(aligned ? issuedSinceLot3C(sample, fields.images, fields.accreditationLogoChoice ?? null) : {}),
  };
}

/**
 * K10: the logo decision of a version about to be issued — the rule, then
 * the signer's box, which may remove the logo but add it only to a report
 * carrying an accredited analysis (`accreditationLogoRule`, `addable`).
 */
function issuedLogoDecision(
  sample: Pick<ReportSample, "results">,
  images: IssuedReportImages,
  choice: boolean | null
): AccreditationLogoDecision {
  const rule = accreditationLogoRule(sample.results.map((r) => r.parameter.accreditation));
  return accreditationLogoDecision({
    uploaded: images.accreditationLogo,
    byRule: rule.byRule,
    addable: rule.addable,
    choice,
  });
}

/**
 * K10: what the approval's journal says of the logo — only when the logo
 * was uploaded at the issue (nothing to decide otherwise, the journal stays
 * quiet until S11).
 */
function journalledLogo(images: IssuedReportImages, decision: AccreditationLogoDecision): Pick<IssuedReport, "accreditationLogo"> {
  return images.accreditationLogo ? { accreditationLogo: decision } : {};
}

/**
 * K10: the box an approval posted, journalled with it
 * (SAMPLE_APPROVED `accreditationLogoRequested`) — read back by the send that
 * issues the report its approval failed to issue (`sendReportNow`), so a
 * logo the Direction removed is not printed by the repair. Null: the rule.
 */
async function approvalLogoChoice(sampleId: string): Promise<boolean | null> {
  const approval = await prisma.auditLog.findFirst({
    where: { entity: "Sample", entityId: sampleId, action: "SAMPLE_APPROVED" },
    orderBy: { createdAt: "desc" },
    select: { metadata: true },
  });
  return requestedAccreditationLogo(approval?.metadata);
}

/**
 * What a version issued since lot 3C (RETOUR-LABO-28-10.md) freezes besides
 * the aligned layout: the sampling means (K6; since lot 4A, K9, null outside
 * the air), each analysis's accreditation (K4, its mark after the name), and
 * whether the accreditation logo and the stamp print — the logo on a report
 * carrying an accredited analysis, or as the signer of the administrative
 * validation ticked it (K10, `accreditationLogoByHand`).
 */
function issuedSinceLot3C(
  sample: ReportSample,
  images: IssuedReportImages = { accreditationLogo: false, stamp: false },
  choice: boolean | null = null
): Pick<ReportData, "samplingMeans" | "accreditationLogo" | "accreditationLogoByHand" | "stamp" | "accreditationLogoHash" | "stampHash"> {
  const decision = issuedLogoDecision(sample, images, choice);
  const logo = decision.printed;
  return {
    samplingMeans: samplingMeansText({
      lineKind: sample.lineKind,
      sampledByLab: sample.serie.samplerKind === "QUALILAB",
      airMethod: sample.airMethod,
      airExposureMin: sample.airExposureMin,
    }),
    accreditationLogo: logo,
    ...(decision.byHand ? { accreditationLogoByHand: true } : {}),
    stamp: images.stamp,
    // The image itself is frozen too: its hash in `ReportImageArchive`.
    ...(logo && images.accreditationLogoHash ? { accreditationLogoHash: images.accreditationLogoHash } : {}),
    ...(images.stamp && images.stampHash ? { stampHash: images.stampHash } : {}),
  };
}

/** A frozen version as stored; null when it was never frozen (or is unreadable). */
export async function loadReportVersion(reportId: string, version: number) {
  const row = await prisma.reportVersion.findUnique({
    where: { reportId_version: { reportId, version } },
    select: { version: true, number: true, data: true, note: true, reconstructed: true, issuedAt: true },
  });
  if (!row) return null;
  const frozen = reportDataFromJson(row.data);
  if (!frozen) {
    console.error("[report] unreadable frozen version", { reportId, version });
    return null;
  }
  // A version frozen before the template PG06/EN03 has no « Date d'édition »:
  // it is the version's own issue, recorded beside it.
  const data = frozen.issuedAt === undefined ? { ...frozen, issuedAt: row.issuedAt } : frozen;
  return { ...row, data };
}

/** The amendment header of the current version: the version it replaces. */
async function amendmentOf(report: Pick<ReportRow, "id" | "number" | "version" | "amendmentNote" | "createdAt">) {
  if (report.version === 0) return null;
  const previous = await prisma.reportVersion.findUnique({
    where: { reportId_version: { reportId: report.id, version: report.version - 1 } },
    select: { number: true, issuedAt: true },
  });
  return {
    previousNumber: previous?.number ?? amendedNumber(report.number, report.version - 1),
    previousIssuedAt: previous?.issuedAt ?? report.createdAt,
    note: report.amendmentNote?.trim() || null,
  };
}

/** The current version from the live data (`admin-edit` included), with the 13/10 layout. */
async function liveReportData(sampleId: string, report: ReportRow): Promise<ReportData | null> {
  const sample = await prisma.sample.findUnique({ where: { id: sampleId }, select: REPORT_SAMPLE_SELECT });
  if (!sample) return null;
  return toReportData(sample, {
    ...report,
    number: amendedNumber(report.number, report.version),
    amendment: await amendmentOf(report),
  });
}

/**
 * Assembles the data of the report's current version. Shared with the
 * download route (plain, duplicata, current version), the portal and the
 * send.
 *
 * Rendered first from the version frozen at its issue (lot 1b, D-03): a
 * report already sent prints as it was issued, whatever the template or the
 * live data became since — with the administrator's silent correction
 * (`/api/reports/[id]/admin-edit`, the conclusion only) applied on top
 * (`frozenVersionInForce` → `withSilentCorrection`). While an amendment is in
 * progress that is the version frozen at « Rouvrir pour amendement ». A
 * report never frozen (issued before 09/10), or frozen before the template
 * of 13/10, renders from the live data with the 13/10 layout, as before.
 */
export async function loadReportData(sampleId: string): Promise<ReportData | null> {
  const report = await prisma.report.findUnique({ where: { sampleId }, select: REPORT_SELECT });
  if (!report) return null;
  const frozen = await loadReportVersion(report.id, report.version);
  return frozenVersionInForce(frozen?.data ?? null, report) ?? liveReportData(sampleId, report);
}

/**
 * The report's own fields as they stand today — the names frozen, so a
 * report downloaded next year still shows who actually signed it.
 */
async function computeReportFields(sampleId: string): Promise<ReportFields | null> {
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: {
      validatedAt: true,
      technician: { select: { name: true } },
      // « Analyses réalisées par » names every technician of the line
      // (PROGRAMME.md §6): the sample's and each parameter's, once each.
      parameters: { select: { technician: { select: { name: true } } } },
      validatedBy: { select: { name: true } },
      nature: { select: { family: true } },
      regulationId: true,
      product: { select: { regulationId: true } },
      productType: { select: { regulationId: true } },
      results: {
        select: {
          conform: true,
          interpretation: true,
          informalInterpretation: true,
          parameter: { select: { name: true, accreditation: true } },
        },
      },
    },
  });
  if (!sample) return null;
  // K4: the conclusion names a parameter as its table does — never « Chlore (SA) » above « Chlore ».
  const printed = conclusionParameterName;

  // Under criteria the conclusion is the scale's sentence for the worst
  // verdict (CRITERES.md §2 rule 5); otherwise the historical wording. A
  // germ still judged on its old limit is named after the sentence, so the
  // conclusion can never say « conforme » above a non-conform line.
  //
  // Too few units for a germ's plan (RETOUR-LABO-29-09.md §3 rule 2): no
  // official verdict at all — the report states why, and names any germ
  // still over its old limit.
  const verdict = sampleVerdict(sample.results);
  const scale = verdict ? await prisma.conclusionScale.findUnique({ where: { interpretation: verdict } }) : null;
  const legacy = legacyFailures(sample.results).map((r) => printed(r.parameter));
  const legacySentence =
    legacy.length > 0
      ? `Paramètres hors des limites de référence : ${legacy.join(", ")}. Une action corrective est recommandée.`
      : "";
  const indicativeOnly = verdict === null && sample.results.some((r) => r.interpretation === null && r.informalInterpretation);
  // The parameters nothing judged (28/10, 2.11, J3): named after the
  // sentence of the others, never covered by « l'ensemble des paramètres ».
  const uninterpreted = NO_CRITERION_NO_INTERPRETATION
    ? sample.results.filter(carriesNoJudgement).map((r) => printed(r.parameter))
    : [];
  const historical = buildConclusion(
    sample.results.map((r) => ({ conform: r.conform, parameter: printed(r.parameter) })),
    { partial: uninterpreted.length > 0 }
  );
  const conclusion = scale
    ? [scale.sentence, legacySentence, uninterpretedSentence(uninterpreted)].filter(Boolean).join(" ")
    : indicativeOnly
      ? [NO_OFFICIAL_VERDICT, legacySentence].filter(Boolean).join(" ")
      : nothingJudged(sample.results)
        ? NO_CRITERION
        : [historical, uninterpretedSentence(uninterpreted)].filter(Boolean).join(" ");

  // « Réglementation en vigueur »: the one the technical validator chose for
  // this sample (slice I); a sample validated without one (no criteria, or
  // before slice I) takes what the screen would have proposed. Frozen here
  // as text, so a later edit of the catalogue never alters this report.
  const settings = await getLabSettings();
  const activeRegulations = await prisma.regulation.findMany({ where: { active: true }, select: { id: true, text: true } });
  const regulationId = proposeRegulation(
    {
      sample: sample.regulationId,
      clientProduct: sample.product?.regulationId ?? null,
      productType: sample.productType?.regulationId ?? null,
      family: sample.nature.family,
      settings,
    },
    new Set(activeRegulations.map((r) => r.id))
  );
  const regulation = activeRegulations.find((r) => r.id === regulationId)?.text ?? null;

  return {
    conclusion,
    interpretation: verdict,
    regulation,
    technicianName: reportTechnicianNames(sample),
    validatorName: sample.validatedBy?.name ?? null,
    validatedAt: sample.validatedAt,
  };
}

const asJson = (data: ReportData) => reportDataToJson(data) as Prisma.InputJsonValue;

export type IssuedReport = {
  id: string;
  number: string;
  amended?: boolean;
  /** K11: the same version issued again in place, corrected before its first send. */
  correctedInPlace?: boolean;
  /** K10: the logo decision frozen with the version issued now (absent when nothing was issued now, or no logo was uploaded). */
  accreditationLogo?: AccreditationLogoDecision;
};

/** What the administrative validation passes to the issue (K10). */
export type IssueOptions = { accreditationLogo?: boolean | null };

/**
 * Attempts at issuing a report. The number is drawn from the RAPPORT counter
 * inside the issuing transaction (report-number.ts), so simultaneous
 * approvals no longer collide; the retry stays as a safety net — a number
 * written outside the counter (the next draw seats it above), the same
 * sample approved twice at once (the second attempt finds the report), or a
 * busy database (`CONTENTION_CODES`: the issue rolled back, run again — a
 * deadlock or lock-wait timeout of the counter's raw statements included,
 * `retryCode` in retry-unique.ts).
 */
const REPORT_NUMBER_TRIES = 10;

/**
 * Every issue queues on the one RAPPORT row, through the connection pool
 * (database-url.ts: DB_POOL_SIZE, default 5): Prisma's defaults (2 s to
 * start, 5 s to run) left a burst of 30 approvals with 14 report-less samples (P2028).
 * Room to queue — and the pause the retry keeps — instead.
 */
const ISSUE_TRANSACTION = { maxWait: 10_000, timeout: 20_000 };

/**
 * Creates the report record for an approved sample, and freezes its version
 * 0 with it (one transaction, which also draws the number). Idempotent: an
 * existing report is returned as is. A unique clash or a busy database is
 * retried; any other failure returns null and is logged, and `sendReport`
 * retries the creation later so an approved sample can never stay
 * report-less forever.
 */
export async function createReportFor(sampleId: string, options: IssueOptions = {}): Promise<IssuedReport | null> {
  const issuedReport = async () => {
    const report = await prisma.report.findUnique({
      where: { sampleId },
      select: { id: true, number: true, version: true },
    });
    return report ? { id: report.id, number: amendedNumber(report.number, report.version) } : null;
  };
  const existing = await issuedReport();
  if (existing) return existing;

  const [fields, sample, images] = await Promise.all([
    computeReportFields(sampleId),
    prisma.sample.findUnique({
      where: { id: sampleId },
      select: { ...REPORT_SAMPLE_SELECT, approvedAt: true, approvedById: true },
    }),
    freezeReportImages(),
  ]);
  if (!fields || !sample) return null;
  // One instant for the version, for the « Date d'édition » it prints and
  // for the year of its number.
  const issuedAt = sample.approvedAt ?? new Date();

  let retry = false;
  try {
    return await retryOnDuplicate(async () => {
      // After a clash, the other approval of this very sample may have
      // issued it: returned as is, no second number drawn.
      if (retry) {
        const issued = await issuedReport();
        if (issued) return issued;
      }
      retry = true;
      // Committed on its own first, when missing: the year's counter row
      // exists before any issuing transaction locks it (report-number.ts).
      // Inside the attempt: on a year's first approvals it is the write
      // they meet on, and a deadlock there is retried like the issue's.
      await ensureReportCounter(prisma, issuedAt);
      return prisma.$transaction(async (tx) => {
        // First: the counter row locked here is what simultaneous issues
        // wait on, until this one commits (or rolls back, number unburnt).
        const number = await drawReportNumber(tx, issuedAt);
        // Issued now: the aligned layout (lot 1b), frozen with the version.
        const data = toReportData(sample, {
          ...fields,
          number,
          issuedAt,
          layout: REPORT_LAYOUT_ALIGNED,
          images,
          accreditationLogoChoice: options.accreditationLogo ?? null,
        });
        const report = await tx.report.create({
          data: { sampleId, number, ...fields },
          select: { id: true, number: true },
        });
        await tx.reportVersion.create({
          data: {
            reportId: report.id,
            version: 0,
            number,
            data: asJson(data),
            issuedAt,
            issuedById: sample.approvedById,
          },
        });
        // K10: what the version froze, for the approval's journal (the logo uploaded only).
        return { ...report, ...journalledLogo(images, issuedLogoDecision(sample, images, options.accreditationLogo ?? null)) };
      }, ISSUE_TRANSACTION);
    }, REPORT_NUMBER_TRIES, ["P2002", ...CONTENTION_CODES]);
  } catch (error) {
    // Two approvals at the same instant: the other one created it.
    const created = await issuedReport();
    if (created) return created;
    console.error("[report] creation failed", { sampleId, error });
    return null;
  }
}

class StaleAmendment extends Error {}

/**
 * Issues the amended version of a report reopened for amendment
 * (AMENDEMENT.md §2.3), at the approval: the record is not recreated —
 * `version` + 1, printed « RAP-…-A1 », the fields frozen anew (the new
 * signatures, conclusion and verdict), `amendmentNote` / `amendedAt`, and a
 * new `ReportVersion` holding the exact data printed, with the header
 * « Rapport amendé — annule et remplace le rapport … du … ». One
 * transaction; null (logged) on failure — `sendReport` retries it.
 */
export async function amendReportFor(sampleId: string, actorId: string | null, options: IssueOptions = {}): Promise<IssuedReport | null> {
  const report = await prisma.report.findUnique({ where: { sampleId }, select: REPORT_SELECT });
  if (!report) return null;
  if (!report.amendmentPending) {
    return { id: report.id, number: amendedNumber(report.number, report.version) };
  }
  // K11: « Corriger avant envoi » asked on this version — the same version
  // is issued again in place, never an « -A(n+1) ».
  const inForce = await prisma.reportVersion.findUnique({
    where: { reportId_version: { reportId: report.id, version: report.version } },
    select: { id: true, data: true, issuedAt: true, issuedById: true, correctedBeforeSend: true },
  });
  if (inForce && correctionPending(inForce.correctedBeforeSend)) {
    return reissueCorrectedReport(sampleId, report, inForce, actorId, options);
  }

  const fields = await computeReportFields(sampleId);
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: { ...REPORT_SAMPLE_SELECT, code: true, status: true, validatedById: true, approvedAt: true, approvedById: true },
  });
  if (!fields || !sample) return null;
  // Never without the full double validation, whoever calls.
  const refusal = amendmentIssueRefusal(sample);
  if (refusal) {
    console.error("[report] amendment refused", { sampleId, status: sample.status, refusal });
    return null;
  }

  // The version replaced: frozen at « Rouvrir pour amendement ».
  const replaced = await loadReportVersion(report.id, report.version);
  const previousNumber = replaced?.number ?? amendedNumber(report.number, report.version);
  const previousIssuedAt = replaced?.issuedAt ?? report.amendedAt ?? report.createdAt;
  const version = report.version + 1;
  const number = amendedNumber(report.number, version);
  const note = report.amendmentNote?.trim() || null;
  const issuedAt = sample.approvedAt ?? new Date();
  // Issued now: the aligned layout (lot 1b), whatever the version replaced printed.
  // K10: the logo starts from the rule again — only this approval's box counts.
  const images = await freezeReportImages();
  const logoChoice = options.accreditationLogo ?? null;
  const data = toReportData(sample, {
    ...fields,
    number,
    issuedAt,
    amendment: { previousNumber, previousIssuedAt, note },
    layout: REPORT_LAYOUT_ALIGNED,
    images,
    accreditationLogoChoice: logoChoice,
  });

  try {
    await prisma.$transaction(async (tx) => {
      // Guarded: two approvals racing issue one version, not two.
      const claimed = await tx.report.updateMany({
        where: { id: report.id, amendmentPending: true, version: report.version },
        data: {
          ...fields,
          version,
          amendedAt: issuedAt,
          amendmentPending: false,
          // The amended report has not reached the client yet.
          sendStatus: "NON_ENVOYE",
        },
      });
      if (claimed.count === 0) throw new StaleAmendment();
      await tx.reportVersion.create({
        data: { reportId: report.id, version, number, data: asJson(data), note, issuedAt, issuedById: sample.approvedById },
      });
    });
  } catch (error) {
    if (error instanceof StaleAmendment || (error as { code?: string }).code === "P2002") {
      // Someone else issued it a moment ago: return what is current.
      const current = await prisma.report.findUnique({ where: { id: report.id }, select: { number: true, version: true } });
      return current ? { id: report.id, number: amendedNumber(current.number, current.version) } : null;
    }
    console.error("[report] amendment failed", { sampleId, error });
    return null;
  }

  await logAudit({
    actorId,
    action: AUDIT_ACTIONS.REPORT_AMENDED,
    entity: "Report",
    entityId: report.id,
    metadata: { code: sample.code, number, version, note, replaces: previousNumber },
  });

  return { id: report.id, number, amended: true, ...journalledLogo(images, issuedLogoDecision(sample, images, logoChoice)) };
}

/**
 * K11 — the approval after « Corriger avant envoi » (Q132 of 20/11): the
 * SAME version issued again in place. Same printed number (no « -A »
 * suffix added), no amendment header of its own — an « -A1 » corrected
 * before its send keeps its « Annule et remplace » of the version that left,
 * with its own reason (`amendmentOf`) —, `Report.version` and `amendedAt`
 * unchanged; the report's fields frozen anew (signatures, conclusion,
 * verdict), the version's data replaced, and the data it replaces appended
 * to its internal trace (`ReportVersion.correctedBeforeSend`, never printed
 * nor sent) with the correction's reason, author and date. One transaction,
 * guarded like the amendment's (two approvals racing issue it once);
 * journal REPORT_CORRECTION_ISSUED. Null (logged) on failure — `sendReport`
 * retries it, like an amendment.
 */
async function reissueCorrectedReport(
  sampleId: string,
  report: ReportRow,
  inForce: { id: string; data: Prisma.JsonValue; issuedAt: Date; issuedById: string | null; correctedBeforeSend: Prisma.JsonValue },
  actorId: string | null,
  options: IssueOptions
): Promise<IssuedReport | null> {
  const fields = await computeReportFields(sampleId);
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: { ...REPORT_SAMPLE_SELECT, code: true, status: true, validatedById: true, approvedAt: true, approvedById: true },
  });
  if (!fields || !sample) return null;
  // Never without the full double validation, whoever calls.
  const refusal = amendmentIssueRefusal(sample);
  if (refusal) {
    console.error("[report] correction refused", { sampleId, status: sample.status, refusal });
    return null;
  }
  const number = amendedNumber(report.number, report.version);
  const issuedAt = sample.approvedAt ?? new Date();
  const trace = traceWithReissue(
    inForce.correctedBeforeSend,
    { data: inForce.data, issuedAt: inForce.issuedAt, issuedById: inForce.issuedById },
    issuedAt
  );
  if (!trace) return { id: report.id, number };
  const reason = trace.replaced[trace.replaced.length - 1]?.reason ?? null;
  // Issued now: the aligned layout (lot 1b). K10: the logo starts from the
  // rule again — only this approval's box counts, as for an amendment.
  const images = await freezeReportImages();
  const logoChoice = options.accreditationLogo ?? null;
  const data = toReportData(sample, {
    ...fields,
    number,
    issuedAt,
    // An « -A1 » keeps the header of the version it replaced; an original has none.
    amendment: await amendmentOf(report),
    layout: REPORT_LAYOUT_ALIGNED,
    images,
    accreditationLogoChoice: logoChoice,
  });

  try {
    await prisma.$transaction(async (tx) => {
      // Guarded: two approvals racing issue it once; the version never moves.
      const claimed = await tx.report.updateMany({
        where: { id: report.id, amendmentPending: true, version: report.version },
        data: { ...fields, amendmentPending: false, sendStatus: "NON_ENVOYE" },
      });
      if (claimed.count === 0) throw new StaleAmendment();
      await tx.reportVersion.updateMany({
        where: { id: inForce.id },
        data: {
          data: asJson(data),
          issuedAt,
          issuedById: sample.approvedById,
          correctedBeforeSend: trace as unknown as Prisma.InputJsonValue,
        },
      });
    }, ISSUE_TRANSACTION);
  } catch (error) {
    if (error instanceof StaleAmendment) {
      const current = await prisma.report.findUnique({ where: { id: report.id }, select: { number: true, version: true } });
      return current ? { id: report.id, number: amendedNumber(current.number, current.version) } : null;
    }
    console.error("[report] correction issue failed", { sampleId, error });
    return null;
  }

  await logAudit({
    actorId,
    action: AUDIT_ACTIONS.REPORT_CORRECTION_ISSUED,
    entity: "Report",
    entityId: report.id,
    metadata: { code: sample.code, number, version: report.version, reason, corrections: trace.replaced.length },
  });

  return { id: report.id, number, correctedInPlace: true, ...journalledLogo(images, issuedLogoDecision(sample, images, logoChoice)) };
}

/** What the approval issues: the amended version when one is pending, else the report itself. */
export async function issueReportFor(sampleId: string, actorId: string | null, options: IssueOptions = {}): Promise<IssuedReport | null> {
  const report = await prisma.report.findUnique({ where: { sampleId }, select: { amendmentPending: true } });
  return report?.amendmentPending ? amendReportFor(sampleId, actorId, options) : createReportFor(sampleId, options);
}

/** The longest amendment reason accepted: it is printed on the one-page report. */
export const AMENDMENT_NOTE_MAX = 500;

export type ReopenOutcome =
  | { ok: true; number: string; version: number; frozen: boolean }
  | { ok: false; status: number; error: string };

/**
 * « Rouvrir pour amendement » (AMENDEMENT.md §2.1): the sample goes back to
 * RESULTATS_SAISIS with both signatures cleared, the current version is
 * frozen if it is not yet (version 0 of a report issued before versions
 * existed: « reconstituée »), and the report notes the amendment in progress
 * with its reason. One transaction, then the journal (REPORT_REOPENED, with
 * the actor's role: the administrator, the Direction or the validateur
 * reopen since 16/10, Q13).
 *
 * `alertsSentAt` is kept: the alerts already sent are not repeated for the
 * same results (`sendContaminationAlerts`).
 */
export async function reopenForAmendment(
  sampleId: string,
  actor: ActorLike,
  reason: unknown
): Promise<ReopenOutcome> {
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: {
      id: true,
      code: true,
      status: true,
      approvedAt: true,
      approvedById: true,
      report: { select: { ...REPORT_SELECT, sentAt: true } },
    },
  });
  if (!sample) return { ok: false, status: 404, error: "Échantillon introuvable." };
  const report = sample.report;
  if (!report) {
    return { ok: false, status: 409, error: "Aucun rapport n'a été émis pour cet échantillon : il n'y a rien à amender." };
  }

  const refusal = reopenRefusal({
    status: sample.status,
    role: actorVia(actor),
    reason,
    amendmentPending: report.amendmentPending,
  });
  // A role that never reopens is refused (403); one that does, meeting a
  // state that forbids it now, gets the 409.
  if (refusal) return { ok: false, status: reopensReports(actorVia(actor)) ? 409 : 403, error: refusal };
  // K11 (Q132 of 20/11): a version the client never received is corrected
  // before send, never amended — `POST …/correct`.
  if (reopenMode(reportVersionSent(report)) === "correct") {
    return { ok: false, status: 409, error: CORRECTION_MESSAGES.useCorrection };
  }
  const motif = (reason as string).trim();
  // Printed under « Rapport amendé », on a report that holds on one page.
  if (motif.length > AMENDMENT_NOTE_MAX) {
    return {
      ok: false,
      status: 400,
      error: `Le motif de l'amendement est trop long (${AMENDMENT_NOTE_MAX} caractères au plus) : il est imprimé sur le rapport.`,
    };
  }
  const transition = canTransition(sample.status, REOPENED_STATUS, actorVia(actor), motif);
  if (!transition.ok) return { ok: false, status: 409, error: transition.error };

  // The version in force is frozen before anything changes — unless it
  // already is (every version issued since this feature is).
  const alreadyFrozen = await prisma.reportVersion.findUnique({
    where: { reportId_version: { reportId: report.id, version: report.version } },
    select: { id: true },
  });
  let freeze: Prisma.ReportVersionUncheckedCreateInput | null = null;
  // Frozen at its issue, then silently corrected by the administrator
  // (`admin-edit`, the conclusion only): the version replaced must keep what
  // it printed last, not what it printed before the correction — the amended
  // header says it cancels and replaces exactly that document.
  let corrected: { id: string; data: Prisma.InputJsonValue } | null = null;
  if (alreadyFrozen) {
    const frozen = await loadReportVersion(report.id, report.version);
    if (frozen) {
      const printed = withSilentCorrection(frozen.data, report.conclusion);
      if (printed !== frozen.data) corrected = { id: alreadyFrozen.id, data: asJson(printed) };
    }
  } else {
    const data = await liveReportData(sampleId, report);
    if (!data) return { ok: false, status: 409, error: "Le rapport en vigueur n'a pas pu être relu : réessayez." };
    freeze = {
      reportId: report.id,
      version: report.version,
      number: data.number,
      data: asJson(data),
      note: report.version > 0 ? report.amendmentNote : null,
      reconstructed: true,
      issuedAt: report.version > 0 ? report.amendedAt ?? report.createdAt : sample.approvedAt ?? report.createdAt,
      issuedById: report.version === 0 ? sample.approvedById : null,
    };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const moved = await tx.sample.updateMany({
        where: { id: sample.id, status: sample.status },
        data: REOPENED_SAMPLE_FIELDS,
      });
      if (moved.count === 0) throw new StaleAmendment();
      const marked = await tx.report.updateMany({
        where: { id: report.id, amendmentPending: false, version: report.version },
        data: { amendmentPending: true, amendmentNote: motif },
      });
      if (marked.count === 0) throw new StaleAmendment();
      if (freeze) await tx.reportVersion.create({ data: freeze });
      if (corrected) await tx.reportVersion.update({ where: { id: corrected.id }, data: { data: corrected.data } });
    });
  } catch (error) {
    if (error instanceof StaleAmendment || (error as { code?: string }).code === "P2002") {
      return { ok: false, status: 409, error: "Cet échantillon vient de changer d'état : rechargez la page." };
    }
    throw error;
  }

  const number = amendedNumber(report.number, report.version);
  await logAudit({
    actorId: actor.id,
    action: AUDIT_ACTIONS.REPORT_REOPENED,
    entity: "Report",
    entityId: report.id,
    metadata: {
      code: sample.code,
      number,
      version: report.version,
      reason: motif,
      from: sample.status,
      to: REOPENED_STATUS,
      reconstructed: freeze !== null,
      // Lot 9: the capacity acted in, and every casquette admitting the request.
      role: actingRole(actorVia(actor)),
      roles: actorVia(actor),
    },
  });

  return { ok: true, number, version: report.version, frozen: freeze !== null };
}

/** The longest reason of a correction before send (internal, kept in the trace). */
export const CORRECTION_REASON_MAX = 500;

/**
 * « Corriger avant envoi » (lot 5A, K11 — Q132 of 20/11): a validated
 * report the client never received goes back to the double validation and
 * will be issued again IN PLACE — same number, no « Annule et remplace »
 * (`reissueCorrectedReport`). The roles of the amendment, a reason (internal,
 * at least 3 characters). One transaction: the sample back to
 * RESULTATS_SAISIS with both signatures cleared, guarded by its status
 * VALIDE — a send that went out meanwhile moved it to RAPPORT_ENVOYE, and
 * the correction is then refused (409; only an amendment corrects it now);
 * the report marked in progress (`amendmentPending`, so every guard of an
 * amendment holds), guarded by `sentAt` as read — a send recorded meanwhile
 * refuses it too; the version in force frozen if it is not yet, and the
 * correction pending on it (`ReportVersion.correctedBeforeSend`). Journal
 * REPORT_CORRECTED_BEFORE_SEND. `alertsSentAt` is kept, as for an
 * amendment: an alert already sent is not repeated for the same result, a
 * changed one alerts again (`sendContaminationAlerts`).
 */
export async function correctBeforeSend(
  sampleId: string,
  actor: ActorLike & { name?: string | null },
  reason: unknown
): Promise<ReopenOutcome> {
  // Never while a send of this report is under way (the e-mail may be
  // leaving with the version about to be corrected): the same single flight
  // as `sendReport`, so the two exclude each other.
  const run = await reportSends.run(sampleId, () => correctBeforeSendNow(sampleId, actor, reason));
  if (!run.ran) {
    return { ok: false, status: 409, error: "Un envoi de ce rapport est en cours : attendez qu'il se termine, puis rechargez la page." };
  }
  return run.value;
}

async function correctBeforeSendNow(
  sampleId: string,
  actor: ActorLike & { name?: string | null },
  reason: unknown
): Promise<ReopenOutcome> {
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: {
      id: true,
      code: true,
      status: true,
      approvedAt: true,
      approvedById: true,
      report: { select: { ...REPORT_SELECT, sentAt: true } },
    },
  });
  if (!sample) return { ok: false, status: 404, error: "Échantillon introuvable." };
  const report = sample.report;
  if (!report) {
    return { ok: false, status: 409, error: "Aucun rapport n'a été émis pour cet échantillon : il n'y a rien à corriger." };
  }
  const refusal = correctionRefusal({
    status: sample.status,
    role: actorVia(actor),
    reason,
    sent: reportVersionSent(report),
    amendmentPending: report.amendmentPending,
  });
  if (refusal) return { ok: false, status: reopensReports(actorVia(actor)) ? 409 : 403, error: refusal };
  const motif = (reason as string).trim();
  if (motif.length > CORRECTION_REASON_MAX) {
    return { ok: false, status: 400, error: `Le motif de la correction est trop long (${CORRECTION_REASON_MAX} caractères au plus).` };
  }
  const transition = canTransition(sample.status, REOPENED_STATUS, actorVia(actor), motif);
  if (!transition.ok) return { ok: false, status: 409, error: transition.error };

  const inForce = await prisma.reportVersion.findUnique({
    where: { reportId_version: { reportId: report.id, version: report.version } },
    select: { id: true, correctedBeforeSend: true },
  });
  // A report issued before versions existed: its version in force is frozen
  // first (« reconstituée »), as at an amendment, so the reissue has a row.
  let freeze: Prisma.ReportVersionUncheckedCreateInput | null = null;
  if (!inForce) {
    const data = await liveReportData(sampleId, report);
    if (!data) return { ok: false, status: 409, error: "Le rapport en vigueur n'a pas pu être relu : réessayez." };
    freeze = {
      reportId: report.id,
      version: report.version,
      number: data.number,
      data: asJson(data),
      note: report.version > 0 ? report.amendmentNote : null,
      reconstructed: true,
      issuedAt: report.version > 0 ? report.amendedAt ?? report.createdAt : sample.approvedAt ?? report.createdAt,
      issuedById: report.version === 0 ? sample.approvedById : null,
    };
  }
  const now = new Date();
  const trace = traceWithPending(inForce?.correctedBeforeSend ?? null, {
    reason: motif,
    byId: actor.id,
    byName: actor.name?.trim() || null,
    at: now.toISOString(),
  });
  const traceJson = trace as unknown as Prisma.InputJsonValue;

  try {
    await prisma.$transaction(async (tx) => {
      // VALIDE only: a send that left meanwhile moved it to RAPPORT_ENVOYE.
      const moved = await tx.sample.updateMany({
        where: { id: sample.id, status: "VALIDE" },
        data: REOPENED_SAMPLE_FIELDS,
      });
      if (moved.count === 0) throw new SentMeanwhile();
      const marked = await tx.report.updateMany({
        where: { id: report.id, amendmentPending: false, version: report.version, sentAt: report.sentAt },
        data: { amendmentPending: true },
      });
      if (marked.count === 0) throw new SentMeanwhile();
      if (freeze) await tx.reportVersion.create({ data: { ...freeze, correctedBeforeSend: traceJson } });
      else if (inForce) await tx.reportVersion.updateMany({ where: { id: inForce.id }, data: { correctedBeforeSend: traceJson } });
    });
  } catch (error) {
    if (error instanceof SentMeanwhile || (error as { code?: string }).code === "P2002") {
      return { ok: false, status: 409, error: CORRECTION_MESSAGES.sentMeanwhile };
    }
    throw error;
  }

  const number = amendedNumber(report.number, report.version);
  await logAudit({
    actorId: actor.id,
    action: AUDIT_ACTIONS.REPORT_CORRECTED_BEFORE_SEND,
    entity: "Report",
    entityId: report.id,
    metadata: {
      code: sample.code,
      number,
      version: report.version,
      reason: motif,
      from: sample.status,
      to: REOPENED_STATUS,
      reconstructed: freeze !== null,
      // Lot 9: the capacity acted in, and every casquette admitting the request.
      role: actingRole(actorVia(actor)),
      roles: actorVia(actor),
    },
  });
  return { ok: true, number, version: report.version, frozen: freeze !== null };
}

/** The casquette a reopening acted in: the first of the request's that reopens reports. */
function actingRole(via: readonly Role[]): Role | null {
  return via.find((role) => (REPORT_REOPEN_ROLES as readonly Role[]).includes(role)) ?? via[0] ?? null;
}

class SentMeanwhile extends Error {}

/**
 * The report sends under way, one per sample (kept on `globalThis` so a
 * development hot reload does not lose it).
 */
const globalForSends = globalThis as unknown as { reportSends?: SingleFlight };
const reportSends = (globalForSends.reportSends ??= new SingleFlight());

/**
 * Where a send comes from: the sample's own buttons, or a série action
 * (re-ask 2.16) — its number then rides on REPORT_SENT and
 * CONTAMINATION_ALERT_SENT (`viaSerie`), as on the signatures.
 */
export type DispatchContext = { viaSerie?: string };

/**
 * Sends the report to the client and marks the sample `RAPPORT_ENVOYE`.
 * Never automatic since 16/10 (Q92): the approval's « Valider et envoyer »,
 * then « Envoyer au client » / « Renvoyer au client » — which is why it is
 * idempotent-friendly. An amended version is sent like a new report,
 * subject « Rapport amendé … ».
 *
 * One send per sample at a time: a second « Renvoyer au client » clicked
 * while the first is under way (two people, two tabs) is refused instead of
 * e-mailing the client twice (full-db recette 12/10).
 *
 * The laboratory's internal copies ticked « Rapports » (L6, R-16 — for every
 * client or the clients chosen) ride in copy of every send, the first one
 * and each resend, never twice and never one of the client's own addresses
 * (`reportCopyRecipients`).
 */
export async function sendReport(sampleId: string, actorId: string | null, context: DispatchContext = {}) {
  const flight = await reportSends.run(sampleId, () => sendReportNow(sampleId, actorId, context));
  if (!flight.ran) {
    // `inFlight`: the other send carries on — a série's send sets this one aside.
    return { ok: false as const, error: "Un envoi de ce rapport est déjà en cours : il ne part qu'une fois.", inFlight: true as const };
  }
  return flight.value;
}

async function sendReportNow(sampleId: string, actorId: string | null, context: DispatchContext) {
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: {
      id: true,
      code: true,
      status: true,
      ...DESIGNATION_SELECT,
      numeroLot: true,
      lieu: true,
      controlCode: true,
      sampledAt: true,
      // « Date de réception » is the report's own (`printedReceptionAt`).
      clientId: true,
      client: { select: { name: true } },
      // `samplingTimeDeclared`: a deposit without a declared sampling time
      // prints « Non déclarée », never its entry instant (R6).
      serie: { select: { serialNumber: true, siteId: true, site: { select: { name: true } }, samplingTimeDeclared: true } },
      nature: { select: { label: true } },
      report: { select: { id: true, amendmentPending: true } },
      results: { select: { conform: true, interpretation: true, informalInterpretation: true } },
    },
  });

  if (!sample) {
    return { ok: false as const, error: "Échantillon introuvable." };
  }

  const approved = sample.status === "VALIDE" || sample.status === "RAPPORT_ENVOYE";
  if (sample.report?.amendmentPending) {
    // Until the new approval, the amended report does not exist yet.
    if (!approved) {
      return {
        ok: false as const,
        error: "Un amendement de ce rapport est en cours : le rapport amendé sera à envoyer après la validation administrative.",
      };
    }
    // Self-healing: the approval went through but the amended version was
    // not issued — it is issued now, with the logo the approval asked for (K10).
    if (!(await amendReportFor(sample.id, actorId, { accreditationLogo: await approvalLogoChoice(sample.id) }))) {
      return { ok: false as const, error: "Émission du rapport amendé impossible." };
    }
  } else if (!sample.report && approved) {
    // Self-healing: an approval whose report creation failed left a VALIDE
    // sample without its official document — the send creates it now instead
    // of failing forever — with the logo the approval asked for (K10).
    await createReportFor(sample.id, { accreditationLogo: await approvalLogoChoice(sample.id) });
  }

  const report = await prisma.report.findUnique({
    where: { sampleId: sample.id },
    select: { id: true, version: true, interpretation: true },
  });
  if (!report) {
    return { ok: false as const, error: "Aucun rapport à envoyer." };
  }

  // The site's own addresses too, never another site's (D-04).
  const { to, otherSitesOnly } = await recipientsFor(sample.clientId, "reports", sample.serie.siteId);
  if (to.length === 0) {
    return {
      ok: false as const,
      error: otherSitesOnly
        ? otherSitesMessage("reports", sample.serie.siteId)
        : "Aucune adresse email enregistrée pour ce client.",
      // K7 (lot 4A): the report cannot leave by e-mail at all — the
      // contamination alert still tries its own addresses (`alertsFollowSend`).
      noRecipients: true as const,
    };
  }

  const data = await loadReportData(sampleId);
  if (!data) return { ok: false as const, error: "Rapport indisponible." };

  const company = await getCompany();
  // L6: the internal copies ticked « Rapports » — a failed read sends without them.
  const cc = reportCopyRecipients({ copies: await loadAlertCopies(sample.clientId), clientId: sample.clientId, to });

  let attachment;
  try {
    attachment = {
      filename: `${data.number}.pdf`,
      content: await renderReportPdf(data, { company }),
    };
  } catch (error) {
    console.error("[dispatch] could not render the report", { sampleId, error });
    return { ok: false as const, error: "Génération du PDF impossible." };
  }

  // The conclusion of the summary table: the report's official verdict; the
  // indicative one when too few units left the report without any
  // (RETOUR-LABO-29-09.md §3 rule 2); otherwise the old conform reading.
  const official = report.interpretation ?? sampleVerdict(sample.results);
  const indicative = official === null ? indicativeVerdict(sample.results) : null;
  const legacyNonConform = sample.results.some((result) => result.conform === false);
  const verdict = official ?? indicative;
  const { subject, html } = reportEmail({
    clientName: sample.client.name,
    siteName: sample.serie.site?.name ?? null,
    reportNumber: data.number,
    serialNumber: sample.serie.serialNumber,
    controlCode: sample.controlCode,
    sampledAt: sample.sampledAt,
    samplingTimeDeclared: sample.serie.samplingTimeDeclared,
    // What the attached report prints: the arrival on the aligned layout.
    receivedAt: printedReceptionAt(data),
    analyse: sample.nature.label,
    produit: sampleDesignation(sample),
    lineKind: sample.lineKind,
    numeroLot: sample.numeroLot,
    lieu: sample.lieu,
    conclusion: verdict
      ? INTERPRETATION_LABELS[verdict]
      : legacyNonConform
        ? "Non conforme"
        : nothingJudged(sample.results)
          ? "Sans interprétation"
          : "Conforme",
    alert: verdict ? verdict === "NON_SATISFAISANT" : legacyNonConform,
    indicative: official === null && indicative !== null && sample.results.some((r) => r.informalInterpretation),
    amendment: data.amendment ?? null,
  }, company);

  const result = await sendEmail({
    to,
    ...(cc.length > 0 ? { cc } : {}),
    subject,
    html,
    type: "RAPPORT",
    reportId: report.id,
    attachments: [attachment],
  });

  if (result.status === "ECHEC") {
    return { ok: false as const, error: result.error ?? "Envoi impossible." };
  }

  const sentAt = new Date();
  await prisma.report.update({
    where: { id: report.id },
    data: {
      sendStatus: result.status === "ENVOYE" ? "ENVOYE" : "NON_ENVOYE",
      sentAt,
      // The column holds 191 characters and the mail has already left:
      // a long recipient list is recorded truncated, never lost.
      sentTo: to.join(", ").slice(0, 191),
    },
  });

  // Only the first send advances the sample; a resend must not move it back.
  // updateMany: a sample reopened for amendment while this send was under
  // way is no longer VALIDE — it is simply not moved (an update would throw
  // after the mail has left, and the send would go unrecorded).
  if (sample.status === "VALIDE") {
    await prisma.sample.updateMany({
      where: { id: sample.id, status: "VALIDE" },
      data: { status: "RAPPORT_ENVOYE" },
    });
  }

  await logAudit({
    actorId,
    action: "REPORT_SENT",
    entity: "Report",
    entityId: report.id,
    metadata: {
      code: sample.code,
      number: data.number,
      version: report.version,
      to,
      // L6: the internal copies the report went to, when any.
      ...(cc.length > 0 ? { cc } : {}),
      status: result.status,
      ...(context.viaSerie ? { viaSerie: context.viaSerie } : {}),
    },
  });

  return { ok: true as const, status: result.status, to };
}

/** The alerts already sent for a sample, as their fingerprints (successful sends only). */
async function alertsAlreadySent(sampleId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { entity: "Sample", entityId: sampleId, action: "CONTAMINATION_ALERT_SENT" },
    select: { metadata: true },
  });
  const sent: { germ: string; fingerprint: string }[] = [];
  for (const row of rows) {
    try {
      const meta = JSON.parse(row.metadata ?? "null") as { germe?: unknown; fingerprint?: unknown; status?: unknown } | null;
      if (meta && typeof meta.germe === "string" && typeof meta.fingerprint === "string" && meta.status !== "ECHEC") {
        sent.push({ germ: meta.germe, fingerprint: meta.fingerprint });
      }
    } catch {
      // A row that is not JSON says nothing about this alert.
    }
  }
  return sent;
}

/**
 * Contamination alerts for a sample: any sensitive parameter over its limit.
 *
 * ⚠️ The limits currently seeded are the usual Moroccan (NM) criteria, used as
 * defaults until the laboratory supplies its official figures
 * (NEEDEDINFO item 1). Changing a limit changes what triggers an alert — no
 * code change is needed.
 *
 * Amended reports (AMENDEMENT.md — decision of the amendment slice): the
 * client is not alerted twice for the same results. While an amendment is
 * in progress or once a report has been amended, only the germs whose result
 * changed are alerted (`germsToRealert`): a germ is skipped when an alert
 * already left for exactly this result (the fingerprint recorded with each
 * CONTAMINATION_ALERT_SENT) or when the version replaced carried exactly
 * this result and the sample's alerts had gone out. A new germ over its
 * limit, another value, criterion or verdict is alerted again.
 */
export async function sendContaminationAlerts(
  sampleId: string,
  actorId: string | null,
  context: DispatchContext = {}
) {
  const sample = await prisma.sample.findUnique({
    where: { id: sampleId },
    select: {
      id: true,
      code: true,
      ...DESIGNATION_SELECT,
      numeroLot: true,
      lieu: true,
      receivedAt: true,
      clientId: true,
      alertsSentAt: true,
      // « Date de réception » as the report issued now prints it (lot 1b): the arrival.
      serie: { select: { siteId: true, site: { select: { name: true } }, arrivedAt: true } },
      report: { select: { id: true, version: true, amendmentPending: true } },
      results: {
        // A sensitive germ over its limit — including one judged only
        // indicatively (too few units): the contamination is real either way.
        // By verdict, never by number: « Indénombrable » has none.
        where: ALERT_RESULT_WHERE,
        select: {
          value: true,
          unit: true,
          threshold: true,
          conform: true,
          interpretation: true,
          // A germ nothing judged alerts on its presence (O-12): no limit to print.
          informalInterpretation: true,
          parameter: {
            select: { name: true, limitValue: true, unit: true, threshold: true },
          },
        },
      },
    },
  });

  if (!sample || sample.results.length === 0) {
    return { ok: true as const, sent: 0 };
  }

  const readings: AlertReading[] = sample.results.map((r) => ({
    parameter: r.parameter.name,
    value: r.value,
    unit: r.unit,
    threshold: r.threshold,
    conform: r.conform,
    interpretation: r.interpretation,
  }));
  const fingerprints = germFingerprints(readings);

  // Amendment: only what changed is alerted again.
  const report = sample.report;
  // K11: an original corrected before its send (same version, issued again
  // in place) is alerted like an amendment — an alert already sent for
  // exactly this result is not repeated, a result changed by the correction
  // alerts again (never silently dropped: the 09/09 lesson). Only the ledger
  // of alerts actually sent decides: what the correction replaced (kept in
  // the version's internal trace) was perhaps never sent nor alerted.
  const correctedOriginal =
    report !== null && !report.amendmentPending && report.version === 0
      ? lastReplacedData(
          (
            await prisma.reportVersion.findUnique({
              where: { reportId_version: { reportId: report.id, version: 0 } },
              select: { correctedBeforeSend: true },
            })
          )?.correctedBeforeSend ?? null
        )
      : null;
  const amendment = report !== null && (report.amendmentPending || report.version > 0 || correctedOriginal !== null);
  let results = sample.results;
  if (amendment) {
    const replacedVersion = report.amendmentPending ? report.version : report.version - 1;
    const [replaced, alerted] = await Promise.all([
      !sample.alertsSentAt
        ? Promise.resolve(null)
        : correctedOriginal !== null
          ? // K11: a corrected original is judged against the ledger of
            // alerts actually sent only (alertsAlreadySent). The data it
            // replaced may never have been sent nor alerted (a correction
            // approved with « Valider » only, then corrected again), so it
            // must not mute a germ — the 09/09 lesson.
            Promise.resolve(null)
          : loadReportVersion(report.id, replacedVersion),
      alertsAlreadySent(sample.id),
    ]);
    const germs = new Set(
      germsToRealert({ current: readings, alerted, replaced: replaced?.data?.results ?? null })
    );
    results = results.filter((r) => germs.has(r.parameter.name));
    if (results.length === 0) {
      return { ok: true as const, sent: 0, alreadySentAt: sample.alertsSentAt ?? undefined };
    }
  }

  // Nobody to write to: leave the sample unclaimed so the alert goes out as
  // soon as the gestionnaire records an address and the next step retries.
  const { to, otherSitesOnly } = await recipientsFor(sample.clientId, "alerts", sample.serie.siteId);
  if (to.length === 0) {
    return {
      ok: false as const,
      error: otherSitesOnly
        ? otherSitesMessage("alerts", sample.serie.siteId)
        : "Aucune adresse d'alerte enregistrée pour ce client.",
    };
  }

  // The laboratory is always in copy of an alert; the identity saved on
  // /admin/entreprise also signs each message (read once for the batch).
  // Its internal addresses (direction, qualité — L5, Q93) join the copy,
  // for every client or the clients chosen (`alertCopyRecipients`).
  const [company, copies] = await Promise.all([getCompany(), loadAlertCopies(sample.clientId)]);
  const cc = alertCopyRecipients({ copies, clientId: sample.clientId, base: [company.email], to });

  // Claim atomically: whoever flips alertsSentAt from null wins, a
  // concurrent caller (early-alert validation racing the admin approval) sees
  // zero rows and leaves — one alert per contamination, never two. If any
  // germ fails below, the claim is released so the next call retries: a
  // contamination alert that reached nobody is worse than a duplicate.
  // On an amendment the claim is taken from the value read (alerts may
  // already have gone out for the version replaced), and released back to it.
  const previousClaim = amendment ? sample.alertsSentAt : null;
  const dispatchedAt = new Date();
  const claimed = await prisma.sample.updateMany({
    where: { id: sample.id, alertsSentAt: previousClaim },
    data: { alertsSentAt: dispatchedAt },
  });
  if (claimed.count === 0) {
    return {
      ok: true as const,
      sent: 0,
      alreadySentAt: sample.alertsSentAt ?? dispatchedAt,
    };
  }
  const releaseClaim = () =>
    prisma.sample.update({
      where: { id: sample.id },
      data: { alertsSentAt: previousClaim },
    });

  // One message per germ, listing every product concerned. « Site de
  // prélèvement » names the client's site before the place when the série
  // has one: a chain reads which restaurant is concerned (V5).
  const designation = sampleDesignation(sample);
  const siteName = sample.serie.site?.name ?? null;
  const site = siteName ? `${siteName} — ${sample.lieu}` : sample.lieu;
  const byGerm = new Map<string, AlertRow[]>();
  for (const result of results) {
    const germ = result.parameter.name;
    const unit = result.unit ?? result.parameter.unit ?? "";
    // The criterion the verdict came from when there is one (stored on the
    // result), otherwise the parameter's catalogue threshold — its unit
    // moves into the column header with the result's.
    // A germ alerting on its presence, judged by nothing (O-12), names no
    // limit: the catalogue's may be expressed per another basis (J1, J2).
    const limite = carriesNoJudgement(result)
      ? "Sans critère"
      : result.threshold ??
        result.parameter.threshold ??
        (result.parameter.limitValue !== null ? String(result.parameter.limitValue) : "—");
    const row: AlertRow = {
      produit: designation,
      site,
      // The report and its e-mail print the arrival since lot 1b (`printedReceptionAt`): the same day here.
      receivedAt: receptionInstant({ arrivedAt: sample.serie.arrivedAt, receivedAt: sample.receivedAt }),
      numeroLot: sample.numeroLot,
      germe: germ,
      resultat: result.value ?? "—",
      limite: unit ? limite.replace(` ${unit}`, "").trim() : limite,
      unit: unit || null,
    };
    byGerm.set(germ, [...(byGerm.get(germ) ?? []), row]);
  }

  let sent = 0;
  const failed: string[] = [];
  try {
    for (const [germ, rows] of byGerm) {
      const { subject, html } = alertEmail(germ, rows, company);
      const result = await sendEmail({
        to,
        cc,
        subject,
        html,
        type: "ALERTE_CONTAMINATION",
        reportId: sample.report?.id ?? null,
      });

      if (result.status !== "ECHEC") sent += 1;
      else failed.push(germ);

      await logAudit({
        actorId,
        action: "CONTAMINATION_ALERT_SENT",
        entity: "Sample",
        entityId: sample.id,
        metadata: {
          code: sample.code,
          germe: germ,
          produits: rows.map((row) => row.produit),
          to,
          status: result.status,
          // What this alert said: an amended report does not repeat it.
          fingerprint: fingerprints.get(germ) ?? null,
          // The send's own row: an alert sent before the report exists has
          // no `EmailLog.reportId`, and /admin/envois finds its sample here
          // (`alert-log-samples.ts`).
          ...(result.logId ? { emailLogId: result.logId } : {}),
          ...(amendment ? { amendment: true } : {}),
          ...(context.viaSerie ? { viaSerie: context.viaSerie } : {}),
        },
      });
    }
  } catch (error) {
    // A crash between the claim and the sends must not leave the sample
    // marked as alerted.
    await releaseClaim().catch(() => undefined);
    throw error;
  }

  if (failed.length > 0) {
    // Release the claim: the journal keeps the ECHEC rows, and the next
    // approval/resend attempts the whole batch again.
    await releaseClaim();
    return {
      ok: false as const,
      error: `Alerte de contamination non envoyée pour : ${failed.join(", ")} — à renvoyer.`,
    };
  }

  return { ok: true as const, sent };
}
