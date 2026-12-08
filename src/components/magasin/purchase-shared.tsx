"use client";

import { useState } from "react";
import { CheckCircle2, FileWarning, PenLine } from "lucide-react";
import type { PaymentMode } from "@/generated/prisma/enums";
import { formatCurrency, formatDecimal } from "@/lib/labels";
import { formatDateOnly, parseIsoDay } from "@/lib/date-only";
import { PURCHASE_PAYMENT_METHODS, PURCHASE_PAYMENT_METHOD_LABELS } from "@/lib/purchase-invoice";
import { CERTIFICATE_ANSWER_LABELS, CERTIFICATE_QUESTION, CERTIFICATE_STATE_LABELS, type CertificateAnswerCode } from "@/lib/withholding";
import type { DueBadgeKind } from "@/lib/purchase-due";
import type { PurchaseInvoiceRow } from "./PurchaseInvoicesManager";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "@/lib/lab-proposals";

/**
 * What the supplier-invoice screens share (lot 7A): the form classes, the
 * JSON call, the due-date cell (date in bold, its badge, « écart » /
 * « saisie à la main ») and the payment form — used by /magasin/factures
 * and by « Échéances du mois », so a payment is recorded the same way on
 * both.
 */

export const inputClass = "input-field px-3 text-sm" as const;
// Lot 9 — 44 px on phones (touch target), the denser sizes from « sm » up.
export const primaryButton =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50 lg:min-h-[40px]";
export const secondaryButton =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 lg:min-h-[36px] lg:min-w-0";

/** « AAAA-MM-JJ » (or an ISO instant) → « JJ/MM/AAAA »; "" for nothing. */
export const day = (iso: string | null) => (iso ? formatDateOnly(parseIsoDay(iso) ?? new Date(iso)) : "");

export async function send(url: string, method: string, body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: (data as { error?: string }).error ?? "Action impossible." };
    return { ok: true, data };
  } catch {
    return { ok: false, error: "Une erreur réseau est survenue. Réessayez." };
  }
}

const BADGE_TONES: Record<DueBadgeKind, string> = {
  RETARD: "bg-rose-50 text-rose-700 ring-rose-200",
  AUJOURDHUI: "bg-orange-50 text-orange-800 ring-orange-200",
  BIENTOT: "bg-amber-50 text-amber-800 ring-amber-200",
  A_VENIR: "bg-slate-50 text-slate-600 ring-slate-200",
  PAYEE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  ANNULEE: "bg-slate-100 text-slate-600 ring-slate-200",
};

