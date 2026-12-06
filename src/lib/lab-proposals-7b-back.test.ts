import { describe, expect, it, vi } from "vitest";

/**
 * The switch of lot 7B (RETOUR-LABO-06-12.md §8) put back to OFF
 * (src/lib/lab-proposals.ts): `PURCHASE_JOURNAL_LAB_LAYOUT` off makes the
 * export of before lot 7 (the detailed journal) the default again; the
 * laboratory's layout stays reachable with `?format=journal`. The module is
 * mocked, so `purchaseJournalFormat` reads the value the route would.
 */
vi.mock("./lab-proposals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lab-proposals")>()),
  PURCHASE_JOURNAL_LAB_LAYOUT: false,
}));

const { purchaseJournalFormat } = await import("./purchase-journal");

describe("lot 7B — PURCHASE_JOURNAL_LAB_LAYOUT off", () => {
  it("no format: the detailed journal of before lot 7; either format on demand", () => {
    expect(purchaseJournalFormat(null)).toBe("detaille");
    expect(purchaseJournalFormat("journal")).toBe("journal");
    expect(purchaseJournalFormat("detaille")).toBe("detaille");
    expect(purchaseJournalFormat("autre")).toBeNull();
  });

  it("the real module is on", async () => {
    const real = await vi.importActual<typeof import("./lab-proposals")>("./lab-proposals");
    expect(real.PURCHASE_JOURNAL_LAB_LAYOUT).toBe(true);
  });
});
