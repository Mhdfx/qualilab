"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, MapPin, Pencil, Plus, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { siteBillingOptions } from "./client-actions-logic";

export type SiteRow = {
  id: string;
  code: string | null;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  contact: string | null;
  active: boolean;
  /** CLIENTS-FUSION.md §4: null = billed to the site's own client. */
  billingClientId?: string | null;
  billingClient?: { id: string; name: string } | null;
};

/**
 * A client's sampling sites — the list the préleveur picks from on site
 * (« Siège », « Cuisine centrale », « Usine de Berrechid »). Sites are
 * deactivated, never deleted: séries refer to them.
 */
export function SitesManager({
  clientId,
  clientName = "",
  initial,
  canEdit,
  billingClients = [],
}: {
  clientId: string;
  clientName?: string;
  initial: SiteRow[];
  canEdit: boolean;
  /** The client's active billing clients — the « Facturé à » choices. */
  billingClients?: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Audit 06/12: the inactive sites folded behind one button (a client with
  // 80 old sites drew a 10 000 px page). The one being edited stays shown.
  const [showInactive, setShowInactive] = useState(false);
  const inactiveCount = initial.filter((site) => !site.active).length;
  const listed = showInactive ? initial : initial.filter((site) => site.active || site.id === editing);

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Sites de prélèvement
        </h2>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setCreating(true);
              setEditing(null);
              setError("");
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-brand transition hover:bg-brand-light lg:min-h-0 sm:py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Ajouter un site
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {creating && (
        <SiteForm
          clientId={clientId}
          onCancel={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            router.refresh();
          }}
          onError={setError}
        />
      )}

      {initial.length === 0 && !creating ? (
        <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-500">
          Aucun site : les visites de ce client se font au siège. Ajoutez ses
          sites pour que le préleveur les choisisse dans une liste.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {listed.map((site) =>
            editing === site.id ? (
              <li key={site.id} className="py-2">
                <SiteForm
                  clientId={clientId}
                  site={site}
                  onCancel={() => setEditing(null)}
                  onSaved={() => {
                    setEditing(null);
                    router.refresh();
                  }}
                  onError={setError}
                />
              </li>
            ) : (
              <li key={site.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {site.name}
                    {site.code && <span className="font-mono text-xs text-slate-500">{site.code}</span>}
                    {!site.active && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                        inactif
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {[site.address, site.city].filter(Boolean).join(", ") || "Adresse non renseignée"}
                    {site.contact ? ` · ${site.contact}` : ""}
                    {site.phone ? ` · ${site.phone}` : ""}
                  </p>
                  {(billingClients.length > 0 || site.billingClientId) && (
                    <SiteBilling
                      clientId={clientId}
                      clientName={clientName}
                      site={site}
                      billingClients={billingClients}
                      canEdit={canEdit}
                      onSaved={() => router.refresh()}
                      onError={setError}
                    />
                  )}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(site.id);
                      setCreating(false);
                      setError("");
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 lg:min-h-[36px] transition hover:bg-slate-100 hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Modifier
                  </button>
                )}
              </li>
            )
          )}
        </ul>
      )}
      {inactiveCount > 0 && (
        <button
          type="button"
          onClick={() => setShowInactive((current) => !current)}
          aria-expanded={showInactive}
          className="mt-2 inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {showInactive
            ? `Masquer ${inactiveCount > 1 ? `les ${inactiveCount} sites inactifs` : "le site inactif"}`
            : `Afficher ${inactiveCount > 1 ? `les ${inactiveCount} sites inactifs` : "le site inactif"}`}
        </button>
      )}
    </Card>
  );
}

/**
 * « Facturé à » (CLIENTS-FUSION.md §4): the site's samples are invoiced to
 * its client, or to one of the client's billing clients. Saved on change.
 */
function SiteBilling({
  clientId,
  clientName,
  site,
  billingClients,
  canEdit,
  onSaved,
  onError,
}: {
  clientId: string;
  clientName: string;
  site: SiteRow;
  billingClients: { id: string; name: string }[];
  canEdit: boolean;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const selectId = useId();
  const stored = site.billingClientId ?? "";
  const [value, setValue] = useState(stored);
  const [saving, setSaving] = useState(false);
  const current =
    site.billingClientId != null
      ? { id: site.billingClientId, name: site.billingClient?.name ?? "Client facturé" }
      : null;
  const options = siteBillingOptions(clientName || "Ce client", billingClients, current);

  async function save(next: string) {
    const previous = value;
    setValue(next);
    setSaving(true);
    onError("");
    try {
      const response = await fetch(`/api/clients/${clientId}/sites/${site.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billingClientId: next || null }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setValue(previous);
        onError(data.error ?? "Enregistrement impossible.");
        return;
      }
      onSaved();
    } catch {
      setValue(previous);
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  if (!canEdit) {
    return (
      <p className="mt-1 text-xs text-slate-500">
        Facturé à : <span className="font-medium text-slate-700">{options.find((o) => o.value === stored)?.label}</span>
      </p>
    );
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <label htmlFor={selectId} className="text-xs font-medium text-slate-600">
        Facturé à
      </label>
      <select
        id={selectId}
        value={value}
        disabled={saving}
        onChange={(event) => save(event.target.value)}
        className="min-h-[44px] max-w-full rounded-lg lg:min-h-[32px] border border-slate-300 bg-white px-2 text-xs text-slate-800 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:opacity-60"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {saving && <span className="text-xs text-slate-500" aria-live="polite">Enregistrement…</span>}
    </div>
  );
}

function SiteForm({
  clientId,
  site,
  onCancel,
  onSaved,
  onError,
}: {
  clientId: string;
  site?: SiteRow;
  onCancel: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}) {
  const [values, setValues] = useState({
    name: site?.name ?? "",
    code: site?.code ?? "",
    address: site?.address ?? "",
    city: site?.city ?? "",
    phone: site?.phone ?? "",
    contact: site?.contact ?? "",
    active: site?.active ?? true,
  });
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        site ? `/api/clients/${clientId}/sites/${site.id}` : `/api/clients/${clientId}/sites`,
        {
          method: site ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        onError(data.error ?? "Enregistrement impossible.");
        return;
      }
      onSaved();
    } catch {
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  // Each label tied to its input (audit 06/12, accessibility).
  const fieldId = useId();
  const field = (key: keyof typeof values, label: string, placeholder = "") => (
    <div>
      <label htmlFor={`${fieldId}-${key}`} className="block text-xs font-medium text-slate-600">{label}</label>
      <input
        id={`${fieldId}-${key}`}
        type="text"
        value={String(values[key])}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
        placeholder={placeholder}
        className="input-field mt-1 px-3"
      />
    </div>
  );

  return (
    <form onSubmit={save} noValidate className="rounded-xl border border-brand/20 bg-brand-light/30 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field("name", "Nom du site *", "Ex. : Cuisine centrale")}
        {field("code", "Code", "Facultatif")}
        {field("address", "Adresse")}
        {field("city", "Ville")}
        {field("contact", "Contact sur place")}
        {field("phone", "Téléphone")}
      </div>
      {site && (
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={values.active}
            onChange={(e) => setValues((v) => ({ ...v, active: e.target.checked }))}
            className="h-4 w-4 accent-brand"
          />
          Site actif (proposé au préleveur)
        </label>
      )}
      <div className="mt-3 flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-[44px] lg:min-h-[40px] items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[44px] lg:min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
          Annuler
        </button>
      </div>
    </form>
  );
}
