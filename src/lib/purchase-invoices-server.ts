import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMode } from "@/generated/prisma/enums";
import { prisma } from "./prisma";
import { toMoney } from "./money";
import { isoDayOf } from "./date-only";
import { labDayOf } from "./lab-time";
import type { DueState } from "./stock";
import {
  foreignBalance,
  purchaseBalance,
  purchaseStatusLabel,
  isCorrectable,
  type ForeignBalance,
  type PurchaseFigures,
  type PurchaseStatus,
  type PurchaseStatusLabel,
} from "./purchase-invoice";
import {
  answerRuleApplies,
  certificateAnswerMissing,
  certificateState,
  effectiveCertificateState,
  type CertificateAnswerCode,
  type CertificateState,
  type SupplierKindCode,
  type WithholdingBaseCode,
  type WithholdingScopeCode,
  type WithholdingSettings,
} from "./withholding";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "./lab-proposals";
import type { CleanPurchaseInvoice } from "./achat-validation";
import { purchasePeriod } from "./purchase-journal";
import { importedFromLabel } from "./purchase-import";
import {
  addCalendarDays,
  compareDueRows,
  dueBadge,
  dueGap,
  dueStateOn,
  dueSummary,
  dueWindowTotals,
  inDueWindow,
  monthBounds,
  type DueBadge,
  type DueWindowOptions,
  type DueWindowTotals,
} from "./purchase-due";
import { DUE_SOON_DAYS } from "./stock";

/**
 * The supplier invoices as the magasin reads them (lot 3D): one query
 * shape, one serialisation, shared by /magasin/factures, its API and the
 * dashboard — so the list, the totals and the alerts agree.
 */

export const PURCHASE_SUPPLIER_SELECT = {
  id: true,
  name: true,
  ice: true,
  paymentTermDays: true,
  withholdingSubject: true,
  taxCertificateDate: true,
  taxCertificateValidUntil: true,
  // Lot 7C — national / international.
  kind: true,
  currency: true,
} satisfies Prisma.SupplierSelect;

export const PURCHASE_INVOICE_INCLUDE = {
  supplier: { select: PURCHASE_SUPPLIER_SELECT },
  payments: {
    orderBy: [{ paidOn: "asc" }, { createdAt: "asc" }],
    select: { id: true, paidOn: true, amount: true, method: true, reference: true, currency: true, amountForeign: true, exchangeRate: true },
  },
} satisfies Prisma.PurchaseInvoiceInclude;

export type LoadedPurchaseInvoice = Prisma.PurchaseInvoiceGetPayload<{ include: typeof PURCHASE_INVOICE_INCLUDE }>;

export type PurchasePaymentView = {
  id: string;
  paidOn: string;
  amount: number;
  method: PaymentMode;
  reference: string | null;
  /** Lot 7C — a payment in a foreign currency (`amount` = its DH equivalent); null = in DH. */
  currency: string | null;
  amountForeign: number | null;
  exchangeRate: number | null;
};

/** One invoice for the screens (plain JSON). Days are « AAAA-MM-JJ ». */
export type PurchaseInvoiceView = {
  id: string;
  number: string;
  label: string | null;
  /** TTC. */
  amount: number;
  amountHT: number | null;
  vatRate: number | null;
  vatAmount: number | null;
  currency: string | null;
  amountForeign: number | null;
  exchangeRate: number | null;
  issueDate: string;
  dueDate: string;
  issueDay: string;
  dueDay: string;
  status: PurchaseStatus;
  statusLabel: PurchaseStatusLabel;
  due: DueState;
  /** Lot 7A — the badge of the list, judged on the laboratory's day. */
  dueBadge: DueBadge;
  /** Lot 7A — the term kept at the recording; null = before lot 7 or imported. */
  paymentTermDays: number | null;
  /** Lot 7A — false = computed, true = typed by hand, null = before lot 7 or imported. */
  dueDateManual: boolean | null;
  /**
   * Lot 7A — the computed due day (date + the term kept, else the
   * supplier's of today) when it differs from the one stored; never
   * rewritten, shown « écart ».
   */
  dueGap: { computedDay: string; days: number } | null;
  paidAt: string | null;
  paymentMethod: PaymentMode | null;
  paymentReference: string | null;
  taxCertificateProvided: boolean | null;
  taxCertificateDay: string | null;
  certificate: CertificateState;
  withholdingRate: number | null;
  withholdingAmount: number | null;
  net: number;
  paid: number;
  remaining: number;
  correctable: boolean;
  correctedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** Lot 6B — « Reprise du journal des achats (<fichier>, <jour>) »; null = typed on the screen. */
  importedFrom: string | null;
  payments: PurchasePaymentView[];
  supplier: { id: string; name: string; kind: SupplierKindCode };
  /** Lot 7C — « attestation fournie avec cette facture : Oui / Non »; null = not answered. */
  taxCertificateAnswer: CertificateAnswerCode | null;
  /** Lot 7C — the owner's rule asks the answer for this invoice's supplier (national « soumis »). */
  byAnswer: boolean;
  /** Lot 7C — « attestation à renseigner »: to pay, the answer missing — no payment until answered. */
  answerMissing: boolean;
  /** Lot 7C — an invoice paid in its currency: the balance in it and the « écart de change »; null = in DH. */
  foreign: (ForeignBalance & { currency: string }) | null;
};

