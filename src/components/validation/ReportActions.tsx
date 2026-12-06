"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, FileDown, FilePen, History, PencilLine } from "lucide-react";
import type { SampleStatus } from "@/generated/prisma/enums";
import type { Role } from "@/lib/roles";
import { formatDate } from "@/lib/labels";
import {
  CORRECTION_MESSAGES,
  canReopen,
  pendingCorrectionText,
  pendingReportChange,
  reopenMode,
  unsentReopenWarning,
} from "@/lib/report-amendment";
import { canEditConclusion, canResendReport } from "@/lib/report-actions";
import { ConclusionEditDialog } from "./ConclusionEditDialog";
import { ReportDialog as Dialog } from "./ReportDialog";
import { ResendReportButton } from "./ResendReportButton";

/**
 * The actions on an issued report (AMENDEMENT.md §4), on the validation page
 * and in the search: « Duplicata (PDF) », « Versions du rapport »,
 * « Envoyer / Renvoyer au client » (validator, direction, administrator —
 * `canResendReport`; the gestionnaire's « Renvoyer » of 28/10 is off since
 * lot 4A, K8, switch `COMMERCIAL_RESENDS_REPORTS`), for the
 * administrator « Modifier la conclusion » (the silent correction, HANDOFF §8
 * 18/08), and « Rouvrir pour amendement » with its mandatory reason (the
 * administrator, the Direction and the validateur since 16/10, Q13 —
 * `canReopen`). The API decides again; this only hides what a role cannot do.
 */
