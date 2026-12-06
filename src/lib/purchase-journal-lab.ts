import type { PaymentMode } from "@/generated/prisma/enums";
import { isoDayOf } from "./date-only";
import { computedDueDay } from "./purchase-due";
import { toMoney, type MoneyInput } from "./money";
import type { SheetCell, SheetRow } from "./stock-import";

/**
 * Lot 7B, point 2 of 06/12 (RETOUR-LABO-06-12.md §2, §4) — the « Journal des
 * achats » in the laboratory's own layout: its 13 columns, exactly, and
 * nothing else. Pure: the export route hands it the invoices, the workbook
 * is `purchase-journal-lab-workbook.ts`.
 *
 * - **An invoice imported from the file, its cells kept** (`importedCells`,
 *   written by the import, or attached afterwards by « Rattacher les cellules
 *   d'origine »): its 13 cells **as read** — same type (text / number / date /
 *   empty), same text (edge spaces kept), numbers not rounded, empty cells
 *   left empty. Only what the application changed since is written again
 *   (§4.2): the columns of a **correction** (supplier, number, date and
 *   « Mois », due date, amounts, euros — each compared with what the import
 *   wrote) and « Statut » / « Date paiement » / « Mode de paiement » once a
 *   **payment** was recorded or removed (or the status changed) — so the
 *   journal never lies.
 * - **Any other invoice** (typed on the screen, or imported before lot 7B and
 *   not attached): written in the file's conventions (`appCells`).
 * - **Order**: by « Mois » (the file's for its rows), the file's rows in
 *   their order, then by date, then by recording.
 *
 * Cancelled invoices are not in the journal (they never were invoices).
 */

// ————— The file's layout (§2.2) —————

/** The sheet's name: « Journal » and two spaces, as in the file. */
export const LAB_JOURNAL_SHEET = "Journal  ";

/** The 13 headers, exactly (trailing spaces and the « E » without accent included). */
export const LAB_JOURNAL_HEADERS = [
  "Fournisseurs",
  "Délai de paiement ",
  "N° Facture",
  "Mois",
  "Date",
  "Echéance ",
  "Montant HT",
  "TVA 20%",
  "Montant TTC",
  "Euro",
  "Statut ",
  "Date paiement ",
  "Mode de paiement ",
] as const;

/** The columns by name (0-based), in the file's order. */
export const LAB_COLUMN = {
  supplier: 0,
  term: 1,
  number: 2,
  month: 3,
  date: 4,
  due: 5,
  ht: 6,
  vat: 7,
  ttc: 8,
  euro: 9,
  status: 10,
  paidOn: 11,
  mode: 12,
} as const;

export type LabColumnName = keyof typeof LAB_COLUMN;

/** The column names in the file's order (`findColumns` of the import reads the same 13). */
export const LAB_COLUMN_NAMES = Object.keys(LAB_COLUMN) as LabColumnName[];

/** One cell: text (not trimmed), number (not rounded), date « AAAA-MM-JJ », or empty. */
export type LabCell = { t: "s"; v: string } | { t: "n"; v: number } | { t: "d"; v: string } | { t: "e" };

const EMPTY: LabCell = { t: "e" };
const textCell = (v: string): LabCell => (v === "" ? EMPTY : { t: "s", v });
const numberCell = (v: number | null): LabCell => (v === null || !Number.isFinite(v) ? EMPTY : { t: "n", v });
const dayCell = (v: string | null): LabCell => (v ? { t: "d", v } : EMPTY);

// ————— The cells kept by the import (`PurchaseInvoice.importedCells`) —————

/**
 * What the import wrote from the row (centimes; days « AAAA-MM-JJ »): the
 * export compares the invoice with it, column by column, to tell a later
 * correction or payment from the file's own values.
 */
export type ImportedSnapshot = {
  supplierId: string;
  number: string;
  issueDay: string;
  dueDay: string;
  ht: number | null;
  vat: number | null;
  ttc: number;
  euro: number | null;
  status: "A_PAYER" | "PAYEE";
  /** [day, centimes], by day then amount. */
  payments: [string, number][];
  paidDay: string | null;
};

/**
 * A cell as stored in `importedCells` (JSON): a number as its exact decimal
 * text — the database's JSON keeps doubles to 15 digits only, and the file's
 * « TVA » = HT × 20 % holds 17.
 */
export type StoredCell = { t: "s" | "n" | "d"; v: string } | { t: "e" };

/** `PurchaseInvoice.importedCells`, as stored. */
export type ImportedCells = { v: 1; cells: StoredCell[]; imported: ImportedSnapshot };