/** What the views read of the settings: the attestation's validity and the retenue's scope (lot 7C). */
export type PurchaseViewSettings = Pick<WithholdingSettings, "certificateValidityMonths" | "scope">;

/** The figures of an invoice for `purchaseBalance` / `foreignBalance` (lot 7C: with the currency). */
export function purchaseFiguresOf(invoice: {
  status: PurchaseStatus;
  amount: unknown;
  withholdingAmount: unknown;
  amountForeign?: unknown;
  payments: { amount: unknown; amountForeign?: unknown }[];
}): PurchaseFigures {
  return {
    status: invoice.status,
    amount: toMoney(invoice.amount as string),
    withholdingAmount: optional(invoice.withholdingAmount),
    payments: invoice.payments.map((payment) => toMoney(payment.amount as string)),
    amountForeign: optional(invoice.amountForeign),
    paymentsForeign: invoice.payments.map((payment) => optional(payment.amountForeign)),
  };
}

const optional = (value: unknown) => (value === null || value === undefined ? null : toMoney(value as string));

/**
 * Whether a valid attestation covers the invoice (M7): covered when it was
 * recorded, or by an attestation known today valid on its day.
 */
export function invoiceCertificate(invoice: LoadedPurchaseInvoice, validityMonths: number): CertificateState {
  return effectiveCertificateState(invoice.taxCertificateState, certificateState({
    issueDate: invoice.issueDate,
    invoiceProvided: invoice.taxCertificateProvided,
    invoiceCertificateDate: invoice.taxCertificateDate,
    supplierCertificateDate: invoice.supplier.taxCertificateDate,
    supplierCertificateValidUntil: invoice.supplier.taxCertificateValidUntil,
    validityMonths,
  }));
}

