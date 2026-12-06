import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  buildSupplierPaymentsWorkbook,
  supplierPaymentFilters,
  supplierPaymentQuery,
  supplierPaymentRows,
  supplierPaymentTotals,
  supplierPaymentsFileName,
  type SupplierPaymentInput,
} from "./supplier-payments";

/**
 * Lot 7C — « Paiements fournisseurs » (RETOUR-LABO-06-12.md §5.3): filters
 * (type, supplier, period, mode), totals per type (DH) and per currency,
 * the Excel file. Invented values only.
 */

const TODAY = "2026-12-06";
const q = (query: string) => supplierPaymentFilters(new URLSearchParams(query), TODAY);

describe("the filters", () => {
  it("default to the laboratory's month, every type and mode", () => {
    expect(q("")).toEqual({
      ok: true,
      filters: { kind: null, supplierId: null, from: "2026-12-01", until: "2026-12-31", month: "2026-12", method: null },
    });
  });

  it("read a month, du … au, the type, the supplier and the mode", () => {
    const month = q("mois=2026-02&type=international&fournisseur=sup-2&mode=VIREMENT");
    expect(month.ok && month.filters).toEqual({ kind: "INTERNATIONAL", supplierId: "sup-2", from: "2026-02-01", until: "2026-02-28", month: "2026-02", method: "VIREMENT" });
    const range = q("du=2026-11-10&au=2026-12-02&type=national");
    expect(range.ok && range.filters).toMatchObject({ kind: "NATIONAL", from: "2026-11-10", until: "2026-12-02", month: null });
    const open = q("du=2026-11-10");
    expect(open.ok && open.filters).toMatchObject({ from: "2026-11-10", until: TODAY });
  });

  it("refuses an unreadable period, type or mode", () => {
    expect(q("mois=2026-13").ok).toBe(false);
    expect(q("du=2026-02-30").ok).toBe(false);
    expect(q("du=2026-12-05&au=2026-12-01").ok).toBe(false);
    expect(q("type=autre").ok).toBe(false);
    expect(q("mode=TROC").ok).toBe(false);
  });

  it("give back their address and the file's name", () => {
    const parsed = q("mois=2026-02&type=international&mode=CHEQUE");
    if (!parsed.ok) throw new Error(parsed.error);
    expect(supplierPaymentQuery(parsed.filters, { format: "xlsx" })).toBe("mois=2026-02&type=international&mode=CHEQUE&format=xlsx");
    expect(supplierPaymentsFileName(parsed.filters)).toBe("paiements-fournisseurs-2026-02.xlsx");
    const range = q("du=2026-11-10&au=2026-12-02");
    if (!range.ok) throw new Error(range.error);
    expect(supplierPaymentsFileName(range.filters)).toBe("paiements-fournisseurs-2026-11-10-au-2026-12-02.xlsx");
  });
});

const NATIONAL = { id: "sup-1", name: "Fournisseur National Exemple", kind: "NATIONAL" as const };
const INTERNATIONAL = { id: "sup-2", name: "Supplier Abroad Example", kind: "INTERNATIONAL" as const };
const payment = (overrides: Partial<SupplierPaymentInput>): SupplierPaymentInput => ({
  id: "p",
  paidOn: new Date("2026-12-02T00:00:00Z"),
  amount: 1000,
  method: "VIREMENT",
  reference: null,
  currency: null,
  amountForeign: null,
  exchangeRate: null,
  invoice: { id: "inv-1", number: "FX-1", supplier: NATIONAL },
  ...overrides,
});
const INPUT = [
  payment({ id: "p1", amount: 1050 }),
  payment({ id: "p2", amount: 4400, currency: "EUR", amountForeign: 400, exchangeRate: 11, invoice: { id: "inv-2", number: "EX-1", supplier: INTERNATIONAL } }),
  payment({ id: "p3", amount: 0.3, method: "CHEQUE", reference: "CH-9" }),
  payment({ id: "p4", amount: 545.5, currency: "USD", amountForeign: 50, exchangeRate: 10.91, invoice: { id: "inv-3", number: "EX-2", supplier: INTERNATIONAL } }),
];

describe("the rows and the totals", () => {
  it("one row per payment: DH always, the currency and the rate for a payment in a currency", () => {
    const rows = supplierPaymentRows(INPUT);
    expect(rows[1]).toMatchObject({ paidOn: "2026-12-02", supplier: INTERNATIONAL.name, kindLabel: "International", invoiceNumber: "EX-1", methodLabel: "Virement", amountForeign: 400, currency: "EUR", exchangeRate: 11, amount: 4400 });
    expect(rows[0]).toMatchObject({ kindLabel: "National", amountForeign: null, currency: null, exchangeRate: null, reference: "" });
  });

  it("totals per type (DH) and per currency, in centimes", () => {
    const totals = supplierPaymentTotals(supplierPaymentRows(INPUT));
    expect(totals.count).toBe(4);
    expect(totals.total).toBe(5995.8);
    expect(totals.byKind).toEqual([
      { kind: "NATIONAL", label: "National", count: 2, amount: 1050.3 },
      { kind: "INTERNATIONAL", label: "International", count: 2, amount: 4945.5 },
    ]);
    expect(totals.byCurrency).toEqual([
      { currency: "DH", count: 2, amount: 1050.3, amountDh: 1050.3 },
      { currency: "EUR", count: 1, amount: 400, amountDh: 4400 },
      { currency: "USD", count: 1, amount: 50, amountDh: 545.5 },
    ]);
  });

  it("writes the Excel file: the rows, the totals and the note on the invoices paid without a payment", async () => {
    const rows = supplierPaymentRows(INPUT);
    const parsed = q("mois=2026-12");
    if (!parsed.ok) throw new Error(parsed.error);
    const buffer = await buildSupplierPaymentsWorkbook(rows, supplierPaymentTotals(rows), parsed.filters, 3);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("Paiements fournisseurs");
    expect(sheet).toBeDefined();
    expect((sheet!.getRow(1).values as unknown[]).slice(1)).toEqual(["Date", "Fournisseur", "Type", "N° Facture", "Mode", "Référence", "Montant en devise", "Devise", "Taux", "Montant DH"]);
    expect(sheet!.getRow(3).getCell(7).value).toBe(400);
    expect(sheet!.getRow(3).getCell(8).value).toBe("EUR");
    expect(sheet!.getRow(3).getCell(10).value).toBe(4400);
    const texts: string[] = [];
    sheet!.eachRow((row) => texts.push(String(row.getCell(2).value ?? "")));
    expect(texts).toContain("Total — 4 paiements");
    expect(texts).toContain("Total international — 2 paiements");
    expect(texts).toContain("Total en EUR — 1 paiement");
    expect(texts.some((text) => text.startsWith("Note : 3 factures"))).toBe(true);
  });
});