/** The cells as stored: a number as its shortest exact text (`String` gives back the same double). */
export function storedCells(cells: LabCell[]): StoredCell[] {
  return cells.map((cell) => (cell.t === "e" ? { t: "e" } : cell.t === "n" ? { t: "n", v: String(cell.v) } : { t: cell.t, v: cell.v }));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value);
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
const isIntOrNull = (value: unknown) => value === null || isInt(value);

/** A stored cell read back; null when it is not one. */
function cellOf(value: unknown): LabCell | null {
  if (!value || typeof value !== "object") return null;
  const cell = value as { t?: unknown; v?: unknown };
  if (cell.t === "e") return EMPTY;
  if (cell.t === "s") return typeof cell.v === "string" ? { t: "s", v: cell.v } : null;
  if (cell.t === "d") return isDay(cell.v) ? { t: "d", v: cell.v } : null;
  if (cell.t === "n" && typeof cell.v === "string") {
    const number = Number(cell.v);
    return cell.v.trim() !== "" && Number.isFinite(number) ? { t: "n", v: number } : null;
  }
  return null;
}

function isSnapshot(value: unknown): value is ImportedSnapshot {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.supplierId === "string" &&
    typeof s.number === "string" &&
    isDay(s.issueDay) &&
    isDay(s.dueDay) &&
    isIntOrNull(s.ht) &&
    isIntOrNull(s.vat) &&
    isInt(s.ttc) &&
    isIntOrNull(s.euro) &&
    (s.status === "A_PAYER" || s.status === "PAYEE") &&
    Array.isArray(s.payments) &&
    s.payments.every((payment) => Array.isArray(payment) && payment.length === 2 && isDay(payment[0]) && isInt(payment[1])) &&
    (s.paidDay === null || isDay(s.paidDay))
  );
}

/** `PurchaseInvoice.importedCells` read back; null when absent or not of this shape (then the conventions apply). */
export function importedCellsOf(value: unknown): { cells: LabCell[]; imported: ImportedSnapshot } | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as { v?: unknown; cells?: unknown; imported?: unknown };
  if (stored.v !== 1 || !Array.isArray(stored.cells) || stored.cells.length !== LAB_JOURNAL_HEADERS.length) return null;
  const cells = stored.cells.map(cellOf);
  if (cells.some((cell) => cell === null) || !isSnapshot(stored.imported)) return null;
  return { cells: cells as LabCell[], imported: stored.imported };
}

/**
 * The 13 cells of a row of the file, in the file's order: `columns` = the
 * row's index of each (−1 = no such column: empty); `dateCells` = the cells
 * read from a date, `zeroCells` = the formulas at 0 read empty (« ligne,colonne »,
 * 0-based — `readImportFile`). A text is kept whole (an empty one is an
 * empty cell); a number as read.
 */
export function rowCells(
  row: SheetRow,
  rowIndex: number,
  columns: number[],
  types: { dateCells: Set<string>; zeroCells: Set<string> }
): LabCell[] {
  const { dateCells, zeroCells } = types;
  return columns.map((index) => {
    if (index < 0) return EMPTY;
    const value: SheetCell | undefined = row[index];
    if (value === null || value === undefined) return zeroCells.has(`${rowIndex},${index}`) ? { t: "n", v: 0 } : EMPTY;
    if (typeof value === "number") return numberCell(value);
    if (dateCells.has(`${rowIndex},${index}`) && isDay(value)) return { t: "d", v: value };
    return textCell(String(value));
  });
}

const cents = (value: number) => Math.round(value * 100);
const centsOf = (value: MoneyInput) => (value === null || value === undefined ? null : cents(toMoney(value)));

/** Payments as compared: [day, centimes], sorted. */
export function paymentPrint(payments: { day: string; amount: number }[]): [string, number][] {
  return payments
    .map((payment): [string, number] => [payment.day, cents(payment.amount)])
    .sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] < b[0] ? -1 : 1));
}

// ————— The invoices —————

export type LabJournalPayment = { paidOn: Date; amount: MoneyInput; method: PaymentMode; reference: string | null; createdAt?: Date };

export type LabJournalInvoice = {
  supplierId: string;
  supplier: { name: string; paymentTermDays: number };
  number: string;
  issueDate: Date;
  dueDate: Date;
  status: "A_PAYER" | "PAYEE" | "ANNULEE";
  paidAt: Date | null;
  amount: MoneyInput;
  amountHT: MoneyInput;
  vatAmount: MoneyInput;
  currency: string | null;
  amountForeign: MoneyInput;
  paymentMethod: PaymentMode | null;
  paymentReference: string | null;
  /** Lot 7A: the term used for the due date; null = before lot 7 (the supplier's). */
  paymentTermDays: number | null;
  importedFrom: string | null;
  importedCells: unknown;
  importedLine: number | null;
  createdAt: Date;
  payments: LabJournalPayment[];
};

