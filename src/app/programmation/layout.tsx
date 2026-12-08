import { requireRole } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

/** The responsable des paramètres' space (PROGRAMME.md §2); the admin stands in. */
export default async function ProgrammationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("PROGRAMMATEUR", "ADMIN");

  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
