import { benchActor, holdsAny, restrictedAs } from "@/lib/capacity";
import Link from "@/components/ui/AppLink";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Building2, Package, Hash, Calendar, ClipboardList, Hourglass, Undo2, UserCheck, Eye, FlaskConical } from "lucide-react";
import { requireRole, getSession, landingPath } from "@/lib/auth";
import { roleAllowed } from "@/lib/roles";
import { prisma } from "@/lib/prisma";
import { labReference } from "@/lib/sample-select";
import { loadBenchPlans } from "@/lib/bench-plan";
import {
  BENCH_STATUSES,
  adminReleasesTypedSample,
  benchHidesClient,
  canEnterParameter,
  canReadAtBench,
  colleagueSampleHidden,
  hasTypedResult,
  isHeldByOther,
  isUnclaimed,
} from "@/lib/bench-access";
import {
  HOLDER_ACTIONS,
  TAKE_OVER_MESSAGES,
  currentTakeOver,
  enteredByText,
  holderTakenAt,
  releaseTypedConfirmation,
  takeOverRefusal,
  takeStateOf,
} from "@/lib/take-over";
import { TAKE_OVER_COLLEAGUE } from "@/lib/lab-proposals";
import { reportTechnicianNames } from "@/lib/report-programme";
import { isCurrentSendBack, maySendBack } from "@/lib/send-back";
import { lastSubmissionsOf } from "@/lib/send-back-server";
import { dilutionText, effectiveFactor, readingFactor } from "@/lib/dilution";
import { benchStartingReadings, benchUnit } from "@/lib/bench-reading";
import { judgingLimit, judgingThreshold, resultUnit, surfaceUnitChoices } from "@/lib/result-unit";
import { formatDate, formatDateTime, PROGRAMME_PRIORITY_LABELS, surfaceAreaText } from "@/lib/labels";
import { sampleRef } from "@/lib/reception-input";
import { lineDesignation } from "@/components/preleveur/visit-types";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TypeBadge } from "@/components/ui/TypeBadge";
import { ReceptionNonConformity, RECEPTION_NON_CONFORMITY_SELECT } from "@/components/samples/ReceptionNonConformity";
import { ReceptionObservation } from "@/components/samples/ReceptionObservation";
import {
  ResultEntryForm,
  type ParameterLine,
} from "@/components/technicien/ResultEntryForm";
import { ReleaseButton, TakeButton, TakeOverButton } from "@/components/technicien/BenchTakeActions";
import { SerieNeighbourLinks } from "@/components/ui/SerieNeighbourLinks";
import { serieNeighbours } from "@/lib/serie-neighbours";
import { RefreshWhenRestored } from "@/components/ui/RefreshWhenRestored";
import { newRenderId } from "@/lib/restored-render";
import { signedReadingUnit } from "@/lib/result-value";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  // Metadata renders alongside the layout's redirect: the sample's blind
  // reference goes in the title only for a role that may open the page.
  const signedIn = await getSession();
  if (!signedIn || signedIn.mustChangePassword || !roleAllowed(signedIn.roles, ["TECHNICIEN", "ADMIN"])) return { title: "Analyse" };
  // Lot 9, Bench rule: a holder of TECHNICIEN works here as a technician.
  const session = benchActor(signedIn);
  const { id } = await params;
  const select = { code: true, controlCode: true, technicianId: true, parameters: { select: { technicianId: true } } } as const;
  const sample = await prisma.sample.findUnique({ where: { id }, select });
  // Nor for a colleague's sample hidden from a technician (J7): it answers 404.
  if (!sample || (restrictedAs(session.via, "TECHNICIEN") && colleagueSampleHidden(sample, session.id))) return { title: "Analyse" };
  return { title: `Analyse ${labReference(sample)}` };
}

