// Review of the audit fixes (06/12): out-of-range years refused with a 400
// message instead of reaching the database (year 10000 → 500).
import { describe, expect, it } from "vitest";
import { supplierPaymentFilters } from "./supplier-payments";
import { purchasePeriod } from "./purchase-journal";
import { readFileSync } from "node:fs";

const q = (s: string) => new URLSearchParams(s);

describe("payments period: years 2000-2100", () => {
  it("refuses au=9999-12-31", () => {
    expect(supplierPaymentFilters(q("du=2026-01-01&au=9999-12-31"), "2026-12-06").ok).toBe(false);
  });
  it("refuses du=1899-01-01", () => {
    expect(supplierPaymentFilters(q("du=1899-01-01&au=2026-01-01"), "2026-12-06").ok).toBe(false);
  });
  it("keeps a normal range", () => {
    const r = supplierPaymentFilters(q("du=2026-01-01&au=2026-12-31"), "2026-12-06");
    expect(r.ok && r.filters.from === "2026-01-01" && r.filters.until === "2026-12-31").toBe(true);
  });
});

describe("purchase journal period: years 2000-2100", () => {
  it("refuses mois, annee, du and au outside", () => {
    expect(purchasePeriod({ mois: "9999-12" }).ok).toBe(false);
    expect(purchasePeriod({ annee: "9999" }).ok).toBe(false);
    expect(purchasePeriod({ du: "2026-01-01", au: "9999-12-31" }).ok).toBe(false);
    expect(purchasePeriod({ du: "1500-01-01" }).ok).toBe(false);
  });
  it("keeps 2026", () => {
    expect(purchasePeriod({ mois: "2026-11" }).ok).toBe(true);
    expect(purchasePeriod({ annee: "2026" }).ok).toBe(true);
    expect(purchasePeriod({ du: "2026-01-01", au: "2026-12-31" }).ok).toBe(true);
  });
});

describe("screens", () => {
  it("« Fermer » after a resend is held only during the send", () => {
    const src = readFileSync("src/components/validation/ResendReportButton.tsx", "utf8");
    expect(src).toMatch(/function close\(\) \{[\s\S]*?if \(sending\) return;/);
  });
  it("the own-price link opens a new tab and waits for the prices", () => {
    const src = readFileSync("src/components/NouvelleFactureForm.tsx", "utf8");
    expect(src).toContain('target="_blank"');
    expect(src).toContain("Prix propres à ce client…");
  });
  it("the préleveur's locked fields no longer promise a correction no screen offers", () => {
    const src = readFileSync("src/components/preleveur/VisitDetail.tsx", "utf8");
    expect(src).not.toMatch(/le laboratoire seul peut encore corriger/);
  });
});