/** The invoice now, in the snapshot's terms. `labDay` turns an instant (`paidAt`) into the lab's day. */
export function currentSnapshot(invoice: LabJournalInvoice, labDay: (date: Date) => string): ImportedSnapshot {
  return {
    supplierId: invoice.supplierId,
    number: invoice.number,
    issueDay: isoDayOf(invoice.issueDate),
    dueDay: isoDayOf(invoice.dueDate),
    ht: centsOf(invoice.amountHT),
    vat: centsOf(invoice.vatAmount),
    ttc: centsOf(invoice.amount) ?? 0,
    euro: invoice.currency === "EUR" ? centsOf(invoice.amountForeign) : null,
    status: invoice.status === "PAYEE" ? "PAYEE" : "A_PAYER",
    payments: paymentPrint(invoice.payments.map((payment) => ({ day: isoDayOf(payment.paidOn), amount: toMoney(payment.amount) }))),
    paidDay: invoice.paidAt ? labDay(invoice.paidAt) : null,
  };
}

/** A number « SN-AAAA-MM-JJ-k » given by the import to a row without one: the file's cell was empty. */
export const GENERATED_NUMBER = /^SN-\d{4}-\d{2}-\d{2}-\d+$/;

/** « Statut » of a paid invoice: the file's word, its space included. */
export const LAB_STATUS_PAID = "Payée ";

/**
 * « Mode de paiement » in the file's words (§4.2, question F-4): a transfer
 * « Virement », a direct debit (a transfer with the reference « Prélèvement »)
 * « Prélevement », cash « ESPECE », a cheque « chèque », a card « Carte », an
 * effet « Effet »; « Autre » gives back the text the import kept.
 */
export function labPaymentMode(method: PaymentMode | null, reference: string | null): string {
  switch (method) {
    case null:
      return "";
    case "VIREMENT":
      return reference && /^pr[ée]l[èe]vement$/i.test(reference.trim()) ? "Prélevement " : "Virement ";
    case "ESPECES":
      return "ESPECE";
    case "CHEQUE":
      return "chèque";
    case "CARTE":
      return "Carte";
    case "EFFET":
      return "Effet";
    case "AUTRE":
      return reference?.trim() || "Autre";
  }
}

/** « jj/mm/aaaa » of a day « AAAA-MM-JJ ». */
const frenchDay = (day: string) => day.split("-").reverse().join("/");
/** 1500 → « 1500 », 1500.5 → « 1500,50 » (the form the import reads back). */
const plainAmount = (amount: number) => (Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(".", ","));

