"use client";

import type { ShellUser } from "@/lib/shell-user";
import { DashboardShell } from "./DashboardShell";
import { navFor, roleLabelFor } from "./nav-for-role";

type RoleShellProps = {
  /** Lot 9: the signed-in account (`shellUserOf`, shell-user.ts). */
  user: ShellUser;
  children: React.ReactNode;
  /** Lot 5B, HA4: the portal shows « Historique (ancien logiciel) » (see `navFor`). */
  portalHistory?: boolean;
};

/**
 * The one shell every space layout renders. The sidebar is chosen from the
 * signed-in ACCOUNT, not from the URL segment, so moving between spaces
 * never swaps the menu under the user. (Lot 9 CORE: the menu is still the
 * principal casquette's — the merged menu is slice S2.)
 */
export function RoleShell({ user, children, portalHistory = false }: RoleShellProps) {
  return (
    <DashboardShell
      userName={user.name}
      roles={user.roles}
      roleLabel={roleLabelFor(user.role)}
      navSections={navFor(user.role, { portalHistory })}
    >
      {children}
    </DashboardShell>
  );
}
