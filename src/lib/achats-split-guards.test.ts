import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEGACY_CASQUETTES, roleAllowed, type Role } from "./roles";

/**
 * Lot 9, D3 of 07/12 (ROLES-MULTI-CASQUETTES.md §1.1, §7 S3) — « Achats
 * Fournisseurs » (ACHATS) and « Magasinier (Stock) » (MAGASINIER) are two
 * casquettes. Read from every page and route of the module:
 * - ACHATS owns the suppliers, the purchase invoices, the échéances, the
 *   payments and the purchase journal (import / export);
 * - MAGASINIER owns the articles, lots, movements, inventory and the stock
 *   journal;
 * - the shared dashboard, the import screen and the settings admit both,
 *   each showing its own blocks;
 * - every former magasinier holds both (the migration): nothing changes for
 *   them.
 */

const APP = fileURLToPath(new URL("../app", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const MODULE = ["magasin", "api/suppliers", "api/purchase-invoices", "api/purchase-payments", "api/stock"].flatMap((dir) =>
  files(join(APP, dir)).map((path) => ({ rel: relative(APP, path).replaceAll("\\", "/"), source: readFileSync(path, "utf8") }))
);

/** Every guard of a file: its role lists, as written. */
const guardsOf = (source: string): Role[][] =>
  [...source.matchAll(/require(?:Api)?Role\(([^)]*)\)/g)].map((match) => [...match[1].matchAll(/"([A-Z_]+)"/g)].map((role) => role[1] as Role));

/** Whether an account holding `roles` passes every guard of the file (the guards it meets, in order). */
const opens = (rel: string, roles: readonly Role[]): boolean => {
  const file = MODULE.find((candidate) => candidate.rel === rel);
  expect(file, rel).toBeDefined();
  const guards = guardsOf(file!.source).filter((list) => !(list.length === 1 && list[0] === "ADMIN"));
  expect(guards.length, rel).toBeGreaterThan(0);
  return guards.every((list) => roleAllowed(roles, list));
};

const PURCHASES = [
  "magasin/fournisseurs/page.tsx",
  "magasin/factures/page.tsx",
  "magasin/factures/echeances/page.tsx",
  "magasin/paiements/page.tsx",
  "api/suppliers/route.ts",
  "api/suppliers/[id]/route.ts",
  "api/suppliers/import/route.ts",
  "api/purchase-invoices/route.ts",
  "api/purchase-invoices/[id]/route.ts",
  "api/purchase-invoices/[id]/payments/route.ts",
  "api/purchase-invoices/[id]/payments/[paymentId]/route.ts",
  "api/purchase-invoices/[id]/attestation/route.ts",
  "api/purchase-invoices/echeances/route.ts",
  "api/purchase-invoices/export/route.ts",
  "api/purchase-invoices/import/route.ts",
  "api/purchase-payments/route.ts",
];

const STOCK = [
  "magasin/stock/page.tsx",
  "magasin/stock/journal/page.tsx",
  "api/stock/items/route.ts",
  "api/stock/items/[id]/route.ts",
  "api/stock/movements/route.ts",
  "api/stock/journal/route.ts",
  "api/stock/journal/export/route.ts",
  "api/stock/import/route.ts",
  "api/stock/settings/route.ts",
];

const SHARED = ["magasin/layout.tsx", "magasin/page.tsx", "magasin/import/page.tsx", "magasin/reglages/page.tsx"];

describe("D3 — « Achats Fournisseurs » and « Magasinier (Stock) » are separate casquettes", () => {
  it("lists every guarded handler of the module in exactly one of the three groups", () => {
    const guarded = MODULE.filter((file) => guardsOf(file.source).some((list) => !(list.length === 1 && list[0] === "ADMIN"))).map((file) => file.rel);
    expect([...guarded].sort()).toEqual([...PURCHASES, ...STOCK, ...SHARED].sort());
  });

  it("an « Achats Fournisseurs »-only account: the supplier side, never the stock", () => {
    for (const rel of PURCHASES) expect(opens(rel, ["ACHATS"]), rel).toBe(true);
    for (const rel of STOCK) expect(opens(rel, ["ACHATS"]), rel).toBe(false);
    for (const rel of SHARED) expect(opens(rel, ["ACHATS"]), rel).toBe(true);
  });

  it("a « Magasinier (Stock) »-only account: the stock, never the supplier side", () => {
    for (const rel of PURCHASES) expect(opens(rel, ["MAGASINIER"]), rel).toBe(false);
    for (const rel of STOCK) expect(opens(rel, ["MAGASINIER"]), rel).toBe(true);
    for (const rel of SHARED) expect(opens(rel, ["MAGASINIER"]), rel).toBe(true);
  });

  it("every former magasinier (both casquettes, the migration) and the administrator: everything, as before", () => {
    expect(LEGACY_CASQUETTES.MAGASINIER).toEqual(["MAGASINIER", "ACHATS"]);
    for (const rel of [...PURCHASES, ...STOCK, ...SHARED]) {
      expect(opens(rel, LEGACY_CASQUETTES.MAGASINIER), rel).toBe(true);
      expect(opens(rel, ["ADMIN"]), rel).toBe(true);
    }
  });

  it("the comptable (« Comptabilité générale » = Ventes + Achats) reaches the supplier side through ACHATS only", () => {
    for (const rel of PURCHASES) {
      expect(opens(rel, ["COMPTABLE"]), rel).toBe(false);
      expect(opens(rel, ["COMPTABLE", "ACHATS"]), rel).toBe(true);
    }
    for (const rel of STOCK) expect(opens(rel, ["COMPTABLE", "ACHATS"]), rel).toBe(false);
  });

  it("the shared screens show each casquette its own blocks", () => {
    const read = (rel: string) => MODULE.find((file) => file.rel === rel)!.source;
    for (const rel of ["magasin/page.tsx", "magasin/import/page.tsx"]) {
      expect(read(rel), rel).toContain('const showsStock = holdsAny(session.via, ["MAGASINIER", "ADMIN"]);');
      expect(read(rel), rel).toContain('const showsPurchases = holdsAny(session.via, ["ACHATS", "ADMIN"]);');
    }
    // The dashboard reads nothing for a block it does not show.
    const dashboard = read("magasin/page.tsx");
    expect(dashboard).toContain("showsStock ? loadStockOverview(");
    expect(dashboard).toContain("showsPurchases ? purchaseDueBanner(today, scope) : Promise.resolve(null)");
    expect(dashboard).toMatch(/showsPurchases\s*\?\s*prisma\.purchaseInvoice\.findMany/);
    const settings = read("magasin/reglages/page.tsx");
    expect(settings).toContain('showsStock={holdsAny(session.via, ["MAGASINIER", "ADMIN"])}');
    expect(settings).toContain('showsPurchases={holdsAny(session.via, ["ACHATS", "ADMIN"])}');
  });
});