export function ReportActions({
  sampleId,
  reportId,
  role,
  status,
  number,
  amendmentPending,
  sent = true,
  sendHere = true,
  compact = false,
}: {
  sampleId: string;
  /** The report row, for the administrator's « Modifier la conclusion ». */
  reportId?: string;
  role: Role;
  status: SampleStatus;
  /** The printed number of the version in force (« RAP-2026-00001-A1 »). */
  number: string;
  amendmentPending: boolean;
  /** Whether this version has already left (« Renvoyer » rather than « Envoyer »): `reportVersionSent`. */
  sent?: boolean;
  /** False where the page offers the send elsewhere (the validation panel's « Envoyer / Renvoyer au client »). */
  sendHere?: boolean;
  /** One line of small links, for a table row. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState<"versions" | "reopen" | "correct" | "conclusion" | null>(null);
  const reopenable = !amendmentPending && canReopen(status, role);
  // K11 (Q132 of 20/11): a version the client never received is corrected
  // before send — same number, no « annule et remplace » — not amended.
  const mode = reopenMode(sent);
  const pending = pendingReportChange(amendmentPending, sent);
  const resendable = sendHere && canResendReport(role, status, amendmentPending, sent);
  // Hidden while an amendment is pending: its approval recomputes the
  // conclusion and would drop the correction (the route refuses it too).
  const conclusionEditable = reportId !== undefined && canEditConclusion(role, amendmentPending);

  const link = compact
    ? "inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    : "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";

  return (
    <div className={compact ? "mt-1 flex flex-wrap items-center gap-x-3 gap-y-1" : "space-y-2.5"}>
      <a href={`/api/samples/${sampleId}/report?duplicata=1`} target="_blank" rel="noopener noreferrer" className={link}>
        <Copy className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
        Duplicata (PDF)
      </a>
      <button type="button" onClick={() => setOpen("versions")} className={link}>
        <History className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
        Versions du rapport
      </button>
      {resendable && <ResendReportButton sampleId={sampleId} number={number} sent={sent} compact={compact} />}
      {conclusionEditable && (
        <button type="button" onClick={() => setOpen("conclusion")} className={link}>
          <FilePen className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
          Modifier la conclusion
        </button>
      )}
      {reopenable && mode === "correct" && (
        <button
          type="button"
          onClick={() => setOpen("correct")}
          className={
            compact
              ? "inline-flex items-center gap-1 text-xs font-medium text-amber-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              : "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-amber-300 bg-white px-4 text-sm font-semibold text-amber-800 shadow-sm transition hover:bg-amber-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2"
          }
        >
          <PencilLine className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
          Corriger avant envoi
        </button>
      )}
      {reopenable && mode === "amend" && (
        <button
          type="button"
          onClick={() => setOpen("reopen")}
          className={
            compact
              ? "inline-flex items-center gap-1 text-xs font-medium text-rose-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              : "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-rose-200 bg-white px-4 text-sm font-semibold text-rose-700 shadow-sm transition hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2"
          }
        >
          <PencilLine className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" />
          Rouvrir pour amendement
        </button>
      )}
      {pending === "amendment" && !compact && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
          Amendement en cours : le rapport {number}{" "}reste la version en vigueur jusqu&apos;à la nouvelle validation administrative.
        </p>
      )}
      {pending === "correction" && !compact && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
          {pendingCorrectionText(number)}
        </p>
      )}

      {open === "versions" && <VersionsDialog sampleId={sampleId} onClose={() => setOpen(null)} />}
      {open === "reopen" && <ReopenDialog sampleId={sampleId} number={number} sent={sent} onClose={() => setOpen(null)} />}
      {open === "correct" && <CorrectDialog sampleId={sampleId} number={number} onClose={() => setOpen(null)} />}
      {open === "conclusion" && reportId && <ConclusionEditDialog reportId={reportId} onClose={() => setOpen(null)} />}
    </div>
  );
}

type VersionRow = {
  version: number;
  number: string;
  issuedAt: string;
  note: string | null;
  issuedBy: string | null;
  label: string | null;
  current: boolean;
  url: string;
  /** K11: the corrections before send of this version (internal, no PDF). */
  corrections?: { issuedAt: string; correctedAt: string; reissuedAt: string; reason: string; by: string | null }[];
};

type VersionsPayload = {
  number: string;
  amendmentPending: boolean;
  pendingKind?: "correction" | "amendment" | null;
  pendingNote: string | null;
  nextNumber: string | null;
  versions: VersionRow[];
};

/** « Versions du rapport »: number, date, reason, PDF — newest first. */
function VersionsDialog({ sampleId, onClose }: { sampleId: string; onClose: () => void }) {
  const [payload, setPayload] = useState<VersionsPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    fetch(`/api/samples/${sampleId}/report/versions`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!live) return;
        if (!response.ok) setError(data.error ?? "Les versions du rapport n'ont pas pu être chargées.");
        else setPayload(data as VersionsPayload);
      })
      .catch(() => live && setError("Une erreur réseau est survenue. Réessayez."));
    return () => {
      live = false;
    };
  }, [sampleId]);

  return (
    <Dialog title="Versions du rapport" onClose={onClose}>
      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {!error && !payload && <p className="text-sm text-slate-500">Chargement…</p>}
      {payload && (
        <>
          {payload.amendmentPending && (
            <p className="mb-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
              <b>{payload.pendingKind === "correction" ? "Correction avant envoi en cours" : "Amendement en cours"}</b>
              {payload.nextNumber && (
                <>
                  {" "}
                  — le rapport {payload.nextNumber} sera {payload.pendingKind === "correction" ? "émis de nouveau, sous le même numéro," : "émis"} à la
                  validation administrative
                </>
              )}
              .
              {payload.pendingNote && <span className="mt-0.5 block">Motif : {payload.pendingNote}</span>}
            </p>
          )}
          <ul className="divide-y divide-slate-100">
            {payload.versions.map((v) => (
              <li key={v.version} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-semibold text-slate-900">{v.number}</span>
                    {v.current ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        En vigueur
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                        Remplacée
                      </span>
                    )}
                    {v.label && (
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200">{v.label}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Émis le {formatDate(v.issuedAt)}
                    {v.issuedBy ? ` · validation administrative : ${v.issuedBy}` : ""}
                  </p>
                  {v.note && <p className="mt-0.5 text-xs text-slate-600">Motif de l&apos;amendement : {v.note}</p>}
                  {(v.corrections ?? []).map((correction) => (
                    <p key={correction.reissuedAt} className="mt-0.5 text-xs text-slate-600">
                      {`Corrigé avant envoi le ${formatDate(correction.reissuedAt)}${correction.by ? ` (${correction.by})` : ""} — motif : ${correction.reason}. Version émise le ${formatDate(correction.issuedAt)} remplacée, gardée en trace interne.`}
                    </p>
                  ))}
                </div>
                <a
                  href={v.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand hover:bg-brand-light/60"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  PDF
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

/**
 * « Corriger avant envoi » (lot 5A, K11 — Q132 of 20/11): on a version the
 * client never received. The reason is mandatory and stays internal (the
 * trace of the report, the journal); the corrected version keeps the same
 * number and prints no « annule et remplace ».
 */
function CorrectDialog({ sampleId, number, onClose }: { sampleId: string; number: string; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [sending, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  // Audit 06/12: the buttons stay disabled until the refreshed page arrives —
  // re-enabled before it, a second click was answered 409.
  const busy = sending || refreshing;
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (reason.trim().length < 3) {
      setError(CORRECTION_MESSAGES.reason);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/samples/${sampleId}/correct`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "La correction n'a pas pu être enregistrée.");
        // Sent meanwhile: the page shows the report as it stands now.
        if (response.status === 409) startRefresh(() => router.refresh());
        return;
      }
      onClose();
      // The double validation starts again on the validation page.
      router.push(`/validation/${sampleId}`);
      startRefresh(() => router.refresh());
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Corriger avant envoi — ${number}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p className="text-sm text-slate-600">
          Le client n&apos;a pas encore reçu ce rapport. L&apos;échantillon revient à « Résultats saisis » : la
          validation technique et la validation administrative sont effacées, les résultats et la fiche peuvent être
          corrigés. La nouvelle validation administrative émettra de nouveau le rapport {number}{" "}sous le même
          numéro, sans « annule et remplace » ; la version remplacée reste dans la trace interne du rapport, jamais
          envoyée.
        </p>
        <label htmlFor="correctionReason" className="mt-3 block text-sm font-medium text-slate-700">
          Motif de la correction <span className="text-rose-600">*</span>
        </label>
        <textarea
          id="correctionReason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError("");
          }}
          rows={3}
          required
          // CORRECTION_REASON_MAX (report-dispatch.ts).
          maxLength={500}
          placeholder="Ex. : erreur de saisie du N° de lot."
          className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
        />
        <p className="mt-1 text-xs text-slate-500">Interne : repris dans le journal et la trace du rapport, jamais imprimé.</p>
        {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-amber-700 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-800 disabled:opacity-60"
          >
            <PencilLine className="h-4 w-4" aria-hidden="true" />
            {busy ? "Réouverture…" : "Corriger avant envoi"}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Annuler
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * « Rouvrir pour amendement »: the reason is mandatory — it is printed on the
 * amended report. On a version never sent, the dialog says the client will
 * receive the amended version straight away (`unsentReopenWarning`).
 */
function ReopenDialog({ sampleId, number, sent, onClose }: { sampleId: string; number: string; sent: boolean; onClose: () => void }) {
  const router = useRouter();
  const unsent = unsentReopenWarning(number, sent);
  const [reason, setReason] = useState("");
  const [sending, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  // Audit 06/12: the buttons stay disabled until the refreshed page arrives —
  // re-enabled before it, a second click was answered 409.
  const busy = sending || refreshing;
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (reason.trim().length < 3) {
      setError("Indiquez le motif de l'amendement (au moins 3 caractères) : il sera imprimé sur le rapport amendé.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/samples/${sampleId}/reopen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "La réouverture n'a pas pu être enregistrée.");
        return;
      }
      onClose();
      // The double validation starts again on the validation page.
      router.push(`/validation/${sampleId}`);
      startRefresh(() => router.refresh());
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Rouvrir pour amendement — ${number}`} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <p className="text-sm text-slate-600">
          L&apos;échantillon revient à « Résultats saisis » : la validation technique et la validation administrative
          sont effacées, les résultats et la fiche peuvent être corrigés. Le rapport {number}{" "}reste en vigueur jusqu&apos;à
          la nouvelle validation administrative, qui émettra le rapport amendé ; il sera ensuite à envoyer au client.
        </p>
        {unsent && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            {unsent}
          </p>
        )}
        <label htmlFor="amendmentReason" className="mt-3 block text-sm font-medium text-slate-700">
          Motif de l&apos;amendement <span className="text-rose-600">*</span>
        </label>
        <textarea
          id="amendmentReason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError("");
          }}
          rows={3}
          required
          // AMENDMENT_NOTE_MAX (report-dispatch.ts) — printed on the one-page report.
          maxLength={500}
          placeholder="Ex. : erreur de transcription du N° de lot."
          className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
        />
        <p className="mt-1 text-xs text-slate-500">Imprimé sous « Rapport amendé » et repris dans le journal.</p>
        {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-rose-700 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-800 disabled:opacity-60"
          >
            <PencilLine className="h-4 w-4" aria-hidden="true" />
            {busy ? "Réouverture…" : "Rouvrir pour amendement"}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Annuler
          </button>
        </div>
      </form>
    </Dialog>
  );
}
