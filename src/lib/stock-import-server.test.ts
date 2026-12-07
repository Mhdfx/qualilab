import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StockWorkbook, WorkbookArticle } from "./stock-workbook-import";

/**
 * Lot 8 review recheck (A3) — `planFromDatabase` marks an article whose
 * entry was corrected (« Corriger ») as followed by hand, so that a
 * re-import of the workbook never levels it back to the sheet's « Stock ».
 * Two signals, either enough: the journal line STOCK_MOVEMENT_CORRECTED
 * (written AFTER the correction's transaction, best effort — `logAudit`
 * swallows its failure) and the trace « Corrigée le … » the correction
 * writes in the entry's note inside its transaction.
 */

const stubs = vi.hoisted(() => ({
  audit: [] as { entityId: string | null }[],
  traced: [] as { itemId: string }[],
  imported: [] as Record<string, unknown>[],
  calls: [] as { model: string; args: Record<string, unknown> }[],
}));

vi.mock("server-only", () => ({}));
vi.mock("./prisma", () => ({
  prisma: {
    stockItem: { findMany: vi.fn(async () => [{ id: "g", name: "Gants", quantity: 29, archived: false }]) },
    stockMovement: {
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        stubs.calls.push({ model: "stockMovement", args });
        if ("importKey" in args.where) return stubs.imported;
        return stubs.traced;
      }),
    },
    auditLog: {
      findMany: vi.fn(async (args: Record<string, unknown>) => {
        stubs.calls.push({ model: "auditLog", args });
        return stubs.audit;
      }),
    },
  },
}));

const { planFromDatabase } = await import("./stock-import-server");
const { CORRECTION_TRACE_PREFIX } = await import("./achat-validation");

const TODAY = "2026-11-25";

function workbook(): StockWorkbook {
  const article: WorkbookArticle = {
    key: "gants",
    name: "Gants",
    sheet: "Gants",
    variant: null,
    unit: "boîte",
    packSize: null,
    location: null,
    line: 1,
    movements: [
      {
        sheet: "Gants",
        line: 3,
        type: "ENTREE",
        opening: false,
        day: "2026-05-11",
        orderReference: "69/26",
        lot: null,
        expiryDay: null,
        quantity: 3,
        unitPriceHT: 42,
        check: "ok",
        importKey: "k-entree",
      },
    ],
    lastStock: 2,
    lastStockLine: 3,
    levelUnreliable: false,
  };
  return { sheets: 1, tables: 1, dataRows: 1, articles: [article], refused: [], warnings: [], ignored: [], ignoredCount: 0, emptySheets: [] };
}

beforeEach(() => {
  stubs.audit = [];
  stubs.traced = [];
  // The entry is already imported, as written: only the level is at stake.
  stubs.imported = [{ importKey: "k-entree", type: "ENTREE", quantity: 3, lot: null, expiryDate: null, unitPriceHT: 42 }];
  stubs.calls = [];
});

describe("planFromDatabase — a corrected article is left alone by a re-import", () => {
  it("without any correction, the sheet's « Stock » levels the article (the control case)", async () => {
    const plan = await planFromDatabase(workbook(), TODAY);
    expect(plan.articles[0]).toMatchObject({ status: "reprise", adjustment: { from: 29, to: 2 } });
  });

  it("the journal's STOCK_MOVEMENT_CORRECTED alone is enough", async () => {
    stubs.audit = [{ entityId: "g" }];
    const plan = await planFromDatabase(workbook(), TODAY);
    expect(plan.articles[0]).toMatchObject({ status: "suivi-a-la-main", adjustment: null, levelAfter: 29 });
  });

  it("the note's trace alone is enough — the journal line was lost (logAudit failed after the transaction)", async () => {
    stubs.traced = [{ itemId: "g" }];
    const plan = await planFromDatabase(workbook(), TODAY);
    expect(plan.articles[0]).toMatchObject({ status: "suivi-a-la-main", adjustment: null, levelAfter: 29 });
    const query = stubs.calls.find((call) => call.model === "stockMovement" && "note" in (call.args.where as object));
    expect(query?.args.where).toEqual({ itemId: { in: ["g"] }, type: "ENTREE", note: { contains: CORRECTION_TRACE_PREFIX } });
  });
});