export function purchaseInvoiceView(
  invoice: LoadedPurchaseInvoice,
  settings: PurchaseViewSettings,
  now = new Date(),
  answerPerInvoice: boolean = WITHHOLDING_ANSWER_PER_INVOICE
): PurchaseInvoiceView {
  const validityMonths = settings.certificateValidityMonths;
  const payments = invoice.payments.map((payment) => ({
    id: payment.id,
    paidOn: isoDayOf(payment.paidOn),
    amount: toMoney(payment.amount),
    method: payment.method,
    reference: payment.reference,
    currency: payment.currency,
    amountForeign: optional(payment.amountForeign),
    exchangeRate: payment.exchangeRate === null ? null : Number(payment.exchangeRate.toString()),
  }));
  const figures = purchaseFiguresOf(invoice);
  const foreign = foreignBalance(figures);
  const issueDay = isoDayOf(invoice.issueDate);
  const dueDay = isoDayOf(invoice.dueDate);
  const today = labDayOf(now);
  const due: DueState = invoice.status === "A_PAYER" ? dueStateOn(dueDay, today) : "OK";
  const { net, paid, remaining } = purchaseBalance(figures);
  return {
    id: invoice.id,
    number: invoice.number,
    label: invoice.label,
    amount: figures.amount,
    amountHT: optional(invoice.amountHT),
    vatRate: optional(invoice.vatRate),
    vatAmount: optional(invoice.vatAmount),
    currency: invoice.currency,
    amountForeign: optional(invoice.amountForeign),
    exchangeRate: invoice.exchangeRate === null ? null : Number(invoice.exchangeRate.toString()),
    issueDate: invoice.issueDate.toISOString(),
    dueDate: invoice.dueDate.toISOString(),
    issueDay,
    dueDay,
    status: invoice.status,
    statusLabel: purchaseStatusLabel(figures, due),
    due,
    dueBadge: dueBadge(dueDay, today, invoice.status),
    paymentTermDays: invoice.paymentTermDays,
    dueDateManual: invoice.dueDateManual,
    dueGap: dueGap({
      issueDay,
      dueDay,
      manual: invoice.dueDateManual,
      termDays: invoice.paymentTermDays ?? invoice.supplier.paymentTermDays,
    }),
    paidAt: invoice.paidAt?.toISOString() ?? null,
    paymentMethod: invoice.paymentMethod,
    paymentReference: invoice.paymentReference,
    taxCertificateProvided: invoice.taxCertificateProvided,
    taxCertificateDay: invoice.taxCertificateDate ? isoDayOf(invoice.taxCertificateDate) : null,
    certificate: invoiceCertificate(invoice, validityMonths),
    withholdingRate: optional(invoice.withholdingRate),
    withholdingAmount: optional(invoice.withholdingAmount),
    net,
    paid,
    remaining,
    correctable: isCorrectable({ status: invoice.status, paymentCount: invoice.payments.length }),
    correctedAt: invoice.correctedAt?.toISOString() ?? null,
    cancelledAt: invoice.cancelledAt?.toISOString() ?? null,
    cancelReason: invoice.cancelReason,
    importedFrom: importedFromLabel(invoice.importedFrom),
    payments,
    supplier: { id: invoice.supplier.id, name: invoice.supplier.name, kind: invoice.supplier.kind },
    taxCertificateAnswer: invoice.taxCertificateAnswer,
    byAnswer: answerPerInvoice && answerRuleApplies(settings.scope, invoice.supplier),
    answerMissing: certificateAnswerMissing(invoice, invoice.supplier, settings.scope, answerPerInvoice),
    foreign: foreign && invoice.currency ? { ...foreign, currency: invoice.currency } : null,
  };
}

// ————— The list's filters —————

export type PurchaseListFilters = {
  /**
   * « a_payer », « payees », « annulees », or null = every invoice but the
   * cancelled ones. Lot 7A, the banner's links: « en_retard » (still to
   * pay, due before today) and « sous_7j » (still to pay, due within
   * `DUE_SOON_DAYS`, today included).
   */
  view: "a_payer" | "payees" | "annulees" | "en_retard" | "sous_7j" | "attestation" | null;
  supplierId: string | null;
  /** « AAAA-MM » or « AAAA ». */
  period: string | null;
  /** The invoice number, contained. */
  q: string | null;
  /** Lot 7A — the order: « echeance » (default), « echeance_desc », « date_desc », « date_asc ». */
  sort: PurchaseListSort;
};

const VIEWS = ["a_payer", "payees", "annulees", "en_retard", "sous_7j", "attestation"] as const;
export const PURCHASE_LIST_SORTS = ["echeance", "echeance_desc", "date_desc", "date_asc"] as const;
export type PurchaseListSort = (typeof PURCHASE_LIST_SORTS)[number];

export function purchaseListFilters(params: URLSearchParams): PurchaseListFilters {
  const view = params.get("vue") ?? params.get("status");
  const legacy = view === "A_PAYER" ? "a_payer" : view === "PAYEE" ? "payees" : view;
  return {
    view: (VIEWS as readonly string[]).includes(legacy ?? "") ? (legacy as PurchaseListFilters["view"]) : null,
    supplierId: params.get("fournisseur")?.trim() || null,
    period: params.get("periode")?.trim() || null,
    q: params.get("q")?.trim().slice(0, 191) || null,
    sort: (PURCHASE_LIST_SORTS as readonly string[]).includes(params.get("tri") ?? "") ? (params.get("tri") as PurchaseListSort) : "echeance",
  };
}

/** The UTC midnight of a day « AAAA-MM-JJ » — how a due day is stored. */
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * Lot 7C — the invoices « attestation à renseigner » (`certificateAnswerMissing`):
 * to pay, no answer, a national supplier « soumis » — none when the scope is
 * « Aucune retenue » or the switch is off.
 */
