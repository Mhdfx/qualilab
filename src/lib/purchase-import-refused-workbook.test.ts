import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parsePurchaseJournal, planPurchaseJournal, type JournalOptions, type PlanContext, type PurchaseJournal } from "./purchase-import";
import {
  NON_IMPORTED_ACTIONS,
  NON_IMPORTED_COLUMNS,
  NON_IMPORTED_SHEET,
  NON_IMPORTED_SUMMARY_SHEET,
  buildNonImportedWorkbook,
  nonImportedCategory,
  nonImportedFileName,
  nonImportedRows,
  nonImportedSummary,
} from "./purchase-import-refused-workbook";
import type { SheetRow } from "./stock-import";

/**
 * Lot 8, C1 (LOT8-AVANCEMENT.md §3) — « Lignes non reprises » of the
 * « Journal Achat » import. An invented journal: suppliers, numbers, days
 * and amounts are made up; it holds one row of each fate — taken, template,
 * repeated identically, in euros without DH, two « à trancher » groups and
 * the three kinds of anomaly (HT + TVA ≠ TTC, no amount, no date).
 */

const HEADER: SheetRow = ["Fournisseurs", "Délai de paiement", "N° Facture", "Mois", "Date", "Echéance", "Montant HT", "TVA 20%", "Montant TTC", "Euro", "Statut", "Date paiement", "Mode de paiement"];

type Row = Partial<Record<"supplier" | "number" | "date" | "status" | "paidOn" | "mode", string | null>> &
  Partial<Record<"term" | "ht" | "vat" | "ttc" | "euro", number | null>>;

const cells = (r: Row): SheetRow => [r.supplier ?? null, r.term ?? null, r.number ?? null, null, r.date ?? null, null, r.ht ?? null, r.vat ?? null, r.ttc ?? null, r.euro ?? null, r.status ?? null, r.paidOn ?? null, r.mode ?? null];

const ok: Row = { supplier: "Verrerie Delta", term: 30, number: "VD-1", date: "2026-02-10", ht: 1000, vat: 200, ttc: 1200, status: "Payée", paidOn: "2026-03-01", mode: "Virement" };

/** File lines (header = line 1). */
const ROWS: Row[] = [
  ok, // 2 — taken
  { ...ok }, // 3 — the same row again: taken once
  { supplier: null, number: null, ht: 0, vat: 0, ttc: 0 }, // 4 — template row
  { supplier: "Optique Europa", term: 60, number: "OE-7", date: "2026-01-15", euro: 480.5, status: "À payer" }, // 5 — euros without DH
  { supplier: "Optique Europa", term: 60, number: "OE-8", date: "2026-01-20", euro: 99, status: "À payer" }, // 6 — euros without DH
  { supplier: "Eau Régie", number: "ER-12", date: "2026-03-05", ht: 300, vat: 60, ttc: 360, status: "Payée", paidOn: "2026-03-10", mode: "Virement" }, // 7 ┐
  { supplier: "Eau Régie", number: "ER-12", date: "2026-03-05", ht: 310, vat: 62, ttc: 372, status: "Payée", paidOn: "2026-03-10", mode: "Virement" }, // 8 ┘ à trancher
  { supplier: "Télécom Sud", number: "TS-3", date: "2026-04-01", ttc: 500, status: "À payer" }, // 9  ┐
  { supplier: "Télécom Sud", number: "TS-3", date: "2026-04-02", ttc: 500, status: "À payer" }, // 10 │ à trancher
  { supplier: "Télécom Sud", number: "TS-3", date: "2026-04-03", ttc: 500, status: "À payer" }, // 11 ┘
  { supplier: "Labo Fournitures", number: "LF-1", date: "2026-02-02", ht: 100, vat: 20, ttc: 150, status: "Payée" }, // 12 — HT + TVA ≠ TTC
  { supplier: "Matériel Pro", number: "MP-9", date: "2026-02-03", status: "Payée" }, // 13 — no amount
  { supplier: "Assureur Nord", number: "AN-4", date: null, ht: 800, vat: 160, ttc: 960, status: "Payée" }, // 14 — no date
];

const OPTIONS: JournalOptions = { today: "2026-12-07", eurRate: null, defaultVatRate: 20, unnumbered: "GENERATE", emptyStatusUnpaid: true };
const CONTEXT: PlanContext = {
  today: "2026-12-07",
  suppliers: new Map(),
  invoices: new Map(),
  settings: { scope: "FOURNISSEURS_SOUMIS", base: "TVA", rateWithCertificate: null, rateWithoutCertificate: null, certificateValidityMonths: 6 },
};

