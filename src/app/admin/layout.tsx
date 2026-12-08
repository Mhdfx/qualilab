import { requireRole } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("ADMIN");

  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
