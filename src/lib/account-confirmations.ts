import { ROLE_LABELS, isRole } from "./roles";

/**
 * The confirmations of /admin/utilisateurs (lot 9) — pure, so their wording
 * is tested. Disabling an account closes its sessions at once, and a role
 * changes what the person may do: neither is applied on a stray click or an
 * arrow key on the role list.
 */

/** A role as the administrator reads it; an unknown value as stored. */
export function roleLabel(role: string | null | undefined): string {
  if (!role) return "aucun rôle";
  return isRole(role) ? ROLE_LABELS[role] : role;
}

/** The roles that open the whole laboratory, or its administration: said twice. */
const ELEVATED_ROLES: readonly string[] = ["ADMIN", "DIRECTION"];

export function grantsElevatedRole(from: string | null | undefined, to: string): boolean {
  return ELEVATED_ROLES.includes(to) && from !== to;
}

/** What « Appliquer » will do, named: « Rôle de X : Réceptionniste → Administrateur. » */
export function roleChangeSummary(account: { name: string; username?: string | null }, from: string | null | undefined, to: string): string {
  const who = account.username ? `${account.name} (${account.username})` : account.name;
  return `Rôle de ${who} : ${roleLabel(from)} → ${roleLabel(to)}.`;
}

/** The extra line of a change that grants the administration or the Direction. */
export function elevatedRoleWarning(to: string): string {
  return to === "ADMIN"
    ? "Ce rôle donne accès à toute l'administration du système : comptes, paramètres, journal."
    : "Ce rôle donne la validation administrative et l'envoi des rapports aux clients.";
}

/** The question asked before « Désactiver » (window.confirm). */
export function disableConfirmation(account: { name: string; username?: string | null }): string {
  const who = account.username ? `${account.name} (${account.username})` : account.name;
  return `Désactiver le compte de ${who} ? Ses sessions seront fermées immédiatement ; « Réactiver » lui rendra l'accès.`;
}