function analyse(eurRate: number | null = null) {
  const journal = parsePurchaseJournal([HEADER, ...ROWS.map(cells)], { ...OPTIONS, eurRate }) as PurchaseJournal;
  if ("error" in journal) throw new Error("unreadable");
  return { journal, plan: planPurchaseJournal(journal, CONTEXT) };
}

describe("refusal messages name the invoice (C1 a)", () => {
  it("adds supplier, number and day to the euro rows and to the anomalies, on screen too", () => {
    const { plan } = analyse();
    const byLine = new Map(plan.refused.map((note) => [note.line, note]));
    expect(byLine.get(5)?.message).toBe("Montant en DH manquant (facture en euros) : 480.5 EUR — Optique Europa, n° OE-7, du 15/01/2026");
    expect(byLine.get(12)?.message).toBe("HT + TVA ≠ TTC — ligne à corriger : HT 100 + TVA 20 ≠ TTC 150 — Labo Fournitures, n° LF-1, du 02/02/2026");
    expect(byLine.get(13)?.message).toBe("Montant manquant ou illisible — Matériel Pro, n° MP-9, du 03/02/2026");
    // No day to give: the supplier and the number still are.
    expect(byLine.get(14)?.message).toBe("Date de facture manquante ou illisible : vide — Assureur Nord, n° AN-4");
    // « À trancher »: the group's lines in the reason, the row's own day in the message.
    expect(byLine.get(9)?.reason).toBe("Même numéro, lignes différentes — à trancher : lignes 9, 10, 11");
    expect(byLine.get(10)?.message).toBe("Même numéro, lignes différentes — à trancher : lignes 9, 10, 11 — Télécom Sud, n° TS-3, du 02/04/2026");
  });

  it("keeps the row's figures as written, even those the import refused", () => {
    const { plan } = analyse();
    const byLine = new Map(plan.refused.map((note) => [note.line, note.row]));
    expect(byLine.get(5)).toEqual({ supplierName: "Optique Europa", number: "OE-7", day: "2026-01-15", ht: null, vat: null, ttc: null, euro: 480.5 });
    expect(byLine.get(12)).toMatchObject({ ht: 100, vat: 20, ttc: 150, euro: null });
    expect(byLine.get(14)).toMatchObject({ day: null, ttc: 960 });
  });
});

describe("nonImportedRows / nonImportedSummary (C1 b)", () => {
  it("one row per line not taken, in the file's order, with category and action", () => {
    const { plan } = analyse();
    const rows = nonImportedRows(plan.refused);
    expect(rows.map((row) => [row.line, row.category])).toEqual([
      [5, "devise"],
      [6, "devise"],
      [7, "doublon"],
      [8, "doublon"],
      [9, "doublon"],
      [10, "doublon"],
      [11, "doublon"],
      [12, "anomalie"],
      [13, "anomalie"],
      [14, "anomalie"],
    ]);
    expect(rows[0]).toMatchObject({ supplier: "Optique Europa", number: "OE-7", day: "2026-01-15", euro: 480.5, action: NON_IMPORTED_ACTIONS["dh-manquant"] });
    expect(rows[2].action).toBe("Choisir la ligne à garder (ou confirmer deux factures distinctes)");
    expect(rows.slice(7).every((row) => row.action.startsWith("Corriger le fichier"))).toBe(true);
  });

  it("counts by category, groups and suppliers; every line of the file ends in one place", () => {
    const { journal, plan } = analyse();
    expect(nonImportedSummary(journal, plan)).toEqual({
      rows: 13,
      templateRows: 1,
      taken: 1,
      toCreate: 1,
      existing: 0,
      repeated: 1,
      notTaken: 10,
      byCategory: { devise: 2, doublon: 5, anomalie: 3 },
      conflictGroups: 2,
      suppliersByCategory: { devise: 1, doublon: 2, anomalie: 3 },
      balanced: true,
    });
  });

  it("with the EUR rate typed, the euro rows are taken and leave the list", () => {
    const { journal, plan } = analyse(10.9);
    const summary = nonImportedSummary(journal, plan);
    expect(summary.byCategory).toEqual({ devise: 0, doublon: 5, anomalie: 3 });
    expect(summary).toMatchObject({ taken: 3, notTaken: 8, balanced: true });
  });

  it("an invoice already in the application is taken, not listed", () => {
    const { journal } = analyse();
    const plan = planPurchaseJournal(journal, {
      ...CONTEXT,
      suppliers: new Map([["verrerie delta", { id: "s-1", name: "Verrerie Delta", archived: false, paymentTermDays: 30, withholdingSubject: false, taxCertificateDate: null, taxCertificateValidUntil: null }]]),
      invoices: new Map([["s-1|vd-1", { issueDay: "2026-02-10", amount: 1200, status: "PAYEE" as const }]]),
    });
    expect(nonImportedSummary(journal, plan)).toMatchObject({ taken: 1, existing: 1, toCreate: 0, notTaken: 10, balanced: true });
  });

  it("puts every refusal kind in a category", () => {
    expect(nonImportedCategory("dh-manquant")).toBe("devise");
    expect(nonImportedCategory("a-trancher")).toBe("doublon");
    for (const kind of ["fournisseur", "date", "montant", "ht-tva-ttc", "sans-numero", "statut", "retenue", "fournisseur-invalide", "invalide"] as const) {
      expect(nonImportedCategory(kind)).toBe("anomalie");
    }
  });
});

