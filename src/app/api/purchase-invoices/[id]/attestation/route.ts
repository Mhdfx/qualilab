import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { loadAchatSettings } from "@/lib/achat-settings";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "@/lib/lab-proposals";
import { lockPurchaseInvoice } from "@/lib/purchase-payments-server";
import { PURCHASE_INVOICE_INCLUDE, purchaseInvoiceView } from "@/lib/purchase-invoices-server";
import { certificateAnswerRefusal, planCertificateAnswer } from "@/lib/purchase-certificate-answer";
import { parseCertificateAnswer } from "@/lib/withholding";

/**
 * « Renseigner l'attestation » (lot 7C, RETOUR-LABO-06-12.md §5.2): PATCH
 * `{ answer: "OUI" | "NON" }` on an invoice of a national supplier « soumis »
 * (the owner's rule, `WITHHOLDING_ANSWER_PER_INVOICE`). An explicit gesture
 * of the user, journalled `PURCHASE_CERTIFICATE_ANSWERED` with before /
 * after:
 * - an invoice to pay: the retenue is recomputed from the answer (the
 *   settings' rates) — refused when the invoice holds no HT / TVA while the
 *   base needs them, or when the new net à payer falls below what is
 *   already paid; paid exactly up to it, the invoice is settled;
 * - a paid invoice: the answer is kept, the retenue is NOT recomputed (F-7);
 * - an answer already given changes only while the invoice is to pay
 *   without any payment.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireApiRole("MAGASINIER", "ADMIN");
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const answer = parseCertificateAnswer((body as { answer?: unknown } | null)?.answer);
  if (!answer) return NextResponse.json({ error: "Répondez « Oui » ou « Non » : l'attestation est-elle fournie avec cette facture ?" }, { status: 400 });
  if (!WITHHOLDING_ANSWER_PER_INVOICE) {
    return NextResponse.json({ error: "La réponse par facture n'est pas en service (règle de l'attestation valide)." }, { status: 409 });
  }

  const settings = await loadAchatSettings();
  const result = await prisma.$transaction(async (tx) => {
    await lockPurchaseInvoice(tx, id);
    const invoice = await tx.purchaseInvoice.findUnique({ where: { id }, include: PURCHASE_INVOICE_INCLUDE });
    if (!invoice) return { ok: false, status: 404, error: "Facture introuvable." } as const;
    const facts = {
      status: invoice.status,
      answer: invoice.taxCertificateAnswer,
      paymentCount: invoice.payments.length,
      supplier: invoice.supplier,
      amounts: {
        ht: invoice.amountHT === null ? null : Number(invoice.amountHT),
        tva: invoice.vatAmount === null ? null : Number(invoice.vatAmount),
        ttc: Number(invoice.amount),
      },
      withholdingRate: invoice.withholdingRate === null ? null : Number(invoice.withholdingRate),
      withholdingAmount: invoice.withholdingAmount === null ? null : Number(invoice.withholdingAmount),
      payments: invoice.payments.map((payment) => ({ amount: Number(payment.amount), paidOn: payment.paidOn, method: payment.method, reference: payment.reference })),
    };
    const refusal = certificateAnswerRefusal(facts, answer, settings.withholding.scope);
    if (refusal) return { ok: false, status: refusal.status, error: refusal.error } as const;
    const plan = planCertificateAnswer(facts, answer, settings.withholding);
    if ("error" in plan) return { ok: false, status: 409, error: plan.error } as const;
    if (plan.unchanged) return { ok: true, invoice, plan } as const;
    await tx.purchaseInvoice.update({ where: { id }, data: { ...plan.data, taxCertificateAnsweredAt: new Date() } });
    return { ok: true, invoice, plan } as const;
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  if (!result.plan.unchanged) {
    await logAudit({
      actorId: session.id,
      action: "PURCHASE_CERTIFICATE_ANSWERED",
      entity: "PurchaseInvoice",
      entityId: id,
      metadata: {
        supplier: result.invoice.supplier.name,
        number: result.invoice.number,
        recomputed: result.plan.recomputed,
        settled: result.plan.settled,
        before: result.plan.before,
        after: result.plan.after,
      },
    });
  }

  const fresh = await prisma.purchaseInvoice.findUniqueOrThrow({ where: { id }, include: PURCHASE_INVOICE_INCLUDE });
  return NextResponse.json(purchaseInvoiceView(fresh, settings.withholding));
}