export function answerMissingWhere(
  scope: WithholdingScopeCode,
  answerPerInvoice: boolean = WITHHOLDING_ANSWER_PER_INVOICE
): Prisma.PurchaseInvoiceWhereInput {
  if (!answerPerInvoice || scope === "AUCUN") return { id: { in: [] } };
  return { status: "A_PAYER", taxCertificateAnswer: null, supplier: { kind: "NATIONAL", withholdingSubject: true } };
}

/**
 * `today`: the laboratory's day « AAAA-MM-JJ » (the views « en_retard »,
 * « sous_7j »); `scope`: the retenue's (the view « attestation », lot 7C).
 */
export function purchaseListWhere(
  filters: PurchaseListFilters,
  today: string = labDayOf(new Date()),
  scope: WithholdingScopeCode = "AUCUN"
): Prisma.PurchaseInvoiceWhereInput {
  const where: Prisma.PurchaseInvoiceWhereInput = {};
  if (filters.view === "attestation") {
    Object.assign(where, answerMissingWhere(scope));
  } else if (filters.view === "en_retard") {
    where.status = "A_PAYER";
    where.dueDate = { lt: dayStart(today) };
  } else if (filters.view === "sous_7j") {
    where.status = "A_PAYER";
    where.dueDate = { gte: dayStart(today), lt: dayStart(addCalendarDays(today, DUE_SOON_DAYS + 1)) };
  } else if (filters.view === "a_payer") where.status = "A_PAYER";
  else if (filters.view === "payees") where.status = "PAYEE";
  else if (filters.view === "annulees") where.status = "ANNULEE";
  else where.status = { not: "ANNULEE" };
  if (filters.supplierId) where.supplierId = filters.supplierId;
  if (filters.q) where.number = { contains: filters.q };
  if (filters.period) {
    const parsed = /^\d{4}$/.test(filters.period) ? purchasePeriod({ annee: filters.period }) : purchasePeriod({ mois: filters.period });
    if (parsed.ok && parsed.period.from && parsed.period.until) {
      where.issueDate = { gte: parsed.period.from, lt: parsed.period.until };
    }
  }
  return where;
}

export const PURCHASE_LIST_ORDER = [
  { status: "asc" },
  { dueDate: "asc" },
  { id: "asc" },
] satisfies Prisma.PurchaseInvoiceOrderByWithRelationInput[];

/**
 * Lot 7A — the list's order. « echeance » is the order of before (still to
 * pay first, by due date ascending); « echeance_desc » the same, latest due
 * first; « date_* » by the invoice's day. Always ended by the id, so the
 * cursor pages follow the order chosen.
 */
export function purchaseListOrder(sort: PurchaseListSort): Prisma.PurchaseInvoiceOrderByWithRelationInput[] {
  if (sort === "echeance_desc") return [{ status: "asc" }, { dueDate: "desc" }, { id: "desc" }];
  if (sort === "date_desc") return [{ issueDate: "desc" }, { id: "desc" }];
  if (sort === "date_asc") return [{ issueDate: "asc" }, { id: "asc" }];
  return PURCHASE_LIST_ORDER;
}

/** What a balance reads of an invoice (lot 7C: the currency too). */
const BALANCE_SELECT = {
  amount: true,
  withholdingAmount: true,
  amountForeign: true,
  payments: { select: { amount: true, amountForeign: true } },
} satisfies Prisma.PurchaseInvoiceSelect;

/** What is left to pay on the invoices of a filter (every page, not only the one shown). */
export async function purchaseListSummary(where: Prisma.PurchaseInvoiceWhereInput) {
  const [unpaid, paidCount] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: { AND: [where, { status: "A_PAYER" }] },
      select: BALANCE_SELECT,
    }),
    prisma.purchaseInvoice.count({ where: { AND: [where, { status: "PAYEE" }] } }),
  ]);
  const remaining = unpaid.reduce((sum, invoice) => {
    const { remaining: left } = purchaseBalance(purchaseFiguresOf({ ...invoice, status: "A_PAYER" }));
    return sum + Math.round(left * 100);
  }, 0);
  return { unpaidCount: unpaid.length, paidCount, remaining: remaining / 100 };
}

/**
 * Lot 7A — the banner above the list (`dueSummary`): every invoice still to
 * pay, whatever the filters — late, due within `DUE_SOON_DAYS`, the total.
 */
