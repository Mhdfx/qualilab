import { describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import type { WithholdingSettings } from "./withholding";

vi.mock("server-only", () => ({}));

const { readImportFile } = await import("./stock-import-file");
const { parsePurchaseJournal, planPurchaseJournal, importedCellsFor } = await import("./purchase-import");
const { LAB_JOURNAL_HEADERS, LAB_JOURNAL_SHEET, appCells, labJournalRows } = await import("./purchase-journal-lab");
const { LAB_JOURNAL_LAYOUT, labJournalWorkbook } = await import("./purchase-journal-lab-workbook");
const { invoicesFromPlan, typedSheetCell } = await import("./purchase-journal-lab-fixtures");

/**
 * Lot 7B, B3 / B5 (RETOUR-LABO-06-12.md §4.4) — the « Journal des achats »
 * workbook, and the round trip on an INVENTED journal built like the
 * laboratory's (its 13 headers, text numbers, edge spaces, formulas with
 * unrounded results and cached zeros, empty cells, dates, a multi-payment
 * text, a template row): read → import analysis → export → read back →
 * every cell identical (type and value).
 */

const labDay = (date: Date) => date.toISOString().slice(0, 10);
const settings: WithholdingSettings = { scope: "AUCUN", base: "TVA", rateWithCertificate: 75, rateWithoutCertificate: 100, certificateValidityMonths: 6 };
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

async function load(workbook: ExcelJS.Workbook): Promise<ExcelJS.Workbook> {
  const back = new ExcelJS.Workbook();
  await back.xlsx.load((await workbook.xlsx.writeBuffer()) as ArrayBuffer);
  return back;
}

/** An invented « Journal Achat »: rows of [A … M]; a value `{ f, r }` is a formula with its cached result. */
type Value = string | number | Date | null | { f: string; r: number | Date };
const INVENTED: Value[][] = [
  ["Verrerie Exemple ", 30, "000123", 1, utc(2026, 1, 5), { f: "E2+B2", r: utc(2026, 2, 4) }, 1234.57, { f: "G2*20%", r: 1234.57 * 0.2 }, { f: "G2+H2", r: 1234.57 + 1234.57 * 0.2 }, null, "Payée ", utc(2026, 1, 20), "Virement "],
  ["Réactifs Démo", null, " FA 77 ", 1, utc(2026, 1, 9), { f: "E3+45", r: utc(2026, 2, 23) }, 500, 100, 600, null, null, null, null],
  ["Fournisseur Europe ", 0, "EU-9", 2, utc(2026, 2, 2), utc(2026, 2, 2), 1085.4, { f: "G4*0%", r: 0 }, { f: "G4+H4", r: 1085.4 }, 100, "Prèlevement ", "02/02/2026 500 + 03/02/2026 585,4", "Prélevement "],
  ["Réactifs Démo", 15, null, 2, utc(2026, 2, 14), null, null, null, 72, null, "Payée ", utc(2026, 2, 16), "CAISSE"],
  // A template row prepared for a month: not an invoice.
  [null, null, null, 11, null, { f: "E6+B6", r: 0 }, null, 0, 0, null, null, null, "Virement "],
];

function inventedJournal(): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Journal  ");
  sheet.addRow([...LAB_JOURNAL_HEADERS]);
  INVENTED.forEach((values, index) => {
    const row = sheet.getRow(index + 2);
    values.forEach((value, column) => {
      const cell = row.getCell(column + 1);
      cell.value = value !== null && typeof value === "object" && "f" in value ? { formula: value.f, result: value.r } : value;
      cell.numFmt = LAB_JOURNAL_LAYOUT[column].numFmt;
    });
  });
  return workbook;
}

