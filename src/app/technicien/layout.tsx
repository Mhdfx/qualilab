import { requireRole } from "@/lib/auth";
import { RoleShell } from "@/components/layout/RoleShell";
import { shellUserOf } from "@/lib/shell-user";

export default async function TechnicienLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("TECHNICIEN", "ADMIN");

  return (
    <RoleShell user={await shellUserOf(session)}>
      {children}
    </RoleShell>
  );
}
