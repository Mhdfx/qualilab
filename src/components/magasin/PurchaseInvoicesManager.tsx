"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "@/components/ui/AppLink";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Download,
  FileWarning,
  Pencil,
  ReceiptText,
  RotateCcw,
  Search,
  Wallet,
} from "lucide-react";
import type { PaymentMode } from "@/generated/prisma/enums";
import { Card } from "@/components/ui/Card";
import { formatCurrency, formatDate, formatDecimal } from "@/lib/labels";
import { parseIsoDay } from "@/lib/date-only";
import type { DueState } from "@/lib/stock";
import { DUE_SOON_DAYS } from "@/lib/stock";
import { PURCHASE_PAYMENT_METHOD_LABELS, type PurchaseStatus } from "@/lib/purchase-invoice";
import { computedDueDay, termLabel, type DueBadge, type DueSummaryLine } from "@/lib/purchase-due";
import { AnswerBadge, CertificateAnswerForm, DueCell, PurchasePaymentForm, day, inputClass, primaryButton, secondaryButton, send } from "./purchase-shared";
import {
  CERTIFICATE_ANSWER_LABELS,
  CERTIFICATE_QUESTION,
  CERTIFICATE_STATE_LABELS,
  SUPPLIER_KIND_LABELS,
  WITHHOLDING_BASE_LABELS,
  answerRate,
  answerRuleApplies,
  type CertificateAnswerCode,
  type SupplierKindCode,
  certificateEndDay,
  certificateState,
  netToPay,
  parseRate,
  proposedWithholdingRate,
  withholdingAmountFor,
  withholdingApplies,
  withholdingRefusal,
  type CertificateState,
  type WithholdingSettings,
} from "@/lib/withholding";
import { monthOf, purchaseJournalHref } from "@/lib/purchase-journal";

/**
 * Supplier invoices (lot 3D, RETOUR-LABO-28-10.md M1, M2, M6, M7): recorded
 * with their HT, VAT and TTC, the attestation de régularité fiscale and the
 * retenue à la source; paid in one or several payments (day, method,
 * reference); corrected or cancelled (« Annuler la saisie ») while nothing
 * is paid. The list is filtered and paged without a ceiling; the « Journal
 * des achats » exports a month or a year. Lot 7A (RETOUR-LABO-06-12.md
 * §3): the due date is computed from the supplier's term and recomputed
 * live in the form (« Modifier l'échéance » = an explicit exception), shown
 * second in the list with its badge (`dueBadge`, the laboratory's day), the
 * banner above the list and the link to « Échéances du mois ».
 */

export type PurchasePaymentRow = {
  id: string;
  paidOn: string;
  amount: number;
  method: PaymentMode;
  reference: string | null;
  /** Lot 7C — a payment in a foreign currency (`amount` = its DH equivalent); null = in DH. */
  currency: string | null;
  amountForeign: number | null;
  exchangeRate: number | null;
};

export type PurchaseInvoiceRow = {
  id: string;
  number: string;
  label: string | null;
  amount: number;
  amountHT: number | null;
  vatRate: number | null;
  vatAmount: number | null;
  currency: string | null;
  amountForeign: number | null;
  exchangeRate: number | null;
  issueDate: string;
  dueDate: string;
  issueDay: string;
  dueDay: string;
  status: PurchaseStatus;
  statusLabel: string;
  due: DueState;
  /** Lot 7A — the badge, judged on the laboratory's day. */
  dueBadge: DueBadge;
  /** Lot 7A — the term kept at the recording; null = before lot 7 or imported. */
  paymentTermDays: number | null;
  /** Lot 7A — false = computed, true = typed by hand, null = before lot 7 or imported. */
  dueDateManual: boolean | null;
  /** Lot 7A — the computed day when it differs from the one stored (never rewritten). */
  dueGap: { computedDay: string; days: number } | null;
  paidAt: string | null;
  paymentMethod: PaymentMode | null;
  paymentReference: string | null;
  taxCertificateProvided: boolean | null;
  taxCertificateDay: string | null;
  certificate: CertificateState;
  withholdingRate: number | null;
  withholdingAmount: number | null;
  net: number;
  paid: number;
  remaining: number;
  correctable: boolean;
  correctedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** Lot 6B — « Reprise du journal des achats (…) »; null = typed on the screen. */
  importedFrom: string | null;
  payments: PurchasePaymentRow[];
  supplier: { id: string; name: string; kind: SupplierKindCode };
  /** Lot 7C — « attestation fournie avec cette facture : Oui / Non »; null = not answered. */
  taxCertificateAnswer: CertificateAnswerCode | null;
  /** Lot 7C — the owner's rule asks the answer for this supplier (national « soumis »). */
  byAnswer: boolean;
  /** Lot 7C — « attestation à renseigner »: no payment until answered. */
  answerMissing: boolean;
  /** Lot 7C — paid in its currency: the balance in it, the « écart de change »; null = in DH. */
  foreign: { currency: string; amount: number; paid: number; remaining: number; exchangeGap: number | null } | null;
};

export type SupplierOption = {
  id: string;
  name: string;
  archived: boolean;
  paymentTermDays: number;
  withholdingSubject: boolean;
  taxCertificateDay: string | null;
  taxCertificateValidUntil: string | null;
  /** Lot 7C — national / international, and an international supplier's usual currency. */
  kind: SupplierKindCode;
  currency: string | null;
};

type Summary = { unpaidCount: number; paidCount: number; remaining: number };
type DueBanner = { late: DueSummaryLine; soon: DueSummaryLine; total: DueSummaryLine; toAnswer?: number };
type ListPage = { items: PurchaseInvoiceRow[]; nextCursor: string | null; summary: Summary; due: DueBanner };
type Filters = { vue: string; fournisseur: string; periode: string; q: string; tri: string };
type Settings = { defaultVatRate: number; withholding: WithholdingSettings };

const toNumber = (value: string) => Number(value.trim().replace(/\s/g, "").replace(",", "."));
const cents = (value: number) => Math.round(value * 100);

function query(filters: Filters, cursor?: string | null) {
  const params = new URLSearchParams({ paged: "1" });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (cursor) params.set("cursor", cursor);
  return `/api/purchase-invoices?${params.toString()}`;
}

