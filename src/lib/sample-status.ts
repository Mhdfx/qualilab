import type { SampleStatus } from "@/generated/prisma/enums";
import { holdsAny, type RoleSet } from "@/lib/capacity";
import { OWN_RESULTS_MESSAGE } from "@/lib/result-authors";
import type { Role } from "@/lib/roles";
import { SAMPLE_STATUS_LABELS } from "@/lib/labels";

/**
 * The sample lifecycle state machine.
 *
 * This is the ONLY place allowed to decide whether a status change is legal.
 * The lab's traceability guarantee is that a sample cannot skip a step or move
 * backwards without a recorded reason, so every transition names the roles that
 * may perform it and is validated server-side before the write.
 */

export const SAMPLE_STATUS_ORDER: SampleStatus[] = [
  "PRELEVE",
  "RECU",
  "PROGRAMME",
  "EN_ANALYSE",
  "RESULTATS_SAISIS",
  "VALIDE",
  "RAPPORT_ENVOYE",
];

/**
 * Who signs step 1 of the double validation, the « Validation technique »:
 * the validateur, the Direction (two of the laboratory's four signatories do
 * both steps, 12/10) and the administrator. The same roles send a sample
 * back to the bench.
 */
export const TECHNICAL_VALIDATION_ROLES = ["VALIDATEUR", "DIRECTION", "ADMIN"] as const satisfies readonly Role[];

/**
 * Who signs step 2, the « Validation administrative »: the Direction
 * (« Directeur et son suppléant », 12/10) and the administrator — never the
 * person who signed step 1 of the same sample (`canApprove`).
 */
export const ADMINISTRATIVE_VALIDATION_ROLES = ["DIRECTION", "ADMIN"] as const satisfies readonly Role[];

/** How the validation screens name the signatory of step 2. */
export const ADMINISTRATIVE_SIGNATORY_LABEL = "Direction";

/**
 * Who reopens an approved report for amendment (16/10, Q13): the
 * administrator, the Direction and the technical validator. The motif, the
 * double validation by two different people, the frozen versions and
 * « annule et remplace » are unchanged (AMENDEMENT.md §2).
 */
export const REPORT_REOPEN_ROLES = ["VALIDATEUR", "DIRECTION", "ADMIN"] as const satisfies readonly Role[];

/**
 * Who cancels a sample already in the laboratory's work — programmed, at the
 * bench or with its results entered (16/10, Q13: « ces personnes »). The
 * réception keeps cancelling before the programme; only the administrator
 * brings a cancelled sample back.
 */
export const ANALYSIS_CANCEL_ROLES = ["VALIDATEUR", "DIRECTION", "ADMIN"] as const satisfies readonly Role[];

export function signsTechnically(role: RoleSet): boolean {
  return holdsAny(role, TECHNICAL_VALIDATION_ROLES);
}

export function signsAdministratively(role: RoleSet): boolean {
  return holdsAny(role, ADMINISTRATIVE_VALIDATION_ROLES);
}

type Transition = {
  from: SampleStatus;
  to: SampleStatus;
  roles: readonly Role[];
  /** Backwards move: allowed only with a documented reason (rejection). */
  requiresReason?: boolean;
};

