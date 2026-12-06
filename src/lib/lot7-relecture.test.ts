import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIsoDay } from "./date-only";
import { attachMismatch, planCellsAttach, type AttachableInvoice, type JournalDraft, type PurchaseJournal } from "./purchase-import";
import { correctionDueInput, dueBadge, dueStateOn, resolveDueDay } from "./purchase-due";
import { certificateAnswerRefusal, type CertificateAnswerFacts } from "./purchase-certificate-answer";
import { labInstantBounds } from "./supplier-payments";
import { labDayOf } from "./lab-time";
import { LAB_COLUMN, labJournalRow, storedCells, type ImportedCells, type LabCell, type LabJournalInvoice } from "./purchase-journal-lab";
import { FOREIGN_PAYMENT_NOTE, needsForeignPaymentNote, purchaseJournalRows, type PurchaseJournalInvoice } from "./purchase-journal";

/**
 * Relecture hostile du lot 7 (06/12) — one regression test per finding
 * applied. Invented suppliers, numbers, days and amounts only.
 */

const day = (iso: string) => parseIsoDay(iso) as Date;
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

// ————— 1. « Rattacher les cellules d'origine » checks the figures —————

describe("attach mode: a row whose figures differ from the invoice is never attached", () => {
  const draft = (over: Partial<JournalDraft> = {}, invoice: Partial<JournalDraft["invoice"]> = {}): JournalDraft =>
    ({
      line: 7,
      supplierName: "Verrerie Exemple",
      supplierKey: "verrerie exemple",
      termDays: null,
      invoice: {
        number: "0042",
        issueDate: day("2026-03-05"),
        amount: 1200,
        amountHT: 1000,
        vatAmount: 200,
        vatRate: 20,
        currency: null,
        amountForeign: null,
        exchangeRate: null,
        ...invoice,
      },
      generatedNumber: false,
      dueDay: "2026-04-04",
      status: "A_PAYER",
      payments: [],
      paidAt: null,
      paymentMethod: null,
      paymentReference: null,
      convertedFromEuro: false,
      importKey: "cle-0042",
      printKey: "empreinte-0042",
      cells: [],
      ...over,
    }) as JournalDraft;
  const stored = (over: Partial<AttachableInvoice & { attached: boolean }> = {}): AttachableInvoice & { attached: boolean } => ({
    id: "fac-1",
    supplierId: "f1",
    number: "0042",
    issueDay: "2026-03-05",
    dueDay: "2026-04-04",
    ht: 100000,
    vat: 20000,
    ttc: 120000,
    euro: null,
    corrected: false,
    attached: false,
    ...over,
  });
  const journal = (drafts: JournalDraft[]) => ({ drafts }) as unknown as PurchaseJournal;

  it("the same figures: nothing differs", () => {
    expect(attachMismatch(draft(), stored())).toEqual([]);
  });

  it("each figure compared: date, due day, HT, TVA, TTC, euros", () => {
    expect(attachMismatch(draft({}, { issueDate: day("2026-03-06") }), stored())).toEqual(["Date"]);
    expect(attachMismatch(draft({ dueDay: "2026-04-05" }), stored())).toEqual(["Échéance"]);
    expect(attachMismatch(draft({}, { amountHT: 1000.01, vatAmount: 200.01, amount: 1200.02 }), stored())).toEqual(["HT", "TVA", "TTC"]);
    expect(attachMismatch(draft({}, { currency: "EUR", amountForeign: 110 }), stored())).toEqual(["Euros"]);
    expect(attachMismatch(draft({}, { currency: "EUR", amountForeign: 110 }), stored({ euro: 11000 }))).toEqual([]);
  });

  it("a file without a due day: the due day is not compared (the import computed it)", () => {
    expect(attachMismatch(draft({ dueDay: null }), stored({ dueDay: "2026-05-04" }))).toEqual([]);
  });

  it("an invoice corrected since is not compared (its snapshot is the row's on purpose)", () => {
    expect(attachMismatch(draft({}, { amount: 9999 }), stored({ corrected: true }))).toEqual([]);
  });

  it("planCellsAttach lists the mismatch and attaches only the matching rows; an attached invoice is not compared", () => {
    const invoices = new Map([
      ["cle-0042", stored()],
      ["cle-0043", stored({ id: "fac-2" })],
      ["cle-0044", stored({ id: "fac-3", attached: true, ttc: 1 })],
    ]);
    const plan = planCellsAttach(
      journal([draft(), draft({ line: 8, importKey: "cle-0043" }, { number: "0043", amount: 1500 }), draft({ line: 9, importKey: "cle-0044" })]),
      invoices
    );
    expect(plan.toAttach.map((row) => row.id)).toEqual(["fac-1"]);
    expect(plan.mismatch).toEqual([{ line: 8, supplierName: "Verrerie Exemple", number: "0043", columns: ["TTC"] }]);
    expect(plan.already).toBe(1);
    expect(plan.notFound).toEqual([]);
  });

  it("the route reports and journals the mismatch; the screen lists it", () => {
    expect(read("src/lib/purchase-import-server.ts")).toMatch(/mismatch: plan\.mismatch/);
    expect(read("src/app/api/purchase-invoices/import/route.ts")).toMatch(/mismatch: attach\.mismatch\.length/);
    expect(read("src/components/magasin/PurchaseJournalImport.tsx")).toMatch(/chiffres différents de la facture enregistrée/);
  });
});

