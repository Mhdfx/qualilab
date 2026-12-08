import type { Espace } from "@/lib/capacity";
import type { Role } from "@/lib/roles";

/**
 * Lot 9 — what the shell (RoleShell → DashboardShell → Sidebar) receives
 * of the signed-in account (ROLES-MULTI-CASQUETTES.md §6). Serializable:
 * it crosses from the server layouts to the client shell.
 *
 * CORE stub: `espaceFilter` is always null here. Slice S2 owns this file
 * afterwards: it reads the « Tous mes espaces ▾ » cookie (`qlb_espace`)
 * and builds the merged menu from `roles`. Display only — never a guard.
 */
export type ShellUser = {
  name: string;
  /** The principal casquette (`User.role`). */
  role: Role;
  /** Every casquette the account holds. */
  roles: readonly Role[];
  /** « Accueil principal après connexion ». */
  homeRole: Role;
  /** The space the menu is filtered to, null = « Tous mes espaces ». */
  espaceFilter: Espace | null;
};

/** The shell's view of a session (async: S2 reads the filter cookie here). */
export async function shellUserOf(session: {
  name: string;
  role: Role;
  roles: readonly Role[];
  homeRole: Role;
}): Promise<ShellUser> {
  return {
    name: session.name,
    role: session.role,
    roles: [...session.roles],
    homeRole: session.homeRole,
    espaceFilter: null,
  };
}