const TRANSITIONS: Transition[] = [
  { from: "PRELEVE", to: "RECU", roles: ["RECEPTIONNISTE", "ADMIN"] },
  // PROGRAMME.md §1 — the responsable des paramètres confirms the programme
  // d'analyse of a received line; only a programmed line may be opened at
  // the bench, so the former RECU → EN_ANALYSE shortcut no longer exists.
  // The admin stands in for an absent responsable.
  { from: "RECU", to: "PROGRAMME", roles: ["PROGRAMMATEUR", "ADMIN"] },
  { from: "PROGRAMME", to: "EN_ANALYSE", roles: ["TECHNICIEN", "ADMIN"] },
  { from: "EN_ANALYSE", to: "RESULTATS_SAISIS", roles: ["TECHNICIEN", "ADMIN"] },
  // Double validation (client, 2026-08-18): the VALIDATEUR signs off technically
  // first — recorded on the sample, not as a status change — then the
  // Direction or the ADMIN approves (12/10), and only that second step moves
  // the sample to VALIDE.
  { from: "RESULTATS_SAISIS", to: "VALIDE", roles: ADMINISTRATIVE_VALIDATION_ROLES },
  // The first send is what moves the sample; the gestionnaire commercial
  // may trigger it (client relationship), the validateur, the Direction and
  // the admin too.
  { from: "VALIDE", to: "RAPPORT_ENVOYE", roles: ["GESTIONNAIRE", "VALIDATEUR", "DIRECTION", "ADMIN"] },
  // Quality rejection — returns the sample to the technician, reason required.
  {
    from: "RESULTATS_SAISIS",
    to: "EN_ANALYSE",
    roles: TECHNICAL_VALIDATION_ROLES,
    requiresReason: true,
  },
  // Phase 9 — « Annuler »: terminal, with a coded motif (the route checks
  // it). The réception and the admin cancel before the programme, the
  // validation desks (validateur, Direction) and the admin from the
  // programme to the results (16/10, Q13); only an admin brings a cancelled
  // sample back, to the step it had reached, with a written reason.
  { from: "PRELEVE", to: "ANNULE", roles: ["RECEPTIONNISTE", "ADMIN"] },
  { from: "RECU", to: "ANNULE", roles: ["RECEPTIONNISTE", "ADMIN"] },
  // A programmed line is already the laboratory's work: the réception no
  // longer cancels it (PROGRAMME.md §1); the administrator, the Direction
  // and the validateur do, up to its results (16/10, Q13). Only the admin
  // brings it back to PROGRAMME.
  { from: "PROGRAMME", to: "ANNULE", roles: ANALYSIS_CANCEL_ROLES },
  { from: "EN_ANALYSE", to: "ANNULE", roles: ANALYSIS_CANCEL_ROLES },
  { from: "RESULTATS_SAISIS", to: "ANNULE", roles: ANALYSIS_CANCEL_ROLES },
  { from: "ANNULE", to: "PRELEVE", roles: ["ADMIN"], requiresReason: true },
  { from: "ANNULE", to: "RECU", roles: ["ADMIN"], requiresReason: true },
  { from: "ANNULE", to: "PROGRAMME", roles: ["ADMIN"], requiresReason: true },
  // AMENDEMENT.md §2.1 — « Rouvrir pour amendement »: an approved report
  // goes back to the double validation. The administrator, the Direction
  // and the validateur (16/10, Q13), with the reason printed on the amended
  // report; `/api/samples/[id]/reopen` clears both signatures
  // (`REOPENED_SAMPLE_FIELDS`) and freezes the version.
  { from: "VALIDE", to: "RESULTATS_SAISIS", roles: REPORT_REOPEN_ROLES, requiresReason: true },
  { from: "RAPPORT_ENVOYE", to: "RESULTATS_SAISIS", roles: REPORT_REOPEN_ROLES, requiresReason: true },
];

/**
 * What « Rouvrir pour amendement » writes on the sample: back to results
 * entered, and both signatures cleared — the amended report needs a new
 * technical validation and a new approval, by two different people.
 * `alertsSentAt` is deliberately kept: the contamination alerts already
 * sent are not sent again for the same results (see `sendContaminationAlerts`).
 */
export const REOPENED_SAMPLE_FIELDS = {
  status: "RESULTATS_SAISIS",
  validatedById: null,
  validatedAt: null,
  approvedById: null,
  approvedAt: null,
} as const satisfies {
  status: SampleStatus;
  validatedById: null;
  validatedAt: null;
  approvedById: null;
  approvedAt: null;
};

/** The statuses whose identification fields may still be corrected (before approval). */
export const CORRECTABLE_STATUSES: SampleStatus[] = ["PRELEVE", "RECU", "PROGRAMME", "EN_ANALYSE", "RESULTATS_SAISIS"];

/**
 * The statuses a programme d'analyse may be written on (PROGRAMME.md §5):
 * received and waiting, or programmed and not yet at the bench. Afterwards,
 * « Corriger la fiche » with a reason.
 */
export const PROGRAMMABLE_STATUSES: SampleStatus[] = ["RECU", "PROGRAMME"];

/**
 * Where a reactivated sample goes back to — the step it had reached: its
 * programme if one was confirmed, the reception step if it was numbered,
 * else the field.
 */
export function reactivationTarget(sample: {
  controlCode: string | null;
  programmedAt: Date | null;
}): SampleStatus {
  if (sample.programmedAt) return "PROGRAMME";
  return sample.controlCode ? "RECU" : "PRELEVE";
}

export type TransitionCheck =
  | { ok: true }
  /** `forbidden`: refused for the role, not the state — a route answers 403 (audit 06/12). */
  | { ok: false; error: string; forbidden?: true };

