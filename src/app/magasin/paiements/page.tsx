import { Download } from "lucide-react";
import Link from "@/components/ui/AppLink";
import { requireRole } from "@/lib/auth";
import { holdsExports } from "@/lib/privilege-gates";
import { prisma } from "@/lib/prisma";
import { labDayOf } from "@/lib/lab-time";
import { formatCurrency, formatDecimal } from "@/lib/labels";
import { formatDateOnly, parseIsoDay } from "@/lib/date-only";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { PURCHASE_PAYMENT_METHODS, PURCHASE_PAYMENT_METHOD_LABELS } from "@/lib/purchase-invoice";
import {
  SUPPLIER_PAYMENTS_PAGE,
  SUPPLIER_PAYMENTS_PATH,
  supplierPaymentFilters,
  supplierPaymentPeriodLabel,
  supplierPaymentQuery,
} from "@/lib/supplier-payments";
import { loadSupplierPayments } from "@/lib/supplier-payments-server";

export const metadata = { title: "Paiements fournisseurs" };

const inputClass = "input-field px-3 text-sm";
const primaryButton =
  "inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 lg:min-h-[40px]";
const day = (iso: string) => formatDateOnly(parseIsoDay(iso) as Date);

/**
 * « Paiements fournisseurs » (lot 7C, RETOUR-LABO-06-12.md §5.3, point 4 of
 * 06/12: « enregistrer et suivre les paiements effectués aux fournisseurs,
 * nationaux et internationaux, avec la possibilité de distinguer les deux
 * types »): the payments recorded on the supplier invoices, filtered by
 * type, supplier, period (a month, or du … au) and mode; totals per type
 * (DH) and per currency; the Excel file of the same list. A plain GET form:
 * the address is the filter.
 */
