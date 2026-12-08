"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ShieldCheck,
  Stamp,
  Undo2,
  CheckCircle2,
  Clock,
  Lock,
  FileDown,
  Send,
  PencilLine,
  Info,
  AlertTriangle,
} from "lucide-react";
import type { SampleStatus } from "@/generated/prisma/enums";
import { Card } from "@/components/ui/Card";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import {
  ADMINISTRATIVE_SIGNATORY_LABEL,
  validationControls,
  validationPhase,
  type ApprovalState,
  type ValidationControls,
} from "@/lib/sample-status";
import { ROLE_LABELS, type Role } from "@/lib/roles";
import { OWN_RESULTS_MESSAGE } from "@/lib/result-authors";
import { validationBody, type ValidationAction } from "@/lib/report-actions";
import {
  accreditationLogoHint,
  accreditationLogoPosted,
  accreditationLogoTickable,
  type AccreditationLogoRule,
} from "@/lib/accreditation";
import { ResendReportButton } from "./ResendReportButton";
import { ALERTS_AT_VALIDATION } from "@/lib/lab-proposals";
import { ALERT_AWAITING_REPORT_LABEL } from "@/lib/alert-moment";

/** Nothing to sign: before the results are submitted, or on a cancelled sample. */
const NO_CONTROLS: ValidationControls = {
  validate: false,
  approve: false,
  reject: false,
  approvalLockedToOther: false,
  approvalNotMine: false,
  ownResults: false,
};

type ValidationPanelProps = {
  sampleId: string;
  /** Lot 9: the casquettes admitting this page (`session.via`). */
  roles: readonly Role[];
  /** The sample's step: /recherche opens any sample here (16/10, Q13). */
  status: SampleStatus;
  state: ApprovalState;
  validatedBy: string | null;
  validatedAt: string | null;
  nonConformes: number;
  /** Non-conform results on a germ flagged « sensible » — the only ones that alert. */
  alertables: number;
  /** LabSettings.alertAfterTechnicalValidation: the alerts leave at step 1, not step 2. */
  alertsAtTechnical: boolean;
  /** K7 (`alertAwaitingReport`): approved, its contamination alert waits for the report's send. */
  alertAwaitingReport?: boolean;
  reportNumber: string | null;
  sentTo: string | null;
  /** The version in force has reached the client (`reportVersionSent`). */
  sent: boolean;
  /** This person may send it (`canResendReport`): « Envoyer au client » here. */
  sendable: boolean;
  /**
   * Lot 9 (slice S3): this person holds the casquette AND the privilege
   * « Envoyer / renvoyer les rapports » (`sendsReports(session)`). Without
   * it the approval offers « Valider » only — never « Valider et envoyer »
   * — and no « Générer / Émettre et envoyer »; the routes refuse them too.
   */
  sendsReports: boolean;
  /** False when no mail provider is configured yet — sends are recorded, not delivered. */
  emailLive: boolean;
  /** Who signed step 1 — the same person may not sign step 2. */
  validatedById: string | null;
  userId: string;
  /** Lot 9, ISO lock (b): the accounts that entered results on the sample. */
  resultAuthorIds?: readonly string[];
  /** « Réglementation en vigueur » (RETOUR-LABO-30-09.md, slice I). */
  regulations: { id: string; title: string }[];
  proposedRegulationId: string | null;
  /** A sample judged against criteria cannot be validated without one. */
  regulationRequired: boolean;
  /** The one recorded on the sample, for the approved state. */
  chosenRegulation: string | null;
  /** An amendment in progress (AMENDEMENT.md §2): the version in force, the
   *  one the approval will issue, and the reason. */
  amendment?: {
    currentNumber: string;
    nextNumber: string;
    note: string | null;
    /** K11: a correction before send — the same number issued again, no « annule et remplace ». */
    correction?: boolean;
  } | null;
  /**
   * K10 (Q13 of 04/11): the box « Logo d'accréditation » of the
   * administrative validation — null when no logo is uploaded (or the switch
   * `ACCREDITATION_LOGO_BY_HAND` is off). `accreditationLogoRule`: `byRule`
   * is the box's starting state, `addable` whether it may be ticked (an
   * accredited analysis on the report), `reason` the line under it.
   */
  accreditationLogo?: AccreditationLogoRule | null;
};