export function canTransition(
  from: SampleStatus,
  to: SampleStatus,
  role: RoleSet,
  reason?: string | null
): TransitionCheck {
  const transition = TRANSITIONS.find((t) => t.from === from && t.to === to);

  if (!transition) {
    return {
      ok: false,
      error: `Transition impossible : « ${statusLabel(from)} » → « ${statusLabel(to)} ».`,
    };
  }

  // Lot 9: a Grant — any casquette admitting the request.
  if (!holdsAny(role, transition.roles)) {
    return {
      ok: false,
      error: "Votre profil n'est pas autorisé à effectuer cette action.",
      forbidden: true,
    };
  }

  if (transition.requiresReason && !reason?.trim()) {
    return { ok: false, error: "Un motif est obligatoire pour cette action." };
  }

  return { ok: true };
}

export function nextStatus(current: SampleStatus): SampleStatus | null {
  const index = SAMPLE_STATUS_ORDER.indexOf(current);
  return index >= 0 && index < SAMPLE_STATUS_ORDER.length - 1
    ? SAMPLE_STATUS_ORDER[index + 1]
    : null;
}

/** Display labels live in `labels.ts` — the single source of truth for wording. */
export function statusLabel(status: SampleStatus) {
  return SAMPLE_STATUS_LABELS[status] ?? status;
}

/**
 * The two approvals a sample needs before its report may be issued.
 *
 * The client requires both on every sample: the VALIDATEUR checks the results
 * technically, then the Direction (or the ADMIN) approves. "Awaiting approval" is derived — the
 * sample is still `RESULTATS_SAISIS`, but its technical validation is recorded
 * — so the six tracked statuses stay exactly as specified.
 */
export type ApprovalState =
  | "AWAITING_TECHNICAL"
  | "AWAITING_ADMIN"
  | "APPROVED";

export function approvalState(sample: {
  validatedById: string | null;
  approvedById: string | null;
}): ApprovalState {
  if (sample.approvedById) return "APPROVED";
  if (sample.validatedById) return "AWAITING_ADMIN";
  return "AWAITING_TECHNICAL";
}

export const APPROVAL_LABELS: Record<ApprovalState, string> = {
  AWAITING_TECHNICAL: "En attente de validation technique",
  AWAITING_ADMIN: "En attente de validation administrative",
  APPROVED: "Validé (technique et administratif)",
};

/** Guards the technical validation step (which is not a status change). */
export function canValidateTechnically(
  sample: {
    status: SampleStatus;
    validatedById: string | null;
    /**
     * Lot 9, ISO lock (b): the accounts that entered results on the sample
     * (`resultAuthorIds`, result-authors-server.ts). Every server caller
     * passes it with `signerId`.
     */
    resultAuthorIds?: readonly string[];
  },
  role: RoleSet,
  signerId?: string
): TransitionCheck {
  if (!signsTechnically(role)) {
    return { ok: false, error: "Votre profil n'est pas autorisé à valider." };
  }
  if (sample.status !== "RESULTATS_SAISIS") {
    return {
      ok: false,
      error: `Un échantillon « ${statusLabel(sample.status)} » n'est pas à valider.`,
    };
  }
  if (sample.validatedById) {
    return { ok: false, error: "La validation technique est déjà enregistrée." };
  }
  // ISO lock (b), every casquette ADMIN included: never the technical
  // validation of results one entered. A state of this sample (409), not
  // of the role.
  if (signerId && sample.resultAuthorIds?.includes(signerId)) {
    return { ok: false, error: OWN_RESULTS_MESSAGE };
  }
  return { ok: true };
}

/**
 * Why an amended report may not be issued now — or null when it may
 * (AMENDEMENT.md §2.2-3). The amended version is only issued on a sample
 * approved again through the full double validation: VALIDE (or already
 * sent), a technical validation and an approval recorded, by two different
 * people. The approval route is the normal caller; this is what stops any
 * other path (a resend's self-healing, a future caller) from issuing
 * « RAP-…-A1 » on a sample still awaiting its signatures.
 */
export function amendmentIssueRefusal(sample: {
  status: SampleStatus;
  validatedById: string | null;
  approvedById: string | null;
}): string | null {
  if (sample.status !== "VALIDE" && sample.status !== "RAPPORT_ENVOYE") {
    return "Le rapport amendé ne peut être émis qu'à la validation administrative de l'échantillon.";
  }
  if (!sample.validatedById || !sample.approvedById) {
    return "Le rapport amendé exige la validation technique et la validation administrative.";
  }
  if (sample.validatedById === sample.approvedById) {
    return "La double validation exige deux signataires différents.";
  }
  return null;
}

