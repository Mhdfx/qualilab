import { describe, expect, it } from "vitest";
import {
  GENERATED_NUMBER,
  LAB_COLUMN,
  LAB_JOURNAL_HEADERS,
  LAB_JOURNAL_SHEET,
  appCells,
  importedCellsOf,
  labJournalRow,
  labJournalRows,
  labPaymentMode,
  rowCells,
  storedCells,
  type ImportedCells,
  type LabCell,
  type LabJournalInvoice,
} from "./purchase-journal-lab";
import { attachedCellsFor, planCellsAttach, type AttachableInvoice, type JournalDraft, type PurchaseJournal } from "./purchase-import";
import { purchaseJournalFileName, purchaseJournalFormat, purchaseJournalHref } from "./purchase-journal";

/**
 * Lot 7B, point 2 of 06/12 (RETOUR-LABO-06-12.md §4) — the « Journal des
 * achats » in the laboratory's layout. Invented suppliers, numbers, days and
 * amounts only.
 */

const labDay = (date: Date) => date.toISOString().slice(0, 10);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

const S = (v: string): LabCell => ({ t: "s", v });
const N = (v: number): LabCell => ({ t: "n", v });
const D = (v: string): LabCell => ({ t: "d", v });
const E: LabCell = { t: "e" };

function invoice(over: Partial<LabJournalInvoice> = {}): LabJournalInvoice {
  return {
    supplierId: "f1",
    supplier: { name: "Verrerie Exemple", paymentTermDays: 60 },
    number: "FA-0042",
    issueDate: day("2026-03-05"),
    dueDate: day("2026-04-04"),
    status: "A_PAYER",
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
    createdAt: new Date("2026-03-05T09:00:00Z"),
    payments: [],
    ...over,
  };
}

/** The cells of an invented row of the file, and what the import wrote from them. */
const FILE_CELLS: LabCell[] = [
  S("Verrerie Exemple "),
  E,
  S("0042"),
  N(3),
  D("2026-03-05"),
  D("2026-04-04"),
  N(1234.57),
  N(246.91400000000002),
  N(1481.484),
  E,
  S("Payée "),
  D("2026-03-20"),
  S("TRF 000111 "),
];

function imported(over: Partial<ImportedCells["imported"]> = {}, cells = FILE_CELLS): ImportedCells {
  return {
    v: 1,
    cells: storedCells(cells),
    imported: {
      supplierId: "f1",
      number: "0042",
      issueDay: "2026-03-05",
      dueDay: "2026-04-04",
      ht: 123457,
      vat: 24691,
      ttc: 148148,
      euro: null,
      status: "PAYEE",
      payments: [["2026-03-20", 148148]],
      paidDay: "2026-03-20",
      ...over,
    },
  };
}

/** The invoice the import wrote from FILE_CELLS, its cells kept (through JSON, as stored). */
const fromFile = (over: Partial<LabJournalInvoice> = {}): LabJournalInvoice =>
  invoice({
    number: "0042",
    amount: 1481.48,
    amountHT: 1234.57,
    vatAmount: 246.91,
    status: "PAYEE",
    paidAt: day("2026-03-20"),
    paymentMethod: "VIREMENT",
    paymentReference: "TRF 000111",
    paymentTermDays: null,
    importedFrom: "2026-12-06|journal.xlsx",
    importedCells: JSON.parse(JSON.stringify(imported())),
    importedLine: 7,
    payments: [{ paidOn: day("2026-03-20"), amount: 1481.48, method: "VIREMENT", reference: "TRF 000111" }],
    ...over,
  });