// ————— 3. A correction without `dueDateManual` keeps a due date that was not computed —————

describe("correctionDueInput — the due date of a correction", () => {
  const base = { manual: false, typedDueDay: null, issueDay: "2026-03-05", existingDueDay: "2026-04-20" };

  it("absent, on an imported / older invoice (null) or a hand-typed one (true): the stored day, as the exception", () => {
    expect(correctionDueInput({ ...base, sent: false, existingManual: null })).toEqual({ manual: true, typedDueDay: "2026-04-20" });
    expect(correctionDueInput({ ...base, sent: false, existingManual: true })).toEqual({ manual: true, typedDueDay: "2026-04-20" });
    // A day typed is kept rather than the stored one.
    expect(correctionDueInput({ ...base, typedDueDay: "2026-04-25", sent: false, existingManual: null })).toEqual({ manual: true, typedDueDay: "2026-04-25" });
    const kept = resolveDueDay({ issueDay: "2026-03-05", supplierTermDays: 30, ...correctionDueInput({ ...base, sent: false, existingManual: null }), auto: true });
    expect(kept).toEqual({ ok: true, dueDay: "2026-04-20", manual: true, termDays: 30 });
  });

  it("absent, on a computed invoice (false): computed again", () => {
    expect(correctionDueInput({ ...base, sent: false, existingManual: false })).toEqual({ manual: false, typedDueDay: null });
  });

  it("sent explicitly: as sent (false recomputes, even an imported due date)", () => {
    expect(correctionDueInput({ ...base, sent: true, existingManual: null })).toEqual({ manual: false, typedDueDay: null });
    expect(correctionDueInput({ ...base, sent: true, manual: true, typedDueDay: "2026-05-01", existingManual: null })).toEqual({ manual: true, typedDueDay: "2026-05-01" });
  });

  it("a stored day before the corrected invoice's day is not kept: the route asks for the due date", () => {
    const input = correctionDueInput({ ...base, issueDay: "2026-05-01", sent: false, existingManual: null });
    expect(input).toEqual({ manual: true, typedDueDay: null });
    expect(resolveDueDay({ issueDay: "2026-05-01", supplierTermDays: 30, ...input, auto: true }).ok).toBe(false);
  });

  it("the PUT route goes through it, `dueDateManual` absent / null / empty = not sent", () => {
    const route = read("src/app/api/purchase-invoices/[id]/route.ts");
    expect(route).toMatch(/correctionDueInput\(\{/);
    expect(route).toMatch(/sent: input\.dueDateManual !== undefined && input\.dueDateManual !== null && input\.dueDateManual !== ""/);
    expect(route).toMatch(/existingManual: existing\.dueDateManual/);
  });
});

// ————— 5. « Statut » and the badge on the same lab day —————

describe("dueStateOn — the state on the laboratory's day, as dueBadge", () => {
  it("agrees with dueBadge for every day around the due day", () => {
    for (const today of ["2026-03-01", "2026-03-27", "2026-03-28", "2026-04-04", "2026-04-05", "2026-05-01"]) {
      const state = dueStateOn("2026-04-04", today);
      const badge = dueBadge("2026-04-04", today, "A_PAYER");
      expect(state === "RETARD").toBe(badge.kind === "RETARD");
      expect(state === "BIENTOT").toBe(badge.kind === "BIENTOT" || badge.kind === "AUJOURDHUI");
    }
  });

  it("the detailed journal's « Statut » reads the lab's day of `now` (not the server's midnight)", () => {
    const invoice: PurchaseJournalInvoice = {
      supplier: { name: "Fournisseur A", ice: null, paymentTermDays: 30 },
      number: "F-1",
      label: null,
      issueDate: day("2026-10-05"),
      dueDate: day("2026-11-04"),
      status: "A_PAYER",
      paidAt: null,
      amount: 1200,
      amountHT: 1000,
      vatRate: 20,
      vatAmount: 200,
      currency: null,
      amountForeign: null,
      exchangeRate: null,
      paymentMethod: null,
      paymentReference: null,
      withholdingRate: null,
      withholdingAmount: null,
      certificate: "ABSENTE",
      payments: [],
    };
    const now = new Date("2026-11-04T23:30:00Z");
    expect(purchaseJournalRows([invoice], { now, labDay: () => "2026-11-05" })[0].status).toBe("En retard");
    expect(purchaseJournalRows([invoice], { now, labDay: () => "2026-11-04" })[0].status).toBe("À payer");
  });

  it("the list view no longer reads `dueState` (the server's local midnight)", () => {
    const source = read("src/lib/purchase-invoices-server.ts");
    expect(source).toMatch(/dueStateOn\(dueDay, today\)/);
    expect(source).not.toMatch(/dueState\(invoice\.dueDate/);
  });
});

// ————— 6. The 409 under scope « Aucune retenue » —————

describe("« Renseigner l'attestation » under « Aucune retenue »", () => {
  const facts: CertificateAnswerFacts = {
    status: "A_PAYER",
    answer: null,
    paymentCount: 0,
    supplier: { kind: "NATIONAL", withholdingSubject: true },
    amounts: { ht: 1000, tva: 200, ttc: 1200 },
    withholdingRate: null,
    withholdingAmount: null,
    payments: [],
  };

  it("says the settings withhold nothing — not that the supplier is not « soumis »", () => {
    const refusal = certificateAnswerRefusal(facts, "OUI", "AUCUN");
    expect(refusal?.status).toBe(409);
    expect(refusal?.error).toMatch(/Aucune retenue/);
    expect(refusal?.error).not.toMatch(/pas soumis/);
    expect(certificateAnswerRefusal({ ...facts, supplier: { kind: "NATIONAL", withholdingSubject: false } }, "OUI", "FOURNISSEURS_SOUMIS")?.error).toMatch(/pas soumis/);
  });
});

// ————— 7. « Paiements fournisseurs »: the note's count on lab days —————

describe("labInstantBounds — the lab's days of a legacy `paidAt`", () => {
  it("after the switch to UTC (20/09/2026): UTC midnights", () => {
    expect(labInstantBounds("2026-11-01", "2026-11-30")).toEqual({ gte: new Date("2026-11-01T00:00:00Z"), lt: new Date("2026-12-01T00:00:00Z") });
  });

  it("before it (UTC+1, outside Ramadan): the lab's midnight, an instant at 00:30 on the 1st counted in its month", () => {
    const bounds = labInstantBounds("2026-05-01", "2026-05-31");
    expect(bounds).toEqual({ gte: new Date("2026-04-30T23:00:00Z"), lt: new Date("2026-05-31T23:00:00Z") });
    const paidAt = new Date("2026-04-30T23:30:00Z");
    expect(labDayOf(paidAt)).toBe("2026-05-01");
    expect(paidAt >= bounds.gte && paidAt < bounds.lt).toBe(true);
    // A UTC midnight (the day of a payment) stays in its own lab day.
    expect(day("2026-05-01") >= bounds.gte).toBe(true);
    expect(day("2026-06-01") < bounds.lt).toBe(false);
  });

  it("the server query uses it for `paidAt`", () => {
    expect(read("src/lib/supplier-payments-server.ts")).toMatch(/paidAt: labInstantBounds\(filters\.from, filters\.until\)/);
  });
});

// ————— 8. « Délai de paiement » written again with the supplier / a computed due day —————

describe("labJournalRow — « Délai de paiement » follows a correction", () => {
  const S = (v: string): LabCell => ({ t: "s", v });
  const N = (v: number): LabCell => ({ t: "n", v });
  const D = (v: string): LabCell => ({ t: "d", v });
  const E: LabCell = { t: "e" };
  const CELLS: LabCell[] = [S("Verrerie Exemple "), N(30), S("0042"), N(3), D("2026-03-05"), D("2026-04-04"), N(1000), N(200), N(1200), E, E, E, E];
  const kept: ImportedCells = {
    v: 1,
    cells: storedCells(CELLS),
    imported: {
      supplierId: "f1",
      number: "0042",
      issueDay: "2026-03-05",
      dueDay: "2026-04-04",
      ht: 100000,
      vat: 20000,
      ttc: 120000,
      euro: null,
      status: "A_PAYER",
      payments: [],
      paidDay: null,
    },
  };
  const invoice = (over: Partial<LabJournalInvoice> = {}): LabJournalInvoice => ({
    supplierId: "f1",
    supplier: { name: "Verrerie Exemple", paymentTermDays: 30 },
    number: "0042",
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
    paymentTermDays: null,
    importedFrom: "2026-12-06|journal.xlsx",
    importedCells: JSON.parse(JSON.stringify(kept)),
    importedLine: 7,
    createdAt: day("2026-03-05"),
    payments: [],
    ...over,
  });
  const labDay = (date: Date) => date.toISOString().slice(0, 10);

  it("untouched: the file's term", () => {
    expect(labJournalRow(invoice(), labDay).rewritten).toEqual([]);
  });

  it("the supplier corrected: its term with it", () => {
    const row = labJournalRow(invoice({ supplierId: "f2", supplier: { name: "Autre Fournisseur", paymentTermDays: 60 }, paymentTermDays: 60, dueDate: day("2026-05-04") }), labDay);
    expect(row.rewritten).toEqual([LAB_COLUMN.supplier, LAB_COLUMN.term, LAB_COLUMN.due]);
    expect(row.cells[LAB_COLUMN.term]).toEqual(N(60));
  });

  it("the due day corrected to « date + délai » with another term: the term written again", () => {
    const row = labJournalRow(invoice({ paymentTermDays: 45, dueDate: day("2026-04-19") }), labDay);
    expect(row.rewritten).toEqual([LAB_COLUMN.term, LAB_COLUMN.due]);
    expect(row.cells[LAB_COLUMN.term]).toEqual(N(45));
  });

  it("the due day typed by hand, or the same term: the file's term kept", () => {
    expect(labJournalRow(invoice({ paymentTermDays: 45, dueDate: day("2026-04-25") }), labDay).rewritten).toEqual([LAB_COLUMN.due]);
    expect(labJournalRow(invoice({ paymentTermDays: 30, issueDate: day("2026-03-10"), dueDate: day("2026-04-09") }), labDay).rewritten).toEqual([
      LAB_COLUMN.month,
      LAB_COLUMN.date,
      LAB_COLUMN.due,
    ]);
  });
});

// ————— 10. The note of the detailed journal —————

describe("« Journal détaillé » — the note on invoices paid in their currency", () => {
  const base = {
    supplier: { name: "Supplier Abroad", ice: null, paymentTermDays: 30, kind: "INTERNATIONAL" as const },
    number: "INV-1",
    label: null,
    issueDate: day("2026-10-05"),
    dueDate: day("2026-11-04"),
    status: "A_PAYER" as const,
    paidAt: null,
    amount: 1100,
    amountHT: null,
    vatRate: null,
    vatAmount: null,
    currency: "EUR",
    amountForeign: 100,
    exchangeRate: 11,
    paymentMethod: null,
    paymentReference: null,
    withholdingRate: null,
    withholdingAmount: null,
    certificate: "ABSENTE" as const,
    payments: [] as PurchaseJournalInvoice["payments"],
  };

  it("only with a payment recorded on an invoice paid in its currency", () => {
    expect(needsForeignPaymentNote([base])).toBe(false);
    const paid = { ...base, payments: [{ paidOn: day("2026-10-20"), amount: 560, method: "VIREMENT" as const, reference: null, amountForeign: 50 }] };
    expect(needsForeignPaymentNote([paid])).toBe(true);
    expect(needsForeignPaymentNote([{ ...paid, currency: null, amountForeign: null }])).toBe(false);
    expect(needsForeignPaymentNote([{ ...paid, status: "ANNULEE" }])).toBe(false);
    expect(FOREIGN_PAYMENT_NOTE).toMatch(/Payé \+ Reste/);
  });

  it("the export writes it under the totals", () => {
    expect(read("src/app/api/purchase-invoices/export/route.ts")).toMatch(/if \(needsForeignPaymentNote\(journalInput\)\) journal\.addRow\(\{ supplier: FOREIGN_PAYMENT_NOTE \}\)/);
  });
});
