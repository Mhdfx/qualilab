import ExcelJS from "exceljs";
import type { PaymentMode } from "@/generated/prisma/enums";
import { isoDayOf, parseIsoDay } from "./date-only";
import { PURCHASE_PAYMENT_METHODS, PURCHASE_PAYMENT_METHOD_LABELS } from "./purchase-invoice";
import { addCalendarDays, monthBounds, parseDueMonth } from "./purchase-due";
import { fromLabWallTime } from "./lab-time";
import { SUPPLIER_KIND_LABELS, type SupplierKindCode } from "./withholding";

/**
 * « Paiements fournisseurs » (lot 7C, RETOUR-LABO-06-12.md §5.3, point 4 of
 * 06/12) — pure: the filters, the rows, the totals and the Excel file of
 * /magasin/paiements and `GET /api/purchase-payments`. A row is one
 * recorded payment (`PurchasePayment`): its DH amount always, and for an
 * invoice paid in its currency the amount in it and the day's rate. An
 * invoice reprise « payée » without a detailed payment (`paidAt` only) is
 * not a payment: the note counts them. Money summed in centimes.
 */

export const SUPPLIER_PAYMENTS_PATH = "/api/purchase-payments";
export const SUPPLIER_PAYMENTS_PAGE = "/magasin/paiements";
/** Far beyond a period of the laboratory's payments: a bound, not a page. */
export const MAX_SUPPLIER_PAYMENT_ROWS = 20_000;