/** The due badge alone: « En retard de 3 j », « Échue aujourd'hui », « Dans 5 j », « Payée », « Annulée ». */
export function DueStateBadge({ invoice }: { invoice: Pick<PurchaseInvoiceRow, "dueBadge"> }) {
  return (
    <span
      data-due-badge={invoice.dueBadge.kind}
      className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${BADGE_TONES[invoice.dueBadge.kind]}`}
    >
      {invoice.dueBadge.label}
    </span>
  );
}

/**
 * The due-date cell (point 1 of 06/12: « affichée de manière claire et
 * visible »): the day in bold, its badge, and — an imported or older
 * invoice whose due day differs from date + term, or an exception typed by
 * hand — the computed day next to it (never rewritten).
 */
export function DueCell({ invoice }: { invoice: PurchaseInvoiceRow }) {
  const gap = invoice.dueGap;
  const gapText = gap
    ? `${invoice.dueDateManual ? "Échéance saisie à la main" : "Échéance reprise telle quelle"} : ${day(invoice.dueDay)} — calculée (date + délai) : ${day(gap.computedDay)}, écart ${gap.days > 0 ? "+" : ""}${gap.days} j`
    : "";
  return (
    <div className="min-w-[8.5rem]">
      <span className={`block text-sm font-bold tabular-nums ${invoice.status === "ANNULEE" ? "text-slate-400" : "text-slate-900"}`}>{day(invoice.dueDay)}</span>
      <span className="mt-1 flex flex-wrap items-center gap-1">
        <DueStateBadge invoice={invoice} />
        {gap && (
          <span title={gapText} className="inline-flex whitespace-nowrap rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-violet-200">
            écart {gap.days > 0 ? "+" : ""}
            {gap.days} j<span className="sr-only"> — {gapText}</span>
          </span>
        )}
      </span>
      {invoice.dueDateManual && (
        <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
          <PenLine className="h-3 w-3" aria-hidden="true" />
          saisie à la main
        </span>
      )}
      {gap && !invoice.dueDateManual && <span className="mt-1 block text-[11px] text-slate-500">calculée : {day(gap.computedDay)}</span>}
    </div>
  );
}

/**
 * Lot 7C — the invoice's answer « attestation fournie avec cette facture »:
 * « attestation à renseigner » (amber) while it is missing, « Oui » / « Non »
 * once given; nothing for an invoice the rule does not ask it for.
 */
export function AnswerBadge({ invoice }: { invoice: Pick<PurchaseInvoiceRow, "byAnswer" | "answerMissing" | "taxCertificateAnswer"> }) {
  if (invoice.answerMissing) {
    return (
      <span data-answer-badge="missing" className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-300">
        <FileWarning className="h-3 w-3" aria-hidden="true" />
        attestation à renseigner
      </span>
    );
  }
  if (!invoice.byAnswer || !invoice.taxCertificateAnswer) return null;
  return (
    <span data-answer-badge={invoice.taxCertificateAnswer} className="mt-1 inline-flex rounded-full bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
      attestation avec la facture : {CERTIFICATE_ANSWER_LABELS[invoice.taxCertificateAnswer]}
    </span>
  );
}

/**
 * Lot 7C — « Renseigner l'attestation »: Oui / Non (none chosen), sent to
 * `PATCH /api/purchase-invoices/[id]/attestation`. On an invoice to pay the
 * retenue is recomputed from the answer; on a paid one only the answer is kept.
 */
export function CertificateAnswerForm({
  invoice,
  onDone,
  onError,
}: {
  invoice: PurchaseInvoiceRow;
  onDone: (row: PurchaseInvoiceRow) => void;
  onError: (message: string) => void;
}) {
  const [answer, setAnswer] = useState<CertificateAnswerCode | "">(invoice.taxCertificateAnswer ?? "");
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving || !answer) return;
    setSaving(true);
    onError("");
    const result = await send(`/api/purchase-invoices/${invoice.id}/attestation`, "PATCH", { answer });
    setSaving(false);
    if (!result.ok) onError(result.error);
    else onDone(result.data as PurchaseInvoiceRow);
  }
  return (
    <div data-testid="answer-form">
      <p className="mb-2 text-sm text-slate-700">
        {CERTIFICATE_QUESTION} — facture {invoice.number} ?{" "}
        <span className="text-slate-500">
          {invoice.status === "A_PAYER"
            ? "La retenue à la source et le net à payer sont recalculés selon la réponse (Oui : taux avec attestation, Non : taux sans)."
            : "Facture payée : la réponse est gardée, la retenue n'est pas recalculée."}
        </span>
      </p>
      <div role="radiogroup" aria-label={CERTIFICATE_QUESTION} className="flex flex-wrap items-center gap-4 text-sm">
        {(["OUI", "NON"] as const).map((code) => (
          <label key={code} className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 text-slate-700">
            <input
              type="radio"
              name={`answer-${invoice.id}`}
              value={code}
              checked={answer === code}
              onChange={() => setAnswer(code)}
              className="h-4 w-4 border-slate-300 text-brand focus:ring-brand"
            />
            {CERTIFICATE_ANSWER_LABELS[code]}
          </label>
        ))}
        <button type="button" onClick={save} disabled={saving || !answer} className={primaryButton}>
          {saving ? "Enregistrement…" : "Enregistrer la réponse"}
        </button>
      </div>
    </div>
  );
}

const toNumber = (value: string) => Number(value.trim().replace(/\s/g, "").replace(",", "."));

/**
 * Recording a payment (the whole remaining amount, or a part while partial
 * payments are on). Lot 7C: an invoice « attestation à renseigner » shows
 * the question first (no payment before the answer); an invoice in a
 * foreign currency is paid in it — the amount in the currency and the
 * day's rate, the DH equivalent shown (the route computes it again).
 */
export function PurchasePaymentForm(props: {
  invoice: PurchaseInvoiceRow;
  today: string;
  partialPayments: boolean;
  paymentRequiresCertificate: boolean;
  onDone: (row: PurchaseInvoiceRow) => void;
  /** Lot 7C — the answer was given from this form (the row is replaced, the form stays open). */
  onAnswered: (row: PurchaseInvoiceRow) => void;
  onError: (message: string) => void;
}) {
  const { invoice } = props;
  if (invoice.answerMissing) {
    return (
      <div>
        <p role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Attestation à renseigner : avant tout paiement, indiquez si l&apos;attestation de régularité fiscale est fournie avec la facture{" "}
          {invoice.number} — la retenue à la source (et donc le net à payer) en dépend.
        </p>
        <CertificateAnswerForm invoice={invoice} onDone={props.onAnswered} onError={props.onError} />
      </div>
    );
  }
  // Keyed by what is left: the fields start from the balance of the row shown (after an answer, a new net).
  return <PaymentFields key={`${invoice.id}-${invoice.remaining}-${invoice.foreign?.remaining ?? ""}`} {...props} />;
}

function PaymentFields({
  invoice,
  today,
  partialPayments,
  paymentRequiresCertificate,
  onDone,
  onError,
}: {
  invoice: PurchaseInvoiceRow;
  today: string;
  partialPayments: boolean;
  paymentRequiresCertificate: boolean;
  onDone: (row: PurchaseInvoiceRow) => void;
  onError: (message: string) => void;
}) {
  const foreign = invoice.foreign;
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<PaymentMode | "">("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(String(foreign ? foreign.remaining : invoice.remaining).replace(".", ","));
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  const blocked = paymentRequiresCertificate && invoice.certificate !== "VALIDE" && !invoice.byAnswer;
  const foreignAmount = partialPayments ? toNumber(amount) : foreign?.remaining ?? 0;
  const rateValue = toNumber(rate);
  const dhEquivalent = foreign && Number.isFinite(foreignAmount) && Number.isFinite(rateValue) && rateValue > 0 ? Math.round(Math.round(foreignAmount * 100) * rateValue) / 100 : null;

  async function save() {
    if (saving) return;
    setSaving(true);
    onError("");
    const result = await send(`/api/purchase-invoices/${invoice.id}/payments`, "POST", {
      paidOn,
      method,
      reference,
      ...(foreign ? { amountForeign: partialPayments ? amount : "", exchangeRate: rate } : { amount: partialPayments ? amount : "" }),
    });
    setSaving(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onDone(result.data as PurchaseInvoiceRow);
  }

  return (
    <div>
      <p className="mb-3 text-sm text-slate-700">
        Payer la facture {invoice.number} — reste à payer{" "}
        {foreign ? (
          <>
            <span className="font-semibold">
              {formatDecimal(foreign.remaining, 2)} {foreign.currency}
            </span>{" "}
            (≈ {formatCurrency(invoice.remaining)} au taux de la facture)
          </>
        ) : (
          <span className="font-semibold">{formatCurrency(invoice.remaining)}</span>
        )}
        {invoice.withholdingAmount ? ` (net de la retenue de ${formatCurrency(invoice.withholdingAmount)})` : ""}.
      </p>
      {/* Lot 7C (audit 06/12): under the owner's rule the attestation concerns the national « soumis »
          only — answered on the invoice (`byAnswer`); the others are not warned. */}
      {(blocked || !WITHHOLDING_ANSWER_PER_INVOICE) && invoice.certificate !== "VALIDE" && !invoice.byAnswer && !(invoice.supplier.kind === "INTERNATIONAL") && (
        <p className={`mb-3 rounded-xl border px-3 py-2 text-sm ${blocked ? "border-rose-200 bg-rose-50 text-rose-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          {`${CERTIFICATE_STATE_LABELS[invoice.certificate]} : l'attestation de régularité fiscale doit accompagner chaque facture`}
          {blocked ? " — enregistrez-la (sur la facture ou le fournisseur) avant le paiement." : " pour appliquer correctement la retenue à la source."}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Date du paiement</span>
          <input type="date" value={paidOn} min={invoice.issueDay} max={today} onChange={(event) => setPaidOn(event.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Mode de paiement</span>
          <select value={method} onChange={(event) => setMethod(event.target.value as PaymentMode)} className={`mt-1 ${inputClass} bg-white`}>
            <option value="">Sélectionner</option>
            {PURCHASE_PAYMENT_METHODS.map((mode) => (
              <option key={mode} value={mode}>
                {PURCHASE_PAYMENT_METHOD_LABELS[mode]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Référence (n° de chèque, virement…)</span>
          <input value={reference} onChange={(event) => setReference(event.target.value)} className={`mt-1 ${inputClass}`} placeholder="Facultatif" />
        </label>
        {partialPayments && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Montant payé ({foreign ? foreign.currency : "DH"})</span>
            <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} />
            <span className="mt-1 block text-xs text-slate-500">Moins que le reste : paiement partiel.</span>
          </label>
        )}
        {foreign && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Taux de change du jour (1 {foreign.currency} = … DH)</span>
            <input value={rate} onChange={(event) => setRate(event.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="10,85" />
            <span className="mt-1 block text-xs text-slate-500" data-testid="dh-equivalent">
              Équivalent en DH : {dhEquivalent !== null ? formatCurrency(dhEquivalent) : "—"}
            </span>
          </label>
        )}
      </div>
      <button type="button" onClick={save} disabled={saving || blocked} className={`mt-3 ${primaryButton}`}>
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        {saving ? "Enregistrement…" : "Enregistrer le paiement"}
      </button>
    </div>
  );
}