/** A sample approved meanwhile (lot 9): the validation desks read why in words. */
export const ALREADY_APPROVED_MESSAGE =
  "Cet échantillon a déjà été validé administrativement (par quelqu'un d'autre ou dans un autre onglet).";

/**
 * Guards the final approval — the « Validation administrative » of the
 * Direction or of an administrator — which is what sets the status to VALIDE.
 */
export function canApprove(
  sample: { status: SampleStatus; validatedById: string | null },
  role: RoleSet,
  approverId?: string
): TransitionCheck {
  if (!signsAdministratively(role)) {
    return {
      ok: false,
      error: "Seule la direction ou un administrateur peut donner la validation administrative.",
    };
  }
  if (!sample.validatedById) {
    return {
      ok: false,
      error:
        "La validation technique est requise avant la validation administrative.",
    };
  }
  // Two signatures means two people: whoever signed technically cannot
  // also give the final approval (a Direction or ADMIN account that
  // validated lets another one approve).
  if (approverId && sample.validatedById === approverId) {
    return {
      ok: false,
      error:
        "La double validation exige deux signataires différents : le validateur technique ne peut pas donner aussi la validation administrative.",
    };
  }
  // A screen left open while someone else (or another tab) approved: say so
  // in words, not « Transition impossible : « Validé » → « Validé » » (lot 9).
  if (sample.status === "VALIDE" || sample.status === "RAPPORT_ENVOYE") {
    return { ok: false, error: ALREADY_APPROVED_MESSAGE };
  }
  return canTransition(sample.status, "VALIDE", role);
}

/**
 * Where a sample stands for the validation page. /recherche opens any sample
 * there for the validation desks (16/10, Q13 — a sample at the bench is
 * opened to be cancelled), so the panel signs nothing before the results are
 * submitted, nor on a cancelled sample: « à valider » only from
 * RESULTATS_SAISIS, « validé » once VALIDE or sent.
 */
export type ValidationPhase = "BEFORE_RESULTS" | "AT_VALIDATION" | "APPROVED" | "CANCELLED";

export function validationPhase(status: SampleStatus): ValidationPhase {
  if (status === "ANNULE") return "CANCELLED";
  if (status === "RESULTATS_SAISIS") return "AT_VALIDATION";
  if (status === "VALIDE" || status === "RAPPORT_ENVOYE") return "APPROVED";
  return "BEFORE_RESULTS";
}

/** What the validation panel offers one signed-in person on one sample. */
export type ValidationControls = {
  /** « Valider techniquement ». */
  validate: boolean;
  /** « Valider » / « Valider et envoyer » (16/10, Q92). */
  approve: boolean;
  /** « Renvoyer au technicien ». */
  reject: boolean;
  /** Step 2 is due, this role signs it, but this person signed step 1. */
  approvalLockedToOther: boolean;
  /** Step 2 is due and this role never signs it. */
  approvalNotMine: boolean;
  /**
   * Lot 9, ISO lock (b): step 1 is due, this person signs it, but entered
   * results on the sample — « Valider techniquement » is not offered.
   */
  ownResults: boolean;
};

/**
 * The panel's decision, from the same rules as the route
 * (`canValidateTechnically`, `canApprove`, the send-back transition): the
 * screen hides what the route would refuse, the route decides again.
 */
export function validationControls(
  state: ApprovalState,
  role: RoleSet,
  signer: { validatedById: string | null; userId: string; resultAuthorIds?: readonly string[] }
): ValidationControls {
  const signedStepOne = signer.validatedById !== null && signer.validatedById === signer.userId;
  const awaitingApproval = state === "AWAITING_ADMIN";
  const ownResults =
    state === "AWAITING_TECHNICAL" && signsTechnically(role) && (signer.resultAuthorIds?.includes(signer.userId) ?? false);
  return {
    validate: state === "AWAITING_TECHNICAL" && signsTechnically(role) && !ownResults,
    approve: awaitingApproval && signsAdministratively(role) && !signedStepOne,
    reject: state !== "APPROVED" && signsTechnically(role),
    approvalLockedToOther: awaitingApproval && signsAdministratively(role) && signedStepOne,
    approvalNotMine: awaitingApproval && !signsAdministratively(role),
    ownResults,
  };
}