export type SupplierPaymentFilters = {
  /** null = every type. */
  kind: SupplierKindCode | null;
  supplierId: string | null;
  /** The period, « AAAA-MM-JJ » inclusive both ends. */
  from: string;
  until: string;
  /** « AAAA-MM » when the period is a month; null for « du … au ». */
  month: string | null;
  method: PaymentMode | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Same years as `parseDueMonth` (review 06/12: « au=9999-12-31 » ran into the year 10000 → 500).
const isDay = (value: string) => {
  if (!DAY.test(value) || parseIsoDay(value) === null) return false;
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2100;
};

/** The day before « AAAA-MM-JJ ». */
function dayBefore(day: string): string {
  return isoDayOf(new Date((parseIsoDay(day) as Date).getTime() - 86_400_000));
}

/**
 * The filters from a query string: `type` (national | international),
 * `fournisseur`, `mois` (AAAA-MM) or `du` / `au` (AAAA-MM-JJ, either may be
 * left out: the start of the month / today), `mode`. No period: the
 * laboratory's month.
 */
export function supplierPaymentFilters(
  params: URLSearchParams,
  today: string
): { ok: true; filters: SupplierPaymentFilters } | { ok: false; error: string } {
  const type = (params.get("type") ?? "").trim().toLowerCase();
  if (type && type !== "national" && type !== "international" && type !== "tous") {
    return { ok: false, error: "Le type doit être « national » ou « international »." };
  }
  const kind: SupplierKindCode | null = type === "national" ? "NATIONAL" : type === "international" ? "INTERNATIONAL" : null;
  const rawMethod = (params.get("mode") ?? "").trim();
  if (rawMethod && !PURCHASE_PAYMENT_METHODS.includes(rawMethod as PaymentMode)) {
    return { ok: false, error: "Mode de paiement inconnu." };
  }
  const supplierId = params.get("fournisseur")?.trim().slice(0, 191) || null;

  const du = (params.get("du") ?? "").trim();
  const au = (params.get("au") ?? "").trim();
  if (du || au) {
    if ((du && !isDay(du)) || (au && !isDay(au))) return { ok: false, error: "Les dates de la période doivent être au format AAAA-MM-JJ, entre 2000 et 2100." };
    const from = du || `${(au || today).slice(0, 7)}-01`;
    const until = au || today;
    if (until < from) return { ok: false, error: "La fin de la période précède son début." };
    return { ok: true, filters: { kind, supplierId, from, until, month: null, method: (rawMethod || null) as PaymentMode | null } };
  }
  const rawMonth = params.get("mois");
  const month = rawMonth === null || rawMonth.trim() === "" ? today.slice(0, 7) : parseDueMonth(rawMonth);
  if (!month) return { ok: false, error: "Le mois doit être au format AAAA-MM." };
  const { first, next } = monthBounds(month);
  return {
    ok: true,
    filters: { kind, supplierId, from: first, until: dayBefore(next), month, method: (rawMethod || null) as PaymentMode | null },
  };
}

/** The address of the filters (the page's links and its export). */
export function supplierPaymentQuery(filters: SupplierPaymentFilters, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (filters.month) params.set("mois", filters.month);
  else {
    params.set("du", filters.from);
    params.set("au", filters.until);
  }
  if (filters.kind) params.set("type", filters.kind === "NATIONAL" ? "national" : "international");
  if (filters.supplierId) params.set("fournisseur", filters.supplierId);
  if (filters.method) params.set("mode", filters.method);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.toString();
}

/** « Paiements de décembre 2026 » / « Paiements du 01/12/2026 au 15/12/2026 ». */
export function supplierPaymentPeriodLabel(filters: SupplierPaymentFilters): string {
  const fr = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
  return `du ${fr(filters.from)} au ${fr(filters.until)}`;
}

/**
 * Relecture du lot 7 — the instants of the laboratory's days `from` …
 * `until` (a legacy `paidAt` is an instant): from the lab's midnight of
 * `from` to the lab's midnight after `until`, as the journal reads it
 * (`labDayOf`). (`paidOn` is a calendar day.)
 */
export function labInstantBounds(from: string, until: string): { gte: Date; lt: Date } {
  const after = addCalendarDays(until, 1);
  return { gte: fromLabWallTime(`${from}T00:00`) as Date, lt: fromLabWallTime(`${after}T00:00`) as Date };
}

export type SupplierPaymentInput = {
  id: string;
  paidOn: Date;
  amount: number;
  method: PaymentMode;
  reference: string | null;
  currency: string | null;
  amountForeign: number | null;
  exchangeRate: number | null;
  invoice: { id: string; number: string; supplier: { id: string; name: string; kind: SupplierKindCode } };
};

export type SupplierPaymentRow = {
  id: string;
  /** « AAAA-MM-JJ ». */
  paidOn: string;
  supplier: string;
  supplierId: string;
  kind: SupplierKindCode;
  kindLabel: string;
  invoiceId: string;
  invoiceNumber: string;
  method: PaymentMode;
  methodLabel: string;
  reference: string;
  amountForeign: number | null;
  currency: string | null;
  exchangeRate: number | null;
  /** DH (for a payment in a currency: its DH equivalent at the day's rate). */
  amount: number;
};

export function supplierPaymentRows(payments: SupplierPaymentInput[]): SupplierPaymentRow[] {
  return payments.map((payment) => ({
    id: payment.id,
    paidOn: isoDayOf(payment.paidOn),
    supplier: payment.invoice.supplier.name,
    supplierId: payment.invoice.supplier.id,
    kind: payment.invoice.supplier.kind,
    kindLabel: SUPPLIER_KIND_LABELS[payment.invoice.supplier.kind],
    invoiceId: payment.invoice.id,
    invoiceNumber: payment.invoice.number,
    method: payment.method,
    methodLabel: PURCHASE_PAYMENT_METHOD_LABELS[payment.method],
    reference: payment.reference ?? "",
    amountForeign: payment.currency ? payment.amountForeign : null,
    currency: payment.currency,
    exchangeRate: payment.currency ? payment.exchangeRate : null,
    amount: payment.amount,
  }));
}

export type SupplierPaymentTotals = {
  count: number;
  /** DH, every payment. */
  total: number;
  /** DH per supplier type. */
  byKind: { kind: SupplierKindCode; label: string; count: number; amount: number }[];
  /** Per currency: the amount in it and its DH equivalent (DH = the payments without a currency). */
  byCurrency: { currency: string; count: number; amount: number; amountDh: number }[];
};

const cents = (value: number | null) => Math.round((value ?? 0) * 100);

export function supplierPaymentTotals(rows: SupplierPaymentRow[]): SupplierPaymentTotals {
  const byKind = (["NATIONAL", "INTERNATIONAL"] as const).map((kind) => {
    const own = rows.filter((row) => row.kind === kind);
    return { kind, label: SUPPLIER_KIND_LABELS[kind], count: own.length, amount: own.reduce((sum, row) => sum + cents(row.amount), 0) / 100 };
  });
  const currencies = new Map<string, { count: number; amount: number; amountDh: number }>();
  for (const row of rows) {
    const code = row.currency ?? "DH";
    const line = currencies.get(code) ?? { count: 0, amount: 0, amountDh: 0 };
    line.count += 1;
    line.amount += cents(row.currency ? row.amountForeign : row.amount);
    line.amountDh += cents(row.amount);
    currencies.set(code, line);
  }
  const byCurrency = [...currencies.entries()]
    .sort(([a], [b]) => (a === "DH" ? -1 : b === "DH" ? 1 : a.localeCompare(b)))
    .map(([currency, line]) => ({ currency, count: line.count, amount: line.amount / 100, amountDh: line.amountDh / 100 }));
  return { count: rows.length, total: rows.reduce((sum, row) => sum + cents(row.amount), 0) / 100, byKind, byCurrency };
}

/** « paiements-fournisseurs-2026-12.xlsx » / « paiements-fournisseurs-2026-12-01-au-2026-12-15.xlsx ». */
export function supplierPaymentsFileName(filters: SupplierPaymentFilters): string {
  return `paiements-fournisseurs-${filters.month ?? `${filters.from}-au-${filters.until}`}.xlsx`;
}

export const SUPPLIER_PAYMENT_COLUMNS = [
  { header: "Date", key: "paidOn", width: 12, format: "day" },
  { header: "Fournisseur", key: "supplier", width: 30 },
  { header: "Type", key: "kindLabel", width: 14 },
  { header: "N° Facture", key: "invoiceNumber", width: 18 },
  { header: "Mode", key: "methodLabel", width: 14 },
  { header: "Référence", key: "reference", width: 20 },
  { header: "Montant en devise", key: "amountForeign", width: 16, format: "money" },
  { header: "Devise", key: "currency", width: 8 },
  { header: "Taux", key: "exchangeRate", width: 12, format: "rate" },
  { header: "Montant DH", key: "amount", width: 16, format: "money" },
] as const;

const MONEY = "#,##0.00";
const RATE = "0.000000";
const DAY_FORMAT = "dd/mm/yyyy";

/**
 * The Excel file of the filtered list: one sheet « Paiements fournisseurs »,
 * the rows, then the totals per type (DH) and per currency, and the note
 * on the invoices paid without a detailed payment.
 */
export async function buildSupplierPaymentsWorkbook(
  rows: SupplierPaymentRow[],
  totals: SupplierPaymentTotals,
  filters: SupplierPaymentFilters,
  legacyPaidCount: number
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Qualilab";
  const sheet = workbook.addWorksheet("Paiements fournisseurs");
  sheet.columns = SUPPLIER_PAYMENT_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
    ...("format" in column ? { style: { numFmt: column.format === "day" ? DAY_FORMAT : column.format === "rate" ? RATE : MONEY } } : {}),
  }));
  for (const row of rows) {
    sheet.addRow({ ...row, paidOn: parseIsoDay(row.paidOn), currency: row.currency ?? "" });
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: SUPPLIER_PAYMENT_COLUMNS.length } };

  sheet.addRow({});
  const total = sheet.addRow({ supplier: `Total — ${totals.count} paiement${totals.count > 1 ? "s" : ""}`, amount: totals.total });
  total.font = { bold: true };
  for (const line of totals.byKind) {
    sheet.addRow({ supplier: `Total ${line.label.toLowerCase()} — ${line.count} paiement${line.count > 1 ? "s" : ""}`, amount: line.amount });
  }
  for (const line of totals.byCurrency) {
    sheet.addRow({
      supplier: `Total en ${line.currency} — ${line.count} paiement${line.count > 1 ? "s" : ""}`,
      amountForeign: line.currency === "DH" ? null : line.amount,
      currency: line.currency === "DH" ? "" : line.currency,
      amount: line.amountDh,
    });
  }
  if (legacyPaidCount > 0) {
    sheet.addRow({});
    sheet.addRow({
      supplier: `Note : ${legacyPaidCount} facture${legacyPaidCount > 1 ? "s" : ""} « payée${legacyPaidCount > 1 ? "s" : ""} » sur la période sans paiement détaillé (reprise ou avant le lot 3D) — non comptée${legacyPaidCount > 1 ? "s" : ""} ci-dessus.`,
    });
  }
  sheet.headerFooter = { oddHeader: `&LPaiements fournisseurs ${supplierPaymentPeriodLabel(filters)}` };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