export default async function AnalysePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // Lot 9, Bench rule: a holder of TECHNICIEN works here as a technician.
  const session = benchActor(await requireRole("TECHNICIEN", "ADMIN"));
  const { id } = await params;
  // Before anything is read: a reading a colleague saves from here on is one
  // this sheet never showed — its save is refused, never written over it
  // (`SHEET_SAVED_BY_COLLEAGUE`, re-ask 2.13).
  const loadedAt = new Date().toISOString();

  const sample = await prisma.sample.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      controlCode: true,
      type: true,
      status: true,
      // No `lieu`: the client's place is never shown at the bench, and a
      // technician's blind sheet never reads it (re-ask 2.15).
      produit: true,
      numeroLot: true,
      // What is analysed: « Planche verte — surface nettoyée », « Salle — Biocollecteur ».
      lineNumber: true,
      lineKind: true,
      surfaceLabel: true,
      surfaceState: true,
      surfaceAreaCm2: true,
      // « Autre » of the area (16/10): printed in its place.
      surfaceAreaNote: true,
      personName: true,
      airMethod: true,
      // « Boîte exposée 45 min » (16/10).
      airExposureMin: true,
      // The nature of analysis, as the old bench header named it (14/10).
      nature: { select: { label: true } },
      notes: true,
      receivedAt: true,
      // The reception's decision (motif, agreement of the client) and its
      // observation (A7, A9).
      ...RECEPTION_NON_CONFORMITY_SELECT,
      receptionNote: true,
      // The validator's last « Renvoyer au technicien »: never cleared — the
      // journal says whether it is still the current one (`isCurrentSendBack`).
      rejectionReason: true,
      rejectedAt: true,
      rejectedBy: { select: { name: true } },
      // The holder: the technician who took the sample, and when — the start
      // of the analyses, never moved by a take-over (the report's « Date
      // d'analyse »; prise en charge libre, PROGRAMME.md §10).
      technicianId: true,
      assignedAt: true,
      technician: { select: { name: true } },
      // A sample held at reception is never taken (`takeRefusal`).
      analysisBlocked: true,
      // The programme d'analyse (PROGRAMME.md §3).
      priority: true,
      dueAt: true,
      testPortion: true,
      programmeNote: true,
      programmedAt: true,
      programmedBy: { select: { name: true } },
      // The client's name is loaded below, only for a viewer who reads it:
      // a technician's blind bench never does (re-ask 2.15).
      clientId: true,
      // « Échantillon précédent / suivant » in the série (G4).
      serieId: true,
      serie: { select: { serialNumber: true } },
      parameters: {
        select: {
          parameterId: true,
          // Per parameter: its norm version, dilution, note — and its own
          // technician on a line programmed before 13/10.
          technicianId: true,
          technician: { select: { name: true } },
          normVersion: { select: { label: true } },
          dilutionFactor: true,
          note: true,
          parameter: {
            select: {
              id: true,
              name: true,
              unit: true,
              threshold: true,
              limitValue: true,
              calcFactor: true,
              // O-12 × J3: a sensitive germ without criterion must be read in a notation the alert reads.
              alertOnExceed: true,
            },
          },
        },
      },
      // « Saisi par X le … » under each reading (D-09, at the bench too).
      results: { include: { units: { orderBy: { unitIndex: "asc" } }, enteredBy: { select: { name: true } } } },
    },
  });

  if (!sample) notFound();

  // A technician opens their own work at any step, and the whole shared
  // bench: « À prendre » and their colleagues' samples, read-only
  // (PROGRAMME.md §10.4). A colleague's submitted or validated sample stays
  // out of reach.
  const isTechnician = restrictedAs(session.via, "TECHNICIEN");
  // A sample a colleague holds is not visible (lot 5A, J7 — 2.14 of 20/11,
  // « pas visible »; hypothèse D-1): answered as a sample that does not
  // exist, nothing said of what it holds.
  if (isTechnician && colleagueSampleHidden(sample, session.id)) notFound();
  if (isTechnician && !canReadAtBench(sample, session.id)) {
    redirect(landingPath(session));
  }
  // The technician's sheet names no client (re-ask 2.15, `benchHidesClient`).
  const blind = benchHidesClient(session.via);
  // A send-back is current until the next submission (B2): the journal is
  // read only for a sample that may show one. The last bench row of the
  // journal says whether the holder took it over from a colleague (C3).
  const [bench, submissions, client, holderRows, siblings] = await Promise.all([
    loadBenchPlans(sample.id),
    maySendBack(sample) ? lastSubmissionsOf([sample.id]) : null,
    blind ? null : prisma.client.findUnique({ where: { id: sample.clientId }, select: { name: true } }),
    sample.technicianId
      ? prisma.auditLog.findMany({
          where: { entity: "Sample", entityId: sample.id, action: { in: [...HOLDER_ACTIONS] } },
          select: { action: true, actorId: true, createdAt: true, metadata: true },
          // Every bench row, oldest first (on a tie the last one wins, as
          // `currentTakeOver` reads it): a take after an administrator's
          // « Libérer » with readings is dated by looking back (`holderTakenAt`).
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
      : [],
    // The série's other samples this viewer may open here (G4): a
    // technician's own and the shared bench (`canReadAtBench`), the admin's all.
    prisma.sample.findMany({
      where: { serieId: sample.serieId, status: { not: "ANNULE" } },
      select: {
        id: true,
        lineNumber: true,
        code: true,
        controlCode: true,
        status: true,
        technicianId: true,
        parameters: { select: { technicianId: true } },
      },
    }),
  ]);
  const neighbours = serieNeighbours(
    siblings.filter((sibling) => sibling.id === sample.id || !isTechnician || canReadAtBench(sibling, session.id)),
    sample.id
  );
  const neighbourLink = (sibling: (typeof siblings)[number] | null) =>
    sibling ? { href: `/technicien/${sibling.id}`, reference: labReference(sibling) } : null;

  // Who holds the sample (prise en charge libre, PROGRAMME.md §10).
  const free = isUnclaimed(sample);
  const onBench = BENCH_STATUSES.includes(sample.status);
  // The holder, plus the parameter technicians of a line programmed before 13/10.
  const holderName = reportTechnicianNames(sample) ?? "un collègue";
  // The holder took it over from a colleague: « Repris à A » — and A,
  // opening the sheet, reads who took it from them.
  const takenOver = currentTakeOver(holderRows, sample.technicianId);
  // Since when the holder holds it: the take-over (its journal row), else
  // the take — `assignedAt` stays the start of the analyses, so a take after
  // an administrator handed the sample over with its readings (J7) is dated
  // by its own journal row too (`holderTakenAt`, review of lot 5A).
  const takenAt = holderTakenAt(holderRows, sample.technicianId, sample.assignedAt);
  const takenOn = takenAt ? `le ${formatDateTime(takenAt)}` : null;
  // A colleague's sample: readable, never typed on (403 at the save).
  const heldByOther = isTechnician && isHeldByOther(sample, session.id);
  // Only a technician takes, and only a free sample on the bench (`takeRefusal`).
  const canTake = isTechnician && free && onBench && !sample.analysisBlocked;
  // Its holder or the admin gives it back, while nothing is typed on it (`untakeRefusal`).
  const typed = sample.results.some((result) =>
    hasTypedResult({
      value: result.value,
      note: result.note,
      workStatus: result.workStatus,
      unitCount: result.units.length,
    })
  );
  // While J7 hides the colleagues' samples, the admin frees one with readings
  // too — the way a sample is handed over (`adminReleasesTypedSample`).
  const releasesTyped = typed && adminReleasesTypedSample(session.via);
  const canRelease =
    !free &&
    onBench &&
    (!typed || releasesTyped) &&
    (holdsAny(session.via, ["ADMIN"]) || sample.technicianId === session.id);
  // « Reprendre » a colleague's sample (re-ask 2.13, C3, `TAKE_OVER_COLLEAGUE`):
  // any technician, on the bench, not on a line split before 13/10.
  const takeOver = heldByOther ? takeOverRefusal(takeStateOf(sample), session) : undefined;
  const canTakeOver = heldByOther && takeOver === null;
  const takenFromMe = isTechnician && takenOver !== null && takenOver.previousTechnicianId === session.id;

  const resultByParameter = new Map(sample.results.map((r) => [r.parameterId, r]));
  // « — » when nothing names it (a food sample without a designation).
  const designation = lineDesignation(sample);

  const lines: ParameterLine[] = sample.parameters.map((line) => {
    const { parameter } = line;
    const existing = resultByParameter.get(parameter.id);
    const plan = bench.plans.get(parameter.id) ?? null;
    // One reading per unit taken (R1 … Rn) for a germ with a criterion, and
    // for every parameter once the sampler took several units.
    const perUnit = plan !== null || bench.unitCount > 1;
    // What was typed, R1 … Rn or the single value — also when the catalogue
    // added or withdrew a criterion since the last save (`benchStartingReadings`).
    const { units, value } = benchStartingReadings(existing, perUnit, bench.unitCount);
    // A surface counted in UFC: its unit is chosen (J6 (b), C-1 of 20/11),
    // prefilled with the stored one, else as computed.
    const baseUnit = benchUnit(plan, parameter.unit);
    const unitChoices = surfaceUnitChoices(bench.context, baseUnit);
    const unit = unitChoices.length > 0 && existing?.unit ? existing.unit : resultUnit(bench.context, baseUnit);
    return {
      perUnit,
      plan: plan?.plan ?? null,
      planLabel: plan?.label ?? null,
      // The method: the programmed norm version, else the criterion's.
      normLabel: line.normVersion?.label ?? plan?.normLabel ?? null,
      units,
      parameterId: parameter.id,
      name: parameter.name,
      // The criterion's unit, as the bench sheet, the stored result and the
      // report print it (« /1 g » rather than the parameter's « /25 g »).
      // « UFC/couteau » for a surface described in words (J1), the air's by
      // its means (J2) — `resultUnit`, as the save stores it; a surface's
      // unit as chosen and stored (J6 (b)).
      unit,
      unitChoices,
      chosenUnit: unitChoices.length > 0 ? (unit ?? "") : undefined,
      // Only a limit whose unit can judge what was sampled (`unitJudges`).
      threshold: judgingThreshold(bench.context, parameter.threshold, parameter.unit),
      limitValue: judgingLimit(bench.context, parameter.limitValue, parameter.unit),
      // The programmed dilution of this sample replaces the catalogue's factor.
      calcFactor: effectiveFactor(line.dilutionFactor, parameter.calcFactor),
      // « Dilution lue » (J4): the technician's own when stored, else the programme's.
      dilution: dilutionText(readingFactor(existing?.dilutionUsed, line.dilutionFactor, parameter.calcFactor)),
      // When the stored value rewrote the entry (a factor, or the shorthand
      // « 3(-2) » printed « 3.10² »), the bench reading (rawValue) is what
      // the technician typed and re-edits; `value` holds the figure the
      // report prints.
      value,
      note: existing?.note ?? "",
      workStatus: existing?.workStatus ?? "EN_COURS",
      manualConform: existing?.conform ?? null,
      sensitive: parameter.alertOnExceed,
      // Read in °C: « -17 » is a figure, not a slip (`signedReadingUnit`).
      signed: signedReadingUnit(parameter.unit),
      // Mine, or any of a free sample (the first save takes it) — the rule
      // the save applies (`canEnterParameter`); the admin stands in for anyone.
      editable: !isTechnician || canEnterParameter(sample, line, session.id),
      technicianName: line.technician?.name ?? sample.technician?.name ?? null,
      methodNote: line.note,
      enteredBy: enteredByText(existing),
    };
  });

  // On the bench and not a colleague's: the sheet takes input.
  const canEdit = onBench && !heldByOther;
  // Received but not programmed yet: nothing to type (PROGRAMME.md §6).
  const waiting = sample.status === "PRELEVE" || sample.status === "RECU";
  // Back on the bench after a validator's « Renvoyer au technicien », and
  // not submitted again since (« Corriger la fiche », a reactivation).
  const sentBack = isCurrentSendBack(sample, submissions?.get(sample.id) ?? null);

  const subtitle = waiting
    ? "En attente de programmation — le responsable des paramètres n'a pas encore confirmé le programme d'analyse."
    : heldByOther
      ? `Pris en charge par ${holderName} — consultation en lecture seule.`
      : !canEdit
        ? "Résultats soumis à la validation — consultation en lecture seule."
        : bench.plans.size > 0
          ? "Lisez chaque répétition (R1 … Rn) : le verdict (satisfaisant, acceptable, non satisfaisant) suit le plan n, c, m, M de la famille de produits."
          : bench.unitCount > 1
            ? "Lisez chaque répétition (R1 … Rn) : la valeur retenue est la plus défavorable, comparée à la limite de référence."
            : "Saisissez chaque paramètre. La conformité est calculée automatiquement à partir de la limite de référence.";

  return (
    <div>
      {/* Back after a release or a submission asks the sheet again (review of the lot performance). */}
      <RefreshWhenRestored renderId={newRenderId()} />
      <Link
        href="/technicien"
        className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm font-medium text-slate-600 transition hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Mes analyses
      </Link>

      <PageHeader badge="Analyse" title={labReference(sample)} subtitle={subtitle} />

      <SerieNeighbourLinks
        serialNumber={sample.serie.serialNumber}
        position={neighbours.position}
        total={neighbours.total}
        previous={neighbourLink(neighbours.previous)}
        next={neighbourLink(neighbours.next)}
      />

      {/* The previous holder reads « Repris par » instead (below). */}
      {heldByOther && !takenFromMe && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
        >
          <Eye className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <p>
            {`Pris par ${holderName}${takenOn ? ` ${takenOn}` : ""} — ${
              canTakeOver
                ? "vous pouvez consulter cette fiche ; pour y saisir, reprenez l'échantillon."
                : "vous pouvez consulter cette fiche, pas la saisir."
            }`}
          </p>
        </div>
      )}

      {takenFromMe && takenOver && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            <b className="font-semibold">{`Repris par ${holderName} le ${formatDateTime(takenOver.at)}`}</b>
            {` — vous l'aviez pris en charge. Vos résultats enregistrés gardent votre nom ; ${holderName} termine la saisie et soumet l'échantillon.`}
          </p>
        </div>
      )}

      {sentBack && sample.rejectedAt && (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <Undo2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            <b className="font-semibold">
              Renvoyé par {sample.rejectedBy?.name ?? "le validateur"} le {formatDateTime(sample.rejectedAt)} :
            </b>{" "}
            <span className="whitespace-pre-line">{sample.rejectionReason?.trim() || "motif non précisé."}</span>
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_1fr]">
        <div className="space-y-5">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                Échantillon
              </h2>
              <div className="flex items-center gap-2">
                <TypeBadge type={sample.type} />
                <StatusBadge status={sample.status} />
              </div>
            </div>

            <dl className="mt-4 space-y-3.5">
              <Field icon={Hash} label="Code contrôle">
                <span className="font-mono">{sample.controlCode ?? "—"}</span>
              </Field>
              <Field icon={Hash} label="N° de série">
                <span className="font-mono">{sample.serie.serialNumber}</span>
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  échantillon {sampleRef(sample.lineNumber, sample.code)}
                </span>
              </Field>
              {client && (
                <Field icon={Building2} label="Client">
                  {client.name}
                </Field>
              )}
              <Field icon={FlaskConical} label="Nature d'analyse">
                {sample.nature.label}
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
              <Field icon={Package} label="Famille de produits">
                {bench.productType ? (
                  <>
                    {bench.productType.name}
                    <span className="ml-1.5 text-xs font-normal text-slate-500">
                      {bench.plans.size} critère{bench.plans.size > 1 ? "s" : ""} · n = {bench.unitCount}
                    </span>
                  </>
                ) : (
                  <span className="text-slate-400">Aucune — lecture simple</span>
                )}
              </Field>
              <Field icon={Hash} label="N° de lot">
                {sample.numeroLot ?? <span className="text-slate-400">Non renseigné</span>}
              </Field>
              <Field icon={Calendar} label="Reçu le">
                {sample.receivedAt ? formatDate(sample.receivedAt) : "—"}
              </Field>
              {sample.programmedAt && (
                <Field icon={ClipboardList} label="Programme d'analyse">
                  Confirmé le {formatDate(sample.programmedAt)}
                  {sample.programmedBy ? ` par ${sample.programmedBy.name}` : ""}
                  <span className="block text-xs font-normal text-slate-500">
                    Priorité {PROGRAMME_PRIORITY_LABELS[sample.priority].toLowerCase()}
                    {sample.dueAt ? ` · à rendre le ${formatDate(sample.dueAt)}` : ""}
                    {sample.testPortion ? ` · prise d'essai ${sample.testPortion}` : ""}
                  </span>
                </Field>
              )}
              {!waiting && (
                <Field icon={UserCheck} label="Prise en charge">
                  {free ? (
                    onBench ? (
                      "Personne — à prendre"
                    ) : (
                      <span className="text-slate-400">Personne</span>
                    )
                  ) : takenOn ? (
                    `${holderName} — ${takenOn}`
                  ) : (
                    holderName
                  )}
                  {takenOver?.previousTechnicianName && (
                    <span className="mt-0.5 block text-xs font-normal text-slate-500">
                      Repris à {takenOver.previousTechnicianName}
                    </span>
                  )}
                  {canTake && (
                    <>
                      <TakeButton sampleId={sample.id} className="mt-2.5" />
                      <span className="mt-2 block text-xs font-normal text-slate-500">
                        En enregistrant un premier résultat, vous prenez cet échantillon en charge.
                      </span>
                    </>
                  )}
                  {!isTechnician && free && onBench && (
                    <span className="mt-1 block text-xs font-normal text-slate-500">
                      Vous pouvez saisir à sa place, mais un technicien doit le prendre en charge avant la soumission.
                    </span>
                  )}
                  {canRelease && (
                    <>
                      <ReleaseButton
                        sampleId={sample.id}
                        className="mt-2.5"
                        confirmText={releasesTyped ? releaseTypedConfirmation(holderName) : undefined}
                      />
                      <span className="mt-2 block text-xs font-normal text-slate-500">
                        {releasesTyped
                          ? "Des résultats sont saisis : ils restent, chacun au nom de la personne qui l'a saisi, et l'échantillon revient dans « À prendre », où un autre technicien le prend en charge."
                          : "Possible tant qu'aucun résultat n'est saisi."}
                      </span>
                    </>
                  )}
                </Field>
              )}
            </dl>

            <ReceptionNonConformity sample={sample} blind={blind} />
            <ReceptionObservation note={sample.receptionNote} />

            {sample.notes && (
              <div className="mt-4 rounded-xl bg-slate-50 p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Notes du préleveur
                </p>
                <p className="mt-1 text-sm text-slate-700">{sample.notes}</p>
              </div>
            )}
            {sample.programmeNote && (
              <div className="mt-4 rounded-xl bg-teal-50 p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
                  Consignes du responsable des paramètres
                </p>
                <p className="mt-1 text-sm text-slate-700">{sample.programmeNote}</p>
              </div>
            )}
          </Card>
        </div>

        {waiting ? (
          <Card className="p-5">
            <h2 className="flex items-center gap-2 font-semibold text-slate-900">
              <Hourglass className="h-4 w-4 text-slate-400" aria-hidden="true" />
              En attente de programmation
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Le responsable des paramètres n&apos;a pas encore confirmé le programme
              d&apos;analyse de cet échantillon : les analyses, les nombres et les méthodes
              sont fixés à cette étape. Rien à saisir pour l&apos;instant — l&apos;échantillon
              apparaîtra dans « À prendre » une fois programmé.
            </p>
          </Card>
        ) : canEdit ? (
          <ResultEntryForm
            sampleId={sample.id}
            canEdit
            initialLines={lines}
            loadedAt={loadedAt}
            submitBlocked={
              holdsAny(session.via, ["ADMIN"]) && free
                ? "Un technicien doit prendre cet échantillon en charge avant sa soumission."
                : null
            }
          />
        ) : heldByOther ? (
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Pris par un collègue</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              {canTakeOver
                ? `${holderName} saisit les résultats de cet échantillon : vous suivez ici l'avancement de sa saisie. Si ${holderName} ne peut pas le terminer, reprenez-le : les résultats enregistrés restent, chacun au nom de la personne qui l'a saisi.`
                : `Seul ${holderName} saisit les résultats de cet échantillon : vous suivez ici l'avancement de sa saisie.`}
            </p>
            {/* The holder named here is the one taken from: a colleague who took it over meanwhile is answered 409. */}
            {canTakeOver && sample.technicianId && (
              <TakeOverButton sampleId={sample.id} holderId={sample.technicianId} holderName={holderName} className="mt-3" />
            )}
            {TAKE_OVER_COLLEAGUE && takeOver?.error === TAKE_OVER_MESSAGES.legacy && (
              <p className="mt-2 text-xs text-slate-500">{TAKE_OVER_MESSAGES.legacy}</p>
            )}
            <div className="mt-4">
              <ResultEntryForm
                sampleId={sample.id}
                canEdit={false}
                initialLines={lines}
                loadedAt={loadedAt}
                heldBy={holderName}
              />
            </div>
          </Card>
        ) : (
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">
              Saisie clôturée
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Cet échantillon est au statut «{" "}
              <StatusBadge status={sample.status} /> » : les résultats ont été
              soumis et ne sont plus modifiables ici.
            </p>
            <div className="mt-4">
              <ResultEntryForm
                sampleId={sample.id}
                canEdit={false}
                initialLines={lines}
                loadedAt={loadedAt}
              />
            </div>
          </Card>
        )}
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
