import ExcelJS from "exceljs";
import { parseIsoDay } from "./date-only";
import { dueMonthLabel, type DueWindowOptions, type DueWindowTotals } from "./purchase-due";

/**
 * Lot 7A, point 3 — the Excel export of « Échéances du mois »: the list
 * shown on /magasin/factures/echeances (same rows, same options, same
 * columns), then its totals in DH. One sheet, an automatic filter, the
 * header frozen. Pure (no database): `GET /api/purchase-invoices/echeances
 * ?format=xlsx` hands it the rows `loadDueWindow` read.
 */

export type DueWorkbookRow = {
  supplier: { name: string };
  number: string;
  issueDay: string;
  dueDay: string;
  dueBadge: { label: string };
  amount: number;
  currency: string | null;
  amountForeign: number | null;
  withholdingAmount: number | null;
  net: number;
  paid: number;
  remaining: number;
  statusLabel: string;
};

export const DUE_WORKBOOK_COLUMNS = [
  { header: "Fournisseur", key: "supplier", width: 30 },
  { header: "N° Facture", key: "number", width: 18 },
  { header: "Date", key: "issueDay", width: 12, format: "day" },
  { header: "Échéance", key: "dueDay", width: 12, format: "day" },
  { header: "État de l'échéance", key: "badge", width: 20 },
  { header: "Montant TTC (DH)", key: "amount", width: 16, format: "money" },
  { header: "Devise", key: "currency", width: 8 },
  { header: "Montant en devise", key: "amountForeign", width: 16, format: "money" },
  { header: "Retenue à la source", key: "withholding", width: 16, format: "money" },
  { header: "Net à payer", key: "net", width: 16, format: "money" },
  { header: "Déjà payé", key: "paid", width: 16, format: "money" },
  { header: "Reste à payer", key: "remaining", width: 16, format: "money" },
  { header: "Statut", key: "status", width: 20 },
] as const;

const MONEY = "#,##0.00";
const DAY = "dd/mm/yyyy";

/** The sheet's name: « Échéances 2026-12 ». */
export const dueSheetName = (month: string) => `Échéances ${month}`;

export async function buildDueWorkbook(
  rows: DueWorkbookRow[],
  totals: DueWindowTotals,
  options: DueWindowOptions
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Qualilab";
  const sheet = workbook.addWorksheet(dueSheetName(options.month));
  sheet.columns = DUE_WORKBOOK_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
    ...("format" in column ? { style: { numFmt: column.format === "day" ? DAY : MONEY } } : {}),
  }));
  for (const row of rows) {
    sheet.addRow({
      supplier: row.supplier.name,
      number: row.number,
      issueDay: parseIsoDay(row.issueDay),
      dueDay: parseIsoDay(row.dueDay),
      badge: row.dueBadge.label,
      amount: row.amount,
      currency: row.currency ?? "",
      amountForeign: row.amountForeign,
      withholding: row.withholdingAmount ?? 0,
      net: row.net,
      paid: row.paid,
      remaining: row.remaining,
      status: row.statusLabel,
    });
  }
  const total = sheet.addRow({
    supplier: `Total — ${totals.count} facture${totals.count > 1 ? "s" : ""}`,
    amount: totals.ttc,
    withholding: totals.withholding,
    net: totals.net,
    paid: totals.paid,
    remaining: totals.remaining,
  });
  total.font = { bold: true };
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: DUE_WORKBOOK_COLUMNS.length } };
  const scope = [
    `Échéances de ${dueMonthLabel(options.month)}`,
    options.includeOverdue ? "retards des mois précédents inclus" : null,
    options.includePaid ? "factures payées incluses" : "factures non entièrement payées",
  ]
    .filter(Boolean)
    .join(" · ");
  sheet.headerFooter = { oddHeader: `&L${scope}` };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
