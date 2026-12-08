import Link from "@/components/ui/AppLink";
import { cache } from "react";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  Calendar,
  Hash,
  Layers,
  MapPin,
  Package,
  Ruler,
  Thermometer,
  User,
  Wind,
} from "lucide-react";
import { requireRole, getSession } from "@/lib/auth";
import { roleAllowed } from "@/lib/roles";
import { BENCH_STATUSES } from "@/lib/bench-access";
import { prisma } from "@/lib/prisma";
import { holderTakenAtOf } from "@/lib/take-over-server";
import { heldInvoices } from "@/lib/billing-hold";
import { heldInvoiceFor, seesBilling } from "@/lib/price-access";
import { getLabSettings } from "@/lib/lab-settings";
import { getDueDelays } from "@/lib/due-delays-server";
import { dueHint, proposeDueAt } from "@/lib/due-date";
import {
  LINE_KIND_LABELS,
  QUANTITY_UNIT_LABELS,
  SERIE_KIND_LABELS,
  SURFACE_STATE_LABELS,
  airMethodText,
  formatDateTime,
  formatDecimal,
  surfaceAreaText,
} from "@/lib/labels";
import { loadProgrammeReferential, loadProgrammeSample, serializeProgramme } from "@/lib/programme-referential";
import { labReference } from "@/lib/sample-select";
import { sampleRef } from "@/lib/reception-input";
import { lineDesignation } from "@/components/preleveur/visit-types";
import { verbsFor } from "@/lib/sample-verbs";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TypeBadge } from "@/components/ui/TypeBadge";
import { ReceptionObservation } from "@/components/samples/ReceptionObservation";
import { ReceptionNonConformity } from "@/components/samples/ReceptionNonConformity";
import { ProgrammeSheet } from "@/components/programmation/ProgrammeSheet";
import { SerieNeighbourLinks } from "@/components/ui/SerieNeighbourLinks";
import { serieNeighbours } from "@/lib/serie-neighbours";
import { benchHolder } from "@/components/programmation/programme-sheet-logic";
import type { ProgrammeResponse } from "@/components/programmation/programme-sheet-types";
import type { ProgrammeReferentialWire } from "@/components/programmation/programme-referential-wire";
import { seriePhotosFor } from "@/lib/sample-photos-server";
import { LinePhotoThumbs } from "@/components/photos/LinePhotoThumbs";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  // Metadata renders alongside the layout's redirect: the sample's blind
  // reference goes in the title only for a role that may open the page.
  const session = await getSession();
  if (!session || session.mustChangePassword || !roleAllowed(session.roles, ["PROGRAMMATEUR", "ADMIN"])) return { title: "Programme d'analyse" };
  const { id } = await params;
  const sample = await programmeSampleOf(id);
  return { title: sample ? `Programme ${labReference(sample)}` : "Programme d'analyse" };
}

/**
 * The sheet's sample, read once per request for the title and the page
 * (Perf 3, P3-6): `cache` hands the metadata the page's own read.
 */
const programmeSampleOf = cache(loadProgrammeSample);

/**
 * The identification fields the programme select leaves out: what names a
 * surface, a hands or an air sample — the surface's state and the air's
 * method included (RETOUR-LABO-06-10.md §5, V2 and V4; the area's « Autre »
 * and the plate's duration, 16/10) — and what « Corriger la fiche » edits,
 * the two temperatures included (P9, 16/10).
 */
const IDENTITY_SELECT = {
  productionDate: true,
  expiryDate: true,
  productTemperature: true,
  ambientTemperature: true,
  surfaceLabel: true,
  surfaceAreaCm2: true,
  surfaceAreaNote: true,
  surfaceState: true,
  personName: true,
  personRole: true,
  handsState: true,
  airMethod: true,
  airExposureMin: true,
  remarks: true,
  // A7: what the reception observed — the justification of an accepted doubt.
  receptionNote: true,
  // A9: the client's agreement to analyse a non-conform sample, or the wait for it.
  clientConsultedName: true,
  clientConsultationChannel: true,
  clientConsultedAt: true,
  awaitingClientSince: true,
  // « Annuler » says whether an alert already reached the client (D1).
  alertsSentAt: true,
} as const;