describe("labJournalWorkbook — the file's layout", () => {
  it("one sheet « Journal  », 13 headers, the rows and nothing else; formats, colours, widths, filter, pane", async () => {
    const invoice = {
      supplierId: "f1",
      supplier: { name: "Verrerie Exemple", paymentTermDays: 30 },
      number: "00123",
      issueDate: utc(2026, 3, 5),
      dueDate: utc(2026, 4, 4),
      status: "A_PAYER" as const,
      paidAt: null,
      amount: 1200,
      amountHT: 1000,
      vatAmount: 200,
      currency: null,
      amountForeign: null,
      paymentMethod: null,
      paymentReference: null,
      paymentTermDays: 30,
      importedFrom: null,
      importedCells: null,
      importedLine: null,
      createdAt: utc(2026, 3, 5),
      payments: [],
    };
    const back = await load(labJournalWorkbook([appCells(invoice, labDay), appCells({ ...invoice, number: "FA-2" }, labDay)]));
    expect(back.worksheets.map((sheet) => sheet.name)).toEqual([LAB_JOURNAL_SHEET]);
    const sheet = back.worksheets[0];
    expect(sheet.actualRowCount).toBe(3);
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([...LAB_JOURNAL_HEADERS]);
    // A number written as text stays text (« @ »), its zeros kept.
    expect(sheet.getCell("C2").value).toBe("00123");
    expect(sheet.getCell("C2").numFmt).toBe("@");
    expect(sheet.getCell("D2").value).toBe(3);
    expect(sheet.getCell("E2").value).toEqual(utc(2026, 3, 5));
    // exceljs reads the formats back without their escapes (the file holds them as written: checked by
    // .ui-tests/v25-lot7b-compare.py against the laboratory's file).
    const unescaped = (format: string) => format.replace(/\\/g, "");
    expect(unescaped(sheet.getCell("E2").numFmt)).toBe("[$-40C]d-mmm;@");
    expect(unescaped(sheet.getCell("L1").numFmt)).toBe("[$-40C]d-mmm-yy;@");
    expect(unescaped(sheet.getCell("G2").numFmt)).toBe("#,##0.00 _€");
    expect(sheet.getCell("K2").value).toBeNull();
    // Nothing right of M, no totals row.
    expect(sheet.actualColumnCount).toBe(13);
    expect(sheet.getRow(4).actualCellCount).toBe(0);
    // Presentation.
    const fill = (address: string) => ((sheet.getCell(address).fill as ExcelJS.FillPattern).fgColor?.argb ?? "").slice(-6);
    expect(["A1", "B1", "C1", "I1", "M1"].map(fill)).toEqual(["800000", "800000", "000080", "800000", "800000"]);
    expect(["A2", "C2", "L2"].map(fill)).toEqual(["FF8080", "99CCFF", "99CCFF"]);
    expect(sheet.getCell("A1").font).toMatchObject({ name: "Aptos Narrow", size: 10, color: { argb: "FFFFFFFF" } });
    expect(sheet.getCell("B1").font?.size).toBe(8);
    expect(sheet.getCell("B1").alignment).toMatchObject({ wrapText: true, horizontal: "center", vertical: "middle" });
    expect(sheet.getRow(1).height).toBe(50.25);
    expect(sheet.getColumn(1).width).toBe(29.57);
    expect(sheet.getColumn(13).width).toBe(25.71);
    expect(sheet.autoFilter).toBe("A1:M3");
    expect(sheet.views[0]).toMatchObject({ state: "split", ySplit: 1500, activePane: "bottomLeft", zoomScale: 120 });
    expect(sheet.pageSetup.orientation).toBe("landscape");
  });

  it("an empty period: the header and its filter only", async () => {
    const sheet = (await load(labJournalWorkbook([]))).worksheets[0];
    expect(sheet.actualRowCount).toBe(1);
    expect(sheet.autoFilter).toBe("A1:M1");
  });
});

describe("the round trip on an invented journal (§4.4)", () => {
  it("import analysis → export → every cell of every imported row identical, type and value", async () => {
    const source = inventedJournal();
    const buffer = await source.xlsx.writeBuffer();
    const read = await readImportFile(new File([buffer as ArrayBuffer], "journal.xlsx"));
    if ("error" in read) throw new Error(read.error);
    const journal = parsePurchaseJournal(read.rows, {
      today: "2026-12-06",
      eurRate: null,
      defaultVatRate: 20,
      dateCells: read.dateCells,
      zeroCells: read.zeroCells,
    });
    if ("error" in journal) throw new Error(journal.error);
    expect(journal.templateRows).toBe(1);
    const plan = planPurchaseJournal(journal, { today: "2026-12-06", suppliers: new Map(), invoices: new Map(), settings });
    expect(plan.invoices.map((invoice) => invoice.draft.line)).toEqual([2, 3, 4, 5]);

    const rows = labJournalRows(invoicesFromPlan(plan, importedCellsFor), { labDay });
    expect(rows.map((row) => row.line)).toEqual([2, 3, 4, 5]);
    const exported = (await load(labJournalWorkbook(rows.map((row) => row.cells)))).worksheets[0];
    const original = (await load(source)).worksheets[0];
    for (const [index, row] of rows.entries()) {
      for (let column = 1; column <= 13; column += 1) {
        const expected = typedSheetCell(original.getRow(row.line as number).getCell(column));
        expect([row.line, column, typedSheetCell(exported.getRow(index + 2).getCell(column))]).toEqual([row.line, column, expected]);
      }
    }
    // The cases that the import alone could not give back: edge spaces, a text number with its zeros,
    // an unrounded VAT, a cached 0, an empty due date, the file's words.
    expect(exported.getCell("A2").value).toBe("Verrerie Exemple ");
    expect(exported.getCell("C2").value).toBe("000123");
    expect(exported.getCell("H2").value).toBe(1234.57 * 0.2);
    expect(exported.getCell("H4").value).toBe(0);
    expect(exported.getCell("F5").value).toBeNull();
    expect(exported.getCell("C5").value).toBeNull();
    expect([exported.getCell("K4").value, exported.getCell("M4").value]).toEqual(["Prèlevement ", "Prélevement "]);
    expect(exported.getCell("L4").value).toBe("02/02/2026 500 + 03/02/2026 585,4");
    expect(exported.actualRowCount).toBe(5);
  });
});
