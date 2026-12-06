import { describe, expect, it } from "vitest";
import { certificateAnswerRefusal, planCertificateAnswer, type CertificateAnswerFacts } from "./purchase-certificate-answer";
import type { WithholdingSettings } from "./withholding";

/**
 * Lot 7C — « Renseigner l'attestation » (RETOUR-LABO-06-12.md §5.2): the
 * retenue recomputed on an invoice to pay (an explicit gesture), refused
 * when the net would fall below what is paid; a paid invoice keeps its
 * retenue (F-7). Invented values only.
 */

const settings: WithholdingSettings = {
  scope: "FOURNISSEURS_SOUMIS",
  base: "TVA",
  rateWithCertificate: 75,
  rateWithoutCertificate: 100,
  certificateValidityMonths: 3,
};

/** An imported invoice of a national « soumis » supplier, 1 000 HT + 200 TVA, its retenue of before (100 %). */
const IMPORTED: CertificateAnswerFacts = {
  status: "A_PAYER",
  answer: null,
  paymentCount: 0,
  supplier: { kind: "NATIONAL", withholdingSubject: true },
  amounts: { ht: 1000, tva: 200, ttc: 1200 },
  withholdingRate: 100,
  withholdingAmount: 200,
  payments: [],
};

describe("what « Renseigner l'attestation » refuses", () => {
  it("a cancelled invoice, a supplier the rule does not ask (international, not « soumis »)", () => {
    expect(certificateAnswerRefusal({ ...IMPORTED, status: "ANNULEE" }, "OUI", "FOURNISSEURS_SOUMIS")?.status).toBe(409);
    expect(certificateAnswerRefusal({ ...IMPORTED, supplier: { kind: "INTERNATIONAL", withholdingSubject: false } }, "OUI", "TOUS")?.error).toMatch(/international/);
    expect(certificateAnswerRefusal({ ...IMPORTED, supplier: { kind: "NATIONAL", withholdingSubject: false } }, "OUI", "FOURNISSEURS_SOUMIS")?.error).toMatch(/pas soumis/);
    expect(certificateAnswerRefusal(IMPORTED, "OUI", "AUCUN")).not.toBeNull();
    expect(certificateAnswerRefusal(IMPORTED, "OUI", "FOURNISSEURS_SOUMIS")).toBeNull();
  });

  it("changing an answer once a payment exists", () => {
    const answered = { ...IMPORTED, answer: "NON" as const, paymentCount: 1 };
    expect(certificateAnswerRefusal(answered, "OUI", "FOURNISSEURS_SOUMIS")?.error).toMatch(/ne se change plus/);
    // The same answer again is no change.
    expect(certificateAnswerRefusal(answered, "NON", "FOURNISSEURS_SOUMIS")).toBeNull();
    expect(certificateAnswerRefusal({ ...answered, paymentCount: 0 }, "OUI", "FOURNISSEURS_SOUMIS")).toBeNull();
  });
});

describe("what the answer writes", () => {
  it("to pay: recomputes the retenue — Oui 75 %, Non 100 % of the VAT", () => {
    const oui = planCertificateAnswer(IMPORTED, "OUI", settings);
    expect("error" in oui).toBe(false);
    if ("error" in oui) return;
    expect(oui).toMatchObject({ unchanged: false, recomputed: true, settled: false });
    expect(oui.data).toEqual({ taxCertificateAnswer: "OUI", withholdingRate: 75, withholdingAmount: 150, withholdingBase: "TVA" });
    expect(oui.before.net).toBe(1000);
    expect(oui.after.net).toBe(1050);
    const non = planCertificateAnswer(IMPORTED, "NON", settings);
    if ("error" in non) throw new Error(non.error);
    expect(non.data).toMatchObject({ withholdingAmount: 200 });
    expect(non.after.net).toBe(1000);
  });

  it("refuses a net à payer below what is already paid", () => {
    const paidMore = { ...IMPORTED, withholdingAmount: 0, paymentCount: 1, payments: [{ amount: 1100, paidOn: new Date("2026-11-20T00:00:00Z"), method: "VIREMENT" as const, reference: null }] };
    const plan = planCertificateAnswer(paidMore, "NON", settings);
    expect(plan).toEqual({ error: expect.stringMatching(/inférieur à ce qui est déjà payé \(1100,00 DH\)/) });
  });

  it("settles an invoice paid exactly up to the new net", () => {
    const paid = { ...IMPORTED, paymentCount: 1, payments: [{ amount: 1050, paidOn: new Date("2026-11-20T00:00:00Z"), method: "CHEQUE" as const, reference: "CH-1" }] };
    const plan = planCertificateAnswer(paid, "OUI", settings);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.settled).toBe(true);
    expect(plan.data).toMatchObject({ status: "PAYEE", paymentMethod: "CHEQUE", paymentReference: "CH-1" });
  });

  it("refuses a TTC-only invoice (the HT first, by a correction)", () => {
    const plan = planCertificateAnswer({ ...IMPORTED, amounts: { ht: null, tva: null, ttc: 1200 } }, "OUI", settings);
    expect(plan).toEqual({ error: expect.stringMatching(/saisissez le montant HT.*Corrigez d'abord/) });
  });

  it("paid: keeps the answer, never recomputes the retenue (F-7)", () => {
    const plan = planCertificateAnswer({ ...IMPORTED, status: "PAYEE" }, "OUI", settings);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan).toMatchObject({ recomputed: false, data: { taxCertificateAnswer: "OUI" } });
    expect(Object.keys(plan.data)).toEqual(["taxCertificateAnswer"]);
  });

  it("the same answer and retenue: unchanged (nothing journalled)", () => {
    const plan = planCertificateAnswer({ ...IMPORTED, answer: "NON" }, "NON", settings);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.unchanged).toBe(true);
  });
});
