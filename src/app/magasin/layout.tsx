import { requireRole } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

export default async function MagasinLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("MAGASINIER", "ACHATS", "ADMIN");

  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
