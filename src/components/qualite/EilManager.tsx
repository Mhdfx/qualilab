"use client";

import { useCallback, useId, useState } from "react";
import { Award, Pencil } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EIL_STATUSES, eilVerdictAllowed, type EilStatusValue } from "@/lib/quality-validation";
import { formatDayShort } from "@/lib/labels";
import { withStatuses } from "@/lib/management-views";
import { InlineAlert } from "@/components/ui/InlineAlert";

/** EIL campaigns — the proficiency-testing register an auditor asks for. */

export type EilRow = {
  id: string;
  name: string;
  organizer: string | null;
  scope: string | null;
  startDate: string | null;
  resultDate: string | null;
  status: EilStatusValue;
  outcome: string | null;
  satisfactory: boolean | null;
  notes: string | null;
};

const STATUS_LABELS: Record<EilStatusValue, string> = {
  PREVUE: "Prévue",
  EN_COURS: "En cours",
  RESULTATS_RECUS: "Résultats reçus",
  CLOTUREE: "Clôturée",
};

const STATUS_BADGES: Record<EilStatusValue, string> = {
  PREVUE: "bg-slate-100 text-slate-600 ring-slate-200",
  EN_COURS: "bg-blue-50 text-blue-700 ring-blue-200",
  RESULTATS_RECUS: "bg-violet-50 text-violet-700 ring-violet-200",
  CLOTUREE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};

const inputClass = "input-field px-3 text-sm" as const;