/** The programme sheet of one sample (PROGRAMME.md §4). */
export default async function ProgrammePage({ params }: { params: Promise<{ id: string }> }) {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("PROGRAMMATEUR", "ADMIN");
  const { id } = await params;

  const row = await programmeSampleOf(id);
  if (!row) notFound();

  const [referential, settings, identity, held, delays, siblings, takenAt, linePhotos] = await Promise.all([
    // The catalogue prices (section 7) for the administrator only: the
    // responsable des paramètres sees no price (the owner's rule of 25/10).
    loadProgrammeReferential(row, { withPrices: seesBilling(session) }),
    getLabSettings(),
    prisma.sample.findUnique({ where: { id }, select: IDENTITY_SELECT }),
    // A confirmed programme is billable: the invoice holding it, if any.
    heldInvoices([id]),
    // K5 (Q8): the laboratory's delays, to propose « à rendre le ».
    getDueDelays(),
    // The série's received samples, in its order (G4): a line not received
    // yet has no programme to open, a cancelled one no programme to change.
    prisma.sample.findMany({
      where: { serieId: row.serie.id, status: { notIn: ["PRELEVE", "ANNULE"] } },
      select: { id: true, lineNumber: true, code: true, controlCode: true },
    }),
    // The holder's own take (`holderTakenAt`), read with the rest — used
    // below only when the sheet names a holder taken at a known time.
    row.technicianId && row.assignedAt
      ? holderTakenAtOf({ id: row.id, technicianId: row.technicianId, assignedAt: row.assignedAt })
      : Promise.resolve(null),
    // « Photos du prélèvement » of the line (lot 8): none for the responsable
    // des paramètres while `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS` is off (no query).
    seriePhotosFor(session.via, row.serie.id, row.lineNumber),
  ]);
  if (!identity) notFound();
  const heldInvoice = held.get(id) ?? null;
  const neighbours = serieNeighbours(siblings, id);
  const neighbourLink = (sibling: (typeof siblings)[number] | null) =>
    sibling ? { href: `/programmation/${sibling.id}`, reference: labReference(sibling) } : null;
  // Issued or a draft for both roles; the number for the administrator only.
  const invoiced = heldInvoice ? heldInvoiceFor(heldInvoice, session) : null;

  // Dates become strings and decimals numbers: the client component reads
  // exactly what the API would have answered.
  const data = JSON.parse(JSON.stringify(serializeProgramme(row))) as ProgrammeResponse;
  // Compact as it travels (lot performance P2-1): the sheet rebuilds it.
  const referentialData = JSON.parse(JSON.stringify(referential)) as ProgrammeReferentialWire;
  const { sample, programme: stored } = data;
  // K5 (Q8, « la date à rendre le se remplit seule et reste modifiable »):
  // a programme not yet confirmed, without a promised date, gets the one its
  // type d'analyse's delay (else its domain's) gives from the arrival — shown on the sheet, saved only
  // with it, changed or cleared at will.
  const proposal =
    stored.dueAt === null && stored.editable && sample.status === "RECU"
      ? proposeDueAt(
          { family: row.nature.family, natureDueDays: row.nature.dueDays, arrivedAt: row.serie.arrivedAt, receivedAt: row.receivedAt },
          delays,
          new Date()
        )
      : null;
  const programme = proposal?.dueAt ? { ...stored, dueAt: proposal.dueAt.toISOString() } : stored;
  // Who took it at the bench — the holder, else a legacy per-analysis technician (before 13/10).
  const holder = benchHolder(sample);
  // Since when: the holder's own take (`holderTakenAt`) — a take-over, or a
  // take after an administrator handed the sample over with its readings
  // (J7), is dated by the journal; `assignedAt` stays the start of the analyses.
  const heldSince = holder?.assignedAt ? (takenAt ?? holder.assignedAt) : null;
  // The responsable des paramètres changes the analyses here once the bench
  // has started (16/10, Q128 — « Corriger les analyses »); the admin
  // corrects the whole fiche.
  const verbs = verbsFor(sample, session.via);
  const hasVerbs = verbs.correct || verbs.correctAnalyses || verbs.cancel || verbs.reactivate;

  const quantity =
    sample.quantity !== null && sample.quantityUnit
      ? `${formatDecimal(sample.quantity, 2)} ${QUANTITY_UNIT_LABELS[sample.quantityUnit]}`
      : null;

  return (
    <div>
      <Link
        href="/programmation"
        className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm font-medium text-slate-600 transition hover:text-brand lg:min-h-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        File de programmation
      </Link>

      <PageHeader
        badge="Programme d'analyse"
        title={labReference(sample)}
        subtitle={
          sample.status === "RECU"
            ? "Décidez de tout ce qui sera fait sur cet échantillon avant la paillasse, puis confirmez le programme."
            : sample.status === "PROGRAMME"
              ? "Programme confirmé — modifiable tant que la paillasse n'a pas commencé."
              : "Programme de l'échantillon, en consultation."
        }
      />

      <SerieNeighbourLinks
        serialNumber={sample.serie.serialNumber}
        position={neighbours.position}
        total={neighbours.total}
        previous={neighbourLink(neighbours.previous)}
        next={neighbourLink(neighbours.next)}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_1fr]">
        <div className="space-y-5 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Échantillon</h2>
              <div className="flex items-center gap-2">
                <TypeBadge type={sample.type} />
                <StatusBadge status={sample.status} />
              </div>
            </div>

            <dl className="mt-4 space-y-3.5">
              <Field icon={Hash} label="N° de contrôle">
                <span className="font-mono">{sample.controlCode ?? "—"}</span>
              </Field>
              <Field icon={Hash} label="Série">
                <span className="font-mono">{sample.serie.serialNumber}</span>
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  échantillon {sampleRef(sample.lineNumber, sample.code)} · {SERIE_KIND_LABELS[sample.serie.kind]}
                </span>
              </Field>
              <Field icon={Building2} label="Client">{sample.client.name}</Field>
              <Field icon={Package} label="Désignation">
                {lineDesignation({
                  lineKind: sample.lineKind,
                  produit: sample.produit,
                  surfaceLabel: identity.surfaceLabel,
                  personName: identity.personName,
                  surfaceState: identity.surfaceState,
                  airMethod: identity.airMethod,
                  airExposureMin: identity.airExposureMin,
                })}
                {sample.numeroLot && <span className="ml-1.5 text-xs font-normal text-slate-500">lot {sample.numeroLot}</span>}
              </Field>
              {sample.lineKind === "SURFACE" && (
                <Field icon={Ruler} label="État et surface prélevée">
                  {identity.surfaceState ? (
                    SURFACE_STATE_LABELS[identity.surfaceState]
                  ) : (
                    <span className="text-slate-400">État non renseigné</span>
                  )}
                  {/* « 100 cm² », or the « Autre » text in its place (16/10). */}
                  {surfaceAreaText(identity.surfaceAreaCm2, identity.surfaceAreaNote) && (
                    <span className="ml-1.5 text-xs font-normal text-slate-500">
                      {surfaceAreaText(identity.surfaceAreaCm2, identity.surfaceAreaNote)}
                    </span>
                  )}
                </Field>
              )}
              {sample.lineKind === "AIR" && (
                <Field icon={Wind} label="Méthode de prélèvement">
                  {identity.airMethod ? (
                    airMethodText(identity.airMethod, identity.airExposureMin)
                  ) : (
                    <span className="text-slate-400">Non renseignée</span>
                  )}
                </Field>
              )}
              <Field icon={MapPin} label="Lieu">{sample.lieu}</Field>
              <Field icon={Layers} label="Nature">
                {sample.nature.label}
                <span className="ml-1.5 text-xs font-normal text-slate-500">{LINE_KIND_LABELS[sample.lineKind]}</span>
              </Field>
              <Field icon={Calendar} label="Réception">
                {sample.receivedAt ? formatDateTime(sample.receivedAt) : <span className="text-slate-400">Non réceptionnée</span>}
              </Field>
              <Field icon={Thermometer} label="À l'arrivée">
                {sample.receptionTemperature !== null ? `${formatDecimal(sample.receptionTemperature)} °C` : "T° non relevée"}
                {quantity ? ` · ${quantity}` : ""}
                {sample.conformity === true && <span className="ml-1.5 text-xs font-semibold text-emerald-700">Conforme</span>}
                {sample.conformity === false && <span className="ml-1.5 text-xs font-semibold text-amber-700">Non conforme</span>}
              </Field>
              <Field icon={Layers} label="Unités prélevées">
                {sample.unitCount} unité{sample.unitCount > 1 ? "s" : ""}
              </Field>
              {/* Read-only (13/10): the technician takes the sample at the bench; the programme assigns nobody. */}
              <Field icon={User} label="Pris en charge par">
                {holder ? (
                  <>
                    {holder.names}
                    {heldSince && (
                      <span className="ml-1.5 text-xs font-normal text-slate-500">le {formatDateTime(heldSince)}</span>
                    )}
                  </>
                ) : (
                  <span className="text-slate-400">
                    {sample.status === "PRELEVE" || sample.status === "RECU"
                      ? "Personne — « À prendre » après confirmation"
                      : BENCH_STATUSES.includes(sample.status) && !sample.analysisBlocked
                        ? "Personne — « À prendre » à la paillasse"
                        : "Personne"}
                  </span>
                )}
              </Field>
            </dl>

            <ReceptionNonConformity
              sample={{
                conformity: sample.conformity,
                conformityReason: sample.conformityReason,
                conformityNote: sample.conformityNote,
                clientConsultedName: identity.clientConsultedName,
                clientConsultationChannel: identity.clientConsultationChannel,
                clientConsultedAt: identity.clientConsultedAt,
                awaitingClientSince: identity.awaitingClientSince,
              }}
            />

            <ReceptionObservation note={identity.receptionNote} />

            {linePhotos.length > 0 && (
              <div className="mt-4">
                <LinePhotoThumbs lineNumber={row.lineNumber} photos={linePhotos} />
              </div>
            )}
          </Card>
        </div>

        <ProgrammeSheet
          sample={sample}
          programme={programme}
          referential={referentialData}
          thresholds={settings}
          roles={session.via}
          seesPrices={seesBilling(session)}
          invoiced={invoiced}
          dueHint={proposal ? dueHint(proposal) : null}
          verbSample={
            hasVerbs
              ? {
                  id: sample.id,
                  code: sample.code,
                  controlCode: sample.controlCode,
                  status: sample.status,
                  type: sample.type,
                  lineKind: sample.lineKind,
                  produit: sample.produit,
                  lieu: sample.lieu,
                  numeroLot: sample.numeroLot,
                  productionDate: identity.productionDate?.toISOString() ?? null,
                  expiryDate: identity.expiryDate?.toISOString() ?? null,
                  quantity: sample.quantity,
                  quantityUnit: sample.quantityUnit,
                  productTemperature: identity.productTemperature,
                  ambientTemperature: identity.ambientTemperature,
                  surfaceLabel: identity.surfaceLabel,
                  surfaceAreaCm2: identity.surfaceAreaCm2,
                  surfaceAreaNote: identity.surfaceAreaNote,
                  surfaceState: identity.surfaceState,
                  airMethod: identity.airMethod,
                  airExposureMin: identity.airExposureMin,
                  personName: identity.personName,
                  personRole: identity.personRole,
                  handsState: identity.handsState,
                  remarks: identity.remarks,
                  unitCount: sample.unitCount,
                  parameterIds: sample.parameters.map((p) => p.parameterId),
                  productTypeId: sample.productTypeId,
                  productTypeName: sample.productType?.name ?? null,
                  clientId: sample.clientId,
                  invoiced,
                  alertsSentAt: identity.alertsSentAt?.toISOString() ?? null,
                }
              : null
          }
        />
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
        <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
        <dd className="mt-0.5 text-sm font-medium text-slate-800">{children}</dd>
      </div>
    </div>
  );
}
