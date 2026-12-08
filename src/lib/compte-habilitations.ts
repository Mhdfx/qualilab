import { CASQUETTES, ESPACE_LABELS, ESPACE_OF, inPoleOrder } from "@/lib/casquettes";
import { PRIVILEGES, PRIVILEGE_LABELS, effectivePrivileges, type Privilege } from "@/lib/privileges";
import type { Role } from "@/lib/roles";
import { legacyBundleOf } from "@/components/layout/merged-nav";

/**
 * Lot 9 — what « Mon compte » shows of the account's habilitations
 * (ROLES-MULTI-CASQUETTES.md §6), read-only: its casquettes with what each
 * does, its « Accueil principal » and the 4 transverse privileges.
 *
 * Null for an account exactly as migrated — the legacy bundle of its role
 * with the standard privileges: its page stays today's (« Rôle » and the
 * lab's function), until an administrator changes its habilitations.
 */
export type CompteHabilitations = {
  casquettes: { role: Role; label: string; description: string }[];
  /** The space the account lands on after signing in. */
  home: string;
  privileges: { privilege: Privilege; label: string; held: boolean }[];
};

export function compteHabilitations(account: {
  roles: readonly Role[];
  homeRole: Role;
  privileges: ReadonlySet<Privilege>;
}): CompteHabilitations | null {
  const asMigrated = effectivePrivileges(account.roles, null);
  const standardPrivileges =
    asMigrated.size === account.privileges.size && [...asMigrated].every((p) => account.privileges.has(p));
  if (legacyBundleOf(account.roles) && standardPrivileges) return null;

  const held = new Set(inPoleOrder(account.roles));
  return {
    casquettes: CASQUETTES.filter((c) => held.has(c.role)).map(({ role, label, description }) => ({
      role,
      label,
      description,
    })),
    home: ESPACE_LABELS[ESPACE_OF[account.homeRole]],
    privileges: PRIVILEGES.map((privilege) => ({
      privilege,
      label: PRIVILEGE_LABELS[privilege],
      held: account.privileges.has(privilege),
    })),
  };
}
