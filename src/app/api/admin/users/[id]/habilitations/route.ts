import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAuditInTx } from "@/lib/audit";
import { benchQueueWhereFor } from "@/lib/bench-access";
import { combinationRefusal } from "@/lib/casquettes";
import {
  SELF_EDIT_MESSAGE,
  USER_ROW_SELECT,
  habilitationsAudit,
  readHabilitationsRequest,
  userRowOf,
} from "@/lib/habilitations-admin";
import {
  CONCURRENT_CHANGE_MESSAGE,
  HABILITATIONS_TX,
  UNKNOWN_CASQUETTE_MESSAGE,
  isConcurrentChange,
  writeHabilitations,
} from "@/lib/habilitations-server";
import { portalScopeChanged, readClientId, userClientRefusal } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { PORTAL_ROLE, isRole } from "@/lib/roles";
import { revocationCauseOf } from "@/lib/session-revocation";
import { revocationMarkers } from "@/lib/session-revocation-server";
import { benchHoldWarning, leavesBench } from "@/lib/technician-load";

/**
 * Lot 9 — « Administration › Utilisateurs › Modifier les habilitations »
 * (ROLES-MULTI-CASQUETTES.md §5): the casquettes, the 4 privileges and the
 * « Accueil principal après connexion » of one account, in one save.
 *
 * Body `{ roles: Role[], privileges: { PRIX: bool, … } | "standard",
 * homeRole: Role | null, clientId? }`. Checked in this order, each a 400
 * with the French message, nothing written on a refusal:
 * - one's own account is never edited here (an administrator cannot remove
 *   their own Administrateur casquette — the self-lock of the PATCH);
 * - the casquettes: at least one, the portal exclusive, the D2 pairs
 *   (`combinationRefusal`, decision of 07/12);
 * - the portal account's client (`userClientRefusal`);
 * - then `writeHabilitations` in one transaction: known casquettes, the
 *   accueil among them, `User.role` = the principal, and an active
 *   administrator left in the laboratory (ISO d).
 *
 * After the save: a portal account that sees something else is signed out
 * now (marker « Vos accès ont été modifiés »); a laboratory account keeps
 * its sessions and reads its new casquettes at its next request. The
 * journal gets the before → after (`USER_ROLES_CHANGED`,
 * `USER_PRIVILEGES_CHANGED`, ISO e), written in the same transaction as the
 * change: both land or neither. Leaving the bench with samples still taken
 * is never refused: the answer carries the warning. Two saves at the same
 * moment run one after the other (`lockHabilitations`); a lost race is a
 * 409 « Réessayez », never a raw 500.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  if (id === session.id) {
    return NextResponse.json({ error: SELF_EDIT_MESSAGE }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const fields = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const asked = readHabilitationsRequest(fields);
  if (!asked.ok) return NextResponse.json({ error: asked.error }, { status: 400 });
  const wanted = asked.value;

  if (wanted.roles.some((role) => !isRole(role))) {
    return NextResponse.json({ error: UNKNOWN_CASQUETTE_MESSAGE }, { status: 400 });
  }
  const refusal = combinationRefusal(wanted.roles.filter(isRole));
  if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });

  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, username: true, role: true, banned: true, clientId: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Utilisateur introuvable." }, { status: 404 });
  }

  // The portal account's client: kept unless another is given; never on a
  // laboratory account.
  const portal = wanted.roles.length === 1 && wanted.roles[0] === PORTAL_ROLE;
  const clientGiven = Object.prototype.hasOwnProperty.call(fields, "clientId");
  const nextClientId = portal ? (clientGiven ? readClientId(fields.clientId) : user.clientId) : null;
  const client = nextClientId
    ? await prisma.client.findUnique({
        where: { id: nextClientId },
        select: { id: true, name: true, archived: true, mergedIntoId: true },
      })
    : null;
  const clientRefusal = userClientRefusal(wanted.roles, nextClientId, client);
  if (clientRefusal) return NextResponse.json({ error: clientRefusal }, { status: 400 });

  const clientMoved = user.clientId !== nextClientId;
  const portalMeta = {
    ...(clientMoved ? { fromClientId: user.clientId, toClientId: nextClientId } : {}),
    ...(client && nextClientId ? { clientName: client.name } : {}),
  };

  let written: Awaited<ReturnType<typeof writeHabilitations>> & { heldAtBench?: number };
  try {
    written = await prisma.$transaction(async (tx) => {
      const result = await writeHabilitations(tx, {
        userId: id,
        roles: wanted.roles,
        privileges: wanted.privileges,
        homeRole: wanted.homeRole,
        clientId: nextClientId,
        actorId: session.id,
      });
      if ("refusal" in result) return result;
      const { before, after } = result;
      // What a portal account sees changed: out now, with the reason.
      const closes = portalScopeChanged(
        { role: user.role, clientId: user.clientId },
        { role: after.role, clientId: nextClientId }
      );
      const cause = revocationCauseOf({ closesSessions: closes, disabled: false, passwordReset: false });
      if (cause) {
        const markers = revocationMarkers(
          await tx.session.findMany({ where: { userId: id }, select: { token: true, expiresAt: true } }),
          cause,
          id,
          new Date()
        );
        if (markers.length > 0) await tx.verification.createMany({ data: markers });
        await tx.session.deleteMany({ where: { userId: id } });
      }

      // Leaving the bench (the Technicien casquette removed) with samples
      // still taken there: warned, never refused (prise en charge libre).
      const heldAtBench = leavesBench(
        { roles: before.roles, banned: user.banned },
        { roles: after.roles, banned: user.banned }
      )
        ? await tx.sample.count({ where: benchQueueWhereFor({ id, via: ["TECHNICIEN"] }) })
        : 0;

      // ISO (e): the before → after, in the change's own transaction.
      const audit = habilitationsAudit(user.username, before, after, wanted.source);
      if (audit.roles) {
        await logAuditInTx(tx, {
          actorId: session.id,
          actorRoles: session.roles,
          action: "USER_ROLES_CHANGED",
          entity: "User",
          entityId: id,
          metadata: { ...audit.roles, ...portalMeta, ...(heldAtBench > 0 ? { heldAtBench } : {}) },
        });
      } else if (clientMoved) {
        await logAuditInTx(tx, {
          actorId: session.id,
          actorRoles: session.roles,
          action: "USER_CLIENT_CHANGED",
          entity: "User",
          entityId: id,
          metadata: { username: user.username, ...portalMeta },
        });
      }
      if (audit.privileges) {
        await logAuditInTx(tx, {
          actorId: session.id,
          actorRoles: session.roles,
          action: "USER_PRIVILEGES_CHANGED",
          entity: "User",
          entityId: id,
          metadata: audit.privileges,
        });
      }
      return { ...result, heldAtBench };
    }, HABILITATIONS_TX);
  } catch (error) {
    if (isConcurrentChange(error)) {
      return NextResponse.json({ error: CONCURRENT_CHANGE_MESSAGE }, { status: 409 });
    }
    throw error;
  }
  if ("refusal" in written) {
    return NextResponse.json({ error: written.refusal }, { status: 400 });
  }
  const warning = benchHoldWarning(written.heldAtBench ?? 0);

  const updated = await prisma.user.findUnique({ where: { id }, select: USER_ROW_SELECT });
  const row = updated ? userRowOf(updated) : null;
  return NextResponse.json(warning ? { ...row, warning } : row);
}