/** The three payment columns (K, L, M) from the application. */
function paymentCells(invoice: LabJournalInvoice, labDay: (date: Date) => string): [LabCell, LabCell, LabCell] {
  const payments = [...invoice.payments].sort((a, b) => a.paidOn.getTime() - b.paidOn.getTime() || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  const paid = invoice.status === "PAYEE";
  const status = paid ? textCell(LAB_STATUS_PAID) : EMPTY;
  let day: LabCell = EMPTY;
  if (payments.length === 1) day = dayCell(isoDayOf(payments[0].paidOn));
  else if (payments.length > 1) {
    day = textCell(payments.map((payment) => `${frenchDay(isoDayOf(payment.paidOn))} ${plainAmount(toMoney(payment.amount))}`).join(" + "));
  } else if (paid && invoice.paidAt) day = dayCell(labDay(invoice.paidAt));
  const last = payments.at(-1);
  const mode = last ? labPaymentMode(last.method, last.reference) : paid ? labPaymentMode(invoice.paymentMethod, invoice.paymentReference) : "";
  return [status, day, textCell(mode)];
}

const money = (value: MoneyInput) => (value === null || value === undefined ? null : toMoney(value));

/** The 13 cells of an invoice in the file's conventions (§4.2). */
export function appCells(invoice: LabJournalInvoice, labDay: (date: Date) => string): LabCell[] {
  const issueDay = isoDayOf(invoice.issueDate);
  const generated = invoice.importedFrom !== null && GENERATED_NUMBER.test(invoice.number);
  return [
    textCell(invoice.supplier.name),
    numberCell(invoice.paymentTermDays ?? invoice.supplier.paymentTermDays),
    generated ? EMPTY : textCell(invoice.number),
    numberCell(Number(issueDay.slice(5, 7))),
    dayCell(issueDay),
    dayCell(isoDayOf(invoice.dueDate)),
    numberCell(money(invoice.amountHT)),
    numberCell(money(invoice.vatAmount)),
    numberCell(money(invoice.amount)),
    invoice.currency === "EUR" ? numberCell(money(invoice.amountForeign)) : EMPTY,
    ...paymentCells(invoice, labDay),
  ];
}

/** The days a « Délai de paiement » cell says (60, « 60 », « 60 jours »); null when none. */
function termDaysOfCell(cell: LabCell | undefined): number | null {
  if (!cell) return null;
  if (cell.t === "n") return cell.v;
  if (cell.t === "s") {
    const match = /\d+/.exec(cell.v);
    return match ? Number(match[0]) : null;
  }
  return null;
}

export type LabJournalRow = {
  cells: LabCell[];
  /** « fichier »: the file's cells; « application »: the conventions. */
  origin: "fichier" | "application";
  /** The columns (0-based) of a file's row written again from the application. */
  rewritten: number[];
  /** The file's row it came from (`importedLine`); null for the conventions. */
  line: number | null;
};

const samePayments = (a: ImportedSnapshot, b: ImportedSnapshot) =>
  a.status === b.status && a.paidDay === b.paidDay && JSON.stringify(a.payments) === JSON.stringify(b.payments);

/**
 * The 13 cells of one invoice: the file's (with the columns the application
 * changed since written again — `rewritten`), else the conventions.
 */
export function labJournalRow(invoice: LabJournalInvoice, labDay: (date: Date) => string): LabJournalRow {
  const kept = importedCellsOf(invoice.importedCells);
  const app = appCells(invoice, labDay);
  if (!kept) return { cells: app, origin: "application", rewritten: [], line: null };
  const was = kept.imported;
  const now = currentSnapshot(invoice, labDay);
  const cells = [...kept.cells];
  const rewritten: number[] = [];
  const take = (...columns: number[]) => {
    for (const column of columns) {
      cells[column] = app[column];
      rewritten.push(column);
    }
  };
  const C = LAB_COLUMN;
  // Relecture du lot 7 — « Délai de paiement » follows a corrected supplier,
  // and a due day corrected to « date + délai » (the term the correction kept):
  // the file's term would contradict the supplier or the due day written again.
  const dueFromTerm = invoice.paymentTermDays !== null && computedDueDay(now.issueDay, invoice.paymentTermDays) === now.dueDay;
  const dueMoved = now.dueDay !== was.dueDay || now.issueDay !== was.issueDay;
  const termDiffers = termDaysOfCell(kept.cells[C.term]) !== termDaysOfCell(app[C.term]);
  if (now.supplierId !== was.supplierId) take(C.supplier, C.term);
  else if (dueMoved && dueFromTerm && termDiffers) take(C.term);
  if (now.number !== was.number) take(C.number);
  if (now.issueDay !== was.issueDay) take(C.month, C.date);
  if (now.dueDay !== was.dueDay) take(C.due);
  if (now.ht !== was.ht) take(C.ht);
  if (now.vat !== was.vat) take(C.vat);
  if (now.ttc !== was.ttc) take(C.ttc);
  if (now.euro !== was.euro) take(C.euro);
  if (!samePayments(now, was)) take(C.status, C.paidOn, C.mode);
  return { cells, origin: "fichier", rewritten: rewritten.sort((a, b) => a - b), line: invoice.importedLine };
}

/** The journal's month of a row: « Mois » of the file when it is a month, else the date's. */
function monthOfRow(row: LabJournalRow, invoice: LabJournalInvoice): number {
  const month = row.cells[LAB_COLUMN.month];
  if (row.origin === "fichier" && month.t === "n" && Number.isInteger(month.v) && month.v >= 1 && month.v <= 12) return month.v;
  return invoice.issueDate.getUTCMonth() + 1;
}

/**
 * The journal: every invoice but the cancelled ones, as rows of 13 cells, in
 * the file's order — by year and « Mois », the file's rows by file and line,
 * then by date, then by recording.
 */
export function labJournalRows(invoices: LabJournalInvoice[], options: { labDay: (date: Date) => string }): LabJournalRow[] {
  const rows = invoices
    .filter((invoice) => invoice.status !== "ANNULEE")
    .map((invoice) => {
      const row = labJournalRow(invoice, options.labDay);
      const line = row.line;
      return {
        row,
        key: {
          year: invoice.issueDate.getUTCFullYear(),
          month: monthOfRow(row, invoice),
          line,
          file: line === null ? "" : (invoice.importedFrom ?? ""),
          day: invoice.issueDate.getTime(),
          created: invoice.createdAt.getTime(),
        },
      };
    });
  rows.sort((a, b) => {
    const x = a.key;
    const y = b.key;
    if (x.year !== y.year) return x.year - y.year;
    if (x.month !== y.month) return x.month - y.month;
    if ((x.line === null) !== (y.line === null)) return x.line === null ? 1 : -1;
    if (x.line !== null && y.line !== null) {
      if (x.file !== y.file) return x.file < y.file ? -1 : 1;
      if (x.line !== y.line) return x.line - y.line;
    }
    return x.day - y.day || x.created - y.created;
  });
  return rows.map(({ row }) => row);
}