export default async function PaiementsFournisseursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("ACHATS", "ADMIN");
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (typeof value === "string") params.set(key, value);
  const today = labDayOf(new Date());
  // « du … au » wins only when chosen (`periode=dates`); otherwise the month.
  if (params.get("periode") !== "dates") {
    params.delete("du");
    params.delete("au");
  }
  const parsed = supplierPaymentFilters(params, today);
  const fallback = supplierPaymentFilters(new URLSearchParams(), today);
  const filters = parsed.ok ? parsed.filters : fallback.ok ? fallback.filters : null;
  if (!filters) return null;

  const [list, suppliers] = await Promise.all([
    loadSupplierPayments(filters),
    prisma.supplier.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, archived: true, kind: true } }),
  ]);
  const exportHref = `${SUPPLIER_PAYMENTS_PATH}?${supplierPaymentQuery(filters, { format: "xlsx" })}`;
  const byDates = filters.month === null;

  return (
    <div>
      <PageHeader
        badge="Achat & Stock"
        title="Paiements fournisseurs"
        subtitle="Les paiements enregistrés sur les factures fournisseurs — nationaux en DH, internationaux en devise avec le taux du jour et l'équivalent en DH."
      />

      <Card className="mb-4 p-4">
        <form action={SUPPLIER_PAYMENTS_PAGE} method="get" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6" aria-label="Filtres des paiements">
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Type de fournisseur</span>
            <select name="type" defaultValue={filters.kind === "NATIONAL" ? "national" : filters.kind === "INTERNATIONAL" ? "international" : ""} className={`mt-1 ${inputClass} bg-white`}>
              <option value="">Tous</option>
              <option value="national">National</option>
              <option value="international">International</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Fournisseur</span>
            <select name="fournisseur" defaultValue={filters.supplierId ?? ""} className={`mt-1 ${inputClass} bg-white`}>
              <option value="">Tous</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                  {supplier.kind === "INTERNATIONAL" ? " (international)" : ""}
                  {supplier.archived ? " (archivé)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Période</span>
            <select name="periode" defaultValue={byDates ? "dates" : "mois"} className={`mt-1 ${inputClass} bg-white`}>
              <option value="mois">Un mois</option>
              <option value="dates">Du … au …</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Mois (si « un mois »)</span>
            <input type="month" name="mois" defaultValue={filters.month ?? filters.from.slice(0, 7)} className={`mt-1 ${inputClass}`} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Du</span>
              <input type="date" name="du" defaultValue={filters.from} className={`mt-1 ${inputClass}`} />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Au</span>
              <input type="date" name="au" defaultValue={filters.until} className={`mt-1 ${inputClass}`} />
            </label>
          </div>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Mode</span>
            <select name="mode" defaultValue={filters.method ?? ""} className={`mt-1 ${inputClass} bg-white`}>
              <option value="">Tous</option>
              {PURCHASE_PAYMENT_METHODS.map((mode) => (
                <option key={mode} value={mode}>
                  {PURCHASE_PAYMENT_METHOD_LABELS[mode]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-6">
            <button type="submit" className={primaryButton}>
              Afficher
            </button>
            {list && holdsExports(session) && (
              <a href={exportHref} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-brand bg-white px-4 text-sm font-semibold text-brand transition hover:bg-brand/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-[40px]" download>
                <Download className="h-4 w-4" aria-hidden="true" />
                Exporter (Excel)
              </a>
            )}
          </div>
        </form>
        {!parsed.ok && (
          <p role="alert" className="mt-3 text-sm text-amber-700">
            {parsed.error} Le mois en cours est affiché.
          </p>
        )}
      </Card>

      <h2 className="mb-3 text-lg font-semibold text-slate-800">Paiements {supplierPaymentPeriodLabel(filters)}</h2>

      {!list ? (
        <Card className="p-10 text-center text-sm text-rose-700">Trop de paiements sur cette période : réduisez-la.</Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="payment-totals">
            <Card className="p-4">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Total payé</span>
              <span className="mt-1 block text-lg font-bold tabular-nums text-slate-900" data-testid="payments-total">{formatCurrency(list.totals.total)}</span>
              <span className="block text-xs text-slate-500">
                {list.totals.count} paiement{list.totals.count > 1 ? "s" : ""}
              </span>
            </Card>
            <Card className="p-4">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Par type (DH)</span>
              <ul className="mt-1 space-y-0.5 text-sm">
                {list.totals.byKind.map((line) => (
                  <li key={line.kind} className="flex justify-between gap-3" data-testid={`total-kind-${line.kind}`}>
                    <span>
                      {line.label} ({line.count})
                    </span>
                    <span className="font-semibold tabular-nums">{formatCurrency(line.amount)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-4">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Par devise</span>
              <ul className="mt-1 space-y-0.5 text-sm">
                {list.totals.byCurrency.length === 0 && <li className="text-slate-500">—</li>}
                {list.totals.byCurrency.map((line) => (
                  <li key={line.currency} className="flex justify-between gap-3" data-testid={`total-currency-${line.currency}`}>
                    <span>
                      {line.currency} ({line.count})
                    </span>
                    <span className="text-right font-semibold tabular-nums">
                      {line.currency === "DH" ? formatCurrency(line.amount) : `${formatDecimal(line.amount, 2)} ${line.currency}`}
                      {line.currency !== "DH" && <span className="block text-xs font-normal text-slate-500">≈ {formatCurrency(line.amountDh)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {list.legacyPaidCount > 0 && (
            <p className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600" data-testid="legacy-note">
              {list.legacyPaidCount} facture{list.legacyPaidCount > 1 ? "s" : ""} marquée{list.legacyPaidCount > 1 ? "s" : ""} « payée{list.legacyPaidCount > 1 ? "s" : ""} » sur la période sans paiement détaillé (reprise du journal, ou avant le suivi des paiements) : ce ne sont pas des paiements enregistrés, elles ne sont pas comptées ci-dessus.
            </p>
          )}

          {list.rows.length === 0 ? (
            <Card className="p-10 text-center text-sm text-slate-500">Aucun paiement enregistré pour ces filtres.</Card>
          ) : (
            <Card className="overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <caption className="sr-only">Paiements fournisseurs {supplierPaymentPeriodLabel(filters)}</caption>
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <th scope="col" className="px-3 py-3 font-semibold">Date</th>
                      <th scope="col" className="px-3 py-3 font-semibold">Fournisseur</th>
                      <th scope="col" className="px-3 py-3 font-semibold">Type</th>
                      <th scope="col" className="px-3 py-3 font-semibold">N° facture</th>
                      <th scope="col" className="px-3 py-3 font-semibold">Mode</th>
                      <th scope="col" className="px-3 py-3 font-semibold">Référence</th>
                      <th scope="col" className="px-3 py-3 text-right font-semibold">Montant en devise</th>
                      <th scope="col" className="px-3 py-3 font-semibold">Devise</th>
                      <th scope="col" className="px-3 py-3 text-right font-semibold">Taux</th>
                      <th scope="col" className="px-3 py-3 text-right font-semibold">Montant DH</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((row) => (
                      <tr key={row.id} className="border-b border-slate-100 last:border-0" data-testid="payment-row">
                        <td className="px-3 py-2.5 tabular-nums text-slate-600">{day(row.paidOn)}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-800">{row.supplier}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.kindLabel}</td>
                        <td className="px-3 py-2.5 font-mono text-xs">
                          <Link href={`/magasin/factures?fournisseur=${encodeURIComponent(row.supplierId)}&q=${encodeURIComponent(row.invoiceNumber)}`} className="inline-flex min-h-[44px] min-w-[44px] items-center text-brand hover:underline lg:min-h-0">
                            {row.invoiceNumber}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{row.methodLabel}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.reference}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{row.amountForeign !== null ? formatDecimal(row.amountForeign, 2) : ""}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.currency ?? ""}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{row.exchangeRate !== null ? formatDecimal(row.exchangeRate, 4) : ""}</td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{formatCurrency(row.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
