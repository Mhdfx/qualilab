import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import type { WithholdingSettings } from "./withholding";

vi.mock("server-only", () => ({}));

const { readImportFile } = await import("./stock-import-file");
const { parsePurchaseJournal, planPurchaseJournal, importedCellsFor } = await import("./purchase-import");
const { labJournalRows, LAB_JOURNAL_HEADERS, LAB_JOURNAL_SHEET } = await import("./purchase-journal-lab");
const { labJournalWorkbook } = await import("./purchase-journal-lab-workbook");
const { invoicesFromPlan, typedSheetCell } = await import("./purchase-journal-lab-fixtures");

/**
 * Lot 7B, B5 (RETOUR-LABO-06-12.md §4.4) — the round trip on the
 * laboratory's REAL « Journal Achat 2026 » (its .xlsx copy), read from the
 * git-ignored `backups/` folder: skipped when the file is absent — so never
 * in a public CI. Read → lot 6B analysis → invoices in memory with their
 * cells → « Journal des achats » export → read back → every imported row
 * compared, cell by cell (type AND value), with the same row of the file.
 * Only counts are printed — no value of the file.
 */
const FILE = join(process.cwd(), "backups", "fichiers-labo-25-11", "Journal Achat 2026.xlsx");
const present = existsSync(FILE);

const settings: WithholdingSettings = { scope: "AUCUN", base: "TVA", rateWithCertificate: 75, rateWithoutCertificate: 100, certificateValidityMonths: 6 };

describe.skipIf(!present)("lot 7B — the real « Journal Achat 2026 », exported back", () => {
  it("gives every imported row back with its 13 cells, 0 difference", { timeout: 60_000 }, async () => {
    const bytes = readFileSync(FILE);
    const read = await readImportFile(new File([bytes], "Journal Achat 2026.xlsx"));
    if ("error" in read) throw new Error(read.error);
    const journal = parsePurchaseJournal(read.rows, {
      today: "2026-12-06",
      eurRate: null,
      defaultVatRate: 20,
      dateCells: read.dateCells,
      zeroCells: read.zeroCells,
    });
    if ("error" in journal) throw new Error(journal.error);
    const plan = planPurchaseJournal(journal, { today: "2026-12-06", suppliers: new Map(), invoices: new Map(), settings });
    expect(plan.invoices.length).toBeGreaterThan(400);

    const invoices = invoicesFromPlan(plan, importedCellsFor);
    const rows = labJournalRows(invoices, { labDay: (date) => date.toISOString().slice(0, 10) });
    expect(rows.every((row) => row.origin === "fichier" && row.rewritten.length === 0)).toBe(true);

    const buffer = await labJournalWorkbook(rows.map((row) => row.cells)).xlsx.writeBuffer();
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.load(buffer as ArrayBuffer);
    expect(exported.worksheets.map((sheet) => sheet.name)).toEqual([LAB_JOURNAL_SHEET]);
    const sheet = exported.worksheets[0];
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual([...LAB_JOURNAL_HEADERS]);
    expect(sheet.actualRowCount).toBe(plan.invoices.length + 1);

    // The file, read by exceljs too: each exported row against the file's row it came from.
    const original = new ExcelJS.Workbook();
    await original.xlsx.load(bytes as unknown as ArrayBuffer);
    const source = original.worksheets[0];
    const lines = rows.map((row) => row.line as number);
    // The file's order: by « Mois », then by line.
    const monthOf = (line: number) => Number(source.getRow(line).getCell(4).value);
    const sorted = [...lines].sort((a, b) => monthOf(a) - monthOf(b) || a - b);
    expect(lines).toEqual(sorted);

    const differences = new Map<string, number>();
    const types = new Map<string, number>();
    let compared = 0;
    rows.forEach((row, index) => {
      const exportedRow = sheet.getRow(index + 2);
      const sourceRow = source.getRow(row.line as number);
      for (let column = 1; column <= 13; column += 1) {
        compared += 1;
        const a = typedSheetCell(sourceRow.getCell(column));
        const b = typedSheetCell(exportedRow.getCell(column));
        types.set(b.t, (types.get(b.t) ?? 0) + 1);
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          const key = `${LAB_JOURNAL_HEADERS[column - 1].trim()}:${a.t}->${b.t}`;
          differences.set(key, (differences.get(key) ?? 0) + 1);
        }
      }
    });
    // Counts only (dépôt public): which column, which types.
    if (differences.size > 0) console.log("differences", Object.fromEntries(differences));
    expect(compared).toBe(rows.length * 13);
    // Text, numbers, dates and empty cells were all compared.
    for (const type of ["s", "n", "d", "e"]) expect(types.get(type) ?? 0).toBeGreaterThan(0);
    expect(Object.fromEntries(differences)).toEqual({});
  });
});
