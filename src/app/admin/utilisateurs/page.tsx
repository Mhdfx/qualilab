import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/PageHeader";
import { UsersManager } from "@/components/admin/UsersManager";
import { USER_ROW_SELECT, userRowOf } from "@/lib/habilitations-admin";

export const metadata = { title: "Utilisateurs" };

export default async function UtilisateursPage() {
  const session = await requireRole("ADMIN");

  // What the list prints of each account (habilitations-admin.ts): the
  // denomination, « mot de passe à changer », the portal's client, and —
  // lot 9 — the casquettes, the privileges and the accueil.
  const users = await prisma.user.findMany({
    select: USER_ROW_SELECT,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });

  return (
    <div>
      <PageHeader
        badge="Gestion"
        title="Utilisateurs"
        subtitle="Un compte par personne : créez-le, cochez ses casquettes et ses privilèges, désactivez un départ, réinitialisez un mot de passe."
      />
      <UsersManager users={users.map(userRowOf)} selfId={session.id} />
    </div>
  );
}
