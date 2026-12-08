import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { CASQUETTES_SELECT } from "@/lib/casquettes";
import { holdsRole, holdsRoleCandidatesWhere } from "@/lib/habilitations-server";
import { prisma } from "@/lib/prisma";

/**
 * The préleveurs a visit may be attributed to — « Prélèvement effectué par »
 * on the protocol. A shared tablet or a colleague's visit keyed in later
 * both need the real name on the sheet, not the logged-in account's.
 */
export async function GET() {
  const session = await requireApiRole("PRELEVEUR", "RECEPTIONNISTE", "ADMIN");
  if (session instanceof NextResponse) return session;

  const candidates = await prisma.user.findMany({
    // Lot 9: every active account holding the PRELEVEUR casquette (its rows
    // in force, else its role's legacy casquettes — `holdsRole`).
    where: { AND: [holdsRoleCandidatesWhere("PRELEVEUR"), { banned: { not: true } }] },
    select: { id: true, name: true, ...CASQUETTES_SELECT },
    orderBy: { name: "asc" },
  });
  const users = candidates
    .filter((account) => holdsRole(account, "PRELEVEUR"))
    .map(({ id, name }) => ({ id, name }));

  // The logged-in account is always a valid choice, even outside the role.
  const me = users.some((u) => u.id === session.id)
    ? users
    : [{ id: session.id, name: session.name }, ...users];

  return NextResponse.json(me);
}
