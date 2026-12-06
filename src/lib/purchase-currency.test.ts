import { describe, expect, it } from "vitest";
import { foreignBalance, paymentAmountError, paysInCurrency, purchaseBalance, type PurchaseFigures } from "./purchase-invoice";
import { validatePurchasePayment, validateSupplier, INTERNATIONAL_SUBJECT_REFUSED } from "./achat-validation";

/**
 * Lot 7C (RETOUR-LABO-06-12.md §5.1, §5.3) — an invoice in a foreign
 * currency is paid in it (amount in the currency + the day's rate, its DH
 * equivalent kept), measured in it, the « écart de change » shown; the
 * supplier's type. Invented values only.
 */

/** 1 000 EUR invoiced at 10,80 → 10 800 DH. */
const EUR_INVOICE: PurchaseFigures = { status: "A_PAYER", amount: 10_800, withholdingAmount: null, payments: [], amountForeign: 1000, paymentsForeign: [] };

describe("an invoice paid in its currency", () => {
  it("is one with an amount in a currency and nothing withheld", () => {
    expect(paysInCurrency(EUR_INVOICE)).toBe(true);
    expect(paysInCurrency({ ...EUR_INVOICE, amountForeign: null })).toBe(false);
    // A retenue kept from before (rule of 01/11): paid in DH, on its net.
    expect(paysInCurrency({ ...EUR_INVOICE, withholdingAmount: 100 })).toBe(false);
    expect(foreignBalance({ ...EUR_INVOICE, amountForeign: null })).toBeNull();
  });

  it("is measured in the currency: a part paid at another rate leaves the rest in EUR", () => {
    // 400 EUR at 11,00 = 4 400 DH.
    const partly = { ...EUR_INVOICE, payments: [4400], paymentsForeign: [400] };
    expect(foreignBalance(partly)).toEqual({ amount: 1000, paid: 400, remaining: 600, exchangeGap: null });
    // What is left in DH: 600 EUR at the invoice's own ratio (10,80).
    expect(purchaseBalance(partly)).toEqual({ net: 10_800, paid: 4400, remaining: 6480 });
  });

  it("is settled by the amounts in the currency; the « écart de change » is shown, nothing booked (F-8)", () => {
    const paid: PurchaseFigures = { ...EUR_INVOICE, status: "PAYEE", payments: [4400, 6600], paymentsForeign: [400, 600] };
    expect(foreignBalance(paid)).toEqual({ amount: 1000, paid: 1000, remaining: 0, exchangeGap: 200 });
    expect(purchaseBalance(paid)).toEqual({ net: 10_800, paid: 11_000, remaining: 0 });
    // Paid before lot 3D (no payment row): no gap to show.
    expect(foreignBalance({ ...EUR_INVOICE, status: "PAYEE" })?.exchangeGap).toBeNull();
  });

  it("counts a DH payment of before lot 7C at the invoice's ratio", () => {
    const legacy = { ...EUR_INVOICE, payments: [5400], paymentsForeign: [null] };
    expect(foreignBalance(legacy)?.remaining).toBe(500);
  });

  it("refuses more than what is left, in the currency's words", () => {
    expect(paymentAmountError(700, 600, true, "EUR")).toBe("Le montant payé dépasse le reste à payer (600,00 EUR).");
    expect(paymentAmountError(600, 600, true, "EUR")).toBeNull();
  });
});

describe("validating a payment in a currency", () => {
  const context = { today: "2026-12-06", issueDay: "2026-12-01", currency: "EUR" };

  it("requires the day's rate; the amount in the currency is optional (all that is left)", () => {
    expect(validatePurchasePayment({ method: "VIREMENT", amountForeign: "400" }, context)).toEqual({
      ok: false,
      error: "Indiquez le taux de change du jour du paiement (1 EUR = … DH).",
    });
    const ok = validatePurchasePayment({ method: "VIREMENT", amountForeign: "400,5", exchangeRate: "10,9" }, context);
    expect(ok.ok && ok.value).toMatchObject({ amount: null, amountForeign: 400.5, exchangeRate: 10.9 });
    const all = validatePurchasePayment({ method: "VIREMENT", exchangeRate: "11" }, context);
    expect(all.ok && all.value.amountForeign).toBeNull();
    expect(validatePurchasePayment({ method: "VIREMENT", exchangeRate: "0" }, context).ok).toBe(false);
    expect(validatePurchasePayment({ method: "VIREMENT", amountForeign: "-1", exchangeRate: "11" }, context).ok).toBe(false);
  });

  it("a payment in DH is unchanged (no currency on the invoice)", () => {
    const ok = validatePurchasePayment({ method: "CHEQUE", amount: "100" }, { today: "2026-12-06", issueDay: "2026-12-01" });
    expect(ok.ok && ok.value).toMatchObject({ amount: 100, amountForeign: null, exchangeRate: null });
  });
});

describe("the supplier's type (lot 7C)", () => {
  it("is national by default; an international supplier keeps its usual currency", () => {
    const national = validateSupplier({ name: "Fournisseur A" });
    expect(national.ok && national.value).toMatchObject({ kind: "NATIONAL", currency: null });
    const international = validateSupplier({ name: "Supplier B", kind: "international", currency: "eur" });
    expect(international.ok && international.value).toMatchObject({ kind: "INTERNATIONAL", currency: "EUR" });
    // A national supplier keeps no currency.
    const ignored = validateSupplier({ name: "Fournisseur C", kind: "NATIONAL", currency: "EUR" });
    expect(ignored.ok && ignored.value.currency).toBeNull();
  });

  it("refuses an international supplier « soumis à la retenue », an unknown type or currency", () => {
    expect(validateSupplier({ name: "Supplier B", kind: "INTERNATIONAL", withholdingSubject: true })).toEqual({ ok: false, error: INTERNATIONAL_SUBJECT_REFUSED });
    expect(validateSupplier({ name: "Supplier B", kind: "AUTRE" }).ok).toBe(false);
    expect(validateSupplier({ name: "Supplier B", kind: "INTERNATIONAL", currency: "EURO" }).ok).toBe(false);
    expect(validateSupplier({ name: "Fournisseur A", withholdingSubject: true }).ok).toBe(true);
  });
});
