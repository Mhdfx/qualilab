"use client";

import type { ShellUser } from "@/lib/shell-user";
import { DashboardShell } from "./DashboardShell";
import { accountCaption, accountMenu } from "./nav-for-role";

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
 * never swaps the menu under the user. Lot 9: from ALL its casquettes —
 * today's menu for a migrated account, the merged menu with « Tous mes
 * espaces ▾ » for an account holding several (ROLES-MULTI-CASQUETTES.md §6).
 */
export function RoleShell({ user, children, portalHistory = false }: RoleShellProps) {
  const { groups, espaces } = accountMenu(user.roles, { portalHistory, clientRecords: user.clientRecords });
  return (
    <DashboardShell
      userName={user.name}
      roles={user.roles}
      roleLabel={accountCaption(user.roles)}
      menu={groups}
      espaces={espaces}
      initialEspace={user.espaceFilter}
    >
      {children}
    </DashboardShell>
  );
}
