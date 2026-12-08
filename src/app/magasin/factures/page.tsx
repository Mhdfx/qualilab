import { requireRole } from "@/lib/auth";
import { holdsExports } from "@/lib/privilege-gates";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/PageHeader";
import { ViewFilterNotice } from "@/components/ui/ViewFilterNotice";
import { PurchaseInvoicesManager } from "@/components/magasin/PurchaseInvoicesManager";
import { parseView, viewHref } from "@/lib/dashboard-view";
import { PURCHASE_INVOICE_VIEWS } from "@/lib/management-views";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { isoDayOf } from "@/lib/date-only";
import { labDayOf } from "@/lib/lab-time";
import { loadAchatSettings } from "@/lib/achat-settings";
import {
  PAYMENT_REQUIRES_TAX_CERTIFICATE,
  PURCHASE_DUE_AUTO,
  PURCHASE_JOURNAL_LAB_LAYOUT,
  PURCHASE_PARTIAL_PAYMENTS,
  WITHHOLDING_ANSWER_PER_INVOICE,
} from "@/lib/lab-proposals";
import {
  PURCHASE_INVOICE_INCLUDE,
  purchaseDueBanner,
  purchaseInvoiceView,
  purchaseListFilters,
  purchaseListOrder,
  purchaseListSummary,
  purchaseListWhere,
} from "@/lib/purchase-invoices-server";

export const metadata = { title: "Factures fournisseurs" };

/**
 * The supplier invoices. `?vue=a_payer` is the magasin tiles « Factures à
 * payer » and « Reste à payer » (« comme un tri »): the unpaid invoices,
 * the ones the amount adds up. Lot 3D: filters (vue, fournisseur, période,
 * numéro), pages without a ceiling, the « Journal des achats » export, the
 * payments, the correction and « Annuler la saisie ». Lot 7A
 * (RETOUR-LABO-06-12.md §3): the due date computed and shown first, its
 * badge, the order (`tri`), the banner (late, within 7 days, total — each
 * a link that filters the list) and the link to « Échéances du mois ».
 */
export default async function FacturesFournisseursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("ACHATS", "ADMIN");
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (typeof value === "string") params.set(key, value);
  const tileView = parseView(query.vue, PURCHASE_INVOICE_VIEWS);
  const now = new Date();
  const today = labDayOf(now);
  const filters = purchaseListFilters(params);
  const settings = await loadAchatSettings();
  const where = purchaseListWhere(filters, today, settings.withholding.scope);

  const [invoices, summary, due, suppliers] = await Promise.all([
    prisma.purchaseInvoice.findMany({
      where,
      orderBy: purchaseListOrder(filters.sort),
      take: DEFAULT_PAGE_SIZE + 1,
      include: PURCHASE_INVOICE_INCLUDE,
    }),
    purchaseListSummary(where),
    purchaseDueBanner(today, settings.withholding.scope),
    prisma.supplier.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        archived: true,
        paymentTermDays: true,
        withholdingSubject: true,
        taxCertificateDate: true,
        taxCertificateValidUntil: true,
        kind: true,
        currency: true,
      },
    }),
  ]);
  const hasMore = invoices.length > DEFAULT_PAGE_SIZE;
  const shown = hasMore ? invoices.slice(0, DEFAULT_PAGE_SIZE) : invoices;

  return (
    <div>
      <PageHeader
        badge="Achat & Stock"
        title="Factures fournisseurs"
        subtitle="Enregistrez les factures reçues (HT, TVA, attestation fiscale) ; le système surveille les échéances, les paiements et la retenue à la source."
      />
      {tileView && (
        <ViewFilterNotice
          label={PURCHASE_INVOICE_VIEWS[tileView]}
          resetHref={viewHref("/magasin/factures", null)}
          className="mb-4"
        />
      )}
      {/* Keyed by the query: the router keeps a page's client state across a
          change of its search params, so without the key « Tout afficher »
          would keep the unpaid invoices loaded for `?vue=a_payer`. */}
      <PurchaseInvoicesManager
        key={params.toString() || "toutes"}
        initial={{
          items: shown.map((invoice) => purchaseInvoiceView(invoice, settings.withholding, now)),
          nextCursor: hasMore ? (shown.at(-1)?.id ?? null) : null,
          summary,
          due,
        }}
        initialFilters={{
          vue: filters.view ?? "",
          fournisseur: filters.supplierId ?? "",
          periode: filters.period ?? "",
          q: filters.q ?? "",
          tri: filters.sort === "echeance" ? "" : filters.sort,
        }}
        suppliers={suppliers.map((supplier) => ({
          id: supplier.id,
          name: supplier.name,
          archived: supplier.archived,
          paymentTermDays: supplier.paymentTermDays,
          withholdingSubject: supplier.withholdingSubject,
          taxCertificateDay: supplier.taxCertificateDate ? isoDayOf(supplier.taxCertificateDate) : null,
          taxCertificateValidUntil: supplier.taxCertificateValidUntil ? isoDayOf(supplier.taxCertificateValidUntil) : null,
          kind: supplier.kind,
          currency: supplier.currency,
        }))}
        settings={settings}
        today={today}
        dueAuto={PURCHASE_DUE_AUTO}
        journalLabLayout={PURCHASE_JOURNAL_LAB_LAYOUT}
        partialPayments={PURCHASE_PARTIAL_PAYMENTS}
        paymentRequiresCertificate={PAYMENT_REQUIRES_TAX_CERTIFICATE}
        answerPerInvoice={WITHHOLDING_ANSWER_PER_INVOICE}
        canExport={holdsExports(session)}
      />
    </div>
  );
}