export function PurchaseInvoicesManager({
  initial,
  initialFilters,
  suppliers,
  settings,
  today,
  dueAuto,
  journalLabLayout,
  partialPayments,
  paymentRequiresCertificate,
  answerPerInvoice,
  canExport = true,
}: {
  initial: ListPage;
  initialFilters: Filters;
  suppliers: SupplierOption[];
  settings: Settings;
  /** The lab's today, « AAAA-MM-JJ ». */
  today: string;
  /** `PURCHASE_DUE_AUTO` (lab-proposals.ts). */
  dueAuto: boolean;
  /** `PURCHASE_JOURNAL_LAB_LAYOUT` (lab-proposals.ts): the two exports of lot 7B. */
  journalLabLayout: boolean;
  /** `PURCHASE_PARTIAL_PAYMENTS` (lab-proposals.ts). */
  partialPayments: boolean;
  /** `PAYMENT_REQUIRES_TAX_CERTIFICATE` (lab-proposals.ts). */
  paymentRequiresCertificate: boolean;
  /** `WITHHOLDING_ANSWER_PER_INVOICE` (lab-proposals.ts): the owner's rule of lot 7C. */
  answerPerInvoice: boolean;
  /** Lot 9 (slice S3): the privilege « Exporter les journaux et récapitulatifs Excel » — the export button (its route decides again). */
  canExport?: boolean;
}) {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [page, setPage] = useState<ListPage>(initial);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<{ id: string; panel: Panel } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const activeSuppliers = suppliers.filter((supplier) => !supplier.archived);

  const load = useCallback(async (next: Filters) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(query(next));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Chargement impossible.");
      setPage(data);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  async function loadMore() {
    if (!page.nextCursor || loading) return;
    setLoading(true);
    try {
      const response = await fetch(query(filters, page.nextCursor));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Chargement impossible.");
      setPage((current) => ({ items: [...current.items, ...data.items], nextCursor: data.nextCursor, summary: data.summary, due: data.due }));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function applyFilters(next: Filters) {
    setFilters(next);
    setOpen(null);
    void load(next);
  }

  /** A changed invoice replaces its row in place (the pages loaded stay); the totals are re-read. */
  function replaced(row: PurchaseInvoiceRow, message: string, keepOpen = false) {
    setNotice(message);
    if (!keepOpen) setOpen(null);
    setPage((current) => ({ ...current, items: current.items.map((item) => (item.id === row.id ? row : item)) }));
    void fetch(`${query(filters)}&limit=1`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: ListPage | null) => {
        if (data) setPage((current) => ({ ...current, summary: data.summary, due: data.due }));
      })
      .catch(() => undefined);
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500" aria-live="polite">
          {page.summary.unpaidCount} à payer · reste{" "}
          <span className="font-semibold text-slate-700">{formatCurrency(page.summary.remaining)}</span> ·{" "}
          {page.summary.paidCount} payée{page.summary.paidCount > 1 ? "s" : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/magasin/factures/echeances"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-brand/30 bg-white px-4 text-sm font-semibold text-brand transition hover:border-brand hover:bg-brand/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 lg:min-h-[40px]"
          >
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
            Échéances du mois
          </Link>
          <button
            type="button"
            onClick={() => {
              setCreating((current) => !current);
              setNotice("");
            }}
            disabled={activeSuppliers.length === 0}
            className={primaryButton}
          >
            <ReceiptText className="h-4 w-4" aria-hidden="true" />
            {creating ? "Fermer" : "Nouvelle facture"}
          </button>
        </div>
      </div>

      <DueBannerTiles due={page.due} active={filters.vue} />
      {answerPerInvoice && (page.due.toAnswer ?? 0) > 0 && (
        <Link
          href="/magasin/factures?vue=attestation"
          data-testid="banner-to-answer"
          aria-current={filters.vue === "attestation" ? "true" : undefined}
          className={`mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 transition hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${filters.vue === "attestation" ? "ring-2 ring-brand/40" : ""}`}
        >
          <FileWarning className="h-4 w-4" aria-hidden="true" />
          <span className="font-semibold">
            {page.due.toAnswer} facture{(page.due.toAnswer ?? 0) > 1 ? "s" : ""} : attestation à renseigner
          </span>
          <span>— fournisseurs nationaux soumis à la retenue : répondez Oui / Non avant tout paiement.</span>
        </Link>
      )}

      {activeSuppliers.length === 0 && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Créez d&apos;abord un fournisseur — chaque facture s&apos;y rattache.
        </p>
      )}

      {canExport && <ExportPanel today={today} labLayout={journalLabLayout} />}

      {/* Keyed by the number searched: a filter set from outside (a new invoice) is shown in the box. */}
      <FilterBar key={filters.q} filters={filters} suppliers={suppliers} onApply={applyFilters} />

      {creating && (
        <InvoiceForm
          suppliers={activeSuppliers}
          settings={settings}
          today={today}
          dueAuto={dueAuto}
          answerPerInvoice={answerPerInvoice}
          onDone={(row) => {
            setCreating(false);
            // Audit 06/12: the list (by due date, the late ones first) could hide the new
            // invoice past its first page — it is shown alone, the filters say how to go back.
            applyFilters({ vue: "", fournisseur: row.supplier.id, periode: "", q: row.number, tri: filters.tri });
            setNotice(`Facture ${row.number} enregistrée — affichée ci-dessous (filtres fournisseur et n°) ; videz-les pour revenir à toute la liste.`);
          }}
          onError={setError}
        />
      )}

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

      {page.items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          {filters.vue === "a_payer"
            ? "Aucune facture fournisseur à payer."
            : Object.values(filters).some(Boolean)
              ? "Aucune facture ne correspond à ces filtres."
              : "Aucune facture fournisseur enregistrée."}
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-4 py-3 font-semibold">Fournisseur</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-slate-700">Échéance</th>
                  <th scope="col" className="px-4 py-3 font-semibold">N°</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Montant</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Reste</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((invoice) => (
                  <InvoiceRow
                    key={invoice.id}
                    invoice={invoice}
                    answerPerInvoice={answerPerInvoice}
                    open={open?.id === invoice.id ? open.panel : null}
                    onOpen={(panel) => {
                      setNotice("");
                      setError("");
                      setOpen(open?.id === invoice.id && open.panel === panel ? null : { id: invoice.id, panel });
                    }}
                    onReopen={async () => {
                      const count = invoice.payments.length;
                      const question =
                        count > 0
                          ? `Rouvrir la facture ${invoice.number} ? ${count > 1 ? `Ses ${count} paiements seront annulés` : "Son paiement sera annulé"} (jour, mode et référence).`
                          : `Rouvrir la facture ${invoice.number} ? Elle redevient à payer.`;
                      if (!window.confirm(question)) return;
                      const result = await send(`/api/purchase-invoices/${invoice.id}`, "PATCH", { status: "A_PAYER" });
                      if (!result.ok) setError(result.error);
                      else replaced(result.data as PurchaseInvoiceRow, `Facture ${invoice.number} rouverte : ses paiements sont annulés.`);
                    }}
                    panel={
                      open?.id === invoice.id ? (
                        open.panel === "pay" ? (
                          <PurchasePaymentForm
                            invoice={invoice}
                            today={today}
                            partialPayments={partialPayments}
                            paymentRequiresCertificate={paymentRequiresCertificate}
                            onDone={(row) => replaced(row, row.status === "PAYEE" ? `Facture ${row.number} payée.` : `Paiement enregistré : reste ${formatCurrency(row.remaining)}.`)}
                            onAnswered={(row) => replaced(row, `Attestation renseignée : net à payer ${formatCurrency(row.net)}.`, true)}
                            onError={setError}
                          />
                        ) : open.panel === "answer" ? (
                          <CertificateAnswerForm
                            invoice={invoice}
                            onDone={(row) => replaced(row, `Attestation renseignée (${row.taxCertificateAnswer ? CERTIFICATE_ANSWER_LABELS[row.taxCertificateAnswer] : ""}) : net à payer ${formatCurrency(row.net)}.`)}
                            onError={setError}
                          />
                        ) : open.panel === "correct" ? (
                          <InvoiceForm
                            invoice={invoice}
                            suppliers={suppliers.filter((supplier) => !supplier.archived || supplier.id === invoice.supplier.id)}
                            settings={settings}
                            today={today}
                            dueAuto={dueAuto}
                            answerPerInvoice={answerPerInvoice}
                            onDone={(row) => replaced(row, `Facture ${row.number} corrigée.`)}
                            onError={setError}
                          />
                        ) : open.panel === "cancel" ? (
                          <CancelForm invoice={invoice} onDone={(row) => replaced(row, `Saisie de la facture ${row.number} annulée.`)} onError={setError} />
                        ) : (
                          <PaymentsList invoice={invoice} onDone={(row) => replaced(row, "Paiement annulé.")} onError={setError} />
                        )
                      ) : null
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
          {page.nextCursor && (
            <div className="border-t border-slate-100 p-3 text-center">
              <button type="button" onClick={loadMore} disabled={loading} className={secondaryButton}>
                {loading ? "Chargement…" : "Afficher plus de factures"}
              </button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

/**
 * The journal's export. Lot 7B (point 2 of 06/12, `PURCHASE_JOURNAL_LAB_LAYOUT`
 * on): two buttons for the same period — « Exporter le journal des achats »,
 * the laboratory's own file (its 13 columns, nothing added), and « Journal
 * détaillé », ours (retenue, devise, reste à payer…). Off: the one export of
 * before lot 7.
 */
function ExportPanel({ today, labLayout }: { today: string; labLayout: boolean }) {
  const [mode, setMode] = useState<"mois" | "annee" | "tout">("mois");
  const [month, setMonth] = useState(monthOf(today));
  const [year, setYear] = useState(today.slice(0, 4));
  const period = mode === "mois" ? { mois: month } : mode === "annee" ? { annee: year } : {};
  const href = purchaseJournalHref(period);
  const invalid = (mode === "mois" && !month) || (mode === "annee" && !/^\d{4}$/.test(year));
  if (labLayout) {
    return (
      <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <summary className="-my-3 cursor-pointer py-3 text-sm font-medium text-slate-700 sm:my-0 sm:py-0">Exporter le journal des achats (Excel)</summary>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <PeriodFields mode={mode} setMode={setMode} month={month} setMonth={setMonth} year={year} setYear={setYear} />
          <ExportLink href={purchaseJournalHref({ ...period, format: "journal" })} disabled={invalid} primary label="Exporter le journal des achats" />
          <ExportLink href={purchaseJournalHref({ ...period, format: "detaille" })} disabled={invalid} label="Journal détaillé" />
        </div>
        <ul className="mt-2 space-y-1 text-xs text-slate-500">
          <li>
            <span className="font-medium text-slate-700">Journal des achats</span> : le format de votre fichier « Journal Achat » — ses 13
            colonnes, dans leur ordre, une seule feuille, rien d&apos;ajouté ; les factures reprises de votre fichier gardent leurs cellules
            d&apos;origine.
          </li>
          <li>
            <span className="font-medium text-slate-700">Journal détaillé</span> (usage interne) : les mêmes factures avec la retenue à la
            source, la devise, le net à payer, le reste à payer et l&apos;attestation, une ligne de totaux, et les feuilles « Retenues à la
            source » et « Paiements ».
          </li>
        </ul>
      </details>
    );
  }
  return (
    <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
      <summary className="-my-3 cursor-pointer py-3 text-sm font-medium text-slate-700 sm:my-0 sm:py-0">Exporter le journal des achats (Excel)</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Période</span>
          <select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)} className={`mt-1 ${inputClass} bg-white`}>
            <option value="mois">Un mois</option>
            <option value="annee">Une année</option>
            <option value="tout">Toutes les factures</option>
          </select>
        </label>
        {mode === "mois" && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Mois</span>
            <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={`mt-1 ${inputClass}`} />
          </label>
        )}
        {mode === "annee" && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Année</span>
            <input value={year} onChange={(event) => setYear(event.target.value)} inputMode="numeric" maxLength={4} className={`mt-1 ${inputClass} w-24`} />
          </label>
        )}
        {(mode === "mois" && !month) || (mode === "annee" && !/^\d{4}$/.test(year)) ? (
          <button type="button" disabled className={primaryButton}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Télécharger
          </button>
        ) : (
          <a href={href} className={primaryButton}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Télécharger
          </a>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Les 13 colonnes de votre modèle, dans leur ordre, puis la retenue à la source, le net à payer et l&apos;attestation ; une feuille
        « Retenues à la source » et une feuille « Paiements ».
      </p>
    </details>
  );
}

type PeriodMode = "mois" | "annee" | "tout";

function PeriodFields({
  mode,
  setMode,
  month,
  setMonth,
  year,
  setYear,
}: {
  mode: PeriodMode;
  setMode: (mode: PeriodMode) => void;
  month: string;
  setMonth: (month: string) => void;
  year: string;
  setYear: (year: string) => void;
}) {
  return (
    <>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Période</span>
        <select value={mode} onChange={(event) => setMode(event.target.value as PeriodMode)} className={`mt-1 ${inputClass} bg-white`}>
          <option value="mois">Un mois</option>
          <option value="annee">Une année</option>
          <option value="tout">Toutes les factures</option>
        </select>
      </label>
      {mode === "mois" && (
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Mois</span>
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
      )}
      {mode === "annee" && (
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Année</span>
          <input value={year} onChange={(event) => setYear(event.target.value)} inputMode="numeric" maxLength={4} className={`mt-1 ${inputClass} w-24`} />
        </label>
      )}
    </>
  );
}

function ExportLink({ href, disabled, primary = false, label }: { href: string; disabled: boolean; primary?: boolean; label: string }) {
  const className = primary
    ? primaryButton
    : "inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-brand bg-white px-4 text-sm font-semibold text-brand transition hover:bg-brand/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50 lg:min-h-[40px]";
  const content = (
    <>
      <Download className="h-4 w-4" aria-hidden="true" />
      {label}
    </>
  );
  return disabled ? (
    <button type="button" disabled className={className}>
      {content}
    </button>
  ) : (
    <a href={href} className={className}>
      {content}
    </a>
  );
}

function FilterBar({ filters, suppliers, onApply }: { filters: Filters; suppliers: SupplierOption[]; onApply: (next: Filters) => void }) {
  const [q, setQ] = useState(filters.q);
  const set = (patch: Partial<Filters>) => onApply({ ...filters, ...patch });
  return (
    <form
      className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
      onSubmit={(event) => {
        event.preventDefault();
        set({ q: q.trim() });
      }}
      aria-label="Filtres des factures"
    >
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Statut</span>
        <select value={filters.vue} onChange={(event) => set({ vue: event.target.value })} className={`mt-1 ${inputClass} bg-white`}>
          <option value="">Toutes (sauf annulées)</option>
          <option value="a_payer">À payer</option>
          <option value="en_retard">En retard</option>
          <option value="sous_7j">À échoir sous {DUE_SOON_DAYS} jours</option>
          <option value="attestation">Attestation à renseigner</option>
          <option value="payees">Payées</option>
          <option value="annulees">Saisies annulées</option>
        </select>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Fournisseur</span>
        <select value={filters.fournisseur} onChange={(event) => set({ fournisseur: event.target.value })} className={`mt-1 ${inputClass} bg-white`}>
          <option value="">Tous</option>
          {suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
              {supplier.archived ? " (archivé)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Mois de la facture</span>
        <input type="month" value={filters.periode} onChange={(event) => set({ periode: event.target.value })} className={`mt-1 ${inputClass}`} />
      </label>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Trier par</span>
        <select value={filters.tri} onChange={(event) => set({ tri: event.target.value })} className={`mt-1 ${inputClass} bg-white`}>
          <option value="">Échéance, proche d&apos;abord</option>
          <option value="echeance_desc">Échéance, lointaine d&apos;abord</option>
          <option value="date_desc">Date, récente d&apos;abord</option>
          <option value="date_asc">Date, ancienne d&apos;abord</option>
        </select>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">N° de facture</span>
        <span className="mt-1 flex gap-2">
          <input value={q} onChange={(event) => setQ(event.target.value)} className={inputClass} placeholder="Rechercher" />
          <button type="submit" className={secondaryButton} aria-label="Rechercher le numéro">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      </label>
    </form>
  );
}

function InvoiceRow({
  invoice,
  open,
  onOpen,
  onReopen,
  panel,
  answerPerInvoice,
}: {
  invoice: PurchaseInvoiceRow;
  /** `WITHHOLDING_ANSWER_PER_INVOICE`. */
  answerPerInvoice: boolean;
  open: Panel | null;
  onOpen: (panel: Panel) => void;
  onReopen: () => void;
  panel: React.ReactNode;
}) {
  const cancelled = invoice.status === "ANNULEE";
  return (
    <>
      <tr className={`border-b border-slate-100 align-top last:border-0 ${cancelled ? "bg-slate-50 text-slate-400" : ""}`}>
        <td className="px-4 py-3 font-medium text-slate-800">
          {invoice.supplier.name}
          {invoice.label && <span className="block text-xs font-normal text-slate-500">{invoice.label}</span>}
          <span className="block text-xs font-normal text-slate-500">Facture du {day(invoice.issueDay)}</span>
          {invoice.importedFrom && <span className="block text-xs font-normal text-slate-500">{invoice.importedFrom}</span>}
          {invoice.supplier.kind === "INTERNATIONAL" && (
            <span className="mt-1 mr-1 inline-flex rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200">
              {SUPPLIER_KIND_LABELS.INTERNATIONAL}
            </span>
          )}
          {!cancelled && <AnswerBadge invoice={invoice} />}
          {/* Lot 7C: under the owner's rule the answer badge says it for the national « soumis »; the others are
              not concerned (audit 06/12) — the validity badge is the rule of before (switch off). */}
          {!answerPerInvoice && invoice.certificate !== "VALIDE" && !cancelled && (
            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              <FileWarning className="h-3 w-3" aria-hidden="true" />
              {CERTIFICATE_STATE_LABELS[invoice.certificate]}
            </span>
          )}
        </td>
        <td className="px-4 py-3">
          <DueCell invoice={invoice} />
        </td>
        <td className="px-4 py-3 font-mono text-xs text-slate-600">
          {invoice.number}
          {invoice.correctedAt && <span className="block font-sans text-[11px] text-slate-400">corrigée</span>}
        </td>
        <td className="px-4 py-3 text-right tabular-nums">
          <span className="font-semibold text-slate-800">{formatCurrency(invoice.amount)}</span>
          {invoice.amountHT !== null && (
            <span className="block text-xs text-slate-500">
              HT {formatCurrency(invoice.amountHT)} · TVA {formatCurrency(invoice.vatAmount ?? 0)}
            </span>
          )}
          {invoice.currency && invoice.amountForeign !== null && (
            <span className="block text-xs text-slate-500">
              {formatDecimal(invoice.amountForeign, 2)} {invoice.currency}
            </span>
          )}
          {invoice.withholdingAmount !== null && invoice.withholdingAmount > 0 && (
            <span className="block text-xs text-violet-700">
              Retenue {formatCurrency(invoice.withholdingAmount)} · net {formatCurrency(invoice.net)}
            </span>
          )}
          {invoice.foreign?.exchangeGap !== null && invoice.foreign?.exchangeGap !== undefined && invoice.foreign.exchangeGap !== 0 && (
            <span className="block text-xs text-slate-500" title="Différence entre le DH payé (taux des jours de paiement) et le DH de la facture — information, rien de comptabilisé.">
              écart de change {invoice.foreign.exchangeGap > 0 ? "+" : ""}
              {formatCurrency(invoice.foreign.exchangeGap)}
            </span>
          )}
        </td>
        <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-800">
          {cancelled ? "—" : formatCurrency(invoice.remaining)}
          {!cancelled && invoice.foreign && invoice.status === "A_PAYER" && (
            <span className="block text-xs font-normal text-slate-500">
              {formatDecimal(invoice.foreign.remaining, 2)} {invoice.foreign.currency}
            </span>
          )}
        </td>
        <td className="px-4 py-3 text-right">
          <StatusBadge invoice={invoice} />
          <div className="mt-2 flex flex-wrap justify-end gap-1.5">
            {invoice.byAnswer && invoice.status !== "ANNULEE" && (invoice.answerMissing || invoice.taxCertificateAnswer === null || (invoice.status === "A_PAYER" && invoice.payments.length === 0)) && (
              <button type="button" onClick={() => onOpen("answer")} aria-expanded={open === "answer"} className={secondaryButton}>
                <FileWarning className="h-3.5 w-3.5" aria-hidden="true" />
                {invoice.taxCertificateAnswer === null ? "Renseigner l'attestation" : "Changer la réponse"}
              </button>
            )}
            {invoice.status === "A_PAYER" && (
              <button type="button" onClick={() => onOpen("pay")} aria-expanded={open === "pay"} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white lg:min-h-[36px] transition hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                Payer
              </button>
            )}
            {invoice.payments.length > 0 && (
              <button type="button" onClick={() => onOpen("payments")} aria-expanded={open === "payments"} className={secondaryButton}>
                Paiements ({invoice.payments.length})
              </button>
            )}
            {invoice.correctable && (
              <>
                <button type="button" onClick={() => onOpen("correct")} aria-expanded={open === "correct"} className={secondaryButton}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Corriger
                </button>
                <button type="button" onClick={() => onOpen("cancel")} aria-expanded={open === "cancel"} className={secondaryButton}>
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  Annuler la saisie
                </button>
              </>
            )}
            {invoice.status === "PAYEE" && (
              <button type="button" onClick={onReopen} aria-label={`Rouvrir la facture ${invoice.number}`} title="Rouvrir (annule ses paiements)" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1.5 text-slate-400 lg:min-h-0 lg:min-w-0 transition hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </td>
      </tr>
      {panel && (
        <tr className="border-b border-slate-100 bg-slate-50/60">
          <td colSpan={6} className="px-4 py-3">
            {panel}
          </td>
        </tr>
      )}
    </>
  );
}

function StatusBadge({ invoice }: { invoice: PurchaseInvoiceRow }) {
  if (invoice.status === "ANNULEE") {
    return (
      <span title={invoice.cancelReason ?? undefined} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
        Saisie annulée
      </span>
    );
  }
  if (invoice.status === "PAYEE") {
    // The last payment's day; an invoice paid before lot 3D: the instant of its click, on the lab's clock.
    const lastPaid = invoice.payments.at(-1)?.paidOn;
    const paidLabel = lastPaid ? day(lastPaid) : invoice.paidAt ? formatDate(invoice.paidAt) : "";
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Payée{paidLabel ? ` le ${paidLabel}` : ""}
        {invoice.paymentMethod ? ` · ${PURCHASE_PAYMENT_METHOD_LABELS[invoice.paymentMethod]}` : ""}
      </span>
    );
  }
  if (invoice.statusLabel === "Partiellement payée") {
    return (
      <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-sky-200">
        Partiellement payée · {formatCurrency(invoice.paid)}
      </span>
    );
  }
  return <span className="text-xs font-medium text-slate-500">{invoice.statusLabel}</span>;
}

/**
 * Lot 7A — the banner above the list: every invoice still to pay, whatever
 * the filters; each tile filters the list.
 */
function DueBannerTiles({ due, active }: { due: DueBanner; active: string }) {
  const tiles = [
    { vue: "en_retard", title: "En retard", line: due.late, tone: "border-rose-200 bg-rose-50/70 text-rose-800" },
    { vue: "sous_7j", title: `À échoir sous ${DUE_SOON_DAYS} jours`, line: due.soon, tone: "border-amber-200 bg-amber-50/70 text-amber-900" },
    { vue: "a_payer", title: "Total à payer", line: due.total, tone: "border-slate-200 bg-white text-slate-800" },
  ];
  return (
    <nav aria-label="Échéances des factures à payer" className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {tiles.map((tile) => (
        <Link
          key={tile.vue}
          href={`/magasin/factures?vue=${tile.vue}`}
          aria-current={active === tile.vue ? "true" : undefined}
          className={`rounded-xl border px-4 py-3 transition hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${tile.tone} ${active === tile.vue ? "ring-2 ring-brand/40" : ""}`}
        >
          <span className="block text-xs font-semibold uppercase tracking-wide opacity-80">{tile.title}</span>
          <span className="mt-1 block text-lg font-bold tabular-nums">{formatCurrency(tile.line.remaining)}</span>
          <span className="block text-xs opacity-80">
            {tile.line.count} facture{tile.line.count > 1 ? "s" : ""} · reste à payer
          </span>
        </Link>
      ))}
    </nav>
  );
}

// ————— Recording or correcting an invoice —————

type Panel = "pay" | "correct" | "cancel" | "payments" | "answer";

/** The VAT of an invoice to correct when it was typed by hand (not HT x rate); "" otherwise. */
function typedVat(invoice?: PurchaseInvoiceRow): string {
  if (!invoice || invoice.amountHT === null || invoice.vatAmount === null || invoice.vatRate === null) return "";
  const computed = Math.round(cents(invoice.amountHT) * invoice.vatRate / 100) / 100;
  return cents(computed) === cents(invoice.vatAmount) ? "" : String(invoice.vatAmount).replace(".", ",");
}

function InvoiceForm({
  invoice,
  suppliers,
  settings,
  today,
  dueAuto,
  answerPerInvoice,
  onDone,
  onError,
}: {
  /** The invoice to correct; absent = a new one. */
  invoice?: PurchaseInvoiceRow;
  suppliers: SupplierOption[];
  settings: Settings;
  today: string;
  /** `PURCHASE_DUE_AUTO`: the due date computed live, « Modifier l'échéance » an explicit exception. */
  dueAuto: boolean;
  /** `WITHHOLDING_ANSWER_PER_INVOICE`: the owner's rule (Oui / Non per invoice, no rate typed). */
  answerPerInvoice: boolean;
  onDone: (row: PurchaseInvoiceRow) => void;
  onError: (message: string) => void;
}) {
  const [values, setValues] = useState({
    supplierId: invoice?.supplier.id ?? "",
    number: invoice?.number ?? "",
    label: invoice?.label ?? "",
    issueDate: invoice?.issueDay ?? "",
    dueDate: invoice?.dueDay ?? "",
    amountHT: invoice?.amountHT !== null && invoice?.amountHT !== undefined ? String(invoice.amountHT) : "",
    vatRate: String(invoice?.vatRate ?? settings.defaultVatRate),
    // A VAT typed by hand at the recording (it differs from HT x rate) is kept, not recomputed.
    vatAmount: typedVat(invoice),
    amount: invoice && invoice.amountHT === null ? String(invoice.amount) : "",
    currency: invoice?.currency ?? "",
    amountForeign: invoice?.amountForeign !== null && invoice?.amountForeign !== undefined ? String(invoice.amountForeign) : "",
    exchangeRate: invoice?.exchangeRate !== null && invoice?.exchangeRate !== undefined ? String(invoice.exchangeRate) : "",
    taxCertificateProvided: invoice?.taxCertificateProvided ?? false,
    taxCertificateDate: invoice?.taxCertificateDay ?? "",
    withholdingRate: invoice?.withholdingRate !== null && invoice?.withholdingRate !== undefined ? String(invoice.withholdingRate) : "",
    // Lot 7C — no answer chosen by default (the question is required for a national « soumis » supplier).
    taxCertificateAnswer: (invoice?.taxCertificateAnswer ?? "") as CertificateAnswerCode | "",
    reason: "",
  });
  const [saving, setSaving] = useState(false);
  // Lot 7A — computed (« auto ») or the explicit exception typed by hand. A
  // correction keeps a due date that was not computed (typed by hand, or
  // imported / older): « Appliquer l'échéance calculée » is offered, never forced.
  const [dueMode, setDueMode] = useState<"auto" | "manual">(invoice && invoice.dueDateManual !== false ? "manual" : "auto");
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues((current) => ({ ...current, [field]: event.target.value }));

  const supplier = suppliers.find((option) => option.id === values.supplierId);
  // Lot 7C — the owner's rule: the answer Oui / Non decides the rate (national « soumis » only).
  const byAnswer = answerPerInvoice && !!supplier && answerRuleApplies(settings.withholding.scope, supplier);
  const computedDue = supplier && parseIsoDay(values.issueDate) ? computedDueDay(values.issueDate, supplier.paymentTermDays) : null;
  const preview = useMemo(() => {
    const ht = toNumber(values.amountHT);
    const hasHT = values.amountHT.trim() !== "" && Number.isFinite(ht) && ht > 0;
    const rate = parseRate(values.vatRate) ?? settings.defaultVatRate;
    const vatTyped = values.vatAmount.trim() !== "" ? toNumber(values.vatAmount) : null;
    const vat = hasHT ? (vatTyped !== null && Number.isFinite(vatTyped) ? Math.round(vatTyped * 100) / 100 : Math.round(cents(ht) * (Number.isNaN(rate) ? 0 : rate) / 100) / 100) : null;
    const ttc = hasHT && vat !== null ? (cents(ht) + cents(vat)) / 100 : toNumber(values.amount);
    const issue = parseIsoDay(values.issueDate);
    const state: CertificateState | null = issue
      ? certificateState({
          issueDate: issue,
          invoiceProvided: values.taxCertificateProvided,
          invoiceCertificateDate: parseIsoDay(values.taxCertificateDate),
          supplierCertificateDate: supplier?.taxCertificateDay ? parseIsoDay(supplier.taxCertificateDay) : null,
          supplierCertificateValidUntil: supplier?.taxCertificateValidUntil ? parseIsoDay(supplier.taxCertificateValidUntil) : null,
          validityMonths: settings.withholding.certificateValidityMonths,
        })
      : null;
    const proposed = answerPerInvoice
      ? byAnswer && values.taxCertificateAnswer
        ? answerRate(settings.withholding, values.taxCertificateAnswer)
        : null
      : state && supplier
        ? proposedWithholdingRate(settings.withholding, supplier.withholdingSubject, state)
        : null;
    const typedRate = answerPerInvoice ? null : parseRate(values.withholdingRate);
    const appliedRate = typedRate !== null && !Number.isNaN(typedRate) ? typedRate : proposed;
    const withheld = Number.isFinite(ttc) && ttc > 0
      ? withholdingAmountFor(settings.withholding.base, appliedRate, { ht: hasHT ? ht : null, tva: vat, ttc })
      : 0;
    // The routes' refusal, shown before saving: a rate on the HT or the TVA needs the HT.
    const refusal = Number.isFinite(ttc) && ttc > 0
      ? withholdingRefusal(settings.withholding.base, appliedRate, { ht: hasHT ? ht : null, tva: vat, ttc })
      : null;
    return { hasHT, vat, ttc, state, proposed, appliedRate, withheld, refusal, net: Number.isFinite(ttc) ? netToPay(ttc, withheld) : 0 };
  }, [values, supplier, settings, answerPerInvoice, byAnswer]);
  const withholdingShown = answerPerInvoice
    ? byAnswer
    : withholdingApplies(settings.withholding.scope, supplier?.withholdingSubject ?? false) || values.withholdingRate.trim() !== "";

  async function save() {
    if (saving) return;
    setSaving(true);
    onError("");
    const manual = dueAuto ? dueMode === "manual" : false;
    const body = {
      ...values,
      amount: preview.hasHT ? "" : values.amount,
      // Computed: the route computes it itself; only an exception carries a day.
      dueDate: dueAuto && !manual ? "" : values.dueDate,
      dueDateManual: manual,
      // Lot 7C — under the owner's rule the rate follows the answer: none typed.
      ...(answerPerInvoice ? { withholdingRate: "" } : {}),
    };
    const result = invoice
      ? await send(`/api/purchase-invoices/${invoice.id}`, "PUT", body)
      : await send("/api/purchase-invoices", "POST", body);
    setSaving(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onDone(result.data as PurchaseInvoiceRow);
  }

  return (
    <Card className={`${invoice ? "" : "mb-4 border-l-4 border-brand"} p-4`}>
      {invoice && (
        <p className="mb-3 text-sm font-medium text-slate-700">
          {`Corriger la facture ${invoice.number} — possible tant qu'aucun paiement n'est enregistré ; la correction est journalisée.`}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Fournisseur</span>
          <select
            value={values.supplierId}
            onChange={(event) => {
              const next = suppliers.find((option) => option.id === event.target.value);
              // Lot 7C — an international supplier's usual currency prefills a new invoice (editable).
              setValues((current) => ({
                ...current,
                supplierId: event.target.value,
                currency: !invoice && !current.currency && next?.kind === "INTERNATIONAL" && next.currency ? next.currency : current.currency,
              }));
            }}
            className={`mt-1 ${inputClass} bg-white`}
          >
            <option value="">Sélectionner</option>
            {suppliers.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
                {option.kind === "INTERNATIONAL" ? " (international)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">N° de facture</span>
          <input value={values.number} onChange={set("number")} className={`mt-1 ${inputClass}`} placeholder="F-2026-041" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Date d&apos;émission</span>
          <input type="date" value={values.issueDate} max={today} onChange={set("issueDate")} className={`mt-1 ${inputClass}`} />
        </label>
        {dueAuto ? (
          <DueField
            mode={dueMode}
            value={values.dueDate}
            issueDate={values.issueDate}
            computed={computedDue}
            termDays={supplier?.paymentTermDays ?? null}
            original={invoice && invoice.dueDateManual === null ? invoice.dueDay : null}
            onChange={(next) => setValues((current) => ({ ...current, dueDate: next }))}
            onManual={() => {
              setDueMode("manual");
              setValues((current) => ({ ...current, dueDate: current.dueDate || computedDue || "" }));
            }}
            onAuto={() => setDueMode("auto")}
          />
        ) : (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Échéance</span>
            <input type="date" value={values.dueDate} onChange={set("dueDate")} className={`mt-1 ${inputClass}`} />
            <span className="mt-1 block text-xs text-slate-500">
              {supplier
                ? `Vide = ${supplier.paymentTermDays === 0 ? "comptant" : `${supplier.paymentTermDays} jours`} (convention du fournisseur)`
                : "Vide = convention du fournisseur"}
            </span>
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Montant HT (DH)</span>
          <input value={values.amountHT} onChange={set("amountHT")} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="1042,08" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Taux de TVA (%)</span>
          <input value={values.vatRate} onChange={set("vatRate")} inputMode="decimal" className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">TVA (DH)</span>
          <input
            value={values.vatAmount}
            onChange={set("vatAmount")}
            inputMode="decimal"
            disabled={!preview.hasHT}
            className={`mt-1 ${inputClass}`}
            placeholder={preview.vat !== null ? formatDecimal(preview.vat, 2) : "Calculée"}
          />
          <span className="mt-1 block text-xs text-slate-500">Vide = HT × taux ; à saisir si la facture porte plusieurs taux.</span>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Montant TTC (DH)</span>
          <input
            value={preview.hasHT ? formatDecimal(preview.ttc, 2) : values.amount}
            onChange={set("amount")}
            inputMode="decimal"
            readOnly={preview.hasHT}
            className={`mt-1 ${inputClass} ${preview.hasHT ? "bg-slate-50" : ""}`}
            placeholder="TTC seul, si le HT n'est pas connu"
          />
          <span className="mt-1 block text-xs text-slate-500">{preview.hasHT ? "HT + TVA, au centime." : "Sans HT : le TTC seul est enregistré."}</span>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Libellé</span>
          <input value={values.label} onChange={set("label")} className={`mt-1 ${inputClass}`} placeholder="Facultatif" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Devise (facultatif)</span>
          <input value={values.currency} onChange={set("currency")} list="purchase-currencies" maxLength={3} className={`mt-1 ${inputClass} uppercase`} placeholder="DH" />
          <datalist id="purchase-currencies">
            <option value="EUR" />
            <option value="USD" />
            <option value="GBP" />
          </datalist>
        </label>
        {values.currency.trim() && !["MAD", "DH"].includes(values.currency.trim().toUpperCase()) && (
          <>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Montant en {values.currency.toUpperCase()}</span>
              <input value={values.amountForeign} onChange={set("amountForeign")} inputMode="decimal" className={`mt-1 ${inputClass}`} />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Taux de change (facultatif)</span>
              <input value={values.exchangeRate} onChange={set("exchangeRate")} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="10,85" />
            </label>
          </>
        )}
      </div>

      <fieldset className="mt-4 rounded-xl border border-slate-200 bg-white p-3">
        <legend className="px-1 text-sm font-semibold text-slate-700">Attestation de régularité fiscale</legend>
        {answerPerInvoice && supplier?.kind === "INTERNATIONAL" && (
          <p className="mb-2 text-sm text-sky-800">Fournisseur international : jamais de retenue à la source.</p>
        )}
        {byAnswer ? (
          <div className="flex flex-wrap items-end gap-4">
            <div role="radiogroup" aria-labelledby="certificate-question" aria-required="true" className="text-sm" data-testid="certificate-answer">
              <span id="certificate-question" className="block font-medium text-slate-700">
                {CERTIFICATE_QUESTION} <span className="text-rose-600">*</span>
              </span>
              <span className="mt-1 flex gap-4">
                {(["OUI", "NON"] as const).map((answer) => (
                  <label key={answer} className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 text-slate-700">
                    <input
                      type="radio"
                      name={`certificate-answer-${invoice?.id ?? "new"}`}
                      value={answer}
                      checked={values.taxCertificateAnswer === answer}
                      onChange={() =>
                        setValues((current) => ({
                          ...current,
                          taxCertificateAnswer: answer,
                          taxCertificateProvided: answer === "OUI",
                          taxCertificateDate: answer === "OUI" ? current.taxCertificateDate || current.issueDate : "",
                        }))
                      }
                      className="h-4 w-4 border-slate-300 text-brand focus:ring-brand"
                    />
                    {CERTIFICATE_ANSWER_LABELS[answer]}
                  </label>
                ))}
              </span>
              <span className="mt-1 block text-xs text-slate-500">
                Oui : retenue de {settings.withholding.rateWithCertificate ?? 0} % · Non : {settings.withholding.rateWithoutCertificate ?? 0} % (
                {WITHHOLDING_BASE_LABELS[settings.withholding.base].toLowerCase()}, réglages).
              </span>
            </div>
            {values.taxCertificateAnswer === "OUI" && (
              <label className="block text-sm">
                <span className="font-medium text-slate-700">Date de l&apos;attestation (facultatif)</span>
                <input type="date" value={values.taxCertificateDate} max={today} onChange={set("taxCertificateDate")} className={`mt-1 ${inputClass}`} />
              </label>
            )}
            {preview.state && (
              <p className="text-xs text-slate-500">
                Pour information : {CERTIFICATE_STATE_LABELS[preview.state].toLowerCase()} (dates des attestations).
              </p>
            )}
          </div>
        ) : answerPerInvoice && supplier?.kind === "INTERNATIONAL" ? null /* never concerned (audit 06/12) */ : (
        <div className="flex flex-wrap items-end gap-4">
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700 lg:min-h-0">
            <input
              type="checkbox"
              checked={values.taxCertificateProvided}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  taxCertificateProvided: event.target.checked,
                  taxCertificateDate: event.target.checked && !current.taxCertificateDate ? current.issueDate : current.taxCertificateDate,
                }))
              }
              className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
            />
            Fournie avec cette facture
          </label>
          {values.taxCertificateProvided && (
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Date de l&apos;attestation</span>
              <input type="date" value={values.taxCertificateDate} max={today} onChange={set("taxCertificateDate")} className={`mt-1 ${inputClass}`} />
            </label>
          )}
          {preview.state && (
            <p className={`text-sm font-medium ${preview.state === "VALIDE" ? "text-emerald-700" : "text-amber-700"}`}>
              {CERTIFICATE_STATE_LABELS[preview.state]}
              {preview.state === "VALIDE" && supplier?.taxCertificateValidUntil && !values.taxCertificateProvided
                ? ` (celle du fournisseur, jusqu'au ${day(supplier.taxCertificateValidUntil)})`
                : preview.state === "VALIDE" && values.taxCertificateProvided && values.taxCertificateDate
                  ? ` (jusqu'au ${day(certificateEndDay(parseIsoDay(values.taxCertificateDate), null, settings.withholding.certificateValidityMonths))})`
                  : ""}
            </p>
          )}
        </div>
        )}
        {withholdingShown && (
          <div className="mt-3 flex flex-wrap items-end gap-4">
            {answerPerInvoice ? (
              <p className="text-sm text-slate-600" data-testid="withholding-rate">
                Taux de retenue : <span className="font-semibold">{preview.appliedRate !== null ? `${formatDecimal(preview.appliedRate, 2)} %` : "— (répondez à la question)"}</span>
              </p>
            ) : (
            <label className="block text-sm">
              <span className="font-medium text-slate-700">Taux de retenue à la source (%)</span>
              <input
                value={values.withholdingRate}
                onChange={set("withholdingRate")}
                inputMode="decimal"
                className={`mt-1 ${inputClass} w-32`}
                placeholder={preview.proposed !== null ? formatDecimal(preview.proposed, 2) : "Aucun"}
              />
            </label>
            )}
            <p className="text-sm text-slate-600">
              Base : {WITHHOLDING_BASE_LABELS[settings.withholding.base].toLowerCase()} · retenue{" "}
              <span className="font-semibold" data-testid="preview-withheld">{formatCurrency(preview.withheld)}</span> · net à payer{" "}
              <span className="font-semibold" data-testid="preview-net">{formatCurrency(preview.net)}</span>
            </p>
            {preview.refusal && (
              <p role="alert" className="w-full text-sm font-medium text-amber-700">
                {preview.refusal}
              </p>
            )}
          </div>
        )}
      </fieldset>

      {invoice && (
        <label className="mt-3 block text-sm">
          <span className="font-medium text-slate-700">Motif de la correction</span>
          <textarea value={values.reason} onChange={set("reason")} rows={2} className={`mt-1 ${inputClass} py-2`} placeholder="Ex. : montant HT mal recopié" />
        </label>
      )}
      <button type="button" onClick={save} disabled={saving} className={`mt-3 ${primaryButton}`}>
        {saving ? "Enregistrement…" : invoice ? "Enregistrer la correction" : "Enregistrer la facture"}
      </button>
    </Card>
  );
}

// ————— The due date (lot 7A) —————

/**
 * Point 1 of 06/12: the due date shown and recomputed live (date + the
 * supplier's term); « Modifier l'échéance » turns it into a field — the
 * exception, flagged « saisie à la main » — and « Revenir au calcul »
 * cancels it. A correction of an imported or older invoice keeps its due
 * date, with « Appliquer l'échéance calculée ».
 */
function DueField({
  mode,
  value,
  issueDate,
  computed,
  termDays,
  original,
  onChange,
  onManual,
  onAuto,
}: {
  mode: "auto" | "manual";
  value: string;
  issueDate: string;
  computed: string | null;
  termDays: number | null;
  /** The due day of an imported or older invoice under correction (never computed); null otherwise. */
  original: string | null;
  onChange: (next: string) => void;
  onManual: () => void;
  onAuto: () => void;
}) {
  const how = termDays === null ? "" : termDays === 0 ? "comptant, délai du fournisseur" : `date + ${termLabel(termDays)}, délai du fournisseur`;
  if (mode === "auto") {
    return (
      <div className="block text-sm">
        <span className="font-medium text-slate-700" id="due-label">
          Échéance
        </span>
        <output
          aria-labelledby="due-label"
          aria-live="polite"
          data-testid="due-computed"
          className="mt-1 flex min-h-[44px] lg:min-h-[40px] items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold tabular-nums text-emerald-900"
        >
          {computed ? day(computed) : "—"}
        </output>
        <span className="mt-1 block text-xs text-slate-500">
          {computed ? `Calculée (${how}).` : "Choisissez le fournisseur et la date : l'échéance se calcule."}{" "}
          <button type="button" onClick={onManual} className="inline-flex min-h-[44px] items-center font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0">
            Modifier l&apos;échéance
          </button>
        </span>
      </div>
    );
  }
  const keptOriginal = original !== null && value === original;
  return (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">Échéance</span>
      <input type="date" value={value} min={issueDate || undefined} onChange={(event) => onChange(event.target.value)} className={`mt-1 ${inputClass} border-violet-300`} />
      <span className="mt-1 block text-xs text-violet-700">
        {keptOriginal ? "Échéance d'origine conservée (reprise ou saisie avant le calcul automatique)" : "Saisie à la main (dérogation, journalisée)"}
        {computed && computed !== value ? ` — calculée : ${day(computed)}` : ""}.{" "}
        <button type="button" onClick={onAuto} className="inline-flex min-h-[44px] items-center font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:min-h-0">
          {original !== null ? "Appliquer l'échéance calculée" : "Revenir au calcul"}
        </button>
      </span>
    </label>
  );
}

// ————— Paying —————

function PaymentsList({ invoice, onDone, onError }: { invoice: PurchaseInvoiceRow; onDone: (row: PurchaseInvoiceRow) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function cancel(paymentId: string) {
    if (busy) return;
    if (!window.confirm("Annuler ce paiement ? La facture redevient à payer pour ce montant.")) return;
    setBusy(paymentId);
    onError("");
    const result = await send(`/api/purchase-invoices/${invoice.id}/payments/${paymentId}`, "DELETE");
    setBusy(null);
    if (!result.ok) onError(result.error);
    else onDone(result.data as PurchaseInvoiceRow);
  }
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-slate-700">
        Paiements de la facture {invoice.number} — net à payer {formatCurrency(invoice.net)}, payé {formatCurrency(invoice.paid)}
      </p>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {invoice.payments.map((payment) => (
          <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-sm">
            <span>
              {day(payment.paidOn)} · {PURCHASE_PAYMENT_METHOD_LABELS[payment.method]}
              {payment.reference ? ` · ${payment.reference}` : ""}
            </span>
            <span className="flex items-center gap-3">
              {payment.currency && payment.amountForeign !== null && (
                <span className="text-xs text-slate-500">
                  {formatDecimal(payment.amountForeign, 2)} {payment.currency} × {formatDecimal(payment.exchangeRate ?? 0, 4)} =
                </span>
              )}
              <span className="font-semibold tabular-nums">{formatCurrency(payment.amount)}</span>
              <button type="button" onClick={() => cancel(payment.id)} disabled={busy !== null} className={secondaryButton}>
                {busy === payment.id ? "Annulation…" : "Annuler ce paiement"}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CancelForm({ invoice, onDone, onError }: { invoice: PurchaseInvoiceRow; onDone: (row: PurchaseInvoiceRow) => void; onError: (message: string) => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    setSaving(true);
    onError("");
    const result = await send(`/api/purchase-invoices/${invoice.id}`, "PATCH", { status: "ANNULEE", reason });
    setSaving(false);
    if (!result.ok) onError(result.error);
    else onDone(result.data as PurchaseInvoiceRow);
  }
  return (
    <div>
      <p className="mb-2 text-sm text-slate-700">
        {`Annuler la saisie de la facture ${invoice.number} (saisie par erreur) : elle reste dans l'historique, hors des totaux, des alertes et du journal des achats.`}
      </p>
      <label className="block text-sm">
        <span className="font-medium text-slate-700">Motif</span>
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} className={`mt-1 ${inputClass} py-2`} placeholder="Ex. : facture saisie deux fois" />
      </label>
      <button type="button" onClick={save} disabled={saving} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50 lg:min-h-[40px]">
        <Ban className="h-4 w-4" aria-hidden="true" />
        {saving ? "Annulation…" : "Annuler la saisie"}
      </button>
    </div>
  );
}
