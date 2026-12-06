import { parseIsoDay } from "./date-only";
import { DUE_SOON_DAYS, type DueState } from "./stock";
import type { PurchaseStatus } from "./purchase-invoice";
import { PURCHASE_DUE_AUTO } from "./lab-proposals";

/**
 * Lot 7A (RETOUR-LABO-06-12.md §3, points 1 and 3) — the due date of a
 * supplier invoice, pure: shared by the routes, the screens, the window
 * « Échéances du mois » and its export, tested without a database.
 *
 * Every day is a calendar day « AAAA-MM-JJ », computed in UTC on the day
 * itself — never through the device's or the server's local time (a change
 * of the legal time must not move a due date by one day).
 *
 * - Point 1: échéance = date de la facture + délai du fournisseur, in
 *   CALENDAR days (the laboratory's file computes `=Date+Délai`; « fin de
 *   mois » is question F-1).
 * - The badge of the list: « En retard de N j », « Échue aujourd'hui »,
 *   « Dans N j » (soon within `DUE_SOON_DAYS`), « Payée », « Annulée »,
 *   judged on the laboratory's day. The dashboard's `dueState` (stock.ts)
 *   and its alerts are not changed.
 * - Point 3: the invoices whose due date falls in a month — not fully paid,
 *   options « payées » and « retards des mois précédents » — and their
 *   totals, summed in centimes.
 */

const DAY_MS = 86_400_000;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The days from `from` to `to` (both « AAAA-MM-JJ »): positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  const a = parseIsoDay(from);
  const b = parseIsoDay(to);
  if (!a || !b) return Number.NaN;
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

