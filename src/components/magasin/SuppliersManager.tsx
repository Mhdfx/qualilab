"use client";

import { useCallback, useState } from "react";
import { Archive, ArchiveRestore, Coins, FileCheck2, Globe2, Pencil, Truck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { formatDateOnly, parseIsoDay } from "@/lib/date-only";
import {
  SUPPLIER_KIND_LABELS,
  answerRuleApplies,
  certificateEndDay,
  withholdingApplies,
  type SupplierKindCode,
  type WithholdingScopeCode,
} from "@/lib/withholding";

/**
 * Suppliers and their payment conventions — the source of the due dates.
 * Lot 3D (RETOUR-LABO-28-10.md M7): « soumis à la retenue à la source » and
 * the last attestation de régularité fiscale, its date and the day it ends.
 * Lot 7C (RETOUR-LABO-06-12.md §5.1): the type — national / international
 * (an international supplier is never « soumis ») — shown and filtered, and
 * the proposal « à vérifier — factures en devise »: the national suppliers
 * holding invoices in a foreign currency, each with « Marquer international »
 * (explicit confirmation, journalled) — never a silent change.
 */

export type SupplierRow = {
  id: string;
  name: string;
  contact: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  ice: string | null;
  paymentTermDays: number;
  notes: string | null;
  archived: boolean;
  unpaidInvoices: number;
  withholdingSubject: boolean;
  /** « AAAA-MM-JJ ». */
  taxCertificateDate: string | null;
  taxCertificateValidUntil: string | null;
  /** Lot 7C — national / international, and an international supplier's usual currency. */
  kind: SupplierKindCode;
  currency: string | null;
};

/** Lot 7C — a national supplier holding invoices in a foreign currency (`/magasin/fournisseurs`). */
export type CurrencyReviewRow = { id: string; name: string; invoices: number; currencies: string[] };

type CertificateContext = { today: string; certificateValidityMonths: number; withholdingScope: WithholdingScopeCode };

const day = (iso: string) => formatDateOnly(parseIsoDay(iso) as Date);

/** The supplier's attestation, as one line: valid until …, expired since …, or none. */
function certificateLine(supplier: SupplierRow, context: CertificateContext): { text: string; ok: boolean } {
  const end = certificateEndDay(
    supplier.taxCertificateDate ? parseIsoDay(supplier.taxCertificateDate) : null,
    supplier.taxCertificateValidUntil ? parseIsoDay(supplier.taxCertificateValidUntil) : null,
    context.certificateValidityMonths
  );
  if (!end) return { text: "Aucune attestation fiscale enregistrée", ok: false };
  return end >= context.today
    ? { text: `Attestation fiscale valide jusqu'au ${day(end)}`, ok: true }
    : { text: `Attestation fiscale expirée depuis le ${day(end)}`, ok: false };
}

const inputClass = "input-field px-3 text-sm" as const;

export function SuppliersManager({
  initialSuppliers,
  initialToReview,
  answerPerInvoice,
  today,
  certificateValidityMonths,
  withholdingScope,
}: {
  initialSuppliers: SupplierRow[];
  initialToReview: CurrencyReviewRow[];
  /** `WITHHOLDING_ANSWER_PER_INVOICE`: the retenue = national « soumis » only. */
  answerPerInvoice: boolean;
  /** The lab's today « AAAA-MM-JJ ». */
  today: string;
  certificateValidityMonths: number;
  withholdingScope: WithholdingScopeCode;
}) {
  const context: CertificateContext = { today, certificateValidityMonths, withholdingScope };
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toReview, setToReview] = useState(initialToReview);
  const [kindFilter, setKindFilter] = useState<SupplierKindCode | "">("");

  const reload = useCallback(async () => {
    const response = await fetch("/api/suppliers?archived=true");
    if (response.ok) setSuppliers(await response.json());
  }, []);

  async function toggleArchive(supplier: SupplierRow) {
    setError("");
    const response = await fetch(`/api/suppliers/${supplier.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: !supplier.archived }),
    });
    if (!response.ok) {
      const data = await response.json();
      setError(data.error ?? "Action impossible.");
      return;
    }
    reload();
  }

  /** « Marquer international »: explicit, journalled (SUPPLIER_KIND_CHANGED); « soumis » is unchecked. */
  async function markInternational(row: CurrencyReviewRow) {
    const supplier = suppliers.find((candidate) => candidate.id === row.id);
    const subject = supplier?.withholdingSubject ? " Il est coché « soumis à la retenue » : ce sera décoché (ses factures déjà saisies gardent leur retenue)." : "";
    if (!window.confirm(`Marquer « ${row.name} » comme fournisseur international (${row.currencies.join(", ")}) ?${subject} Ses prochaines factures n'auront pas de retenue et se paieront en devise.`)) return;
    setError("");
    setNotice("");
    const response = await fetch(`/api/suppliers/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "INTERNATIONAL", withholdingSubject: false, currency: supplier?.currency || row.currencies[0] || "" }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError((data as { error?: string }).error ?? "Action impossible.");
      return;
    }
    setToReview((current) => current.filter((candidate) => candidate.id !== row.id));
    setNotice(`« ${row.name} » est maintenant un fournisseur international.`);
    reload();
  }

  const active = suppliers.filter((supplier) => !supplier.archived && (!kindFilter || supplier.kind === kindFilter));
  const archived = suppliers.filter((supplier) => supplier.archived);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-slate-500">
            {active.length} fournisseur{active.length > 1 ? "s" : ""} actif
            {active.length > 1 ? "s" : ""}
          </p>
          <label className="inline-flex items-center gap-2 text-sm">
            <span className="font-medium text-slate-700">Type</span>
            <select value={kindFilter} onChange={(event) => setKindFilter(event.target.value as SupplierKindCode | "")} className={`${inputClass} bg-white`} aria-label="Filtrer par type de fournisseur">
              <option value="">Tous</option>
              <option value="NATIONAL">Nationaux</option>
              <option value="INTERNATIONAL">Internationaux</option>
            </select>
          </label>
        </div>
        <button
          type="button"
          onClick={() => setCreating((current) => !current)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:min-h-[42px]"
        >
          <Truck className="h-4 w-4" aria-hidden="true" />
          {creating ? "Fermer" : "Nouveau fournisseur"}
        </button>
      </div>

      {creating && (
        <SupplierForm
          context={context}
          onDone={() => {
            setCreating(false);
            reload();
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

      {toReview.length > 0 && (
        <section data-testid="currency-review" aria-label="Fournisseurs à vérifier — factures en devise">
        <Card className="mb-4 border-l-4 border-amber-400 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <Coins className="h-4 w-4" aria-hidden="true" />
            À vérifier — factures en devise ({toReview.length})
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Ces fournisseurs sont nationaux mais ont des factures en devise : s&apos;ils sont étrangers, marquez-les internationaux (pas de
            retenue, paiements en devise). Rien n&apos;est changé sans votre confirmation.
          </p>
          <ul className="mt-2 divide-y divide-amber-100">
            {toReview.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="font-medium text-slate-800">{row.name}</span>{" "}
                  <span className="text-slate-500">
                    — {row.invoices} facture{row.invoices > 1 ? "s" : ""} en {row.currencies.join(", ")}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => markInternational(row)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 text-xs font-semibold text-sky-800 transition hover:bg-sky-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[36px]"
                >
                  <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Marquer international
                </button>
              </li>
            ))}
          </ul>
        </Card>
        </section>
      )}

      {active.length === 0 && !creating ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          Aucun fournisseur — créez le premier pour suivre ses factures.
        </Card>
      ) : (
        <ul className="space-y-3">
          {active.map((supplier) => (
            <li key={supplier.id}>
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
                      {supplier.name}
                      <span
                        data-supplier-kind={supplier.kind}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${supplier.kind === "INTERNATIONAL" ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-slate-50 text-slate-600 ring-slate-200"}`}
                      >
                        {SUPPLIER_KIND_LABELS[supplier.kind]}
                        {supplier.kind === "INTERNATIONAL" && supplier.currency ? ` · ${supplier.currency}` : ""}
                      </span>
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      Paiement à{" "}
                      {supplier.paymentTermDays === 0
                        ? "réception (comptant)"
                        : `${supplier.paymentTermDays} jours`}
                      {supplier.contact && ` · ${supplier.contact}`}
                      {supplier.phone && ` · ${supplier.phone}`}
                      {supplier.unpaidInvoices > 0 &&
                        ` · ${supplier.unpaidInvoices} facture${supplier.unpaidInvoices > 1 ? "s" : ""} à payer`}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                      <CertificateBadge supplier={supplier} context={context} />
                      {(answerPerInvoice ? answerRuleApplies(withholdingScope, supplier) : withholdingApplies(withholdingScope, supplier.withholdingSubject)) && (
                        <span className="rounded-full bg-violet-50 px-2 py-0.5 font-semibold text-violet-700 ring-1 ring-violet-200">
                          retenue à la source
                        </span>
                      )}
                      {supplier.withholdingSubject && withholdingScope !== "FOURNISSEURS_SOUMIS" && (
                        <span className="text-slate-500">marqué « soumis à la retenue »</span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(editing === supplier.id ? null : supplier.id)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[38px]"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Modifier
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleArchive(supplier)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[38px]"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      Archiver
                    </button>
                  </div>
                </div>
                {editing === supplier.id && (
                  <div className="mt-3">
                    <SupplierForm
                      supplier={supplier}
                      context={context}
                      onDone={() => {
                        setEditing(null);
                        reload();
                      }}
                      onError={setError}
                    />
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {archived.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer py-3 text-sm font-medium text-slate-500 sm:py-0">
            Fournisseurs archivés ({archived.length})
          </summary>
          <ul className="mt-3 space-y-2">
            {archived.map((supplier) => (
              <li
                key={supplier.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500"
              >
                <span>{supplier.name}</span>
                <button
                  type="button"
                  onClick={() => toggleArchive(supplier)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-brand transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[36px]"
                >
                  <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                  Restaurer
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function CertificateBadge({ supplier, context }: { supplier: SupplierRow; context: CertificateContext }) {
  const line = certificateLine(supplier, context);
  return (
    <span className={`inline-flex items-center gap-1 font-medium ${line.ok ? "text-emerald-700" : "text-amber-700"}`}>
      <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
      {line.text}
    </span>
  );
}

function SupplierForm({
  supplier,
  context,
  onDone,
  onError,
}: {
  supplier?: SupplierRow;
  context: CertificateContext;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [values, setValues] = useState({
    name: supplier?.name ?? "",
    contact: supplier?.contact ?? "",
    email: supplier?.email ?? "",
    phone: supplier?.phone ?? "",
    address: supplier?.address ?? "",
    ice: supplier?.ice ?? "",
    paymentTermDays: supplier ? String(supplier.paymentTermDays) : "30",
    notes: supplier?.notes ?? "",
  });
  // Lot 3D (M7): the retenue and the attestation.
  const [withholdingSubject, setWithholdingSubject] = useState(supplier?.withholdingSubject ?? false);
  const [taxCertificateDate, setTaxCertificateDate] = useState(supplier?.taxCertificateDate ?? "");
  const [taxCertificateValidUntil, setTaxCertificateValidUntil] = useState(supplier?.taxCertificateValidUntil ?? "");
  // Lot 7C — national / international (never « soumis » when international) and the usual currency.
  const [kind, setKind] = useState<SupplierKindCode>(supplier?.kind ?? "NATIONAL");
  const [currency, setCurrency] = useState(supplier?.currency ?? "");
  const [saving, setSaving] = useState(false);

  function changeKind(next: SupplierKindCode) {
    if (next === "INTERNATIONAL" && withholdingSubject) {
      const question = "Un fournisseur international n'est jamais soumis à la retenue à la source : « soumis à la retenue » sera décoché. Ses factures déjà saisies gardent leur retenue. Continuer ?";
      if (!window.confirm(question)) return;
      setWithholdingSubject(false);
    }
    if (next === "INTERNATIONAL" && !currency) setCurrency("EUR");
    setKind(next);
  }

  function set(field: keyof typeof values) {
    return (event: React.ChangeEvent<HTMLInputElement>) =>
      setValues((current) => ({ ...current, [field]: event.target.value }));
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        supplier ? `/api/suppliers/${supplier.id}` : "/api/suppliers",
        {
          method: supplier ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...values,
            withholdingSubject: kind === "INTERNATIONAL" ? false : withholdingSubject,
            taxCertificateDate,
            taxCertificateValidUntil,
            kind,
            currency: kind === "INTERNATIONAL" ? currency : "",
          }),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        onError(data.error ?? "Enregistrement impossible.");
        return;
      }
      onDone();
    } catch {
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const fields: { key: keyof typeof values; label: string; placeholder?: string }[] = [
    { key: "name", label: "Nom du fournisseur" },
    { key: "contact", label: "Contact" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Téléphone" },
    { key: "address", label: "Adresse" },
    { key: "ice", label: "ICE" },
    { key: "paymentTermDays", label: "Délai de paiement (jours)", placeholder: "30 · 0 = comptant" },
    { key: "notes", label: "Notes" },
  ];

  return (
    <Card className="mb-4 border-l-4 border-brand p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {fields.map((field) => (
          <label key={field.key} className="block text-sm">
            <span className="font-medium text-slate-700">{field.label}</span>
            <input
              value={values[field.key]}
              onChange={set(field.key)}
              placeholder={field.placeholder}
              inputMode={field.key === "paymentTermDays" ? "numeric" : undefined}
              className={`mt-1 ${inputClass}`}
            />
            {field.key === "paymentTermDays" && (
              <span className="mt-1 block text-xs text-slate-500">
                L&apos;échéance des factures = date + ce délai. {supplier ? "Le changer ne modifie pas l'échéance des factures déjà saisies." : ""}
              </span>
            )}
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-4">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Type</span>
          <select value={kind} onChange={(event) => changeKind(event.target.value as SupplierKindCode)} className={`mt-1 ${inputClass} bg-white`} name="kind">
            <option value="NATIONAL">National</option>
            <option value="INTERNATIONAL">International</option>
          </select>
        </label>
        {kind === "INTERNATIONAL" && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Devise habituelle</span>
            <input value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} list="supplier-currencies" maxLength={3} className={`mt-1 ${inputClass} w-28 uppercase`} placeholder="EUR" />
            <datalist id="supplier-currencies">
              <option value="EUR" />
              <option value="USD" />
              <option value="GBP" />
            </datalist>
          </label>
        )}
        <p className="text-xs text-slate-500">
          {kind === "INTERNATIONAL"
            ? "International : jamais de retenue à la source ; ses factures et ses paiements en devise, avec le taux de change."
            : "National : la retenue s'applique s'il est soumis (réponse Oui / Non sur chaque facture)."}
        </p>
      </div>
      <fieldset className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
        <legend className="px-1 text-sm font-semibold text-slate-700">Retenue à la source et attestation de régularité fiscale</legend>
        <div className="flex flex-wrap items-end gap-4">
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-slate-700 sm:min-h-0">
            <input
              type="checkbox"
              checked={kind === "INTERNATIONAL" ? false : withholdingSubject}
              disabled={kind === "INTERNATIONAL"}
              onChange={(event) => setWithholdingSubject(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
            />
            Soumis à la retenue à la source{kind === "INTERNATIONAL" ? " (jamais pour un international)" : ""}
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Date de la dernière attestation</span>
            <input
              type="date"
              value={taxCertificateDate}
              max={context.today}
              onChange={(event) => {
                const next = event.target.value;
                setTaxCertificateDate(next);
                // Prefilled: the attestation's date + the settings' validity (editable).
                if (next && !taxCertificateValidUntil) {
                  setTaxCertificateValidUntil(certificateEndDay(parseIsoDay(next), null, context.certificateValidityMonths));
                }
              }}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Valable jusqu&apos;au</span>
            <input type="date" value={taxCertificateValidUntil} onChange={(event) => setTaxCertificateValidUntil(event.target.value)} className={`mt-1 ${inputClass}`} />
          </label>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Fin de validité vide : la date de l&apos;attestation + {context.certificateValidityMonths} mois (réglages).
        </p>
      </fieldset>
      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50 sm:min-h-[40px]"
      >
        {saving ? "Enregistrement…" : supplier ? "Enregistrer" : "Créer le fournisseur"}
      </button>
    </Card>
  );
}
