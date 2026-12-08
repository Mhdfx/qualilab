"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Archive, ArchiveRestore, ClipboardList, ExternalLink, MapPin, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import type { SimilarClient } from "@/lib/client-identity";
import {
  SIMILAR_DEBOUNCE_MS,
  shouldCheckSimilar,
  similarQuery,
} from "@/components/commercial/client-actions-logic";
import {
  WHOLE_CLIENT_LABEL,
  emailSiteHint,
  siteOptionLabel,
  type SiteOption,
} from "@/components/clients/client-form-logic";

export type EmailRow = {
  email: string;
  label: string;
  forReports: boolean;
  forAlerts: boolean;
  /**
   * The site the address belongs to, null for the whole client — chosen
   * here since H3 (RETOUR-LABO-19-10.md, Q45; before, only the sites import
   * and « Rattacher comme site » set it). Such an address receives only the
   * mail of its site (D-04). Sent on save; the server checks the site is
   * this client's (PATCH /api/clients/[id]).
   */
  siteId: string | null;
  /** The site as saved when the form opened (the warning when it is removed). */
  savedSiteId: string | null;
};

export type ClientFormValues = {
  name: string;
  contact: string;
  email: string;
  phone: string;
  address: string;
  ice: string;
  /** IF (identifiant fiscal) — H2, Q85: exported, not printed. */
  fiscalId: string;
  /** RC (registre de commerce) — H2, Q85: exported, not printed. */
  tradeRegister: string;
  emails: EmailRow[];
};

type ClientFormProps = {
  /** Absent when creating. */
  clientId?: string;
  initial: ClientFormValues;
  /**
   * The sites an address may be given (`siteOptions`: the active ones, and
   * an inactive one an address already belongs to). Empty when creating.
   */
  sites?: SiteOption[];
  archived?: boolean;
  /**
   * Set when the fiche was merged into, or attached as a site of, another
   * client (CLIENTS-FUSION.md §6): reactivating it would bring the duplicate
   * back, so the button is not offered.
   */
  mergedInto?: { id: string; name: string } | null;
  /**
   * « À compléter » (RETOUR-LABO-16-10.md E3): the client was created at the
   * counter or in the field; `hint` says what it lacks. Saving the form
   * clears the flag (PATCH /api/clients/[id]).
   */
  toComplete?: { hint: string } | null;
  /**
   * `clientVersion` of the fiche as rendered (audit lot 9): sent on save, the
   * server refuses (409) when another tab or a colleague saved meanwhile.
   */
  version?: string;
};

const EMPTY_EMAIL: EmailRow = {
  email: "",
  label: "",
  forReports: true,
  forAlerts: true,
  siteId: null,
  savedSiteId: null,
};