/** A day plus `days` calendar days, « AAAA-MM-JJ ». */
export function addCalendarDays(day: string, days: number): string {
  const date = parseIsoDay(day);
  if (!date) throw new Error(`Jour invalide : ${day}`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** A payment term as stored: a whole number of days, never negative (0 = comptant). */
export function normalisedTerm(termDays: number): number {
  return Number.isFinite(termDays) ? Math.max(0, Math.trunc(termDays)) : 0;
}

/**
 * Point 1 — the due day implied by the supplier's payment term: the
 * invoice's day + the term, in calendar days (0 = comptant: the same day).
 */
export function computedDueDay(issueDay: string, termDays: number): string {
  return addCalendarDays(issueDay, normalisedTerm(termDays));
}

/** « 60 j », « comptant » — how the screens name a term. */
export function termLabel(termDays: number): string {
  const days = normalisedTerm(termDays);
  return days === 0 ? "comptant" : `${days} j`;
}

// ————— Recording: computed, or an explicit exception —————

export type DueResolution =
  | { ok: true; dueDay: string; manual: boolean; termDays: number }
  | { ok: false; error: string };

/**
 * The due day a route stores. `auto`: the switch `PURCHASE_DUE_AUTO` by default.
 *
 * - On, without the explicit exception (`manual` false): the route computes
 *   it itself from the supplier's term — whatever the browser sent.
 * - On, with the exception: the day typed is required and kept (never
 *   before the invoice's day — `validatePurchaseInvoice` refuses that).
 * - Off (the behaviour before lot 7): a day typed is kept, an empty one is
 *   the supplier's term.
 *
 * `termDays` is the supplier's term at the recording, kept on the invoice
 * (`PurchaseInvoice.paymentTermDays`): a later change of the supplier's
 * term rewrites nothing.
 */
export function resolveDueDay(input: {
  issueDay: string;
  /** The day typed, « AAAA-MM-JJ », or null. */
  typedDueDay: string | null;
  manual: boolean;
  supplierTermDays: number;
  auto?: boolean;
}): DueResolution {
  const auto = input.auto ?? PURCHASE_DUE_AUTO;
  const termDays = normalisedTerm(input.supplierTermDays);
  const computed = computedDueDay(input.issueDay, termDays);
  if (auto) {
    if (!input.manual) return { ok: true, dueDay: computed, manual: false, termDays };
    if (!input.typedDueDay) {
      return { ok: false, error: "Saisissez l'échéance, ou revenez à l'échéance calculée." };
    }
    return { ok: true, dueDay: input.typedDueDay, manual: true, termDays };
  }
  if (input.typedDueDay) return { ok: true, dueDay: input.typedDueDay, manual: input.typedDueDay !== computed, termDays };
  return { ok: true, dueDay: computed, manual: false, termDays };
}

/**
 * Relecture du lot 7 — what a correction (`PUT /api/purchase-invoices/[id]`)
 * hands to `resolveDueDay`. The form always says whether the due date is
 * the computed one (`dueDateManual`); a request that does not say it (an
 * old client, a script fixing a label) never recomputes the due date of an
 * invoice whose due date was not computed (imported, before lot 7, or typed
 * by hand): it keeps the day typed, else the one stored — as the explicit
 * exception. Only an explicit `dueDateManual: false` asks the computed day.
 * A kept day before the (corrected) invoice's day is not kept: the route
 * then asks for the due date.
 */
export function correctionDueInput(input: {
  /** Whether the request carried `dueDateManual`. */
  sent: boolean;
  manual: boolean;
  typedDueDay: string | null;
  issueDay: string;
  existingManual: boolean | null;
  existingDueDay: string;
}): { manual: boolean; typedDueDay: string | null } {
  if (input.sent || input.existingManual === false) return { manual: input.manual, typedDueDay: input.typedDueDay };
  const kept = input.typedDueDay ?? (input.existingDueDay >= input.issueDay ? input.existingDueDay : null);
  return { manual: true, typedDueDay: kept };
}

/**
 * The computed due day next to the one stored, when they differ — an
 * imported or older invoice (its due date is never rewritten: only a
 * correction may change it), or an exception typed by hand. Null when they
 * agree, or when the stored day IS the computed one (`manual` false).
 */
export function dueGap(input: {
  issueDay: string;
  dueDay: string;
  /** `PurchaseInvoice.dueDateManual`: false = computed, true = typed by hand, null = before lot 7. */
  manual: boolean | null;
  /** The term kept on the invoice, else the supplier's of today. */
  termDays: number;
}): { computedDay: string; days: number } | null {
  if (input.manual === false) return null;
  const computedDay = computedDueDay(input.issueDay, input.termDays);
  const days = daysBetween(computedDay, input.dueDay);
  return days === 0 ? null : { computedDay, days };
}

// ————— The badge of the list (point 1) —————

export type DueBadgeKind = "RETARD" | "AUJOURDHUI" | "BIENTOT" | "A_VENIR" | "PAYEE" | "ANNULEE";

export type DueBadge = {
  kind: DueBadgeKind;
  /** Days from today to the due day (negative = late); null for a paid or cancelled invoice. */
  days: number | null;
  label: string;
};

/**
 * Where an invoice stands against its due day, on the laboratory's day
 * `today`. A partly paid invoice is still to pay: it keeps the badge of
 * its due day.
 */
export function dueBadge(dueDay: string, today: string, status: PurchaseStatus): DueBadge {
  if (status === "ANNULEE") return { kind: "ANNULEE", days: null, label: "Annulée" };
  if (status === "PAYEE") return { kind: "PAYEE", days: null, label: "Payée" };
  const days = daysBetween(today, dueDay);
  if (days < 0) return { kind: "RETARD", days, label: `En retard de ${-days} j` };
  if (days === 0) return { kind: "AUJOURDHUI", days, label: "Échue aujourd'hui" };
  return { kind: days <= DUE_SOON_DAYS ? "BIENTOT" : "A_VENIR", days, label: `Dans ${days} j` };
}

/**
 * Relecture du lot 7 — `dueState` (stock.ts) on the laboratory's day: the
 * « Statut » (« En retard » / « À payer ») of the list and of the journal
 * then agrees with `dueBadge` at every hour, whatever the server's zone.
 */
export function dueStateOn(dueDay: string, today: string): DueState {
  const days = daysBetween(today, dueDay);
  if (days < 0) return "RETARD";
  if (days <= DUE_SOON_DAYS) return "BIENTOT";
  return "OK";
}

// ————— The banner above the list —————

export type DueSummaryInput = { dueDay: string; remaining: number };
export type DueSummaryLine = { count: number; remaining: number };

/**
 * The banner of /magasin/factures, over every invoice still to pay (every
 * page, not only the one shown): late, due within `DUE_SOON_DAYS` (today
 * included), and everything left to pay. Money summed in centimes.
 */
export function dueSummary(unpaid: DueSummaryInput[], today: string): { late: DueSummaryLine; soon: DueSummaryLine; total: DueSummaryLine } {
  const line = () => ({ count: 0, cents: 0 });
  const late = line();
  const soon = line();
  const total = line();
  for (const invoice of unpaid) {
    const cents = Math.round(invoice.remaining * 100);
    const days = daysBetween(today, invoice.dueDay);
    total.count += 1;
    total.cents += cents;
    if (days < 0) {
      late.count += 1;
      late.cents += cents;
    } else if (days <= DUE_SOON_DAYS) {
      soon.count += 1;
      soon.cents += cents;
    }
  }
  const out = (value: { count: number; cents: number }) => ({ count: value.count, remaining: value.cents / 100 });
  return { late: out(late), soon: out(soon), total: out(total) };
}

// ————— « Échéances du mois » (point 3) —————

/**
 * « AAAA-MM » when valid; null otherwise. Years 2000–2100 only (audit 06/12:
 * « 9999-12 » ran to « 10000-01-01 », past the DATETIME range — a 500).
 */
export function parseDueMonth(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  const match = MONTH.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2100 ? text : null;
}

/** The first day of the month and of the next one, « AAAA-MM-JJ ». */
export function monthBounds(month: string): { first: string; next: string } {
  const [year, mon] = month.split("-").map(Number);
  const next = mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, "0")}`;
  return { first: `${month}-01`, next: `${next}-01` };
}

/** The month before (`-1`) or after (`+1`). */
export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-").map(Number);
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const MONTH_NAMES = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

/** « décembre 2026 ». */
export function dueMonthLabel(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  return `${MONTH_NAMES[mon - 1]} ${year}`;
}

export type DueWindowOptions = {
  /** « AAAA-MM ». */
  month: string;
  /** « inclure les factures payées » (those due this month). */
  includePaid: boolean;
  /** « inclure les retards des mois précédents » (still to pay, due before the 1st). */
  includeOverdue: boolean;
};

/** The window's options from a query string; the month defaults to the laboratory's month. */
export function dueWindowOptions(params: URLSearchParams, today: string): { ok: true; options: DueWindowOptions } | { ok: false; error: string } {
  const raw = params.get("mois");
  const month = raw === null || raw.trim() === "" ? today.slice(0, 7) : parseDueMonth(raw);
  if (!month) return { ok: false, error: "Le mois doit être au format AAAA-MM." };
  const yes = (key: string) => ["1", "true", "oui", "on"].includes((params.get(key) ?? "").trim().toLowerCase());
  return { ok: true, options: { month, includePaid: yes("payees"), includeOverdue: yes("retards") } };
}

/** The window's address, for the page and its export. */
export function dueWindowQuery(options: DueWindowOptions, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ mois: options.month });
  if (options.includePaid) params.set("payees", "1");
  if (options.includeOverdue) params.set("retards", "1");
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}

export type DueWindowCandidate = {
  status: PurchaseStatus;
  dueDay: string;
  remaining: number;
};

/**
 * Whether an invoice belongs to the window: never a cancelled one; due in
 * the month and not fully paid; with « payées », the paid ones due in the
 * month too; with « retards », those still to pay due before the month.
 */
export function inDueWindow(invoice: DueWindowCandidate, options: DueWindowOptions): boolean {
  if (invoice.status === "ANNULEE") return false;
  const { first, next } = monthBounds(options.month);
  const inMonth = invoice.dueDay >= first && invoice.dueDay < next;
  const open = invoice.status === "A_PAYER" && invoice.remaining > 0;
  if (inMonth) return open || (options.includePaid && invoice.status === "PAYEE");
  return options.includeOverdue && open && invoice.dueDay < first;
}

export type DueWindowFigures = {
  amount: number;
  withholdingAmount: number | null;
  net: number;
  paid: number;
  remaining: number;
};

export type DueWindowTotals = { count: number; ttc: number; withholding: number; net: number; paid: number; remaining: number };

/** The totals at the bottom of the window and of its export, in DH, summed in centimes. */
export function dueWindowTotals(rows: DueWindowFigures[]): DueWindowTotals {
  const sum = (pick: (row: DueWindowFigures) => number) => rows.reduce((total, row) => total + Math.round(pick(row) * 100), 0) / 100;
  return {
    count: rows.length,
    ttc: sum((row) => row.amount),
    withholding: sum((row) => row.withholdingAmount ?? 0),
    net: sum((row) => row.net),
    paid: sum((row) => row.paid),
    remaining: sum((row) => row.remaining),
  };
}

/** The window's order: by due day, then supplier, then number. */
export function compareDueRows(
  a: { dueDay: string; supplier: { name: string }; number: string },
  b: { dueDay: string; supplier: { name: string }; number: string }
): number {
  if (a.dueDay !== b.dueDay) return a.dueDay < b.dueDay ? -1 : 1;
  const bySupplier = a.supplier.name.localeCompare(b.supplier.name, "fr");
  return bySupplier !== 0 ? bySupplier : a.number.localeCompare(b.number, "fr");
}

/** « echeances-2026-12.xlsx ». */
export function dueWindowFileName(month: string): string {
  return `echeances-${month}.xlsx`;
}
