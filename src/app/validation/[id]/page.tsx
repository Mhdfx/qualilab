import Link from "@/components/ui/AppLink";
import { notFound } from "next/navigation";
import { cache } from "react";
import {
  ArrowLeft,
  Building2,
  Package,
  Hash,
  User,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  FileImage,
} from "lucide-react";
import { requireRole, getSession } from "@/lib/auth";
import { roleAllowed } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { getLabSettings } from "@/lib/lab-settings";
import { accreditationLogoRule } from "@/lib/accreditation";
import { alertAwaitingReport } from "@/lib/alert-moment";
import { accreditationLogoUploaded } from "@/lib/report-images";
import { needsRegulation, proposeRegulation } from "@/lib/regulation";
import { labReference } from "@/lib/sample-select";
import { sampleVerdict } from "@/lib/interpretation";
import { repetitionLabel } from "@/lib/series";
import { VerdictBadge } from "@/components/samples/VerdictBadge";
import { SampleVerbs } from "@/components/samples/SampleVerbs";
import { formatDateTime, surfaceAreaText } from "@/lib/labels";
import { carriesNoJudgement, raisesContaminationAlert } from "@/lib/contamination-alert";
import { NO_CRITERION_NO_INTERPRETATION } from "@/lib/lab-proposals";
import { dilutionText, readingFactor } from "@/lib/dilution";
import { sampleRef } from "@/lib/reception-input";
import { lineDesignation } from "@/components/preleveur/visit-types";
import { approvalState, validationControls, validationPhase } from "@/lib/sample-status";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TypeBadge } from "@/components/ui/TypeBadge";
import { ReceptionNonConformity, RECEPTION_NON_CONFORMITY_SELECT } from "@/components/samples/ReceptionNonConformity";
import { ReceptionObservation } from "@/components/samples/ReceptionObservation";
import { ValidationPanel } from "@/components/validation/ValidationPanel";
import { ReportActions } from "@/components/validation/ReportActions";
import { IN_FORCE_VERSION_TRACE_SELECT, amendedNumber, parseCorrectionTrace, pendingReportChange, versionIssuedAt } from "@/lib/report-amendment";
import { canResendReport, reportVersionSent, sendsReports } from "@/lib/report-actions";
import { reportTechnicianNames } from "@/lib/report-programme";
import { sampleTimelineFor } from "@/lib/sample-timeline-server";
import { holderTakenAtOf } from "@/lib/take-over-server";
import { heldInvoices } from "@/lib/billing-hold";
import { heldInvoiceFor } from "@/lib/price-access";
import { SampleTimelineCard } from "@/components/validation/SampleTimelineCard";
import { EmailSendsCard } from "@/components/validation/EmailSendsCard";
import { earlyAlertSendsOf } from "@/lib/alert-log-samples-server";
import { withEarlyAlerts } from "@/lib/alert-log-samples";
import { ACCREDITATION_LOGO_BY_HAND, SERIES_VALIDATION } from "@/lib/lab-proposals";
import { serieBatchCounts } from "@/lib/serie-validation";
import { resultAuthorIds } from "@/lib/result-authors-server";
import { holdsAny } from "@/lib/capacity";
import { SerieBatchActions } from "@/components/validation/SerieBatchActions";
import { seriePhotosFor } from "@/lib/sample-photos-server";
import { LinePhotoThumbs } from "@/components/photos/LinePhotoThumbs";

/** The sends listed under « Envois » (newest first). */
const SENDS_SHOWN = 20;

/**
 * A reading as the phone's narrow table may break it (review of lot 9): a
 * soft hyphen between the syllables of « Indénombrable », the longest word
 * a reading holds — « Indé-nombrable » rather than « Indénombra|ble ».
 */
