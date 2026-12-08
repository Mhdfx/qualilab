import { requireRole } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

export default async function PreleveurLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("PRELEVEUR");

  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