/**
 * The two-approval control.
 *
 * Both signatures are required on every sample, so the panel always shows both
 * steps and where the sample currently stands — a validateur can see that the
 * Direction still has to approve, and the Direction can see who validated
 * technically. What is offered comes from `validationControls`, the rules
 * the route applies.
 *
 * Nothing leaves automatically (16/10, Q92): step 2 offers « Valider » —
 * the report is issued, nothing is sent — and « Valider et envoyer »; a
 * report validated but not sent is then sent from here, « Envoyer au client ».
 */
export function ValidationPanel({
  sampleId,
  roles,
  status,
  state,
  validatedBy,
  validatedAt,
  nonConformes,
  alertables,
  alertsAtTechnical,
  alertAwaitingReport = false,
  reportNumber,
  sentTo,
  sent,
  sendable,
  sendsReports,
  emailLive,
  validatedById,
  userId,
  resultAuthorIds = [],
  regulations,
  proposedRegulationId,
  regulationRequired,
  chosenRegulation,
  amendment = null,
  accreditationLogo = null,
}: ValidationPanelProps) {
  const router = useRouter();
  const [pending, setBusy] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  // Audit 06/12: the buttons stay disabled until the refreshed page arrives —
  // re-enabled before it, a second click was answered 409.
  const busy = pending ?? (refreshing ? "refresh" : null);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [regulationId, setRegulationId] = useState(proposedRegulationId ?? "");
  // K10: starts as the rule says; an amendment starts from the rule again.
  const [logoChecked, setLogoChecked] = useState(accreditationLogo?.byRule ?? false);

  /** `withSend`: « Valider et envoyer » — the approval sends the report too. */
  async function send(action: ValidationAction, withSend = false) {
    if (busy) return;
    if (action === "reject" && !reason.trim()) {
      setError("Un motif est obligatoire pour renvoyer l'échantillon.");
      return;
    }
    if (action !== "reject" && regulationRequired && !regulationId) {
      setError("Choisissez la réglementation en vigueur pour cet échantillon.");
      return;
    }

    setBusy(withSend ? "approve-send" : action);
    setError("");
    setWarning("");
    try {
      const response = await fetch(`/api/samples/${sampleId}/validation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          // K10: null (the rule, read again at the issue) unless the signer changed the box.
          validationBody(action, reason, regulationId, withSend, action === "approve" ? accreditationLogoPosted(accreditationLogo, logoChecked) : null)
        ),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "L'action n'a pas pu être enregistrée.");
        // 409: the sample moved meanwhile (approved, sent back, signed by a
        // colleague) — show where it stands now rather than stale buttons.
        if (response.status === 409) startRefresh(() => router.refresh());
        return;
      }
      startRefresh(() => router.refresh());
      // The decision is recorded even when a send failed: stay on the page
      // and say so, the resend button retries the whole dispatch.
      if (data.dispatch?.error) {
        setWarning(`Décision enregistrée. ${data.dispatch.error}`);
        return;
      }
      // Approval stays on the page: the report and the send controls are
      // here, and the sample has just left the queue anyway.
      if (action === "reject") router.push("/validation");
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  async function resend() {
    if (busy) return;
    setBusy("resend");
    setError("");
    setWarning("");
    try {
      const response = await fetch(`/api/samples/${sampleId}/report/send`, {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Envoi impossible.");
        return;
      }
      if (data.alertsError) setWarning(`Rapport envoyé. ${data.alertsError}`);
      startRefresh(() => router.refresh());
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(null);
    }
  }

  // Opened from /recherche before its results, or cancelled: nothing to sign.
  const phase = validationPhase(status);
  const signable = phase === "AT_VALIDATION" || phase === "APPROVED";
  const controls = signable ? validationControls(state, roles, { validatedById, userId, resultAuthorIds }) : NO_CONTROLS;
  const canValidate = controls.validate;
  const canApprove = controls.approve;
  const canReject = controls.reject;

  return (
    <Card className="p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
        Validation en deux étapes
      </h2>

      {amendment?.correction && state !== "APPROVED" && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-sm text-amber-900">
          <p className="flex items-center gap-1.5 font-semibold">
            <PencilLine className="h-4 w-4 shrink-0" aria-hidden="true" />
            Correction avant envoi du rapport {amendment.currentNumber}
          </p>
          {amendment.note && <p className="mt-1">Motif (interne) : {amendment.note}</p>}
          <p className="mt-1 text-xs text-amber-800">
            Le client n&apos;a pas reçu ce rapport : à la validation administrative, il sera émis de nouveau sous le même
            numéro, {amendment.nextNumber}, sans « annule et remplace » ; il sera à envoyer au client.
          </p>
        </div>
      )}
      {amendment && !amendment.correction && state !== "APPROVED" && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2.5 text-sm text-rose-900">
          <p className="flex items-center gap-1.5 font-semibold">
            <PencilLine className="h-4 w-4 shrink-0" aria-hidden="true" />
            Amendement du rapport {amendment.currentNumber}
          </p>
          {amendment.note && <p className="mt-1">Motif : {amendment.note}</p>}
          <p className="mt-1 text-xs text-rose-800">
            À la validation administrative, le rapport {amendment.nextNumber} annulera et remplacera le rapport{" "}
            {amendment.currentNumber} ; il sera à envoyer au client.
          </p>
        </div>
      )}

      <ol className="mt-4 space-y-2.5">
        <Step
          index={1}
          title="Validation technique"
          who={ROLE_LABELS.VALIDATEUR}
          done={state !== "AWAITING_TECHNICAL"}
          current={signable && state === "AWAITING_TECHNICAL"}
          detail={
            validatedBy && validatedAt
              ? `${validatedBy} · ${validatedAt}`
              : "Contrôle des résultats face aux seuils"
          }
        />
        <Step
          index={2}
          title="Validation administrative"
          who={ADMINISTRATIVE_SIGNATORY_LABEL}
          done={state === "APPROVED"}
          current={signable && state === "AWAITING_ADMIN"}
          detail={
            amendment && state !== "APPROVED"
              ? amendment.correction
                ? `Émet de nouveau le rapport ${amendment.nextNumber}, corrigé ; l'envoi au client se fait ensuite`
                : `Émet le rapport amendé ${amendment.nextNumber} ; l'envoi au client se fait ensuite`
              : "Émet le rapport ; l'envoi au client se fait ensuite"
          }
        />
      </ol>

      {!signable && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          {phase === "CANCELLED"
            ? "Échantillon annulé : il n'y a rien à valider."
            : "Les résultats ne sont pas encore soumis : la validation viendra après la paillasse."}
        </p>
      )}

      {(canValidate || canApprove) && (
        <div className="mt-4">
          <label htmlFor="regulation" className="block text-sm font-medium text-slate-700">
            Réglementation en vigueur {regulationRequired && <span className="text-rose-600">*</span>}
          </label>
          <select
            id="regulation"
            value={regulationId}
            onChange={(e) => {
              setRegulationId(e.target.value);
              setError("");
            }}
            className="input-field mt-1.5 px-3"
          >
            <option value="">{regulationRequired ? "Choisir…" : "— aucune —"}</option>
            {regulations.map((r) => (
              <option key={r.id} value={r.id}>{r.title}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">
            {proposedRegulationId && regulationId === proposedRegulationId
              ? "Proposée d'après les choix précédents pour ce produit ou sa famille — imprimée en tête du rapport."
              : "Imprimée en tête du rapport ; proposée ensuite pour le même produit du client."}
          </p>
        </div>
      )}

      {canApprove && accreditationLogo && (
        <div className="mt-4 rounded-xl border border-slate-200 px-3 py-2.5">
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={logoChecked}
              onChange={(e) => setLogoChecked(e.target.checked)}
              // Never ADDED to a report without an accredited analysis (K10 — hypothèse, à confirmer par C-4).
              disabled={!accreditationLogoTickable(accreditationLogo)}
              className="mt-0.5 h-4 w-4 accent-brand disabled:cursor-not-allowed"
              aria-describedby="accreditation-logo-hint"
            />
            <span className="font-medium">Logo d&apos;accréditation sur le rapport</span>
          </label>
          <p id="accreditation-logo-hint" className="mt-1 text-xs text-slate-500">
            {accreditationLogoHint(accreditationLogo, logoChecked)}
          </p>
        </div>
      )}

      {signable && !(canValidate || canApprove) && chosenRegulation && (
        <p className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Réglementation : <b className="font-medium text-slate-800">{chosenRegulation}</b>
        </p>
      )}

      {signable && nonConformes > 0 && state !== "APPROVED" && (
        <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          <b>{nonConformes} résultat{nonConformes > 1 ? "s" : ""} non conforme
          {nonConformes > 1 ? "s" : ""}.</b>{" "}
          {alertables > 0
            ? amendment && !amendment.correction
              ? "Une alerte de contamination ne sera renvoyée au client que pour un résultat modifié depuis le rapport en vigueur."
              : !ALERTS_AT_VALIDATION
                ? sendsReports
                  ? "Une alerte de contamination partira avec le rapport (« Valider et envoyer », « Envoyer au client »)."
                  : "Une alerte de contamination partira avec le rapport, à son envoi par un profil autorisé."
                : alertsAtTechnical
                  ? "Une alerte de contamination est envoyée au client dès la validation technique."
                  : "Une alerte de contamination sera envoyée au client après la validation administrative."
            : "Aucun paramètre sensible n'est dépassé : le rapport partira sans alerte de contamination."}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
        >
          {error}
        </p>
      )}

      {warning && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          {warning}
        </p>
      )}

      {rejecting && (
        <div className="mt-4">
          <label
            htmlFor="rejectReason"
            className="block text-sm font-medium text-slate-700"
          >
            Motif du renvoi au technicien <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="rejectReason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError("");
            }}
            rows={3}
            required
            placeholder="Ex. : valeur E. coli incohérente avec le témoin, refaire l'analyse."
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
          />
        </div>
      )}

      {state === "APPROVED" ? (
        <div className="mt-5">
          <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Échantillon <b>validé</b>
              {reportNumber && (
                <>
                  {" "}— rapport <b>{reportNumber}</b>
                </>
              )}
              .
            </span>
          </p>

          {reportNumber && !amendment && (sent ? (
            sentTo && (
              <p className="mt-2 text-xs text-slate-500">
                Dernier envoi à : {sentTo}
              </p>
            )
          ) : (
            <p className="mt-2 flex items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 ring-1 ring-sky-200">
              <Send className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Rapport émis, pas encore envoyé au client.</span>
            </p>
          ))}

          {alertAwaitingReport && (
            <p className="mt-2 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800 ring-1 ring-rose-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                <b>{ALERT_AWAITING_REPORT_LABEL}.</b> L&apos;alerte de contamination part avec l&apos;envoi du rapport
                (« Envoyer au client ») ; un rapport remis sur papier ne l&apos;envoie pas.
              </span>
            </p>
          )}

          {!emailLive && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
              <b>Mode démonstration :</b> les emails sont enregistrés dans le
              journal mais pas encore réellement envoyés — en attente de la
              configuration du domaine.
            </p>
          )}

          <div className="mt-4 space-y-3">
            {reportNumber && (
              <a
                href={`/api/samples/${sampleId}/report`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                <FileDown className="h-4 w-4" aria-hidden="true" />
                Télécharger le rapport
              </a>
            )}
            {/* « Envoyer au client » (validated, not sent yet — 16/10, Q92),
                then « Renvoyer au client »: one button, kept mounted across
                the refresh that follows the first send, so its outcome
                (recipients, simulated send, alerts) stays on screen. The
                report card below does not offer it again (`sendHere={false}`). */}
            {reportNumber && !amendment && sendable && (
              <ResendReportButton sampleId={sampleId} number={reportNumber} sent={sent} />
            )}
            {/* The self-healing sends only: without a report the send
                creates it, with an amendment still pending after the
                approval it issues the amended version. An issued report
                is (re)sent from its card, « Renvoyer au client », which
                asks first and shows the recipients (ResendReportButton). */}
            {(!reportNumber || amendment) && sendsReports && (
              <SecondaryButton
                type="button"
                onClick={() => resend()}
                disabled={!!busy}
                className="w-full"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {busy === "resend"
                  ? "Envoi…"
                  : !reportNumber
                    ? "Générer et envoyer le rapport"
                    : "Émettre et envoyer le rapport amendé"}
              </SecondaryButton>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {canValidate && (
            <PrimaryButton
              type="button"
              onClick={() => send("validate")}
              disabled={!!busy || rejecting}
              className="w-full"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {busy === "validate" ? "Validation…" : "Valider techniquement"}
            </PrimaryButton>
          )}

          {canApprove && (
            <div className="space-y-2">
              {/* « Valider »: the report is issued, nothing leaves (16/10, Q92). */}
              <PrimaryButton
                type="button"
                onClick={() => send("approve")}
                disabled={!!busy || rejecting}
                className="w-full"
              >
                <Stamp className="h-4 w-4" aria-hidden="true" />
                {busy === "approve" ? "Validation…" : "Valider"}
              </PrimaryButton>
              {sendsReports && (
                <SecondaryButton
                  type="button"
                  onClick={() => send("approve", true)}
                  disabled={!!busy || rejecting}
                  className="w-full"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {busy === "approve-send" ? "Validation et envoi…" : "Valider et envoyer"}
                </SecondaryButton>
              )}
              <p className="text-xs text-slate-500">
                {sendsReports ? (
                  <>
                    « Valider » émet le rapport sans l&apos;envoyer : il attend dans « Validés — à envoyer ». « Valider et
                    envoyer » l&apos;envoie aussitôt au client.
                  </>
                ) : (
                  <>
                    « Valider » émet le rapport sans l&apos;envoyer : il attend dans « Validés — à envoyer », où une
                    personne autorisée à envoyer les rapports le transmet au client.
                  </>
                )}
              </p>
            </div>
          )}

          {controls.approvalLockedToOther && (
            <p className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              <Lock className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              Vous avez signé la validation technique : la validation
              administrative revient à une autre personne de la direction.
            </p>
          )}

          {controls.ownResults && (
            <p className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              <Lock className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              {OWN_RESULTS_MESSAGE}
            </p>
          )}

          {controls.approvalNotMine && (
            <p className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              <Lock className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              Validé techniquement. La validation administrative revient à la
              direction.
            </p>
          )}

          {canReject &&
            (rejecting ? (
              <div className="flex flex-col gap-2 sm:flex-row-reverse">
                <PrimaryButton
                  type="button"
                  onClick={() => send("reject")}
                  disabled={!!busy}
                  className="sm:flex-1"
                >
                  <Undo2 className="h-4 w-4" aria-hidden="true" />
                  {busy === "reject" ? "Renvoi…" : "Confirmer le renvoi"}
                </PrimaryButton>
                <SecondaryButton
                  type="button"
                  onClick={() => {
                    setRejecting(false);
                    setReason("");
                    setError("");
                  }}
                  disabled={!!busy}
                >
                  Annuler
                </SecondaryButton>
              </div>
            ) : (
              <SecondaryButton
                type="button"
                onClick={() => setRejecting(true)}
                disabled={!!busy}
                className="w-full"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
                Renvoyer au technicien
              </SecondaryButton>
            ))}
        </div>
      )}
    </Card>
  );
}

function Step({
  index,
  title,
  who,
  done,
  current,
  detail,
}: {
  index: number;
  title: string;
  who: string;
  done: boolean;
  current: boolean;
  detail: string;
}) {
  return (
    <li
      className={`flex items-start gap-3 rounded-xl border p-3 ${
        done
          ? "border-emerald-200 bg-emerald-50/60"
          : current
            ? "border-brand/30 bg-brand-light/40"
            : "border-slate-200 bg-white"
      }`}
    >
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          done
            ? "bg-emerald-600 text-white"
            : current
              ? "bg-brand text-white"
              : "bg-slate-200 text-slate-600"
        }`}
      >
        {done ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : index}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-800">
          {title}
          <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200">
            {who}
          </span>
          {current && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand">
              <Clock className="h-3 w-3" aria-hidden="true" />
              en attente
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-xs text-slate-500">{detail}</span>
      </span>
    </li>
  );
}