describe("buildNonImportedWorkbook (C1 b)", () => {
  async function read(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    return workbook;
  }

  it("writes the list and the summary sheet", async () => {
    const { journal, plan } = analyse();
    const workbook = await read(await buildNonImportedWorkbook({ file: "Journal & achats.xlsx", day: "2026-12-07", eurRate: null, journal, plan }));
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([NON_IMPORTED_SHEET, NON_IMPORTED_SUMMARY_SHEET]);

    const list = workbook.getWorksheet(NON_IMPORTED_SHEET) as ExcelJS.Worksheet;
    expect((list.getRow(1).values as unknown[]).slice(1)).toEqual(NON_IMPORTED_COLUMNS.map((column) => column.header));
    expect(list.rowCount).toBe(11);
    const euro = list.getRow(2);
    expect(euro.getCell(1).value).toBe(5);
    expect(euro.getCell(2).value).toBe("Optique Europa");
    expect(euro.getCell(3).value).toBe("OE-7");
    expect((euro.getCell(4).value as Date).toISOString().slice(0, 10)).toBe("2026-01-15");
    expect(euro.getCell(8).value).toBe(480.5);
    expect(euro.getCell(9).value).toBe("Devise sans montant DH");
    expect(euro.getCell(10).value).toBe("Montant en DH manquant (facture en euros) : 480.5 EUR");
    expect(euro.getCell(11).value).toBe("Donner le taux EUR → DH (ou le montant en DH), puis réimporter");
    expect(list.getRow(4).getCell(9).value).toBe("Doublon à trancher");
    expect(list.getRow(11).getCell(9).value).toBe("Anomalie");
    expect(list.getRow(11).getCell(4).value).toBeNull();
    expect(list.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(list.headerFooter.oddHeader).toContain("Journal && achats.xlsx");

    const summary = workbook.getWorksheet(NON_IMPORTED_SUMMARY_SHEET) as ExcelJS.Worksheet;
    const lines = new Map<string, [unknown, unknown]>();
    summary.eachRow((row, at) => {
      if (at > 1) lines.set(String(row.getCell(1).value).trim(), [row.getCell(2).value, row.getCell(3).value]);
    });
    expect(lines.get("Lignes lues (non vides)")?.[0]).toBe(13);
    expect(lines.get("Lignes de modèle vides (ignorées)")?.[0]).toBe(1);
    expect(lines.get("Lignes reprises")?.[0]).toBe(1);
    expect(lines.get("Lignes répétées à l'identique (reprises une fois)")?.[0]).toBe(1);
    expect(lines.get("Lignes non reprises")?.[0]).toBe(10);
    expect(lines.get("Devise sans montant DH")).toEqual([2, 1]);
    expect(lines.get("Doublon à trancher")).toEqual([5, 2]);
    expect(lines.get("Anomalie")).toEqual([3, 3]);
    expect(lines.get("Groupes à trancher (même fournisseur + numéro)")?.[0]).toBe(2);
    expect(lines.get("Taux EUR → DH de l'analyse")?.[0]).toBe("aucun");
  });

  it("an analysis with nothing refused gives the header and the summary only", async () => {
    const journal = parsePurchaseJournal([HEADER, cells(ok)], OPTIONS) as PurchaseJournal;
    const plan = planPurchaseJournal(journal, CONTEXT);
    const workbook = await read(await buildNonImportedWorkbook({ file: "j.xlsx", day: "2026-12-07", eurRate: 10.5, journal, plan }));
    expect((workbook.getWorksheet(NON_IMPORTED_SHEET) as ExcelJS.Worksheet).rowCount).toBe(1);
  });

  it("names the file after the day", () => {
    expect(nonImportedFileName("2026-12-07")).toBe("lignes-non-reprises-2026-12-07.xlsx");
  });
});
