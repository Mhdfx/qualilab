"use client";

import { Fragment, useState } from "react";
import Link from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Wallet } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { formatCurrency, formatDecimal } from "@/lib/labels";
import { dueMonthLabel, dueWindowQuery, shiftMonth, type DueWindowOptions, type DueWindowTotals } from "@/lib/purchase-due";
import { AnswerBadge, DueCell, PurchasePaymentForm, day, inputClass, primaryButton, secondaryButton } from "./purchase-shared";
import type { PurchaseInvoiceRow } from "./PurchaseInvoicesManager";

/**
 * « Échéances du mois » (lot 7A, point 3 of 06/12): the month and its
 * options travel in the address (a plain GET form, arrows for the month
 * before / after), the list and its totals come from the server
 * (`loadDueWindow`), the export is the same list in Excel, and « Enregistrer
 * un paiement » is the payment form of /magasin/factures — after it, the
 * page is read again so the row and the totals agree with the database.
 */

const PAGE = "/magasin/factures/echeances";

export function DueMonthView({
  options,
  invalidMonth,
  dueList,
  today,
  partialPayments,
  paymentRequiresCertificate,
  canExport = true,
}: {
  /** Lot 9 (slice S3): the privilege « Exporter les journaux et récapitulatifs Excel » — the export button (its route decides again). */
  canExport?: boolean;
  options: DueWindowOptions;
  invalidMonth: boolean;
  /** Null: more invoices than the dueList holds. */
  dueList: { rows: PurchaseInvoiceRow[]; totals: DueWindowTotals } | null;
  today: string;
  partialPayments: boolean;
  paymentRequiresCertificate: boolean;
}) {
  const router = useRouter();
  const [paying, setPaying] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const label = dueMonthLabel(options.month);
  const href = (month: string) => `${PAGE}?${dueWindowQuery({ ...options, month })}`;
  const exportHref = `/api/purchase-invoices/echeances?${dueWindowQuery(options, { format: "xlsx" })}`;

  return (
    <div>
      <Link href="/magasin/factures" className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-brand hover:underline lg:min-h-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Factures fournisseurs
      </Link>

      <Card className="mb-4 p-4">
        <form
          action={PAGE}
          method="get"
          className="flex flex-wrap items-end gap-3"
          aria-label="Choix du mois et options"
          onChange={(event) => event.currentTarget.requestSubmit()}
        >
          <div className="flex items-end gap-1">
            <Link href={href(shiftMonth(options.month, -1))} className={secondaryButton} aria-label="Mois précédent">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Link>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Mois d&apos;échéance</span>
              <input type="month" name="mois" defaultValue={options.month} required className={`mt-1 ${inputClass}`} />
            </label>
            <Link href={href(shiftMonth(options.month, 1))} className={secondaryButton} aria-label="Mois suivant">
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700 lg:min-h-[40px]">
            <input type="checkbox" name="payees" value="1" defaultChecked={options.includePaid} className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand" />
            Inclure les factures payées
          </label>
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700 lg:min-h-[40px]">
            <input type="checkbox" name="retards" value="1" defaultChecked={options.includeOverdue} className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand" />
            Inclure les retards des mois précédents
          </label>
          <noscript>
            <button type="submit" className={primaryButton}>
              Afficher
            </button>
          </noscript>
          {dueList && canExport && (
            <a href={exportHref} className={`${primaryButton} ml-auto`} download>
              <Download className="h-4 w-4" aria-hidden="true" />
              Exporter (Excel)
            </a>
          )}
        </form>
        {invalidMonth && (
          <p role="alert" className="mt-3 text-sm text-amber-700">
            Mois illisible : le mois en cours est affiché.
          </p>
        )}
      </Card>

      <h2 className="mb-3 text-lg font-semibold text-slate-800">
        Échéances de {label}
        {options.includeOverdue && <span className="text-sm font-normal text-slate-500"> · retards des mois précédents inclus</span>}
        {options.includePaid && <span className="text-sm font-normal text-slate-500"> · factures payées incluses</span>}
      </h2>

      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      )}

      {!dueList ? (
        <Card className="p-10 text-center text-sm text-rose-700">Trop de factures pour ce mois : retirez une option.</Card>
      ) : dueList.rows.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          Aucune facture {options.includePaid ? "" : "à payer "}n&apos;arrive à échéance en {label}.
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <caption className="sr-only">Factures dont l&apos;échéance tombe en {label}</caption>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-3 py-3 font-semibold">Fournisseur</th>
                  <th scope="col" className="px-3 py-3 font-semibold">N°</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Date</th>
                  <th scope="col" className="px-3 py-3 font-semibold text-slate-700">Échéance</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">TTC</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Retenue</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Net à payer</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Déjà payé</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Reste</th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody>
                {dueList.rows.map((invoice) => (
                  <Fragment key={invoice.id}>
                    <tr className="border-b border-slate-100 align-top">
                      <td className="px-3 py-3 font-medium text-slate-800">
                        {invoice.supplier.name}
                        {invoice.importedFrom && <span className="block text-xs font-normal text-slate-500">{invoice.importedFrom}</span>}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-slate-600">{invoice.number}</td>
                      <td className="px-3 py-3 tabular-nums text-slate-600">{day(invoice.issueDay)}</td>
                      <td className="px-3 py-3">
                        <DueCell invoice={invoice} />
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {formatCurrency(invoice.amount)}
                        {invoice.currency && invoice.amountForeign !== null && (
                          <span className="block text-xs text-slate-500">
                            {formatDecimal(invoice.amountForeign, 2)} {invoice.currency}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums text-violet-700">{invoice.withholdingAmount ? formatCurrency(invoice.withholdingAmount) : "—"}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-800">{formatCurrency(invoice.net)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-600">{formatCurrency(invoice.paid)}</td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-900">{formatCurrency(invoice.remaining)}</td>
                      <td className="px-3 py-3 text-right">
                        <span className="block text-xs font-medium text-slate-600">{invoice.statusLabel}</span>
                        <AnswerBadge invoice={invoice} />
                        {invoice.status === "A_PAYER" && invoice.remaining > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setError("");
                              setNotice("");
                              setPaying(paying === invoice.id ? null : invoice.id);
                            }}
                            aria-expanded={paying === invoice.id}
                            className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 lg:min-h-[36px]"
                          >
                            <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                            Enregistrer un paiement
                          </button>
                        )}
                      </td>
                    </tr>
                    {paying === invoice.id && (
                      <tr className="border-b border-slate-100 bg-slate-50/60">
                        <td colSpan={10} className="px-3 py-3">
                          <PurchasePaymentForm
                            invoice={invoice}
                            today={today}
                            partialPayments={partialPayments}
                            paymentRequiresCertificate={paymentRequiresCertificate}
                            onDone={(row) => {
                              setPaying(null);
                              setNotice(row.status === "PAYEE" ? `Facture ${row.number} payée.` : `Paiement enregistré : reste ${formatCurrency(row.remaining)}.`);
                              router.refresh();
                            }}
                            onAnswered={(row) => {
                              setNotice(`Attestation renseignée : net à payer ${formatCurrency(row.net)}.`);
                              router.refresh();
                            }}
                            onError={setError}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-800" data-testid="due-totals">
                  <th scope="row" colSpan={4} className="px-3 py-3 text-left">
                    Total — {dueList.totals.count} facture{dueList.totals.count > 1 ? "s" : ""}
                  </th>
                  <td className="px-3 py-3 text-right tabular-nums">{formatCurrency(dueList.totals.ttc)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-violet-700">{formatCurrency(dueList.totals.withholding)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatCurrency(dueList.totals.net)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatCurrency(dueList.totals.paid)}</td>
                  <td className="px-3 py-3 text-right font-bold tabular-nums" data-testid="due-total-remaining">
                    {formatCurrency(dueList.totals.remaining)}
                  </td>
                  <td className="px-3 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
