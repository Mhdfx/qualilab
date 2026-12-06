import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { validatePurchaseInvoice } from "@/lib/achat-validation";
import { isoDayOf, parseIsoDay } from "@/lib/date-only";
import { labDayOf } from "@/lib/lab-time";
import { resolveDueDay } from "@/lib/purchase-due";
import { loadAchatSettings } from "@/lib/achat-settings";
import { pageParams, toPage } from "@/lib/pagination";
import {
  PURCHASE_INVOICE_INCLUDE,
  purchaseDueBanner,
  purchaseInvoiceData,
  purchaseInvoiceView,
  purchaseListFilters,
  purchaseListOrder,
  purchaseListSummary,
  purchaseListWhere,
  invoiceWithholding,
} from "@/lib/purchase-invoices-server";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "@/lib/lab-proposals";

/**
 * Supplier invoices — the payment-due alerts' data source. The due date
 * defaults to the supplier's payment convention; each row is served with
 * its computed due state so every screen judges lateness identically.
 *
 * Lot 3D (RETOUR-LABO-28-10.md M1, M2, M6, M7): HT / TVA / TTC, the
 * currency, the attestation de régularité fiscale and the retenue à la
 * source; the list has no ceiling any more — `?paged=1` answers
 * `{ items, nextCursor, summary }`, filtered by `vue` (a_payer, payees,
 * annulees), `fournisseur`, `periode` (AAAA-MM or AAAA) and `q` (number),
 * paged by `cursor`. Without `paged`, the first 200 rows as a bare array,
 * as before.
 *
 * Lot 7A (RETOUR-LABO-06-12.md §3.1): `tri` (echeance, echeance_desc,
 * date_desc, date_asc), the views « en_retard » / « sous_7j », and with
 * `paged` the banner `due` (late, within 7 days, total — every invoice
 * still to pay). POST computes the due date itself (`resolveDueDay`): the
 * day typed is kept only as the explicit exception `dueDateManual`.
 *
 * Lot 7C (RETOUR-LABO-06-12.md §5.2): POST applies the owner's rule
 * (`invoiceWithholding`) — a national supplier « soumis » needs
 * `taxCertificateAnswer` « OUI » / « NON » (400 without it), the rate
 * follows it; the view « attestation » lists the invoices to answer, the
 * banner counts them (`due.toAnswer`).
 */
export async function GET(request: Request) {
  const session = await requireApiRole("MAGASINIER", "ADMIN");
  if (session instanceof NextResponse) return session;

  const params = new URL(request.url).searchParams;
  const today = labDayOf(new Date());
  const filters = purchaseListFilters(params);
  const settings = await loadAchatSettings();
  const where = purchaseListWhere(filters, today, settings.withholding.scope);
  const orderBy = purchaseListOrder(filters.sort);

  if (params.get("paged") !== "1") {
    const invoices = await prisma.purchaseInvoice.findMany({
      where,
      orderBy,
      take: 200,
      include: PURCHASE_INVOICE_INCLUDE,
    });
    return NextResponse.json(invoices.map((invoice) => purchaseInvoiceView(invoice, settings.withholding)));
  }

  const page = pageParams(request);
  const [invoices, summary, due] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where,
      orderBy,
      take: page.take + 1,
      ...(page.cursor ? { cursor: page.cursor, skip: page.skip } : {}),
      include: PURCHASE_INVOICE_INCLUDE,
    }),
    purchaseListSummary(where),
    purchaseDueBanner(today, settings.withholding.scope),
  ]);
  const { items, nextCursor } = toPage(invoices, page.take);
  return NextResponse.json({ items: items.map((invoice) => purchaseInvoiceView(invoice, settings.withholding)), nextCursor, summary, due });
}

export async function POST(request: Request) {
  const session = await requireApiRole("MAGASINIER", "ADMIN");
  if (session instanceof NextResponse) return session;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const input = (body ?? {}) as Record<string, unknown>;

  const supplierId = typeof input.supplierId === "string" ? input.supplierId : "";
  const supplier = supplierId
    ? await prisma.supplier.findUnique({
        where: { id: supplierId },
        select: {
          id: true,
          name: true,
          paymentTermDays: true,
          archived: true,
          withholdingSubject: true,
          taxCertificateDate: true,
          taxCertificateValidUntil: true,
          kind: true,
        },
      })
    : null;
  if (!supplier || supplier.archived) {
    return NextResponse.json({ error: "Fournisseur invalide." }, { status: 400 });
  }

  const settings = await loadAchatSettings();
  const validated = validatePurchaseInvoice(input, { defaultVatRate: settings.defaultVatRate, today: labDayOf(new Date()) });
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const due = resolveDueDay({
    issueDay: isoDayOf(validated.value.issueDate),
    typedDueDay: validated.value.dueDate ? isoDayOf(validated.value.dueDate) : null,
    manual: validated.value.dueDateManual,
    supplierTermDays: supplier.paymentTermDays,
  });
  if (!due.ok) return NextResponse.json({ error: due.error }, { status: 400 });
  const dueDate = parseIsoDay(due.dueDay) as Date;
  // Lot 7C — the owner's rule (`WITHHOLDING_ANSWER_PER_INVOICE`): a national « soumis » supplier needs the answer Oui / Non.
  const withholding = invoiceWithholding(validated.value, supplier, settings.withholding, WITHHOLDING_ANSWER_PER_INVOICE);
  if (withholding.refusal) return NextResponse.json({ error: withholding.refusal }, { status: 400 });

  try {
    const invoice = await prisma.purchaseInvoice.create({
      data: {
        supplierId: supplier.id,
        ...purchaseInvoiceData(validated.value, withholding),
        dueDate,
        paymentTermDays: due.termDays,
        dueDateManual: due.manual,
        createdById: session.id,
      },
      include: PURCHASE_INVOICE_INCLUDE,
    });

    await logAudit({
      actorId: session.id,
      action: "PURCHASE_INVOICE_CREATED",
      entity: "PurchaseInvoice",
      entityId: invoice.id,
      metadata: {
        supplier: supplier.name,
        number: invoice.number,
        amount: validated.value.amount,
        amountHT: validated.value.amountHT,
        vatAmount: validated.value.vatAmount,
        dueDate: invoice.dueDate,
        paymentTermDays: due.termDays,
        dueDateManual: due.manual,
        ...(validated.value.currency ? { currency: validated.value.currency, amountForeign: validated.value.amountForeign } : {}),
        certificate: withholding.certificate,
        ...(withholding.answer ? { taxCertificateAnswer: withholding.answer } : {}),
        ...(withholding.amount ? { withholdingRate: withholding.rate, withholdingAmount: withholding.amount } : {}),
      },
    });

    return NextResponse.json(purchaseInvoiceView(invoice, settings.withholding), { status: 201 });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return NextResponse.json(
        { error: "Cette facture existe déjà pour ce fournisseur." },
        { status: 409 }
      );
    }
    throw error;
  }
}
