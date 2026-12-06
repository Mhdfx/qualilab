import type { PaymentMode } from "@/generated/prisma/enums";
import {
  CERTIFICATE_ANSWER_LABELS,
  answerRuleApplies,
  netToPay,
  withholdingFromAnswer,
  type CertificateAnswerCode,
  type InvoiceAmounts,
  type SupplierKindCode,
  type WithholdingBaseCode,
  type WithholdingScopeCode,
  type WithholdingSettings,
} from "./withholding";
import { paidTotal } from "./purchase-invoice";

/**
 * « Renseigner l'attestation » (lot 7C, RETOUR-LABO-06-12.md §5.2) — pure:
 * what `PATCH /api/purchase-invoices/[id]/attestation` refuses and what it
 * writes. The answer is an explicit gesture of the user; it is the only way
 * the retenue of an invoice recorded before lot 7C, or imported, changes.
 */

export type CertificateAnswerFacts = {
  status: "A_PAYER" | "PAYEE" | "ANNULEE";
  answer: CertificateAnswerCode | null;
  paymentCount: number;
  supplier: { kind: SupplierKindCode; withholdingSubject: boolean };
  amounts: InvoiceAmounts;
  withholdingRate: number | null;
  withholdingAmount: number | null;
  payments: { amount: number; paidOn: Date; method: PaymentMode; reference: string | null }[];
};

/** Why the answer cannot be recorded (status + French message); null when it can. */
export function certificateAnswerRefusal(
  facts: CertificateAnswerFacts,
  answer: CertificateAnswerCode,
  scope: WithholdingScopeCode
): { status: number; error: string } | null {
  if (facts.status === "ANNULEE") return { status: 409, error: "Cette facture a été annulée." };
  if (!answerRuleApplies(scope, facts.supplier)) {
    return {
      status: 409,
      error:
        facts.supplier.kind === "INTERNATIONAL"
          ? "Fournisseur international : jamais de retenue à la source, aucune attestation à renseigner."
          : scope === "AUCUN"
            ? "Les réglages indiquent « Aucune retenue » : aucune attestation à renseigner (voir Réglages du magasin)."
            : "Ce fournisseur n'est pas soumis à la retenue à la source : aucune attestation à renseigner.",
    };
  }
  if (facts.answer !== null && facts.answer !== answer && (facts.status !== "A_PAYER" || facts.paymentCount > 0)) {
    return {
      status: 409,
      error: `La réponse « ${CERTIFICATE_ANSWER_LABELS[facts.answer]} » ne se change plus : la facture a déjà un paiement (annulez-le d'abord).`,
    };
  }
  return null;
}

type Snapshot = { answer: CertificateAnswerCode | null; withholdingRate: number | null; withholdingAmount: number | null; net: number };

export type CertificateAnswerPlan =
  | { error: string }
  | {
      unchanged: boolean;
      /** The retenue was recomputed (an invoice to pay). */
      recomputed: boolean;
      /** Paid exactly up to the new net à payer: the invoice is settled. */
      settled: boolean;
      before: Snapshot;
      after: Snapshot;
      data: {
        taxCertificateAnswer: CertificateAnswerCode;
        withholdingRate?: number | null;
        withholdingAmount?: number | null;
        withholdingBase?: WithholdingBaseCode | null;
        status?: "PAYEE";
        paidAt?: Date;
        paymentMethod?: PaymentMode;
        paymentReference?: string | null;
      };
    };

/**
 * What the answer writes: on an invoice to pay, the retenue of the answer
 * (refused without the HT / TVA the base needs, or when the new net à payer
 * falls below what is paid — settled when it equals it); on a paid invoice,
 * the answer only (F-7: what was paid is history).
 */
export function planCertificateAnswer(
  facts: CertificateAnswerFacts,
  answer: CertificateAnswerCode,
  settings: WithholdingSettings
): CertificateAnswerPlan {
  const paid = paidTotal(facts.payments.map((payment) => payment.amount));
  const before: Snapshot = {
    answer: facts.answer,
    withholdingRate: facts.withholdingRate,
    withholdingAmount: facts.withholdingAmount,
    net: netToPay(facts.amounts.ttc, facts.withholdingAmount),
  };
  if (facts.status !== "A_PAYER") {
    return {
      unchanged: facts.answer === answer,
      recomputed: false,
      settled: false,
      before,
      after: { ...before, answer },
      data: { taxCertificateAnswer: answer },
    };
  }
  const computed = withholdingFromAnswer(settings, answer, facts.amounts);
  if (computed.refusal) {
    return { error: `${computed.refusal} Corrigez d'abord la facture (« Corriger »), puis renseignez l'attestation.` };
  }
  const net = netToPay(facts.amounts.ttc, computed.amount);
  if (Math.round(net * 100) < Math.round(paid * 100)) {
    const dh = (value: number) => `${value.toFixed(2).replace(".", ",")} DH`;
    return { error: `Avec cette réponse, le net à payer (${dh(net)}) serait inférieur à ce qui est déjà payé (${dh(paid)}) : annulez d'abord le paiement en trop.` };
  }
  const after: Snapshot = { answer, withholdingRate: computed.rate, withholdingAmount: computed.amount, net };
  const unchanged =
    facts.answer === answer &&
    before.withholdingRate === after.withholdingRate &&
    Math.round((before.withholdingAmount ?? 0) * 100) === Math.round((after.withholdingAmount ?? 0) * 100);
  const settled = facts.payments.length > 0 && Math.round(net * 100) === Math.round(paid * 100);
  const last = [...facts.payments].sort((a, b) => a.paidOn.getTime() - b.paidOn.getTime()).at(-1);
  return {
    unchanged,
    recomputed: true,
    settled,
    before,
    after,
    data: {
      taxCertificateAnswer: answer,
      withholdingRate: computed.rate,
      withholdingAmount: computed.amount,
      withholdingBase: computed.amount ? computed.base : null,
      ...(settled && last ? { status: "PAYEE" as const, paidAt: last.paidOn, paymentMethod: last.method, paymentReference: last.reference } : {}),
    },
  };
}
