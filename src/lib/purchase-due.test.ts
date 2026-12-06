import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  addCalendarDays,
  compareDueRows,
  computedDueDay,
  daysBetween,
  dueBadge,
  dueGap,
  dueMonthLabel,
  dueSummary,
  dueWindowFileName,
  dueWindowOptions,
  dueWindowQuery,
  dueWindowTotals,
  inDueWindow,
  monthBounds,
  parseDueMonth,
  resolveDueDay,
  shiftMonth,
  termLabel,
  type DueWindowOptions,
} from "./purchase-due";
import { DUE_WORKBOOK_COLUMNS, buildDueWorkbook, dueSheetName, type DueWorkbookRow } from "./purchase-due-workbook";

/**
 * Lot 7A (RETOUR-LABO-06-12.md §3, points 1 and 3): the due date computed
 * from the supplier's term, its badge, the banner, the window « Échéances
 * du mois », its totals and its export. Invented values only.
 */

describe("computedDueDay — date + délai, in calendar days", () => {
  it("adds the term across month ends and years", () => {
    expect(computedDueDay("2026-01-31", 30)).toBe("2026-03-02");
    expect(computedDueDay("2026-01-31", 28)).toBe("2026-02-28");
    expect(computedDueDay("2026-12-15", 30)).toBe("2027-01-14");
    expect(computedDueDay("2026-11-30", 60)).toBe("2027-01-29");
  });

  it("knows 29 February (leap years only)", () => {
    expect(computedDueDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(computedDueDay("2028-01-30", 30)).toBe("2028-02-29");
    expect(computedDueDay("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("reads 0 as comptant (the same day) and accepts a long term", () => {
    expect(computedDueDay("2026-05-10", 0)).toBe("2026-05-10");
    expect(computedDueDay("2026-01-01", 365)).toBe("2027-01-01");
    expect(computedDueDay("2028-01-01", 365)).toBe("2028-12-31");
  });

  it("never goes back: a negative or broken term is comptant, a fraction is cut", () => {
    expect(computedDueDay("2026-05-10", -5)).toBe("2026-05-10");
    expect(computedDueDay("2026-05-10", Number.NaN)).toBe("2026-05-10");
    expect(computedDueDay("2026-05-10", 2.9)).toBe("2026-05-12");
  });

  it("is computed on the day, whatever the legal time does (spring and Ramadan changes)", () => {
    // The days around the clock changes of a year: the result is always a whole day later.
    for (const day of ["2026-02-15", "2026-03-29", "2026-03-30", "2026-10-25", "2026-09-20"]) {
      expect(daysBetween(day, computedDueDay(day, 1))).toBe(1);
    }
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(termLabel(0)).toBe("comptant");
    expect(termLabel(60)).toBe("60 j");
  });
});

describe("resolveDueDay — the route computes it, an exception is explicit", () => {
  const base = { issueDay: "2026-03-05", supplierTermDays: 60 };

  it("on: without the exception, the route computes it whatever the browser sent", () => {
    expect(resolveDueDay({ ...base, typedDueDay: null, manual: false, auto: true })).toEqual({ ok: true, dueDay: "2026-05-04", manual: false, termDays: 60 });
    expect(resolveDueDay({ ...base, typedDueDay: "2026-12-31", manual: false, auto: true })).toEqual({ ok: true, dueDay: "2026-05-04", manual: false, termDays: 60 });
  });

  it("on: the exception keeps the day typed, and requires one", () => {
    expect(resolveDueDay({ ...base, typedDueDay: "2026-04-30", manual: true, auto: true })).toEqual({ ok: true, dueDay: "2026-04-30", manual: true, termDays: 60 });
    const refused = resolveDueDay({ ...base, typedDueDay: null, manual: true, auto: true });
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.error).toMatch(/Saisissez l'échéance/);
  });

  it("off: the field of before — a day typed is kept, an empty one is the term", () => {
    expect(resolveDueDay({ ...base, typedDueDay: null, manual: false, auto: false })).toEqual({ ok: true, dueDay: "2026-05-04", manual: false, termDays: 60 });
    expect(resolveDueDay({ ...base, typedDueDay: "2026-04-30", manual: false, auto: false })).toEqual({ ok: true, dueDay: "2026-04-30", manual: true, termDays: 60 });
    expect(resolveDueDay({ ...base, typedDueDay: "2026-05-04", manual: false, auto: false })).toEqual({ ok: true, dueDay: "2026-05-04", manual: false, termDays: 60 });
  });

  it("keeps the supplier's term of the recording (comptant included)", () => {
    expect(resolveDueDay({ issueDay: "2026-03-05", supplierTermDays: 0, typedDueDay: null, manual: false, auto: true })).toEqual({ ok: true, dueDay: "2026-03-05", manual: false, termDays: 0 });
  });
});

describe("dueGap — the computed day next to one never rewritten", () => {
  it("shows the gap of an imported or older invoice, and of an exception", () => {
    expect(dueGap({ issueDay: "2026-03-01", dueDay: "2026-03-12", manual: null, termDays: 9 })).toEqual({ computedDay: "2026-03-10", days: 2 });
    expect(dueGap({ issueDay: "2026-03-01", dueDay: "2026-03-05", manual: true, termDays: 9 })).toEqual({ computedDay: "2026-03-10", days: -5 });
  });

  it("shows nothing when they agree, or when the stored day is the computed one", () => {
    expect(dueGap({ issueDay: "2026-03-01", dueDay: "2026-03-10", manual: null, termDays: 9 })).toBeNull();
    expect(dueGap({ issueDay: "2026-03-01", dueDay: "2026-04-30", manual: false, termDays: 9 })).toBeNull();
  });
});

describe("dueBadge — on the laboratory's day", () => {
  const today = "2026-12-06";
  it("late, due today, soon (7 days included), later", () => {
    expect(dueBadge("2026-12-05", today, "A_PAYER")).toEqual({ kind: "RETARD", days: -1, label: "En retard de 1 j" });
    expect(dueBadge("2026-11-06", today, "A_PAYER")).toEqual({ kind: "RETARD", days: -30, label: "En retard de 30 j" });
    expect(dueBadge("2026-12-06", today, "A_PAYER")).toEqual({ kind: "AUJOURDHUI", days: 0, label: "Échue aujourd'hui" });
    expect(dueBadge("2026-12-13", today, "A_PAYER")).toEqual({ kind: "BIENTOT", days: 7, label: "Dans 7 j" });
    expect(dueBadge("2026-12-14", today, "A_PAYER")).toEqual({ kind: "A_VENIR", days: 8, label: "Dans 8 j" });
  });

  it("paid and cancelled have their own badge; a partly paid invoice keeps its due badge", () => {
    expect(dueBadge("2026-11-01", today, "PAYEE")).toEqual({ kind: "PAYEE", days: null, label: "Payée" });
    expect(dueBadge("2026-11-01", today, "ANNULEE")).toEqual({ kind: "ANNULEE", days: null, label: "Annulée" });
    // Partly paid = still A_PAYER: late stays late.
    expect(dueBadge("2026-11-30", today, "A_PAYER").kind).toBe("RETARD");
  });
});

describe("dueSummary — the banner, every invoice still to pay", () => {
  it("counts late, within 7 days (today included) and the total, in centimes", () => {
    const banner = dueSummary(
      [
        { dueDay: "2026-12-01", remaining: 100.1 },
        { dueDay: "2026-12-05", remaining: 0.2 },
        { dueDay: "2026-12-06", remaining: 10 },
        { dueDay: "2026-12-13", remaining: 20.05 },
        { dueDay: "2026-12-14", remaining: 1000 },
      ],
      "2026-12-06"
    );
    expect(banner.late).toEqual({ count: 2, remaining: 100.3 });
    expect(banner.soon).toEqual({ count: 2, remaining: 30.05 });
    expect(banner.total).toEqual({ count: 5, remaining: 1130.35 });
    expect(dueSummary([], "2026-12-06").total).toEqual({ count: 0, remaining: 0 });
  });
});

describe("the month of the window", () => {
  it("reads « AAAA-MM », its bounds, the months around", () => {
    expect(parseDueMonth("2026-12")).toBe("2026-12");
    expect(parseDueMonth("2026-13")).toBeNull();
    expect(parseDueMonth("2026/12")).toBeNull();
    expect(parseDueMonth(null)).toBeNull();
    // Audit 06/12: a year the next month of which leaves the DATETIME range.
    expect(parseDueMonth("9999-12")).toBeNull();
    expect(parseDueMonth("1999-12")).toBeNull();
    expect(parseDueMonth("2100-12")).toBe("2100-12");
    expect(monthBounds("2026-12")).toEqual({ first: "2026-12-01", next: "2027-01-01" });
    expect(monthBounds("2028-02")).toEqual({ first: "2028-02-01", next: "2028-03-01" });
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-06", -18)).toBe("2024-12");
    expect(dueMonthLabel("2026-08")).toBe("août 2026");
    expect(dueWindowFileName("2026-12")).toBe("echeances-2026-12.xlsx");
  });

  it("defaults to the laboratory's month; options from the address", () => {
    expect(dueWindowOptions(new URLSearchParams(""), "2026-12-06")).toEqual({ ok: true, options: { month: "2026-12", includePaid: false, includeOverdue: false } });
    expect(dueWindowOptions(new URLSearchParams("mois=2027-01&payees=1&retards=oui"), "2026-12-06")).toEqual({
      ok: true,
      options: { month: "2027-01", includePaid: true, includeOverdue: true },
    });
    expect(dueWindowOptions(new URLSearchParams("mois=janvier"), "2026-12-06").ok).toBe(false);
    expect(dueWindowQuery({ month: "2027-01", includePaid: true, includeOverdue: false }, { format: "xlsx" })).toBe("mois=2027-01&payees=1&format=xlsx");
  });
});

describe("inDueWindow — which invoices the window lists", () => {
  const month: DueWindowOptions = { month: "2026-12", includePaid: false, includeOverdue: false };
  const at = (dueDay: string, status: "A_PAYER" | "PAYEE" | "ANNULEE" = "A_PAYER", remaining = 100) => ({ dueDay, status, remaining });

  it("the month's bounds: the 1st and the last day in, the days around out", () => {
    expect(inDueWindow(at("2026-12-01"), month)).toBe(true);
    expect(inDueWindow(at("2026-12-31"), month)).toBe(true);
    expect(inDueWindow(at("2026-11-30"), month)).toBe(false);
    expect(inDueWindow(at("2027-01-01"), month)).toBe(false);
  });

  it("not fully paid by default; partly paid stays in; a cancelled invoice never", () => {
    expect(inDueWindow(at("2026-12-10", "PAYEE", 0), month)).toBe(false);
    expect(inDueWindow(at("2026-12-10", "A_PAYER", 40), month)).toBe(true);
    expect(inDueWindow(at("2026-12-10", "ANNULEE", 0), month)).toBe(false);
    expect(inDueWindow(at("2026-12-10", "ANNULEE", 0), { ...month, includePaid: true, includeOverdue: true })).toBe(false);
  });

  it("« payées » adds the paid ones of the month only", () => {
    const paid = { ...month, includePaid: true };
    expect(inDueWindow(at("2026-12-10", "PAYEE", 0), paid)).toBe(true);
    expect(inDueWindow(at("2026-11-10", "PAYEE", 0), { ...paid, includeOverdue: true })).toBe(false);
  });

  it("« retards » adds those still to pay due before the month, never later ones", () => {
    const late = { ...month, includeOverdue: true };
    expect(inDueWindow(at("2026-11-30"), month)).toBe(false);
    expect(inDueWindow(at("2026-11-30"), late)).toBe(true);
    expect(inDueWindow(at("2025-06-01"), late)).toBe(true);
    expect(inDueWindow(at("2027-01-01"), late)).toBe(false);
  });
});

describe("dueWindowTotals and the order", () => {
  it("sums TTC, retenue, net, paid and left to the centime", () => {
    const totals = dueWindowTotals([
      { amount: 1200.1, withholdingAmount: 150.02, net: 1050.08, paid: 0, remaining: 1050.08 },
      { amount: 0.1, withholdingAmount: null, net: 0.1, paid: 0, remaining: 0.1 },
      { amount: 0.2, withholdingAmount: null, net: 0.2, paid: 0.05, remaining: 0.15 },
    ]);
    expect(totals).toEqual({ count: 3, ttc: 1200.4, withholding: 150.02, net: 1050.38, paid: 0.05, remaining: 1050.33 });
    expect(dueWindowTotals([])).toEqual({ count: 0, ttc: 0, withholding: 0, net: 0, paid: 0, remaining: 0 });
  });

  it("orders by due day, then supplier, then number", () => {
    const rows = [
      { dueDay: "2026-12-10", supplier: { name: "Zeta" }, number: "1" },
      { dueDay: "2026-12-02", supplier: { name: "Beta" }, number: "9" },
      { dueDay: "2026-12-10", supplier: { name: "Alpha" }, number: "B" },
      { dueDay: "2026-12-10", supplier: { name: "Alpha" }, number: "A" },
    ].sort(compareDueRows);
    expect(rows.map((row) => `${row.dueDay} ${row.supplier.name} ${row.number}`)).toEqual([
      "2026-12-02 Beta 9",
      "2026-12-10 Alpha A",
      "2026-12-10 Alpha B",
      "2026-12-10 Zeta 1",
    ]);
  });
});

describe("the export of the window", () => {
  const row = (over: Partial<DueWorkbookRow>): DueWorkbookRow => ({
    supplier: { name: "Fournisseur Exemple" },
    number: "FX-001",
    issueDay: "2026-11-02",
    dueDay: "2026-12-02",
    dueBadge: { label: "En retard de 4 j" },
    amount: 1200,
    currency: null,
    amountForeign: null,
    withholdingAmount: 150,
    net: 1050,
    paid: 50,
    remaining: 1000,
    statusLabel: "Partiellement payée",
    ...over,
  });

  it("writes the list's columns, its rows as days and numbers, then the totals", async () => {
    const options = { month: "2026-12", includePaid: false, includeOverdue: true };
    const rows = [row({}), row({ number: "FX-002", currency: "EUR", amountForeign: 99.5, withholdingAmount: null, net: 1200, paid: 0, remaining: 1200, statusLabel: "À payer" })];
    const buffer = await buildDueWorkbook(rows, dueWindowTotals(rows), options);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([dueSheetName("2026-12")]);
    const sheet = workbook.worksheets[0];
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual(DUE_WORKBOOK_COLUMNS.map((column) => column.header));
    const first = sheet.getRow(2);
    expect(first.getCell(1).value).toBe("Fournisseur Exemple");
    expect((first.getCell(3).value as Date).toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect((first.getCell(4).value as Date).toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(first.getCell(4).numFmt).toBe("dd/mm/yyyy");
    expect(first.getCell(5).value).toBe("En retard de 4 j");
    expect(first.getCell(12).value).toBe(1000);
    expect(sheet.getRow(3).getCell(7).value).toBe("EUR");
    expect(sheet.getRow(3).getCell(8).value).toBe(99.5);
    const total = sheet.getRow(4);
    expect(total.getCell(1).value).toBe("Total — 2 factures");
    expect([6, 9, 10, 11, 12].map((column) => total.getCell(column).value)).toEqual([2400, 150, 2250, 50, 2200]);
    expect(total.font?.bold).toBe(true);
    expect(sheet.rowCount).toBe(4);
    expect(sheet.autoFilter).toBeTruthy();
  });
});
