import { passwordChangeGuards } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

/**
 * « Mon compte » of the laboratory's staff: every laboratory role, named one
 * by one — never the portal's CLIENT, whose own page is /portail/compte
 * (compte-guard.test.ts). The sidebar stays the signed-in role's own.
 * Open to an account whose password must be changed (Q81): it is where
 * every other page leads it (`passwordChangeGuards`).
 */
export default async function CompteLayout({ children }: { children: React.ReactNode }) {
  const session = await passwordChangeGuards.requireRole(
    "PRELEVEUR",
    "RECEPTIONNISTE",
    "PROGRAMMATEUR",
    "TECHNICIEN",
    "VALIDATEUR",
    "DIRECTION",
    "GESTIONNAIRE",
    "COMPTABLE",
    "MAGASINIER",
    "ADMIN",
    // Lot 9, ROLES-MULTI-CASQUETTES.md §2.2: the two new casquettes.
    "ACHATS",
    "QUALITE"
  );
  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
