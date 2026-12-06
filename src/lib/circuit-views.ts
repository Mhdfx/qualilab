import type { Prisma } from "@/generated/prisma/client";
import type { SampleStatus } from "@/generated/prisma/enums";
import { TAKEN_WHERE, UNCLAIMED_WHERE, benchQueueWhereFor, benchWhereFor } from "./bench-access";
import type { Role } from "./roles";
import { isoDayOf, parseIsoDay } from "./date-only";
import { labDayStart } from "./lab-day-range";
import { labDayOf } from "./lab-time";

/**
 * The tiles of the circuit dashboards as sorts (retour du laboratoire :
 * « rendre tous les blocs de tous les dashboards cliquables comme un tri »).
 *
 * Each `?vue=` of /programmation, /technicien, /validation and /preleveur is
 * defined once here — its label (the tile's) and the exact filter the tile
 * counts with. The tile and the list it opens read the same definition, so
 * they cannot disagree. The address side (`parseView`, `viewHref`, and
 * `labToday` / `labMonthStart` for a day link to /recherche) lives in
 * `lib/dashboard-view.ts`. Pure and client-safe (type-only Prisma imports).
 */

// ─── /programmation ─────────────────────────────────────────────────────────

/** The views of the programme queue, keyed as the address writes them. */
export const PROGRAMMATION_VIEWS = {
  a_programmer: "À programmer",
  aujourdhui: "Programmés aujourd'hui",
  retard: "En retard",
  programmes: "En attente de paillasse",
} as const;
export type ProgrammationView = keyof typeof PROGRAMMATION_VIEWS;

/** The queue without a view: received and programmed samples (PROGRAMME.md §5). */
export const PROGRAMMATION_QUEUE_STATUSES = ["RECU", "PROGRAMME"] as const satisfies readonly SampleStatus[];

/**
 * « En retard »: a promised date already passed on a sample the circuit still
 * owes — received, programmed, at the bench or awaiting validation.
 */
export const LATE_STATUSES = ["RECU", "PROGRAMME", "EN_ANALYSE", "RESULTATS_SAISIS"] as const satisfies readonly SampleStatus[];

/**
 * The « En retard » badge of one line — the same rule as the view, so a
 * sample validated after its promised date is not flagged late any more.
 */
export function isLate(line: { dueAt: Date | null; status: SampleStatus }, now: Date): boolean {
  return (
    line.dueAt !== null &&
    line.dueAt.getTime() < now.getTime() &&
    (LATE_STATUSES as readonly SampleStatus[]).includes(line.status)
  );
}

/** The page's clock: one `now` and the start of its day, shared by every tile and list. */
export type DayClock = { now: Date; startOfDay: Date };

/**
 * The samples of a programmation view. « Programmés aujourd'hui » and
 * « En retard » reach past the queue (a sample programmed this morning may
 * already be at the bench), so each view is its own query, never a filter
 * of the loaded queue.
 */
export function programmationWhere(view: ProgrammationView | null, clock: DayClock): Prisma.SampleWhereInput {
  switch (view) {
    case null:
      return { status: { in: [...PROGRAMMATION_QUEUE_STATUSES] } };
    case "a_programmer":
      return { status: "RECU" };
    case "programmes":
      return { status: "PROGRAMME" };
    case "aujourdhui":
      return { programmedAt: { gte: clock.startOfDay } };
    case "retard":
      return { dueAt: { lt: clock.now }, status: { in: [...LATE_STATUSES] } };
  }
}

// ─── /technicien ────────────────────────────────────────────────────────────

/** The views of the bench, in tile order. */
export const BENCH_VIEWS = {
  a_prendre: "À prendre",
  a_commencer: "À commencer",
  en_analyse: "En analyse",
  anomalies: "Anomalies",
  soumis: "Résultats soumis",
} as const;
export type BenchView = keyof typeof BENCH_VIEWS;

/**
 * The samples of a bench view (prise en charge libre, PROGRAMME.md §10).
 * « À prendre » is shared: every technician and the admin see the same free
 * samples (`UNCLAIMED_WHERE`). Every other view stays inside the viewer's
 * bench — the samples they took (everything for the admin,
 * `bench-access.ts`); « À commencer » and « En analyse » count taken samples
 * only, so the admin's tiles never count a free one twice. « Anomalies »
 * counts samples, not readings: a sample with a parameter in anomaly,
 * whatever its step; « Résultats soumis » the samples handed to validation.
 * Both reach past the bench statuses.
 */