export function ClientForm({ clientId, initial, sites = [], archived, mergedInto, toComplete, version }: ClientFormProps) {
  const router = useRouter();
  const [values, setValues] = useState<ClientFormValues>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  // The fiche was saved elsewhere since this form opened: « Recharger la page ».
  const [stale, setStale] = useState(false);
  // CLIENTS-FUSION.md §5: close clients while typing, and the server's 409.
  const [nearby, setNearby] = useState<SimilarClient[]>([]);
  const [conflict, setConflict] = useState<SimilarClient[] | null>(null);
  const [notSame, setNotSame] = useState(false);
  const conflictRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (!shouldCheckSimilar(values.name, clientId ? initial.name : null, values.ice, clientId ? initial.ice : null)) {
        setNearby([]);
        return;
      }
      fetch(`/api/clients/similar?${similarQuery(values.name, values.ice, clientId)}`, {
        signal: controller.signal,
      })
        .then((response) => (response.ok ? response.json() : []))
        // `{ similar: [...] }` (a bare array is accepted too).
        .then((data: unknown) => {
          const list = Array.isArray(data) ? data : (data as { similar?: unknown } | null)?.similar;
          setNearby(Array.isArray(list) ? (list as SimilarClient[]) : []);
        })
        // A failed suggestion is not an error: the server checks again on save.
        .catch(() => undefined);
    }, SIMILAR_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [values.name, values.ice, clientId, initial.name, initial.ice]);

  function set<K extends keyof ClientFormValues>(key: K, value: ClientFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setError("");
    if (key === "name" || key === "ice") {
      // Another name or ICE: the previous « not the same client » no longer holds.
      setConflict(null);
      setNotSame(false);
    }
  }

  function setEmail(index: number, patch: Partial<EmailRow>) {
    setValues((current) => ({
      ...current,
      emails: current.emails.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
    setError("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;

    if (!values.name.trim()) {
      setError("La raison sociale est obligatoire.");
      return;
    }

    setBusy("save");
    setError("");

    try {
      const response = await fetch(
        clientId ? `/api/clients/${clientId}` : "/api/clients",
        {
          method: clientId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...values,
            // Rows the user started and abandoned are not an error. The site
            // of each address (H3) is sent when editing: a new client has
            // no site yet.
            emails: values.emails
              .filter((row) => row.email.trim())
              .map(({ email, label, forReports, forAlerts, siteId }) => ({
                email,
                label,
                forReports,
                forAlerts,
                ...(clientId ? { siteId } : {}),
              })),
            ...(conflict && notSame ? { confirmDuplicate: true } : {}),
            ...(clientId && version ? { version } : {}),
          }),
        }
      );

      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409 && Array.isArray(data.similar) && data.similar.length > 0) {
          setConflict(data.similar as SimilarClient[]);
          setNotSame(false);
          setError("");
          setTimeout(() => conflictRef.current?.focus(), 0);
          return;
        }
        setStale(response.status === 409 && data.changed === true);
        setError(data.error ?? "Enregistrement impossible.");
        return;
      }

      router.refresh();
      router.push(clientId ? `/commercial/${clientId}` : `/commercial/${data.id}`);
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleArchive() {
    if (!clientId || busy) return;
    // Audit 06/12: archiving is confirmed (it is undone by « Réactiver »).
    if (!archived && !window.confirm("Archiver ce client ? Il ne sera plus proposé dans les listes de choix ; « Réactiver » le remet.")) return;
    setBusy("archive");
    setError("");
    try {
      const response = await fetch(`/api/clients/${clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: !archived }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Action impossible.");
        return;
      }
      router.refresh();
      router.push(`/commercial/${clientId}`);
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {toComplete && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <ClipboardList className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold">À compléter</span> — client créé au comptoir ou sur le
            terrain. {toComplete.hint} En enregistrant la fiche, il ne sera plus signalé.
          </span>
        </p>
      )}

      <Card className="p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Identité
        </h2>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="name"
            label="Raison sociale"
            required
            value={values.name}
            onChange={(v) => set("name", v)}
            className="sm:col-span-2"
          />
          {!conflict && nearby.length > 0 && (
            <div className="sm:col-span-2" aria-live="polite">
              <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                Clients proches :
              </p>
              <SimilarList clients={nearby} compact />
            </div>
          )}
          <Field id="contact" label="Contact" value={values.contact} onChange={(v) => set("contact", v)} />
          <Field
            id="ice"
            label="ICE"
            value={values.ice}
            onChange={(v) => set("ice", v)}
            hint="15 chiffres — figure sur la facture"
            inputMode="numeric"
          />
          <Field
            id="fiscalId"
            label="IF (identifiant fiscal)"
            value={values.fiscalId}
            onChange={(v) => set("fiscalId", v)}
            hint="Repris dans l'export comptable"
            inputMode="numeric"
          />
          <Field
            id="tradeRegister"
            label="RC (registre de commerce)"
            value={values.tradeRegister}
            onChange={(v) => set("tradeRegister", v)}
            hint="Repris dans l'export comptable"
          />
          <Field id="email" label="Email principal" type="email" value={values.email} onChange={(v) => set("email", v)} />
          <Field id="phone" label="Téléphone" type="tel" value={values.phone} onChange={(v) => set("phone", v)} />
          <Field
            id="address"
            label="Adresse"
            value={values.address}
            onChange={(v) => set("address", v)}
            className="sm:col-span-2"
          />
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Destinataires des envois
          </h2>
          <p className="text-xs text-slate-500">
            Qui reçoit les rapports et les alertes de contamination
          </p>
        </div>

        {values.emails.length === 0 && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
            Sans adresse, aucun rapport ni alerte ne pourra être envoyé à ce
            client.
          </p>
        )}

        {sites.length > 0 && (
          <p className="mt-1.5 text-xs text-slate-500">
            Une adresse rattachée à un site ne reçoit que les envois de ce site ;
            « {WHOLE_CLIENT_LABEL} » reçoit ceux de tous les sites et du siège.
          </p>
        )}

        <ul className="mt-3 space-y-3">
          {values.emails.map((row, index) => {
            const siteHint = emailSiteHint(row, sites);
            return (
              <li key={index} className="rounded-xl border border-slate-200 p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_150px_auto]">
                  <Field
                    id={`email-${index}`}
                    label="Adresse"
                    type="email"
                    value={row.email}
                    onChange={(v) => setEmail(index, { email: v })}
                    describedBy={siteHint ? `email-${index}-site` : undefined}
                  />
                  <Field
                    id={`label-${index}`}
                    label="Libellé"
                    value={row.label}
                    onChange={(v) => setEmail(index, { label: v })}
                    placeholder="Ex. : Direction"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setValues((c) => ({
                        ...c,
                        emails: c.emails.filter((_, i) => i !== index),
                      }))
                    }
                    aria-label={`Retirer ${row.email || "cette adresse"}`}
                    className="mt-auto flex h-[42px] w-[42px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {sites.length > 0 && (
                  <div className="mt-2.5 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                    <label htmlFor={`site-${index}`} className="text-sm font-medium text-slate-700">
                      Reçoit les envois de
                    </label>
                    <select
                      id={`site-${index}`}
                      value={row.siteId ?? ""}
                      onChange={(event) => setEmail(index, { siteId: event.target.value || null })}
                      aria-describedby={siteHint ? `email-${index}-site` : undefined}
                      className="min-h-[44px] lg:min-h-[42px] w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 sm:w-auto sm:min-w-[16rem] sm:max-w-sm"
                    >
                      <option value="">{WHOLE_CLIENT_LABEL}</option>
                      {sites.map((site) => (
                        <option key={site.id} value={site.id}>
                          {siteOptionLabel(site)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {siteHint && (
                  <p
                    id={`email-${index}-site`}
                    className={`mt-2 flex items-start gap-1.5 text-xs ${siteHint.kept ? "text-slate-500" : "text-amber-800"}`}
                  >
                    <MapPin className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {siteHint.text}
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap gap-4">
                  <Toggle
                    checked={row.forReports}
                    onChange={(v) => setEmail(index, { forReports: v })}
                    label="Reçoit les rapports"
                  />
                  <Toggle
                    checked={row.forAlerts}
                    onChange={(v) => setEmail(index, { forAlerts: v })}
                    label="Reçoit les alertes"
                  />
                </div>
              </li>
            );
          })}
        </ul>

        <button
          type="button"
          onClick={() => setValues((c) => ({ ...c, emails: [...c.emails, { ...EMPTY_EMAIL }] }))}
          className="mt-3 inline-flex min-h-[44px] lg:min-h-[40px] items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3.5 text-sm font-medium text-slate-600 transition hover:border-brand hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Ajouter une adresse
        </button>
      </Card>

      {conflict && (
        <div
          ref={conflictRef}
          tabIndex={-1}
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <p className="text-sm font-semibold text-amber-900">
            {conflict.length > 1
              ? "Ces clients ressemblent beaucoup à celui-ci :"
              : "Ce client ressemble beaucoup à celui-ci :"}
          </p>
          <p className="mt-0.5 text-xs text-amber-800">
            Ouvrez leur fiche pour vérifier. Si c&apos;est la même société,
            utilisez la fiche existante plutôt que d&apos;en créer une seconde.
          </p>
          <SimilarList clients={conflict} />
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-medium text-amber-900">
            <input
              type="checkbox"
              checked={notSame}
              onChange={(event) => setNotSame(event.target.checked)}
              className="h-4 w-4 rounded border-amber-400 text-brand focus:ring-brand"
            />
            Ce n&apos;est pas le même client
          </label>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          <p>{error}</p>
          {stale && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-2 inline-flex min-h-[44px] items-center rounded-xl border border-rose-300 bg-white px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              Recharger la fiche
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row-reverse">
        <PrimaryButton type="submit" disabled={!!busy || (!!conflict && !notSame)} className="sm:flex-1">
          {busy === "save"
            ? "Enregistrement…"
            : conflict && notSame
              ? clientId
                ? "Enregistrer quand même"
                : "Créer quand même"
              : clientId
                ? "Enregistrer"
                : "Créer le client"}
        </PrimaryButton>
        <SecondaryButton type="button" onClick={() => router.back()} disabled={!!busy}>
          Annuler
        </SecondaryButton>

        {clientId && !(archived && mergedInto) && (
          <button
            type="button"
            onClick={toggleArchive}
            disabled={!!busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 sm:mr-auto"
          >
            {archived ? (
              <>
                <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                Réactiver
              </>
            ) : (
              <>
                <Archive className="h-4 w-4" aria-hidden="true" />
                Archiver
              </>
            )}
          </button>
        )}
      </div>
    </form>
  );
}

/** Close clients, each with the reason and a link to its fiche (new tab). */
function SimilarList({ clients, compact = false }: { clients: SimilarClient[]; compact?: boolean }) {
  return (
    <ul className={compact ? "mt-1 flex flex-wrap gap-1.5" : "mt-2 space-y-1.5"}>
      {clients.map((client) => (
        <li key={client.id} className={compact ? "" : "flex flex-wrap items-center gap-2"}>
          <a
            href={`/commercial/${client.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className={
              compact
                ? "inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                : "inline-flex items-center gap-1.5 rounded text-sm font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            }
          >
            {client.name}
            {compact && <span className="font-normal text-amber-700">· {client.reason}</span>}
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">(ouvre la fiche dans un nouvel onglet)</span>
          </a>
          {!compact && (
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              {client.reason}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  required,
  type = "text",
  hint,
  placeholder,
  className = "",
  inputMode,
  describedBy,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  hint?: string;
  placeholder?: string;
  className?: string;
  inputMode?: "numeric" | "text";
  /** The id of a sentence about the field, outside it. */
  describedBy?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label} {required && <span className="text-rose-600">*</span>}
      </label>
      <input
        id={id}
        type={type}
        inputMode={inputMode}
        aria-describedby={describedBy}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 min-h-[44px] lg:min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
      />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
      />
      {label}
    </label>
  );
}
