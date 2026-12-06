import { describe, expect, it, vi } from "vitest";

/**
 * The switch of lot 7C (RETOUR-LABO-06-12.md §8) put back to OFF
 * (src/lib/lab-proposals.ts): `WITHHOLDING_ANSWER_PER_INVOICE` off brings
 * back the rule of lot 3D — no answer asked, the attestation's validity
 * and a typed rate decide; nothing is « à renseigner »; and
 * `PAYMENT_REQUIRES_TAX_CERTIFICATE` acts again (only under OFF).
 */
vi.mock("./lab-proposals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lab-proposals")>()),
  WITHHOLDING_ANSWER_PER_INVOICE: false,
}));

const { paymentCertificateRefusal } = await import("./purchase-invoice");
const { WITHHOLDING_ANSWER_PER_INVOICE } = await import("./lab-proposals");

describe("lot 7C — WITHHOLDING_ANSWER_PER_INVOICE off", () => {
  it("the payment refusal of lot 3D reads PAYMENT_REQUIRES_TAX_CERTIFICATE again", () => {
    expect(WITHHOLDING_ANSWER_PER_INVOICE).toBe(false);
    expect(paymentCertificateRefusal("ABSENTE", true)).toMatch(/Aucune attestation/);
    expect(paymentCertificateRefusal("ABSENTE", false)).toBeNull();
  });

  it("the real module is on", async () => {
    const real = await vi.importActual<typeof import("./lab-proposals")>("./lab-proposals");
    expect(real.WITHHOLDING_ANSWER_PER_INVOICE).toBe(true);
  });
});