export function EilManager({
  initialCampaigns,
  statuses = null,
}: {
  initialCampaigns: EilRow[];
  /**
   * A view of the register (`?vue=` of the page): only these statuses are
   * shown. Applied when rendering, so it survives the reload below, which
   * reads every campaign.
   */
  statuses?: readonly EilStatusValue[] | null;
}) {
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const response = await fetch("/api/eil");
    if (response.ok) setCampaigns(await response.json());
  }, []);

  const visible = withStatuses(campaigns, statuses);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {visible.length} campagne{visible.length > 1 ? "s" : ""}
        </p>
        <button
          type="button"
          onClick={() => setCreating((current) => !current)}
          className="inline-flex min-h-[44px] lg:min-h-[42px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
        >
          <Award className="h-4 w-4" aria-hidden="true" />
          {creating ? "Fermer" : "Nouvelle campagne"}
        </button>
      </div>

      {creating && (
        <EilForm
          onDone={() => {
            setCreating(false);
            reload();
          }}
        />
      )}

      {visible.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          {statuses
            ? "Aucune campagne ne correspond à ce filtre."
            : "Aucune campagne EIL — enregistrez la première (BIPEA, LNCM…)."}
        </Card>
      ) : (
        <ul className="space-y-3">
          {visible.map((campaign) => (
            <li key={campaign.id}>
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
                      {campaign.name}
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${STATUS_BADGES[campaign.status]}`}>
                        {STATUS_LABELS[campaign.status]}
                      </span>
                      {campaign.satisfactory !== null && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                            campaign.satisfactory
                              ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                              : "bg-rose-50 text-rose-700 ring-rose-200"
                          }`}
                        >
                          {campaign.satisfactory ? "satisfaisant" : "non satisfaisant"}
                        </span>
                      )}
                      {campaign.satisfactory !== null && !eilVerdictAllowed(campaign.status) && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200">
                          verdict à revoir : statut sans résultats
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {campaign.organizer ?? "Organisme non renseigné"}
                      {campaign.scope && ` · ${campaign.scope}`}
                      {campaign.startDate &&
                        ` · début ${formatDayShort(campaign.startDate)}`}
                      {campaign.outcome && ` · ${campaign.outcome}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditing(editing === campaign.id ? null : campaign.id)}
                    className="inline-flex min-h-[44px] lg:min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Mettre à jour
                  </button>
                </div>
                {editing === campaign.id && (
                  <div className="mt-3">
                    <EilForm
                      campaign={campaign}
                      onDone={() => {
                        setEditing(null);
                        reload();
                      }}
                    />
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One campaign's form. Its refusal is shown under its own button (lot 9: in
 * a long register, a message above the list was off-screen). The verdict
 * opens only once the results are in (`eilVerdictAllowed`, the server's rule).
 */
function EilForm({
  campaign,
  onDone,
}: {
  campaign?: EilRow;
  onDone: () => void;
}) {
  const [error, onError] = useState("");
  const [values, setValues] = useState({
    name: campaign?.name ?? "",
    organizer: campaign?.organizer ?? "",
    scope: campaign?.scope ?? "",
    startDate: campaign?.startDate?.slice(0, 10) ?? "",
    resultDate: campaign?.resultDate?.slice(0, 10) ?? "",
    status: campaign?.status ?? ("PREVUE" as EilStatusValue),
    outcome: campaign?.outcome ?? "",
    notes: campaign?.notes ?? "",
  });
  const [satisfactory, setSatisfactory] = useState<boolean | null>(
    campaign?.satisfactory ?? null
  );
  const [saving, setSaving] = useState(false);
  const formId = useId();

  function set(field: keyof typeof values) {
    return (
      event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
    ) => setValues((current) => ({ ...current, [field]: event.target.value }));
  }
  const verdictOpen = eilVerdictAllowed(values.status);
  // A verdict stored while the status holds none (a campaign saved before
  // lot 9, or a status moved back): never dropped without being asked
  // (review of lot 9) — kept with « Résultats reçus » / « Clôturée », or
  // withdrawn on purpose.
  const storedVerdict = campaign?.satisfactory ?? null;
  const verdictAtStake = storedVerdict !== null && !verdictOpen;
  const [dropVerdict, setDropVerdict] = useState(false);

  async function save() {
    if (saving) return;
    if (verdictAtStake && !dropVerdict) {
      onError(
        "Cette campagne porte un verdict : choisissez le statut « Résultats reçus » ou « Clôturée » pour le garder, ou cochez « Retirer le verdict »."
      );
      return;
    }
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        campaign ? `/api/eil/${campaign.id}` : "/api/eil",
        {
          method: campaign ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          // No results yet, no verdict: what the list showed is not sent.
          body: JSON.stringify({ ...values, satisfactory: verdictOpen ? satisfactory : null }),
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

  return (
    <Card className="mb-4 border-l-4 border-brand p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Campagne</span>
          <input value={values.name} onChange={set("name")} className={`mt-1 ${inputClass}`} placeholder="BIPEA microbiologie S2" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Organisme</span>
          <input value={values.organizer} onChange={set("organizer")} className={`mt-1 ${inputClass}`} placeholder="BIPEA, LNCM…" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Portée</span>
          <input value={values.scope} onChange={set("scope")} className={`mt-1 ${inputClass}`} placeholder="E. coli / produits laitiers" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Statut</span>
          <select value={values.status} onChange={set("status")} className={`mt-1 ${inputClass} bg-white`}>
            {EIL_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Début</span>
          <input type="date" value={values.startDate} onChange={set("startDate")} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Résultats le</span>
          <input type="date" value={values.resultDate} onChange={set("resultDate")} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Performance</span>
          <input value={values.outcome} onChange={set("outcome")} className={`mt-1 ${inputClass}`} placeholder="z-score 0,8" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Verdict</span>
          <select
            value={!verdictOpen || satisfactory === null ? "" : satisfactory ? "oui" : "non"}
            disabled={!verdictOpen}
            aria-describedby={verdictOpen ? undefined : `${formId}-verdict-hint`}
            onChange={(event) =>
              setSatisfactory(
                event.target.value === "" ? null : event.target.value === "oui"
              )
            }
            className={`mt-1 ${inputClass} bg-white`}
          >
            <option value="">En attente</option>
            <option value="oui">Satisfaisant</option>
            <option value="non">Non satisfaisant</option>
          </select>
          {!verdictOpen && (
            <span id={`${formId}-verdict-hint`} className="mt-1 block text-xs text-slate-600">
              Une fois les résultats reçus.
            </span>
          )}
        </label>
      </div>
      {verdictAtStake && (
        <div role="group" aria-labelledby={`${formId}-verdict-stake`} className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p id={`${formId}-verdict-stake`} className="font-medium">
            {`Cette campagne porte le verdict « ${storedVerdict ? "satisfaisant" : "non satisfaisant"} », mais le statut « ${
              STATUS_LABELS[values.status]
            } » n'en admet pas. Choisissez « Résultats reçus » ou « Clôturée » pour le garder, ou retirez-le.`}
          </p>
          <label className="mt-2 flex min-h-[44px] cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={dropVerdict}
              onChange={(event) => {
                setDropVerdict(event.target.checked);
                onError("");
              }}
              className="h-5 w-5 accent-brand"
            />
            Retirer le verdict
          </label>
        </div>
      )}
      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50"
      >
        {saving ? "Enregistrement…" : campaign ? "Enregistrer" : "Créer la campagne"}
      </button>
      <InlineAlert message={error} className="mt-3" />
    </Card>
  );
}
