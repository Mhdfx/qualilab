import { holdsAny } from "@/lib/capacity";
import { requireRole } from "@/lib/auth";
import Link from "@/components/ui/AppLink";
import {
  Boxes,
  PackageMinus,
  ReceiptText,
  AlertTriangle,
  Clock,
  CalendarX2,
  Coins,
  FileWarning,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { DUE_SOON_DAYS, EXPIRY_STATE_LABELS, stockTotals } from "@/lib/stock";
import { formatCurrency, formatDate } from "@/lib/labels";
import { formatDateOnly } from "@/lib/date-only";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { Card } from "@/components/ui/Card";
import { viewHref } from "@/lib/dashboard-view";
import type { PurchaseInvoiceView } from "@/lib/management-views";
import { loadAchatSettings } from "@/lib/achat-settings";
import { loadStockOverview } from "@/lib/stock-overview";
import { StockValueNotice } from "@/components/magasin/StockValueNotice";
import {
  PURCHASE_INVOICE_INCLUDE,
  answerMissingWhere,
  purchaseDueBanner,
  purchaseInvoiceView,
  purchaseListFilters,
  purchaseListWhere,
} from "@/lib/purchase-invoices-server";
import { CERTIFICATE_STATE_LABELS } from "@/lib/withholding";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "@/lib/lab-proposals";
import { labDayOf } from "@/lib/lab-time";

/**
 * Lines drawn on each card (audit 06/12: the card listed every late
 * invoice — 2 000 lines, 2.5 MB, 10 s); the counts and totals are computed
 * over all of them (`purchaseDueBanner`), « … et N autres » opens the list.
 */
const CARD_LINES = 10;

export const metadata = { title: "Achat & Stock" };

/**
 * Lot 9 (D3 of 07/12, ROLES-MULTI-CASQUETTES.md §6): « Magasinier (Stock) »
 * and « Achats Fournisseurs » are two casquettes sharing this dashboard. The
 * stock blocks are shown to whoever holds MAGASINIER, the supplier blocks to
 * whoever holds ACHATS — the administrator, and every former magasinier
 * (who holds both), see the page of before. Nothing is read for a block not
 * shown.
 */
export default async function MagasinPage() {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("MAGASINIER", "ACHATS", "ADMIN");
  const showsStock = holdsAny(session.via, ["MAGASINIER", "ADMIN"]);
  const showsPurchases = holdsAny(session.via, ["ACHATS", "ADMIN"]);
  const settings = await loadAchatSettings();
  const now = new Date();
  const today = labDayOf(now);
  const scope = settings.withholding.scope;
  const viewWhere = (vue: string) => purchaseListWhere(purchaseListFilters(new URLSearchParams({ vue })), today, scope);
  const firstOf = (where: ReturnType<typeof viewWhere>, take: number) =>
    showsPurchases
      ? prisma.purchaseInvoice.findMany({ where, orderBy: [{ dueDate: "asc" }, { id: "asc" }], take, include: PURCHASE_INVOICE_INCLUDE })
      : Promise.resolve([]);
  const [items, dueBanner, overdueRows, dueSoonRows, attestationRows, legacyUnpaid] = await Promise.all([
    showsStock ? loadStockOverview({ expiryWarningDays: settings.expiryWarningDays, now }) : Promise.resolve([]),
    // Counts and totals over every invoice to pay (light select).
    showsPurchases ? purchaseDueBanner(today, scope) : Promise.resolve(null),
    firstOf(viewWhere("en_retard"), CARD_LINES),
    firstOf(viewWhere("sous_7j"), CARD_LINES),
    // Lot 7C, the owner's rule of 06/12: « attestation à renseigner » — a
    // national supplier « soumis », to pay, no answer (as the invoices page).
    WITHHOLDING_ANSWER_PER_INVOICE ? firstOf(answerMissingWhere(scope), 8) : Promise.resolve([]),
    // The rule of before (switch off): validity of the supplier's attestation.
    WITHHOLDING_ANSWER_PER_INVOICE
      ? Promise.resolve([])
      : firstOf({ status: "A_PAYER" }, 100_000),
  ]);
  const zero = { count: 0, remaining: 0 };
  const banner = dueBanner ?? { late: zero, soon: zero, total: zero, toAnswer: 0 };
  const view = (rows: typeof overdueRows) => rows.map((invoice) => purchaseInvoiceView(invoice, settings.withholding, now));
  const overdue = view(overdueRows);
  const dueSoon = view(dueSoonRows);

  const lowItems = items.filter((item) => item.low);
  // M4 — the expired first, then those expiring within the window.
  const expiring = items
    .filter((item) => item.expiry)
    .sort((a, b) => (a.expiry!.expiryDay < b.expiry!.expiryDay ? -1 : 1));
  // M5 — the stock's value at the last prices (HT); lot 8: of it, the expired (A4) and the articles to check (A2).
  const totals = stockTotals(items);

  // What is left to pay: net à payer (TTC − retenue) less the payments.
  const unpaidCount = banner.total.count;
  const unpaidTotal = banner.total.remaining;
  const hiddenDue = banner.late.count + banner.soon.count - overdue.length - dueSoon.length;
  // Lot 7C: the invoices waiting for the « Oui / Non » answer; before it (switch
  // off), M7 — the NB of 28/10: the unpaid invoices no valid attestation covers.
  const withoutCertificate = WITHHOLDING_ANSWER_PER_INVOICE
    ? view(attestationRows)
    : view(legacyUnpaid).filter((invoice) => invoice.certificate !== "VALIDE");
  const withoutCertificateCount = WITHHOLDING_ANSWER_PER_INVOICE ? banner.toAnswer : withoutCertificate.length;
  // Each figure opens exactly what it counts (« comme un tri »): the stock,
  // the card below, the supplier invoices still to pay — the ones the
  // amount adds up.
  const unpaidHref = viewHref("/magasin/factures", "a_payer" satisfies PurchaseInvoiceView);

  return (
    <div>
      <PageHeader
        badge={showsStock && showsPurchases ? "Achat & Stock" : showsStock ? "Stock" : "Achats fournisseurs"}
        title="Magasin"
        subtitle={
          showsStock && showsPurchases
            ? "Suivez le stock du laboratoire, les fournisseurs et leurs échéances de paiement."
            : showsStock
              ? "Suivez le stock du laboratoire : niveaux, seuils et péremptions."
              : "Suivez les fournisseurs, leurs factures et leurs échéances de paiement."
        }
      />

      {showsStock && (
        <StockValueNotice outliers={totals.outliers} stockHref="/magasin/stock" canCorrect={holdsAny(session.via, ["ADMIN"])} />
      )}

      <section aria-label="Indicateurs" className="mb-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {showsStock && (
            <>
              <StatCard label="Articles en stock" value={items.length} icon={Boxes} accent="brand" href="/magasin/stock" />
              <StatCard label="Sous le seuil" value={lowItems.length} icon={PackageMinus} accent="amber" href="#sous-seuil" />
              <StatCard label="Péremption à surveiller" value={expiring.length} icon={CalendarX2} accent="amber" href="#peremption" />
              <StatCard
                label={totals.unpriced > 0 ? `Valeur du stock (HT, ${totals.unpriced} sans prix)` : "Valeur du stock (HT)"}
                value={formatCurrency(totals.value)}
                icon={Coins}
                accent="emerald"
                href="/magasin/stock"
                hint={totals.expired > 0 ? `dont périmés : ${formatCurrency(totals.expired)}` : undefined}
              />
            </>
          )}
          {showsPurchases && (
            <>
              <StatCard label="Factures à payer" value={unpaidCount} icon={ReceiptText} accent="blue" href={unpaidHref} />
              <StatCard
                label="Reste à payer"
                value={formatCurrency(unpaidTotal)}
                icon={Clock}
                accent="violet"
                href={unpaidHref}
              />
            </>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {showsStock && (
          <>
            <section id="sous-seuil" aria-labelledby="sous-seuil-title" className="scroll-mt-24">
              <Card className="h-full p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 id="sous-seuil-title" className="section-title">
                    <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
                    Stock sous le seuil
                  </h2>
                  <Link
                    href="/magasin/stock"
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded text-sm font-medium text-brand transition hover:text-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0"
                  >
                    Gérer le stock
                  </Link>
                </div>
                {lowItems.length === 0 ? (
                  <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                    Aucun article sous son seuil — rien à recommander.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100">
                    {lowItems.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-800">{item.name}</p>
                          {item.category && (
                            <p className="text-xs text-slate-500">{item.category}</p>
                          )}
                        </div>
                        <p className="shrink-0 text-sm font-semibold tabular-nums text-amber-700">
                          {item.quantity} / seuil {item.minQuantity} {item.unit}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </section>

            <section id="peremption" aria-labelledby="peremption-title" className="scroll-mt-24">
              <Card className="h-full p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 id="peremption-title" className="section-title">
                    <CalendarX2 className="h-4 w-4 text-amber-500" aria-hidden="true" />
                    Péremption ({settings.expiryWarningDays} jours)
                  </h2>
                  <Link
                    href="/magasin/stock/journal"
                    className="inline-flex min-h-[44px] shrink-0 items-center rounded text-sm font-medium text-brand transition hover:text-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0"
                  >
                    Journal du stock
                  </Link>
                </div>
                {expiring.length === 0 ? (
                  <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                    Rien de périmé ni d&apos;expirant dans les {settings.expiryWarningDays} prochains jours.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100">
                    {expiring.map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-800">{item.name}</p>
                          <p className="text-xs text-slate-500">
                            {item.expiry!.lot ? `Lot ${item.expiry!.lot} · ` : ""}
                            {item.quantity} {item.unit} en stock
                          </p>
                        </div>
                        <p
                          className={`shrink-0 text-sm font-semibold ${
                            item.expiry!.state === "PERIME" ? "text-rose-700" : "text-amber-700"
                          }`}
                        >
                          {EXPIRY_STATE_LABELS[item.expiry!.state]} · {formatDateOnly(new Date(`${item.expiry!.expiryDay}T00:00:00Z`))}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-slate-500">
                  Le stock est suivi par article : les unités les plus anciennes sont supposées sorties les premières.
                </p>
              </Card>
            </section>
          </>
        )}

        {showsPurchases && (
          <>
            <Card className="p-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="section-title">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Échéances fournisseurs ({DUE_SOON_DAYS} jours)
                </h2>
                <Link
                  href="/magasin/factures"
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded text-sm font-medium text-brand transition hover:text-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0"
                >
                  Toutes les factures
                </Link>
              </div>
              {banner.late.count === 0 && banner.soon.count === 0 ? (
                <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                  Aucune échéance dans les {DUE_SOON_DAYS} prochains jours.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {[...overdue, ...dueSoon].map((invoice) => (
                    <li key={invoice.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800">
                          {invoice.supplier.name}
                          <span className="text-slate-400"> · {invoice.number}</span>
                        </p>
                        <p
                          className={`text-xs font-medium ${
                            invoice.due === "RETARD" ? "text-rose-600" : "text-amber-700"
                          }`}
                        >
                          {invoice.due === "RETARD" ? "En retard — " : "Échéance "}
                          {formatDate(new Date(invoice.dueDate))}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-800">
                        {formatCurrency(invoice.remaining)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {(banner.late.count > 0 || banner.soon.count > 0) && (
                <p className="mt-2 text-xs text-slate-500">
                  {banner.late.count} en retard ({formatCurrency(banner.late.remaining)}) · {banner.soon.count} sous{" "}
                  {DUE_SOON_DAYS} jours ({formatCurrency(banner.soon.remaining)})
                  {hiddenDue > 0 && (
                    <>
                      {" "}— {CARD_LINES} premières de chaque affichées, et {hiddenDue} autre{hiddenDue > 1 ? "s" : ""} :{" "}
                      <Link
                        href="/magasin/factures?vue=en_retard"
                        className="font-medium text-brand underline-offset-2 hover:underline"
                      >
                        en retard
                      </Link>
                      {" · "}
                      <Link
                        href="/magasin/factures?vue=sous_7j"
                        className="font-medium text-brand underline-offset-2 hover:underline"
                      >
                        sous {DUE_SOON_DAYS} jours
                      </Link>
                    </>
                  )}
              </p>
            )}
          </Card>

            <Card className="p-5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="section-title">
                  <FileWarning className="h-4 w-4 text-amber-500" aria-hidden="true" />
                  Attestations de régularité fiscale
                </h2>
                <Link
                  href="/magasin/fournisseurs"
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded text-sm font-medium text-brand transition hover:text-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0"
                >
                  Fournisseurs
                </Link>
              </div>
              {withoutCertificateCount === 0 ? (
                <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                  {WITHHOLDING_ANSWER_PER_INVOICE
                    ? "Aucune facture n'attend la réponse « attestation fournie avec la facture »."
                    : "Chaque facture à payer est couverte par une attestation valide."}
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {withoutCertificate.slice(0, 8).map((invoice) => (
                    <li key={invoice.id} className="flex items-center justify-between gap-3 py-2.5">
                      <p className="min-w-0 truncate text-sm font-medium text-slate-800">
                        {invoice.supplier.name}
                        <span className="text-slate-400"> · {invoice.number}</span>
                      </p>
                      <p className="shrink-0 text-xs font-semibold text-amber-700">
                        {WITHHOLDING_ANSWER_PER_INVOICE ? "Attestation à renseigner" : CERTIFICATE_STATE_LABELS[invoice.certificate]}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {withoutCertificateCount > 8 && (
                <p className="mt-2 text-xs text-slate-500">
                  … et {withoutCertificateCount - 8} autre{withoutCertificateCount - 8 > 1 ? "s" : ""}
                  {WITHHOLDING_ANSWER_PER_INVOICE && (
                    <>
                      {" "}:{" "}
                      <Link
                        href="/magasin/factures?vue=attestation"
                        className="font-medium text-brand underline-offset-2 hover:underline"
                      >
                        les voir
                      </Link>
                    </>
                  )}
                  .
                </p>
              )}
              <p className="mt-3 text-xs text-slate-500">
                {WITHHOLDING_ANSWER_PER_INVOICE
                  ? "Fournisseurs nationaux soumis à la retenue : indiquez sur chaque facture si l'attestation l'accompagne (Oui / Non) — le taux de la retenue en dépend, et le paiement attend la réponse."
                  : "L'attestation doit accompagner chaque facture pour appliquer correctement la retenue à la source."}
              </p>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