function breakableReading(text: string): string {
  return text.replace(/(ind[ée])(nombrable)/gi, "$1­$2");
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  // Metadata renders alongside the layout's redirect: the sample's blind
  // reference goes in the title only for a role that may open the page.
  const session = await getSession();
  if (!session || session.mustChangePassword || !roleAllowed(session.roles, ["VALIDATEUR", "DIRECTION", "ADMIN"])) return { title: "Validation des résultats" };
  const { id } = await params;
  const sample = await validationSampleOf(id);
  return { title: sample ? `Contrôle ${labReference(sample)}` : "Validation des résultats" };
}

/**
 * The page's sample, read once per request for the title and the page
 * (Perf 3, P3-6): `cache` hands the metadata the page's own read.
 */
const validationSampleOf = cache((id: string) =>
  prisma.sample.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      controlCode: true,
      type: true,
      status: true,
      lieu: true,
      produit: true,
      numeroLot: true,
      lineKind: true,
      lineNumber: true,
      productionDate: true,
      expiryDate: true,
      quantity: true,
      quantityUnit: true,
      // « Corriger la fiche » corrects the two temperatures (P9, 16/10).
      productTemperature: true,
      ambientTemperature: true,
      surfaceLabel: true,
      surfaceAreaCm2: true,
      // « Autre » of the area (16/10): printed in its place.
      surfaceAreaNote: true,
      // « État de la surface » / « Méthode de prélèvement » (RETOUR-LABO-06-10.md §5).
      surfaceState: true,
      personName: true,
      personRole: true,
      handsState: true,
      airMethod: true,
      airExposureMin: true,
      remarks: true,
      unitCount: true,
      clientId: true,
      productTypeId: true,
      productType: { select: { name: true, regulationId: true } },
      regulationId: true,
      regulation: { select: { title: true } },
      product: { select: { regulationId: true } },
      nature: { select: { family: true } },
      // « Analysé par »: the legacy per-parameter technicians, after the taker.
      // The programmed dilution: « lu à 1/100 » beside each result (J4).
      parameters: { select: { parameterId: true, dilutionFactor: true, technician: { select: { name: true } } } },
      // The reception's decision (motif, agreement of the client) and its
      // observation (A7, A9).
      ...RECEPTION_NON_CONFORMITY_SELECT,
      receptionNote: true,
      rejectionReason: true,
      validatedById: true,
      validatedAt: true,
      approvedById: true,
      // « Annuler » says whether an alert already reached the client (D1).
      alertsSentAt: true,
      client: { select: { name: true } },
      serieId: true,
      serie: { select: { serialNumber: true } },
      // Who took it at the bench, and when (prise en charge libre, PROGRAMME.md §10).
      technicianId: true,
      technician: { select: { name: true } },
      assignedAt: true,
      validatedBy: { select: { name: true } },
      // `amendedAt`: whether THIS version has left (`reportVersionSent`).
      report: {
        // `versions` (K11, review of lot 5A): a correction reissued in place dates the version in force (`versionIssuedAt`).
        select: { id: true, number: true, sentTo: true, sentAt: true, amendmentPending: true, amendmentNote: true, ...IN_FORCE_VERSION_TRACE_SELECT },
      },
      results: {
        select: {
          id: true,
          value: true,
          numericValue: true,
          unit: true,
          conform: true,
          workStatus: true,
          note: true,
          threshold: true,
          interpretation: true,
          informalInterpretation: true,
          // A sensitive germ without any verdict alerts on its presence (O-12).
          detected: true,
          // D-09: who typed this reading, kept across a colleague's later saves.
          enteredBy: { select: { name: true } },
          enteredAt: true,
          normVersion: { select: { label: true } },
          units: { select: { unitIndex: true, rawValue: true }, orderBy: { unitIndex: "asc" } },
          // What the technician read, and at which dilution (J4, 28/10 2.12).
          rawValue: true,
          dilutionUsed: true,
          parameterId: true,
          parameter: {
            // `accreditation`: K10's box starts as the rule says (`accreditationLogoRule`).
            select: { name: true, threshold: true, limitValue: true, alertOnExceed: true, calcFactor: true, accreditation: true },
          },
        },
      },
    },
  })
);

