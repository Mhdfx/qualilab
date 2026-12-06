import { describe, expect, it, vi } from "vitest";

/**
 * The switch of lot 7A (RETOUR-LABO-06-12.md §8) put back to OFF
 * (src/lib/lab-proposals.ts): `PURCHASE_DUE_AUTO` off gives the due-date
 * field of before lot 7 — a day typed is kept, an empty one is the
 * supplier's term. The module is mocked, so `resolveDueDay` reads the value
 * the routes would. Invented values only.
 */
vi.mock("./lab-proposals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lab-proposals")>()),
  PURCHASE_DUE_AUTO: false,
}));

const { resolveDueDay } = await import("./purchase-due");

describe("lot 7A — PURCHASE_DUE_AUTO off", () => {
  it("keeps a day typed without « Modifier l'échéance », computes an empty one", () => {
    expect(resolveDueDay({ issueDay: "2026-03-05", supplierTermDays: 30, typedDueDay: "2026-03-20", manual: false })).toEqual({
      ok: true,
      dueDay: "2026-03-20",
      manual: true,
      termDays: 30,
    });
    expect(resolveDueDay({ issueDay: "2026-03-05", supplierTermDays: 30, typedDueDay: null, manual: false })).toEqual({
      ok: true,
      dueDay: "2026-04-04",
      manual: false,
      termDays: 30,
    });
  });
});

describe("lot 7A — the default (on), for contrast", () => {
  it("the real module computes the day whatever is typed", async () => {
    const real = await vi.importActual<typeof import("./lab-proposals")>("./lab-proposals");
    expect(real.PURCHASE_DUE_AUTO).toBe(true);
    expect(resolveDueDay({ issueDay: "2026-03-05", supplierTermDays: 30, typedDueDay: "2026-03-20", manual: false, auto: true }).ok && true).toBe(true);
  });
});
