import ExcelJS from "exceljs";
import type { ImportedCells, LabCell, LabJournalInvoice } from "./purchase-journal-lab";
import type { InvoicePlan, PurchaseJournalPlan } from "./purchase-import";

/**
 * Lot 7B — helpers of the round-trip tests (`purchase-journal-lab*.test.ts`),
 * kept out of the application's code paths: the invoices an import plan
 * would write, held in memory as the export reads them, and a cell read
 * back by exceljs in the journal's terms.
 */

/** The invoices `writePurchasePlan` would create from a plan (ids invented, one supplier id per file name). */
export function invoicesFromPlan(
  plan: PurchaseJournalPlan,
  cellsFor: (invoice: InvoicePlan, supplierId: string) => ImportedCells,
  importedFrom = "2026-12-06|journal.xlsx"
): LabJournalInvoice[] {
  const created = new Date("2026-12-06T10:00:00Z");
  return plan.invoices.map((invoice, index) => {
    const { draft } = invoice;
    const supplierId = invoice.supplierId ?? `fournisseur:${draft.supplierKey}`;
    const value = draft.invoice;
    return {
      supplierId,
      supplier: { name: draft.supplierName, paymentTermDays: 30 },
      number: value.number,
      issueDate: value.issueDate,
      dueDate: new Date(`${invoice.dueDay}T00:00:00Z`),
      status: draft.status,
      paidAt: draft.paidAt ? new Date(`${draft.paidAt}T00:00:00Z`) : null,
      amount: value.amount,
      amountHT: value.amountHT,
      vatAmount: value.vatAmount,
      currency: value.currency,
      amountForeign: value.amountForeign,
      paymentMethod: draft.status === "PAYEE" ? draft.paymentMethod : null,
      paymentReference: draft.status === "PAYEE" ? draft.paymentReference : null,
      paymentTermDays: null,
      importedFrom,
      importedCells: JSON.parse(JSON.stringify(cellsFor(invoice, supplierId))),
      importedLine: draft.line,
      createdAt: new Date(created.getTime() + index),
      payments: draft.payments.map((payment) => ({
        paidOn: new Date(`${payment.day}T00:00:00Z`),
        amount: payment.amount,
        method: draft.paymentMethod ?? "AUTRE",
        reference: draft.paymentReference,
      })),
    };
  });
}

/** A cell as exceljs reads it, in the journal's terms (a formula: its cached result). */
export function typedCell(value: ExcelJS.CellValue): LabCell | { t: "x" } {
  if (value === null || value === undefined) return { t: "e" };
  if (typeof value === "number") return { t: "n", v: value };
  if (typeof value === "string") return value === "" ? { t: "e" } : { t: "s", v: value };
  if (value instanceof Date) return { t: "d", v: value.toISOString().slice(0, 10) };
  if (typeof value === "object") {
    if ("richText" in value) return typedCell(value.richText.map((part) => part.text).join(""));
    if ("formula" in value || "sharedFormula" in value) return typedCell((value as { result?: ExcelJS.CellValue }).result ?? null);
  }
  return { t: "x" };
}

/** A cell of a sheet read by exceljs: a formula through `cell.result` (its `value` drops a cached 0). */
export function typedSheetCell(cell: ExcelJS.Cell): LabCell | { t: "x" } {
  return cell.type === ExcelJS.ValueType.Formula ? typedCell(cell.result as ExcelJS.CellValue) : typedCell(cell.value);
}