export default async function ValidationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRole("VALIDATEUR", "DIRECTION", "ADMIN");
  const { id } = await params;

  const sample = await validationSampleOf(id);

  if (!sample) notFound();

  // The factor each reading was multiplied by: the technician's dilution (J4),
  // else the programme's, else the catalogue's — « lu à 1/100 » when not 1.
  const programmedDilution = new Map(sample.parameters.map((line) => [line.parameterId, line.dilutionFactor]));
  const readFactorOf = (result: (typeof sample.results)[number]) =>
    readingFactor(result.dilutionUsed, programmedDilution.get(result.parameterId), result.parameter.calcFactor);

  const state = approvalState(sample);
  // AMENDEMENT.md: the number printed on the version in force (« -A1 »…),
  // and the amendment in progress, if any.
  const report = sample.report;
  const printedNumber = report ? amendedNumber(report.number, report.version) : null;
  // Validated, not sent (16/10, Q92): the panel offers « Envoyer au client »;
  // once this version has left, « Renvoyer » is on the report card.
  const sent = report ? reportVersionSent(report) : false;
  // K11: a correction before send in progress — the same number issued
  // again, its reason in the version's internal trace.
  const correction =
    report?.amendmentPending && pendingReportChange(true, sent) === "correction"
      ? parseCorrectionTrace(
          (
            await prisma.reportVersion.findUnique({
              where: { reportId_version: { reportId: report.id, version: report.version } },
              select: { correctedBeforeSend: true },
            })
          )?.correctedBeforeSend ?? null
        ).pending
      : null;
  const amendment =
    report?.amendmentPending
      ? {
          currentNumber: amendedNumber(report.number, report.version),
          nextNumber: amendedNumber(report.number, correction ? report.version : report.version + 1),
          note: correction ? correction.reason : report.amendmentNote,
          correction: correction !== null,
        }
      : null;
  // Lot 9 (slice S3): the person's privilege « Envoyer / renvoyer les
  // rapports » too — the session carries it (`canResendReport(session…)`).
  const sendable = report !== null && canResendReport(session, sample.status, report.amendmentPending, sent);

  // « Réglementation en vigueur » (slice I): proposed from what is known,
  // confirmed or changed by the validator.
  const [regulations, settings, signedProtocols, timeline, reportSends, earlyAlerts, held, serieSamples, logoUploaded, takenAt, linePhotos, authors] = await Promise.all([
    prisma.regulation.findMany({ where: { active: true }, select: { id: true, title: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
    getLabSettings(),
    // Whether the visit's signed protocol was photographed — counted, never
    // read: the photo itself is served by its own route.
    prisma.serie.count({ where: { id: sample.serieId, signedProtocolData: { not: null } } }),
    // « Parcours de l'échantillon »: timestamps and journal, who and when.
    sampleTimelineFor(sample.id),
    // « Envois »: the send journal of this report (EmailLog @@index([reportId])).
    report
      ? prisma.emailLog.findMany({
          where: { reportId: report.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: SENDS_SHOWN + 1,
          select: { id: true, createdAt: true, type: true, to: true, status: true, error: true },
        })
      : Promise.resolve(null),
    // …and the alerts sent at the technical validation, before the report
    // existed (no `reportId`): found through the sample's alert journal rows.
    earlyAlertSendsOf(sample.id),
    // The invoice holding the sample, if one does: « Annuler » and « Corriger
    // les analyses » say what happens to it (billable from the programme).
    heldInvoices([sample.id]),
    // « Toute la série » (re-ask 2.16): the série's samples at each step, for
    // its buttons' counts — the dialog reads the plan itself.
    SERIES_VALIDATION
      ? prisma.sample.findMany({
          where: { serieId: sample.serieId },
          select: {
            id: true,
            status: true,
            validatedById: true,
            report: { select: { amendmentPending: true, number: true, version: true, sentAt: true, amendedAt: true } },
          },
        })
      : Promise.resolve([]),
    // K10: the box « Logo d'accréditation » exists only when the logo is uploaded.
    ACCREDITATION_LOGO_BY_HAND ? accreditationLogoUploaded() : Promise.resolve(false),
    // « pris en charge le … »: the holder's own take (`holderTakenAt`) — after
    // an administrator handed the sample over with its readings (J7),
    // `assignedAt` stays the start of the analyses, never B's take.
    holderTakenAtOf(sample),
    // « Photos du prélèvement » of this sample's line (lot 8, B3): metadata
    // only, the thumbnails and images come from /api/sample-photos/[photoId].
    seriePhotosFor(session.via, sample.serieId, sample.lineNumber),
    // Lot 9, ISO lock (b): who entered results on this série's samples (this one included).
    resultAuthorIds([sample.id]),
  ]);
  const ownAuthors = [...(authors.get(sample.id) ?? [])];
  const serieAuthors = SERIES_VALIDATION
    ? await resultAuthorIds(serieSamples.map((row) => row.id))
    : new Map<string, Set<string>>();
  const accreditationLogo = logoUploaded
    ? accreditationLogoRule(sample.results.map((result) => result.parameter.accreditation))
    : null;
  const heldInvoice = held.get(sample.id) ?? null;
  const serieBatch = serieBatchCounts(
    serieSamples.map((row) => ({
      ...row,
      resultAuthorIds: [...(serieAuthors.get(row.id) ?? [])],
      serie: { id: sample.serieId, serialNumber: sample.serie.serialNumber },
    })),
    session
  ).get(sample.serie.serialNumber);
  const serieBatchShown = serieBatch !== undefined && serieBatch.validate + serieBatch.approve + serieBatch.send > 0;
  const sends = withEarlyAlerts(reportSends, earlyAlerts);
  const protocolPhotoHref = signedProtocols > 0 ? `/api/series/${sample.serieId}/protocol-photo` : null;
  const proposedRegulationId = proposeRegulation(
    {
      sample: sample.regulationId,
      clientProduct: sample.product?.regulationId ?? null,
      productType: sample.productType?.regulationId ?? null,
      family: sample.nature.family,
      settings,
    },
    new Set(regulations.map((r) => r.id))
  );
  // The « Réglementation en vigueur » box lists the regulations only to who
  // signs now — the panel's own rule (`validationPhase`, `validationControls`):
  // nobody else's page carries the list (Perf 3, P3-6). The proposal above is
  // read from the full list either way.
  const phase = validationPhase(sample.status);
  const signable = phase === "AT_VALIDATION" || phase === "APPROVED";
  const signerControls = signable
    ? validationControls(state, session.via, {
        validatedById: sample.validatedById,
        userId: session.id,
        resultAuthorIds: ownAuthors,
      })
    : null;
  const signsNow = signerControls !== null && (signerControls.validate || signerControls.approve);
  const nonConformes = sample.results.filter((r) => r.conform === false).length;
  // Only a sensitive germ over its limit raises a contamination alert — the
  // same rule as the dispatch's filter.
  const alertables = sample.results.filter(raisesContaminationAlert).length;
  const verdict = sampleVerdict(sample.results);
  // A line nothing judged shows no catalogue limit: its unit may not even judge it (J1, J2, J3).
  const criterionOf = (result: (typeof sample.results)[number]) =>
    result.threshold ?? (carriesNoJudgement(result) ? null : result.parameter.threshold) ?? "—";
  // « Planche verte — surface nettoyée »; « — » when nothing names it.
  const designation = lineDesignation(sample);
  // Too few units for a plan: the report will carry no official verdict.
  const indicativeOnly = verdict === null && sample.results.some((r) => r.interpretation === null && r.informalInterpretation);
  // « Analysé par »: who took the sample, then any technician a legacy
  // programme handed a parameter to — the names the report will print.
  const analysedBy = reportTechnicianNames(sample);

  return (
    <div>
      <Link
        href="/validation"
        className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm font-medium text-slate-600 transition hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        File de validation
      </Link>

      <PageHeader
        badge="Validation des résultats"
        title={labReference(sample)}
        subtitle="Vérifiez chaque résultat face à son seuil avant de valider ou de renvoyer l'échantillon."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                Résultats
              </h2>
              <div className="flex items-center gap-2">
                {verdict && <VerdictBadge verdict={verdict} size="md" />}
                {indicativeOnly && (
                  <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-sky-200">
                    Sans interprétation officielle
                  </span>
                )}
                <TypeBadge type={sample.type} />
                <StatusBadge status={sample.status} />
              </div>
            </div>
            {sample.productType && (
              <p className="mt-2 text-xs text-slate-500">
                Famille de produits : <b className="font-medium text-slate-700">{sample.productType.name}</b> · {sample.unitCount} unité{sample.unitCount > 1 ? "s" : ""} prélevée{sample.unitCount > 1 ? "s" : ""}
              </p>
            )}

            {/* On a phone (lot 9) the criterion moves under the parameter and the
                table fits the screen: the verdict column is never off to the right. */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm sm:min-w-[520px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="pb-2 pr-3 font-medium">Paramètre</th>
                    <th className="pb-2 pr-3 font-medium">Résultat</th>
                    <th className="hidden pb-2 pr-3 font-medium sm:table-cell">Critère</th>
                    <th className="pb-2 font-medium">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {sample.results.map((result) => (
                    <tr key={result.id} className="border-b border-slate-100 align-top">
                      <td className="py-2.5 pr-3 break-words hyphens-auto">
                        <span className="font-medium text-slate-800">
                          {result.parameter.name}
                        </span>
                        {result.parameter.alertOnExceed && (
                          <span className="ml-1.5 rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                            sensible
                          </span>
                        )}
                        {result.note && (
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {/* Internal since 28/10 (2.20 (h), G2): never printed on the report. */}
                            {result.workStatus === "ANOMALIE" ? "Anomalie" : "Note interne"} : {result.note}
                          </span>
                        )}
                        <span className="mt-0.5 block text-xs text-slate-600 sm:hidden">
                          Critère : {criterionOf(result)}
                          {result.normVersion && <span className="text-slate-400"> · {result.normVersion.label}</span>}
                        </span>
                        {/* D-09: the author of the reading (a line left empty names nobody). */}
                        {result.enteredBy && result.enteredAt && (result.value || result.units.length > 0) && (
                          <span className="mt-0.5 block text-xs text-slate-500">
                            Saisi par {result.enteredBy.name} le {formatDateTime(result.enteredAt)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-xs text-slate-900 break-words sm:text-sm">
                        {result.value ? breakableReading(result.value) : "—"}
                        {result.unit && (
                          <span className="text-xs text-slate-500"> {result.unit}</span>
                        )}
                        {readFactorOf(result) !== 1 && (
                          <span className="mt-0.5 block font-sans text-xs text-slate-500">
                            {result.rawValue && result.units.length === 0 ? `lecture ${result.rawValue}, ` : ""}lu à{" "}
                            {dilutionText(readFactorOf(result))}
                          </span>
                        )}
                        {result.units.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {result.units.map((u) => (
                              <span key={u.unitIndex} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                                <b className="mr-1 text-slate-500">{repetitionLabel(u.unitIndex)}</b>
                                {u.rawValue ? breakableReading(u.rawValue) : u.rawValue}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="hidden py-2.5 pr-3 text-slate-600 sm:table-cell">
                        {criterionOf(result)}
                        {result.normVersion && (
                          <span className="mt-0.5 block text-xs text-slate-400">{result.normVersion.label}</span>
                        )}
                      </td>
                      <td className="py-2.5">
                        {result.interpretation ? (
                          <VerdictBadge verdict={result.interpretation} />
                        ) : result.informalInterpretation ? (
                          <span className="inline-flex flex-wrap items-center gap-1">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-700">Indicatif</span>
                            <VerdictBadge verdict={result.informalInterpretation} />
                          </span>
                        ) : result.workStatus === "ANOMALIE" ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Anomalie
                          </span>
                        ) : result.conform === true ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Conforme
                          </span>
                        ) : result.conform === false ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                            Non conforme
                          </span>
                        ) : NO_CRITERION_NO_INTERPRETATION && result.value ? (
                          // No criterion, no limit (28/10, 2.11, J3): reported « sans interprétation ».
                          <span className="text-xs text-slate-500">Sans interprétation</span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                        {/* O-12: a sensitive germ without any verdict, detected (presence or a count above zero) — the alert follows. */}
                        {result.parameter.alertOnExceed && carriesNoJudgement(result) && result.detected === true && (
                          <span className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-rose-700">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Germe détecté — alerte
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                Échantillon
              </h2>
              <SampleVerbs
                roles={session.via}
                sample={{
                  id: sample.id,
                  code: sample.code,
                  controlCode: sample.controlCode,
                  status: sample.status,
                  hasReport: report !== null,
                  type: sample.type,
                  lineKind: sample.lineKind,
                  produit: sample.produit,
                  lieu: sample.lieu,
                  numeroLot: sample.numeroLot,
                  productionDate: sample.productionDate?.toISOString() ?? null,
                  expiryDate: sample.expiryDate?.toISOString() ?? null,
                  quantity: sample.quantity === null ? null : Number(sample.quantity),
                  quantityUnit: sample.quantityUnit,
                  productTemperature: sample.productTemperature,
                  ambientTemperature: sample.ambientTemperature,
                  surfaceLabel: sample.surfaceLabel,
                  surfaceAreaCm2: sample.surfaceAreaCm2,
                  surfaceAreaNote: sample.surfaceAreaNote,
                  surfaceState: sample.surfaceState,
                  airMethod: sample.airMethod,
                  airExposureMin: sample.airExposureMin,
                  personName: sample.personName,
                  personRole: sample.personRole,
                  handsState: sample.handsState,
                  remarks: sample.remarks,
                  unitCount: sample.unitCount,
                  parameterIds: sample.parameters.map((p) => p.parameterId),
                  productTypeId: sample.productTypeId,
                  productTypeName: sample.productType?.name ?? null,
                  clientId: sample.clientId,
                  // Its number for the Direction and the administrator only (25/10).
                  invoiced: heldInvoice ? heldInvoiceFor(heldInvoice, session) : null,
                  alertsSentAt: sample.alertsSentAt?.toISOString() ?? null,
                }}
              />
            </div>
            <dl className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field icon={Hash} label="Code contrôle">
                <span className="font-mono">{sample.controlCode ?? "—"}</span>
              </Field>
              <Field icon={Hash} label="N° de série">
                <span className="font-mono">{sample.serie.serialNumber}</span>
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  échantillon {sampleRef(sample.lineNumber, sample.code)}
                </span>
              </Field>
              <Field icon={Building2} label="Client">
                {sample.client.name}
              </Field>
              <Field icon={Package} label="Désignation">
                {designation === "—" ? <span className="text-slate-400">Non renseignée</span> : designation}
                {/* « 100 cm² », or the « Autre » text in its place (16/10). */}
                {sample.lineKind === "SURFACE" && surfaceAreaText(sample.surfaceAreaCm2, sample.surfaceAreaNote) && (
                  <span className="ml-1.5 text-xs font-normal text-slate-500">
                    {surfaceAreaText(sample.surfaceAreaCm2, sample.surfaceAreaNote)}
                  </span>
                )}
              </Field>
              <Field icon={Hash} label="N° de lot">
                {sample.numeroLot ?? <span className="text-slate-400">Non renseigné</span>}
              </Field>
              <Field icon={User} label="Analysé par">
                {analysedBy ?? "—"}
                {sample.technician && takenAt && (
                  <span className="block text-xs font-normal text-slate-500">
                    pris en charge le {formatDateTime(takenAt)}
                  </span>
                )}
              </Field>
              <Field icon={Package} label="Lieu">
                {sample.lieu}
              </Field>
            </dl>

            {linePhotos.length > 0 && (
              <div className="mt-4">
                <LinePhotoThumbs lineNumber={sample.lineNumber} photos={linePhotos} />
              </div>
            )}

            {protocolPhotoHref && (
              <p className="mt-4 text-sm">
                <a
                  href={protocolPhotoHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded font-medium text-brand underline-offset-2 transition hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 lg:min-h-0"
                >
                  <FileImage className="h-4 w-4" aria-hidden="true" />
                  Protocole signé (photo)
                  <span className="sr-only"> — s&apos;ouvre dans un nouvel onglet</span>
                </a>
              </p>
            )}

            <ReceptionNonConformity sample={sample} />
            <ReceptionObservation note={sample.receptionNote} />

            {sample.rejectionReason && (
              <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">
                <b>Renvoi précédent :</b> {sample.rejectionReason}
              </p>
            )}
          </Card>

          {sends && (
            <EmailSendsCard
              rows={sends.slice(0, SENDS_SHOWN)}
              more={sends.length > SENDS_SHOWN}
              journalHref={holdsAny(session.via, ["ADMIN"]) ? "/admin/envois" : null}
            />
          )}
        </div>

        <div className="space-y-5">
          <ValidationPanel
            sampleId={sample.id}
            roles={session.via}
            status={sample.status}
            state={state}
            validatedBy={sample.validatedBy?.name ?? null}
            validatedAt={sample.validatedAt ? formatDateTime(sample.validatedAt) : null}
            nonConformes={nonConformes}
            alertables={alertables}
            // K7: « Alerte en attente de l'envoi du rapport » on an approved sample whose alert has not left.
            alertAwaitingReport={alertAwaitingReport({ status: sample.status, alertsSentAt: sample.alertsSentAt, alerting: alertables, versionIssuedAt: versionIssuedAt(sample.report) })}
            alertsAtTechnical={settings.alertAfterTechnicalValidation}
            reportNumber={printedNumber}
            sentTo={sample.report?.sentTo ?? null}
            sent={sent}
            sendable={sendable}
            sendsReports={sendsReports(session)}
            emailLive={!!process.env.RESEND_API_KEY}
            validatedById={sample.validatedById}
            userId={session.id}
            resultAuthorIds={ownAuthors}
            regulations={signsNow ? regulations : []}
            proposedRegulationId={proposedRegulationId}
            regulationRequired={needsRegulation(sample)}
            chosenRegulation={sample.regulation?.title ?? null}
            amendment={amendment}
            accreditationLogo={accreditationLogo}
          />
          {/* « Toute la série (N) » (re-ask 2.16, Q92 « avoir les deux
              options »): the same step for the série's other samples too. */}
          {serieBatchShown && (
            <Card className="p-5">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                Toute la série {sample.serie.serialNumber}
              </h2>
              <p className="mt-1 mb-3 text-xs text-slate-500">
                Chaque échantillon de la série passe par les mêmes règles que celui-ci ; la fenêtre liste d&apos;abord ceux qui
                seront traités et ceux qui restent tels quels.
              </p>
              <SerieBatchActions
                serieId={sample.serieId}
                serialNumber={sample.serie.serialNumber}
                counts={serieBatch}
                layout="stack"
                sendsReports={sendsReports(session)}
              />
            </Card>
          )}
          {report && printedNumber && (
            <Card className="p-5">
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
                Rapport {printedNumber}
              </h2>
              <ReportActions
                sampleId={sample.id}
                reportId={report.id}
                roles={session.via}
                status={sample.status}
                number={printedNumber}
                amendmentPending={report.amendmentPending}
                sent={sent}
                sendHere={false}
                sendsReports={sendsReports(session)}
              />
            </Card>
          )}
          {timeline && <SampleTimelineCard events={timeline.events} truncated={timeline.truncated} />}
        </div>
      </div>
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Building2;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {label}
        </dt>
        <dd className="mt-0.5 text-sm font-medium text-slate-800">{children}</dd>
      </div>
    </div>
  );
}
