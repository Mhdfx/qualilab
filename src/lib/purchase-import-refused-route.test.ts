import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 8, C1 (LOT8-AVANCEMENT.md §3) — `POST /api/purchase-invoices/import`
 * with `mode=analyse&format=xlsx`: the « Lignes non reprises » file. The
 * handler runs for real on an invented .csv journal; the session guard, the
 * journal, the settings and the database reads are stubbed. Pinned: the same
 * guard as the import (MAGASINIER, ADMIN), nothing written, a journal entry
 * with counts only, any other mode or format refused.
 */

const stubs = vi.hoisted(() => ({
  audit: vi.fn(),
  write: vi.fn(),
  attach: vi.fn(),
  session: { current: null as unknown },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.audit }));
vi.mock("@/lib/auth", () => ({ requireApiRole: async () => stubs.session.current }));
vi.mock("@/lib/achat-settings", async (importOriginal) => {
  const original = await importOriginal<typeof import("./achat-settings")>();
  return { ...original, loadAchatSettings: async () => original.ACHAT_SETTINGS_DEFAULTS };
});
vi.mock("@/lib/purchase-import-server", async (importOriginal) => {
  const original = await importOriginal<typeof import("./purchase-import-server")>();
  const { planPurchaseJournal } = await import("./purchase-import");
  return {
    ...original,
    // An empty database: nothing known, nothing imported before.
    purchasePlanFromDatabase: async (journal: import("./purchase-import").PurchaseJournal, options: { today: string; settings: import("./withholding").WithholdingSettings }) =>
      planPurchaseJournal(journal, { today: options.today, suppliers: new Map(), invoices: new Map(), settings: options.settings }),
    writePurchasePlan: stubs.write,
    writeCellsAttach: stubs.attach,
  };
});

import { POST } from "../app/api/purchase-invoices/import/route";

const MAGASINIER = { id: "u-mag", username: "magasin", name: "Magasinier", role: "MAGASINIER", mustChangePassword: false };

const CSV = [
  "Fournisseurs;Délai de paiement;N° Facture;Mois;Date;Echéance;Montant HT;TVA 20%;Montant TTC;Euro;Statut;Date paiement;Mode de paiement",
  "Verrerie Delta;30;VD-1;2;10/02/2026;;1000;200;1200;;Payée;01/03/2026;Virement",
  "Optique Europa;60;OE-7;1;15/01/2026;;;;;480,5;À payer;;",
  "Eau Régie;30;ER-12;3;05/03/2026;;300;60;360;;À payer;;",
  "Eau Régie;30;ER-12;3;05/03/2026;;310;62;372;;À payer;;",
  "Matériel Pro;30;MP-9;2;03/02/2026;;;;;;Payée;;",
].join("\n");

function request(fields: Record<string, string>) {
  const form = new FormData();
  form.append("file", new File([CSV], "journal-invente.csv", { type: "text/csv" }));
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return new Request("http://localhost/api/purchase-invoices/import", { method: "POST", body: form });
}

beforeEach(() => {
  vi.clearAllMocks();
  stubs.session.current = MAGASINIER;
});

describe("POST /api/purchase-invoices/import — « Lignes non reprises » (format=xlsx)", () => {
  it("returns the Excel list of the rows not taken, writes nothing, journals counts only", async () => {
    const response = await POST(request({ mode: "analyse", format: "xlsx", eurRate: "" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment; filename="lignes-non-reprises-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    const list = workbook.getWorksheet("Lignes non reprises") as ExcelJS.Worksheet;
    expect(list.rowCount).toBe(5);
    expect([2, 3, 4, 5].map((at) => [list.getRow(at).getCell(1).value, list.getRow(at).getCell(9).value])).toEqual([
      [3, "Devise sans montant DH"],
      [4, "Doublon à trancher"],
      [5, "Doublon à trancher"],
      [6, "Anomalie"],
    ]);

    expect(stubs.write).not.toHaveBeenCalled();
    expect(stubs.attach).not.toHaveBeenCalled();
    expect(stubs.audit).toHaveBeenCalledTimes(1);
    expect(stubs.audit).toHaveBeenCalledWith({
      actorId: "u-mag",
      action: "PURCHASE_IMPORT_REFUSED_EXPORTED",
      entity: "PurchaseInvoice",
      metadata: { rows: 5, templateRows: 0, taken: 1, notTaken: 4, devise: 1, doublon: 2, anomalie: 1 },
    });
  });

  it("refuses format=xlsx outside the analysis, and an unknown format — nothing written, nothing journalled", async () => {
    for (const mode of ["commit", "cellules", "cellules-commit"]) {
      const response = await POST(request({ mode, format: "xlsx" }));
      expect(response.status, mode).toBe(400);
    }
    expect((await POST(request({ mode: "analyse", format: "pdf" }))).status).toBe(400);
    expect(stubs.write).not.toHaveBeenCalled();
    expect(stubs.attach).not.toHaveBeenCalled();
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("keeps the analysis in JSON without format", async () => {
    const response = await POST(request({ mode: "analyse" }));
    expect(response.headers.get("Content-Type")).toContain("application/json");
    const body = await response.json();
    expect(body.refused.map((note: { line: number }) => note.line)).toEqual([3, 4, 5, 6]);
    expect(body.refused[0].message).toBe("Montant en DH manquant (facture en euros) : 480.5 EUR — Optique Europa, n° OE-7, du 15/01/2026");
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("answers the guard's refusal before reading anything", async () => {
    stubs.session.current = NextResponse.json({ error: "Accès refusé." }, { status: 403 });
    expect((await POST(request({ mode: "analyse", format: "xlsx" }))).status).toBe(403);
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("pins the guard: ACHATS and ADMIN, the only one of the route, first in the handler", () => {
    // Lot 9, D3 of 07/12 (flagged): the purchase journal is the « Achats
    // Fournisseurs » casquette's — every former magasinier holds it.
    const source = readFileSync(fileURLToPath(new URL("../app/api/purchase-invoices/import/route.ts", import.meta.url)), "utf8");
    expect(source.match(/requireApiRole\(([^)]*)\)/g)).toEqual(['requireApiRole("ACHATS", "ADMIN")']);
    const handler = source.slice(source.indexOf("export async function POST"));
    expect(handler.indexOf("requireApiRole")).toBeLessThan(handler.indexOf("format"));
  });
});