export async function purchaseDueBanner(today: string = labDayOf(new Date()), scope: WithholdingScopeCode = "AUCUN") {
  const [unpaid, toAnswer] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where: { status: "A_PAYER" },
      select: { dueDate: true, ...BALANCE_SELECT },
    }),
    // Lot 7C — « attestation à renseigner », counted in the banner.
    prisma.purchaseInvoice.count({ where: answerMissingWhere(scope) }),
  ]);
  return {
    ...dueSummary(
      unpaid.map((invoice) => ({
        dueDay: isoDayOf(invoice.dueDate),
        remaining: purchaseBalance(purchaseFiguresOf({ ...invoice, status: "A_PAYER" })).remaining,
      })),
      today
    ),
    toAnswer,
  };
}

// ————— « Échéances du mois » (lot 7A, point 3) —————

/** Far beyond a month of the laboratory's invoices: a bound, not a page. */
export const MAX_DUE_WINDOW_ROWS = 5_000;

/**
 * The invoices of the window « Échéances du mois » (`inDueWindow`) as the
 * screens read them, by due day, with their totals — the page, its JSON
 * route and its Excel export read exactly these. Null when the month holds
 * more than `MAX_DUE_WINDOW_ROWS`.
 */
export async function loadDueWindow(
  options: DueWindowOptions,
  settings: PurchaseViewSettings,
  now = new Date()
): Promise<{ rows: PurchaseInvoiceView[]; totals: DueWindowTotals } | null> {
  const { first, next } = monthBounds(options.month);
  const inMonth: Prisma.PurchaseInvoiceWhereInput = {
    dueDate: { gte: dayStart(first), lt: dayStart(next) },
    status: options.includePaid ? { in: ["A_PAYER", "PAYEE"] } : "A_PAYER",
  };
  const invoices = await prisma.purchaseInvoice.findMany({
    where: options.includeOverdue ? { OR: [inMonth, { status: "A_PAYER", dueDate: { lt: dayStart(first) } }] } : inMonth,
    orderBy: [{ dueDate: "asc" }, { id: "asc" }],
    take: MAX_DUE_WINDOW_ROWS + 1,
    include: PURCHASE_INVOICE_INCLUDE,
  });
  if (invoices.length > MAX_DUE_WINDOW_ROWS) return null;
  const rows = invoices
    .map((invoice) => purchaseInvoiceView(invoice, settings, now))
    .filter((row) => inDueWindow(row, options))
    .sort(compareDueRows);
  return { rows, totals: dueWindowTotals(rows) };
}

// ————— Recording / correcting: the retenue (M7) —————

/** Pure since lot 6B (the import of the journal shares it): `withholding.ts`. */
export { invoiceWithholding, withholdingFor } from "./withholding";

/** The columns an invoice's form writes (create and correction alike). */
export function purchaseInvoiceData(
  value: CleanPurchaseInvoice,
  withholding: {
    rate: number | null;
    amount: number | null;
    base: WithholdingBaseCode;
    certificate: CertificateState;
    /** Lot 7C — the answer to store and whether the owner's rule asked it (absent = the rule of lot 3D). */
    answer?: CertificateAnswerCode | null;
    byAnswer?: boolean;
    ruled?: boolean;
  },
  now = new Date()
) {
  // Lot 7C — the owner's rule: « Oui » is an attestation given with the invoice (`taxCertificateProvided`, kept coherent).
  const provided = withholding.byAnswer ? withholding.answer === "OUI" : value.taxCertificateProvided;
  return {
    number: value.number,
    label: value.label,
    amount: value.amount,
    amountHT: value.amountHT,
    vatRate: value.vatRate,
    vatAmount: value.vatAmount,
    issueDate: value.issueDate,
    currency: value.currency,
    amountForeign: value.amountForeign,
    exchangeRate: value.exchangeRate,
    taxCertificateProvided: provided,
    taxCertificateDate: provided ? value.taxCertificateDate : null,
    withholdingRate: withholding.rate,
    withholdingAmount: withholding.amount,
    // The base only when something is withheld; the attestation's state always (M7).
    withholdingBase: withholding.amount ? withholding.base : null,
    taxCertificateState: withholding.certificate,
    ...(withholding.byAnswer
      ? {
          taxCertificateAnswer: withholding.answer ?? null,
          taxCertificateAnsweredAt: withholding.answer ? now : null,
        }
      : withholding.ruled
        ? { taxCertificateAnswer: null, taxCertificateAnsweredAt: null }
        : {}),
  };
}

/** The lab's today « AAAA-MM-JJ ». */
export const labToday = (now = new Date()) => labDayOf(now);