export function benchViewWhere(view: BenchView | null, session: { id: string; role: Role }): Prisma.SampleWhereInput {
  if (view === null) return benchQueueWhereFor(session);
  const within = (where: Prisma.SampleWhereInput): Prisma.SampleWhereInput => ({
    AND: [benchWhereFor(session), where],
  });
  switch (view) {
    case "a_prendre":
      return UNCLAIMED_WHERE;
    case "a_commencer":
      return within({ status: "PROGRAMME", ...TAKEN_WHERE });
    case "en_analyse":
      return within({ status: "EN_ANALYSE", ...TAKEN_WHERE });
    case "anomalies":
      return within({ results: { some: { workStatus: "ANOMALIE" } } });
    case "soumis":
      return within({ status: "RESULTATS_SAISIS" });
  }
}

// ─── /validation ────────────────────────────────────────────────────────────

/**
 * The views of /validation: the queue's two steps (samples whose results are
 * submitted), and the approved samples whose report has not left yet —
 * nothing is sent automatically since 16/10 (Q92), so someone sends them.
 */
export const VALIDATION_VIEWS = {
  a_valider: "À valider",
  attente_admin: "Validation administrative",
  a_envoyer: "Validés — à envoyer",
} as const;
export type ValidationView = keyof typeof VALIDATION_VIEWS;

/**
 * « Validés — à envoyer »: approved (both signatures), the report not sent —
 * a sent report moves the sample to RAPPORT_ENVOYE. An approved amendment
 * comes back here until the amended report is sent.
 */
export const TO_SEND_STATUS = "VALIDE" as const satisfies SampleStatus;

/**
 * At most this many lines of « Validés — à envoyer » on the page (AGENTS
 * rule 9): the longest waiting first; the tile counts them all and the rest
 * open in /recherche (statut VALIDE). 50 since the audit of 06/12 (200 lines
 * weighed 1.3 MB of HTML and took seconds to render).
 */
export const TO_SEND_PAGE_SIZE = 50;

/**
 * « En retard » on a line of « Validés — à envoyer »: the report validated,
 * not sent, past the date promised to the client. Since 16/10 (Q92) nothing
 * leaves on its own, so the circuit still owes it; it is the validation
 * desk's to send, not the programme's or the bench's — `LATE_STATUSES`
 * (their « En retard », the technicians' load) stays without VALIDE.
 */
export function isSendLate(line: { dueAt: Date | null; status: SampleStatus }, now: Date): boolean {
  return line.status === TO_SEND_STATUS && line.dueAt !== null && line.dueAt.getTime() < now.getTime();
}

/**
 * The samples a view lists: the queue (results submitted) for no view and
 * its two steps, the approved samples for « à envoyer ».
 */
export function validationViewWhere(view: ValidationView | null): Prisma.SampleWhereInput {
  return view === "a_envoyer" ? { status: TO_SEND_STATUS } : { status: "RESULTATS_SAISIS" };
}

/**
 * Is this sample in the view — the same rule as `validationViewWhere`, for
 * the loaded list? « Validation administrative » once the technical
 * validation is signed, « À valider » before; no view keeps the whole queue;
 * « à envoyer » holds the approved samples only.
 */
export function inValidationView(
  view: ValidationView | null,
  item: { status: SampleStatus; validatedById: string | null }
): boolean {
  if (view === "a_envoyer") return item.status === TO_SEND_STATUS;
  if (item.status !== "RESULTATS_SAISIS") return false;
  if (view === null) return true;
  return view === "attente_admin" ? item.validatedById !== null : item.validatedById === null;
}

// ─── /preleveur ─────────────────────────────────────────────────────────────

/** The views of « Mes visites ». No view is the whole list (« Échantillons au total »). */
export const PRELEVEUR_VIEWS = {
  aujourdhui: "Visites aujourd'hui",
  semaine: "Visites de la semaine",
} as const;
export type PreleveurView = keyof typeof PRELEVEUR_VIEWS;

/**
 * The first instant of a view on the laboratory's clock (audit 06/12 — no
 * longer the device's, whose zone data may predate the 20/09 change and
 * shift midnight by an hour): today's midnight, or seven days before it for
 * the week — today and the seven days before. The server's tile and the
 * phone's list read the same instant.
 */
export function visitViewStart(view: PreleveurView, now: Date): Date {
  const today = labDayOf(now);
  if (view !== "semaine") return labDayStart(today)!;
  const weekAgo = new Date(parseIsoDay(today)!.getTime() - 7 * 24 * 60 * 60 * 1000);
  return labDayStart(isoDayOf(weekAgo))!;
}

/** The visits of a view, in the list's order; no view keeps them all. */
export function visitsInView<T extends { startedAt: Date | string }>(
  visits: readonly T[],
  view: PreleveurView | null,
  now: Date
): T[] {
  if (view === null) return [...visits];
  const since = visitViewStart(view, now).getTime();
  return visits.filter((visit) => new Date(visit.startedAt).getTime() >= since);
}