describe("the file's layout (§2.1, §2.2)", () => {
  it("13 headers exactly, trailing spaces and « Echéance » without accent included, one sheet « Journal  »", () => {
    expect(LAB_JOURNAL_HEADERS).toEqual([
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
    ]);
    expect(LAB_JOURNAL_SHEET).toBe("Journal  ");
    expect(Object.values(LAB_COLUMN)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

describe("rowCells — the row's cells as read", () => {
  it("keeps text whole, numbers unrounded, dates as dates, empty as empty; maps the file's columns", () => {
    // A file whose columns come in another order: the 13 are mapped back to the file's order.
    const row = ["  Fournisseur B ", 15, "2026-03-05", "2026-03-05", 0.1 + 0.2, "", null];
    const columns = [0, 1, 2, -1, 3, -1, 4, 6, 5, -1, -1, -1, -1];
    const cells = rowCells(row, 4, columns, { dateCells: new Set(["4,3"]), zeroCells: new Set(["4,6"]) });
    expect(cells).toEqual([S("  Fournisseur B "), N(15), S("2026-03-05"), E, D("2026-03-05"), E, N(0.30000000000000004), N(0), E, E, E, E, E]);
  });
});

describe("importedCells — stored as JSON", () => {
  it("stores a number as its exact text (17 digits survive), and reads it back", () => {
    const stored = imported();
    expect(stored.cells[7]).toEqual({ t: "n", v: "246.91400000000002" });
    const back = importedCellsOf(JSON.parse(JSON.stringify(stored)));
    expect(back?.cells).toEqual(FILE_CELLS);
    expect(back?.imported.ttc).toBe(148148);
  });

  it("refuses anything else (the conventions apply then)", () => {
    expect(importedCellsOf(null)).toBeNull();
    expect(importedCellsOf({ v: 2, cells: [], imported: {} })).toBeNull();
    const good = JSON.parse(JSON.stringify(imported()));
    expect(importedCellsOf({ ...good, cells: good.cells.slice(1) })).toBeNull();
    expect(importedCellsOf({ ...good, cells: [{ t: "n", v: 12 }, ...good.cells.slice(1)] })).toBeNull();
    expect(importedCellsOf({ ...good, cells: [{ t: "d", v: "05/03/2026" }, ...good.cells.slice(1)] })).toBeNull();
    expect(importedCellsOf({ ...good, imported: { ...good.imported, ttc: 12.5 } })).toBeNull();
  });
});

describe("labPaymentMode — the file's words (§4.2, F-4)", () => {
  it("writes the file's spelling", () => {
    expect(labPaymentMode("VIREMENT", null)).toBe("Virement ");
    expect(labPaymentMode("VIREMENT", "TRF 123")).toBe("Virement ");
    expect(labPaymentMode("VIREMENT", "Prélèvement")).toBe("Prélevement ");
    expect(labPaymentMode("ESPECES", null)).toBe("ESPECE");
    expect(labPaymentMode("CHEQUE", "n° 12")).toBe("chèque");
    expect(labPaymentMode("CARTE", null)).toBe("Carte");
    expect(labPaymentMode("EFFET", null)).toBe("Effet");
    expect(labPaymentMode("AUTRE", "Versement compte")).toBe("Versement compte");
    expect(labPaymentMode("AUTRE", null)).toBe("Autre");
    expect(labPaymentMode(null, null)).toBe("");
  });
});

describe("appCells — an invoice of the application in the file's conventions", () => {
  it("an invoice to pay: term used, month number, dates, amounts; Statut / paiement / mode empty", () => {
    expect(appCells(invoice(), labDay)).toEqual([
      S("Verrerie Exemple"),
      N(30),
      S("FA-0042"),
      N(3),
      D("2026-03-05"),
      D("2026-04-04"),
      N(1000),
      N(200),
      N(1200),
      E,
      E,
      E,
      E,
    ]);
  });

  it("before lot 7 (no term kept): the supplier's; TTC only: HT and TVA empty; euros in « Euro », another currency not", () => {
    const cells = appCells(invoice({ paymentTermDays: null, amountHT: null, vatAmount: null, currency: "EUR", amountForeign: 110 }), labDay);
    expect(cells[LAB_COLUMN.term]).toEqual(N(60));
    expect([cells[LAB_COLUMN.ht], cells[LAB_COLUMN.vat], cells[LAB_COLUMN.ttc]]).toEqual([E, E, N(1200)]);
    expect(cells[LAB_COLUMN.euro]).toEqual(N(110));
    expect(appCells(invoice({ currency: "USD", amountForeign: 110 }), labDay)[LAB_COLUMN.euro]).toEqual(E);
  });

  it("a number « SN-… » given by the import is no number of the file: empty", () => {
    expect(GENERATED_NUMBER.test("SN-2026-03-05-2")).toBe(true);
    expect(appCells(invoice({ number: "SN-2026-03-05-1", importedFrom: "2026-11-26|journal.xlsx" }), labDay)[LAB_COLUMN.number]).toEqual(E);
    // Typed on the screen, the same characters are the supplier's number.
    expect(appCells(invoice({ number: "SN-2026-03-05-1" }), labDay)[LAB_COLUMN.number]).toEqual(S("SN-2026-03-05-1"));
  });

  it("paid: « Payée », the payment's day, the mode in the file's words", () => {
    const one = appCells(
      invoice({ status: "PAYEE", payments: [{ paidOn: day("2026-03-20"), amount: 1200, method: "ESPECES", reference: null }] }),
      labDay
    );
    expect(one.slice(10)).toEqual([S("Payée "), D("2026-03-20"), S("ESPECE")]);
  });

  it("several payments: « jj/mm/aaaa montant + … » (the form the import reads back), the last one's mode; partly paid: Statut empty (F-5)", () => {
    const cells = appCells(
      invoice({
        payments: [
          { paidOn: day("2026-03-25"), amount: 450.5, method: "VIREMENT", reference: null },
          { paidOn: day("2026-03-10"), amount: 300, method: "CHEQUE", reference: null },
        ],
      }),
      labDay
    );
    expect(cells.slice(10)).toEqual([E, S("10/03/2026 300 + 25/03/2026 450,50"), S("Virement ")]);
  });

  it("paid before lot 3D (no payment row): the day it was marked paid, its method", () => {
    const cells = appCells(invoice({ status: "PAYEE", paidAt: new Date("2026-03-21T15:30:00Z"), paymentMethod: "CHEQUE" }), labDay);
    expect(cells.slice(10)).toEqual([S("Payée "), D("2026-03-21"), S("chèque")]);
  });
});

describe("labJournalRow — the file's cells, and only what the application changed since", () => {
  it("an imported invoice untouched: its 13 cells as read", () => {
    expect(labJournalRow(fromFile(), labDay)).toEqual({ cells: FILE_CELLS, origin: "fichier", rewritten: [], line: 7 });
  });

  it("the supplier renamed since (same supplier): nothing rewritten", () => {
    expect(labJournalRow(fromFile({ supplier: { name: "Verrerie Exemple SARL", paymentTermDays: 60 } }), labDay).rewritten).toEqual([]);
  });

  it("a payment recorded in the application since: Statut / Date paiement / Mode written again (D8)", () => {
    const unpaid = imported({ status: "A_PAYER", payments: [], paidDay: null }, [...FILE_CELLS.slice(0, 10), E, E, E]);
    const row = labJournalRow(
      fromFile({
        importedCells: JSON.parse(JSON.stringify(unpaid)),
        payments: [{ paidOn: day("2026-11-30"), amount: 1481.48, method: "VIREMENT", reference: "Prélèvement" }],
      }),
      labDay
    );
    expect(row.rewritten).toEqual([LAB_COLUMN.status, LAB_COLUMN.paidOn, LAB_COLUMN.mode]);
    expect(row.cells.slice(10)).toEqual([S("Payée "), D("2026-11-30"), S("Prélevement ")]);
    // The other ten are the file's.
    expect(row.cells.slice(0, 10)).toEqual(FILE_CELLS.slice(0, 10));
  });

  it("a payment removed since: the three columns written again (nothing paid: empty)", () => {
    const row = labJournalRow(fromFile({ status: "A_PAYER", paidAt: null, payments: [] }), labDay);
    expect(row.rewritten).toEqual([10, 11, 12]);
    expect(row.cells.slice(10)).toEqual([E, E, E]);
  });

  it("a correction: only the corrected columns, from the application", () => {
    const row = labJournalRow(fromFile({ number: "0042-B", issueDate: day("2026-04-02"), dueDate: day("2026-05-02"), amount: 1481.49 }), labDay);
    expect(row.rewritten).toEqual([LAB_COLUMN.number, LAB_COLUMN.month, LAB_COLUMN.date, LAB_COLUMN.due, LAB_COLUMN.ttc]);
    expect(row.cells[LAB_COLUMN.number]).toEqual(S("0042-B"));
    expect(row.cells[LAB_COLUMN.month]).toEqual(N(4));
    expect(row.cells[LAB_COLUMN.ttc]).toEqual(N(1481.49));
    expect(row.cells[LAB_COLUMN.ht]).toEqual(N(1234.57));
    expect(row.cells[LAB_COLUMN.vat]).toEqual(N(246.91400000000002));
    expect(labJournalRow(fromFile({ supplierId: "f2", supplier: { name: "Autre Fournisseur", paymentTermDays: 30 } }), labDay).cells[0]).toEqual(
      S("Autre Fournisseur")
    );
  });

  it("cells not of the stored shape: the conventions", () => {
    const row = labJournalRow(fromFile({ importedCells: { v: 1, cells: [] } }), labDay);
    expect(row.origin).toBe("application");
    expect(row.cells[LAB_COLUMN.supplier]).toEqual(S("Verrerie Exemple"));
  });
});

describe("labJournalRows — the journal's rows", () => {
  it("leaves out cancelled entries; orders by « Mois » (the file's), the file's rows by line, then date, then recording", () => {
    const file = (line: number, month: number, issue: string) =>
      fromFile({
        importedLine: line,
        issueDate: day(issue),
        importedCells: JSON.parse(
          JSON.stringify(imported({ issueDay: issue }, [S(`Ligne ${line}`), ...FILE_CELLS.slice(1, 3), N(month), ...FILE_CELLS.slice(4)]))
        ),
      });
    const rows = labJournalRows(
      [
        invoice({ number: "APP-2", issueDate: day("2026-03-02"), createdAt: new Date("2026-03-02T10:00:00Z") }),
        file(9, 3, "2026-03-01"),
        invoice({ number: "APP-1", issueDate: day("2026-03-02"), createdAt: new Date("2026-03-02T09:00:00Z") }),
        file(4, 3, "2026-03-28"),
        // « Mois » 2 in the file for a day of March: in February's rows, as in the file.
        file(2, 2, "2026-03-03"),
        invoice({ number: "ANN", status: "ANNULEE" }),
        invoice({ number: "FEV", issueDate: day("2026-02-15") }),
      ],
      { labDay }
    );
    expect(rows.map((row) => (row.origin === "fichier" ? (row.cells[0] as { v: string }).v : (row.cells[2] as { v: string }).v))).toEqual([
      "Ligne 2",
      "FEV",
      "Ligne 4",
      "Ligne 9",
      "APP-1",
      "APP-2",
    ]);
  });
});

describe("the two exports (§4.1)", () => {
  it("?format=: journal (the default while PURCHASE_JOURNAL_LAB_LAYOUT is on) or detaille; anything else refused", () => {
    expect(purchaseJournalFormat(null)).toBe("journal");
    expect(purchaseJournalFormat("")).toBe("journal");
    expect(purchaseJournalFormat(null, false)).toBe("detaille");
    expect(purchaseJournalFormat("detaille")).toBe("detaille");
    expect(purchaseJournalFormat("journal", false)).toBe("journal");
    expect(purchaseJournalFormat("xlsx")).toBeNull();
  });

  it("file names and addresses", () => {
    const period = { from: null, until: null, slug: "2026-10" };
    expect(purchaseJournalFileName(period, "2026-12-06", "journal")).toBe("journal-des-achats-2026-10.xlsx");
    expect(purchaseJournalFileName(period, "2026-12-06", "detaille")).toBe("journal-des-achats-detaille-2026-10.xlsx");
    expect(purchaseJournalHref({ mois: "2026-10", format: "journal" })).toBe("/api/purchase-invoices/export?mois=2026-10&format=journal");
    expect(purchaseJournalHref({ annee: "2026", format: "detaille" })).toBe("/api/purchase-invoices/export?annee=2026&format=detaille");
    expect(purchaseJournalHref({ format: "detaille" })).toBe("/api/purchase-invoices/export?format=detaille");
  });
});

describe("« Rattacher les cellules d'origine » (§4.3, B2)", () => {
  const draft = (over: Partial<JournalDraft> = {}): JournalDraft =>
    ({
      line: 7,
      supplierName: "Verrerie Exemple",
      supplierKey: "verrerie exemple",
      termDays: null,
      invoice: {
        number: "0042",
        issueDate: day("2026-03-05"),
        amount: 1481.48,
        amountHT: 1234.57,
        vatAmount: 246.91,
        vatRate: 20,
        currency: null,
        amountForeign: null,
        exchangeRate: null,
      },
      generatedNumber: false,
      dueDay: "2026-04-04",
      status: "PAYEE",
      payments: [{ day: "2026-03-20", amount: 1481.48 }],
      paidAt: "2026-03-20",
      paymentMethod: "VIREMENT",
      paymentReference: "TRF 000111",
      convertedFromEuro: false,
      importKey: "cle-0042",
      printKey: "empreinte-0042",
      cells: FILE_CELLS,
      ...over,
    }) as JournalDraft;
  const attachable = (over: Partial<AttachableInvoice & { attached: boolean }> = {}): AttachableInvoice & { attached: boolean } => ({
    id: "fac-1",
    supplierId: "f1",
    number: "0042",
    issueDay: "2026-03-05",
    dueDay: "2026-04-04",
    ht: 123457,
    vat: 24691,
    ttc: 148148,
    euro: null,
    corrected: false,
    attached: false,
    ...over,
  });
  const journal = (drafts: JournalDraft[]) => ({ drafts }) as unknown as PurchaseJournal;

  it("attaches the row's cells and what the import wrote (the invoice's figures, the row's payments)", () => {
    const cells = attachedCellsFor(draft(), attachable());
    expect(cells).toEqual(imported());
  });

  it("an invoice corrected since: the row's figures, so the correction shows", () => {
    const cells = attachedCellsFor(draft(), attachable({ corrected: true, number: "0042-B", ttc: 148149 }));
    expect(cells.imported.number).toBe("0042");
    expect(cells.imported.ttc).toBe(148148);
  });

  it("to attach / already attached / not found; one invoice is attached once", () => {
    const invoices = new Map([
      ["cle-0042", attachable()],
      ["cle-0043", attachable({ id: "fac-2", attached: true })],
    ]);
    const plan = planCellsAttach(
      journal([draft(), draft({ line: 8, importKey: "cle-0043" }), draft({ line: 9, importKey: "cle-inconnue" }), draft({ line: 10 })]),
      invoices
    );
    expect(plan.toAttach.map((row) => [row.id, row.line])).toEqual([["fac-1", 7]]);
    expect(plan.already).toBe(1);
    expect(plan.notFound.map((row) => row.line)).toEqual([9, 10]);
  });
});
