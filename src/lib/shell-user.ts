import { cookies } from "next/headers";
import type { Espace } from "@/lib/capacity";
import type { Role } from "@/lib/roles";
import type { Privilege } from "@/lib/privileges";
import { holdsClientRecords } from "@/lib/privilege-gates";
import { accountMenu } from "@/components/layout/nav-for-role";
import { ESPACE_COOKIE, espaceFilterFrom } from "@/components/layout/merged-nav";

/**
 * Lot 9 — what the shell (RoleShell → DashboardShell → Sidebar) receives
 * of the signed-in account (ROLES-MULTI-CASQUETTES.md §6). Serializable:
 * it crosses from the server layouts to the client shell.
 */
export type ShellUser = {
  name: string;
  /** The principal casquette (`User.role`). */
  role: Role;
  /** Every casquette the account holds: the menu is built from all of them. */
  roles: readonly Role[];
  /** « Accueil principal après connexion ». */
  homeRole: Role;
  /**
   * The space the menu is filtered to (« Tous mes espaces ▾ »), null =
   * every space. Display only — never a guard.
   */
  espaceFilter: Espace | null;
  /**
   * Lot 9 (S3): holds FICHE_CLIENT — the menu then lists « Nouveau client ».
   * Display only: the routes and pages check the privilege themselves.
   */
  clientRecords: boolean;
};

type ShellSession = {
  name: string;
  role: Role;
  roles: readonly Role[];
  homeRole: Role;
  /** The session's privileges (auth.ts); absent = the standard of its casquettes. */
  privileges?: ReadonlySet<Privilege>;
};

/** The shell's view of a session, given the filter cookie's value (pure: tested without a request). */
export function shellUserFrom(
  session: ShellSession,
  filterCookie: string | null | undefined
): ShellUser {
  const roles = [...session.roles];
  return {
    name: session.name,
    role: session.role,
    roles,
    homeRole: session.homeRole,
    // Validated against the account's own merged menu: an unknown value, a
    // space it does not hold (someone else on the same computer) or an
    // account with one space reads as « Tous mes espaces ».
    espaceFilter: espaceFilterFrom(filterCookie, accountMenu(roles).espaces),
    clientRecords: holdsClientRecords(session),
  };
}

/**
 * The shell's view of a session. Reads the « Tous mes espaces ▾ » cookie
 * (`qlb_espace`) on the server, so the first render already shows the
 * filtered menu — no flash, no hydration mismatch.
 */
export async function shellUserOf(session: ShellSession): Promise<ShellUser> {
  const jar = await cookies();
  return shellUserFrom(session, jar.get(ESPACE_COOKIE)?.value);
}
