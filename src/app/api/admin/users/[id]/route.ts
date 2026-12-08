import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { auth } from "@/lib/auth-server";
import { logAudit, logAuditInTx } from "@/lib/audit";
import type { PasswordChangeCause } from "@/lib/password-change";
import { prisma } from "@/lib/prisma";
import {
  PASSWORD_MAX_LENGTH,
  accountChangeClosesSessions,
  readClientId,
  userClientRefusal,
} from "@/lib/portal-access";
import type { Prisma } from "@/generated/prisma/client";
import { LEGACY_CASQUETTES, PORTAL_ROLE, isRole, type Role } from "@/lib/roles";
import { casquettesRead, principalRoleFor } from "@/lib/casquettes";
import { USER_ROW_SELECT, habilitationsAudit, userRowOf } from "@/lib/habilitations-admin";
import {
  CONCURRENT_CHANGE_MESSAGE,
  HABILITATIONS_TX,
  LAST_ADMIN_MESSAGE,
  adminRemainsAfter,
  isConcurrentChange,
  lockHabilitations,
  writeHabilitations,
  type Habilitations,
} from "@/lib/habilitations-server";
import { PRIVILEGES, effectivePrivileges, type Privilege } from "@/lib/privileges";
import { benchQueueWhereFor } from "@/lib/bench-access";
import { benchHoldWarning, leavesBench } from "@/lib/technician-load";
import { onlyDocumentNameChange, readDocumentName } from "@/lib/document-name";
import { REVOCATION_MARKER_PREFIX, revocationCauseOf, revocationMarkerValue } from "@/lib/session-revocation";
import { revocationMarkers } from "@/lib/session-revocation-server";

/**
 * Managing one account: change its role — lot 9: the legacy `{ role }`
 * means that role's casquettes and standard privileges, written by
 * `writeHabilitations` and journalled before → after like the « Modifier
 * les habilitations » screen (PUT …/habilitations), which is where several
 * casquettes are given — (and, for a « Client (portail) »
 * account, its client — PORTAIL.md §1), disable or re-enable it, reset its
 * password, set its « Dénomination sur les documents » (`documentName`, lot
 * 1b — RETOUR-LABO-16-10.md D5: trimmed, 191 characters at most, empty =
 * back to the default « Technicien de QUALILAB 'I.NOM' »). The denomination
 * is the one field the administrator may change on their own account.
 * Disabling revokes the sessions too — a banned user must be out
 * now, not at their next login; so does any change of what a portal account
 * can see (role in or out of CLIENT, another client). Each session closed
 * leaves a marker, so the person's next page says why — the reset, the
 * disabling, the changed access — not « inactivité » (session-revocation.ts);
 * a re-enabling removes its account's « désactivé » markers.
 *
 * Everything is checked before anything is written, so a refused field never
 * leaves the account half-changed. The laboratory always keeps an active
 * administrator (ISO d): disabling the last one is refused — checked inside
 * the transaction that writes the ban, after `lockHabilitations`, so two
 * administrators disabling each other at the same moment cannot both pass.
 *
 * Prise en charge libre (PROGRAMME.md §10): an account leaving the bench —
 * disabled, or no longer a technician — while it still holds samples there
 * is never refused (a departure must take effect at once). The answer
 * carries a `warning` instead: those samples stay taken, and a colleague
 * cannot take them, until the admin gives them back to « À prendre »
 * (« Libérer », while nothing is typed) or finishes them.
 *
 * « Mot de passe à changer » (Q81, RETOUR-LABO-19-10.md H1): a reset makes
 * the person choose their own password at the next sign-in
 * (`User.mustChangePassword`, in the reset's transaction; journal
 * USER_PASSWORD_CHANGE_REQUIRED). Nothing else here touches the flag.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  const { id } = await params;

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      role: true,
      banned: true,
      clientId: true,
      documentName: true,
      // Lot 9: what the account holds, for the legacy `{ role }` and the journal.
      habilitationsRole: true,
      homeRole: true,
      privPrices: true,
      privClientRecords: true,
      privReportSend: true,
      privExports: true,
      roleGrants: { select: { role: true } },
    },
  });
  if (!user) {
    return NextResponse.json({ error: "Utilisateur introuvable." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const fields = (body ?? {}) as {
    role?: unknown;
    clientId?: unknown;
    banned?: unknown;
    password?: unknown;
    documentName?: unknown;
  };
  const has = (key: string) => Object.prototype.hasOwnProperty.call(fields, key);

  // The admin cannot disable or demote themselves — the laboratory would be
  // left without an administrator. Their own denomination on the documents
  // changes nothing of the kind: it is the one field allowed here.
  if (user.id === session.id && !onlyDocumentNameChange(fields)) {
    return NextResponse.json(
      { error: "Vous ne pouvez pas modifier votre propre compte ici." },
      { status: 400 }
    );
  }

  const { role, banned, password } = fields;
  const clientGiven = Object.prototype.hasOwnProperty.call(fields, "clientId");
  const documentNameGiven = Object.prototype.hasOwnProperty.call(fields, "documentName");

  // ---- Checks -------------------------------------------------------------
  // Several casquettes, the privileges and the accueil are given by « Modifier
  // les habilitations » (PUT …/habilitations), not here.
  if (has("roles") || has("privileges") || has("homeRole")) {
    return NextResponse.json(
      { error: "Les casquettes et les privilèges se modifient par « Modifier les habilitations »." },
      { status: 400 }
    );
  }
  if (role !== undefined && !isRole(role)) {
    return NextResponse.json({ error: "Rôle invalide." }, { status: 400 });
  }
  if (typeof password === "string" && password.length < 8) {
    return NextResponse.json(
      { error: "Le mot de passe doit faire au moins 8 caractères." },
      { status: 400 }
    );
  }
  if (typeof password === "string" && password.length > PASSWORD_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Le mot de passe ne peut pas dépasser ${PASSWORD_MAX_LENGTH} caractères.` },
      { status: 400 }
    );
  }
  const documentName = documentNameGiven ? readDocumentName(fields.documentName) : null;
  if (documentName && !documentName.ok) {
    return NextResponse.json({ error: documentName.error }, { status: 400 });
  }

  // Lot 9: the account's casquettes today (rows, else its role's bundle,
  // §1.6) and after: the legacy `{ role }` replaces them with that role's.
  const current = casquettesRead({
    role: user.role,
    habilitationsRole: user.habilitationsRole ?? null,
    roleGrants: user.roleGrants ?? [],
  });
  const currentRoles = current.roles;
  const roleGiven = isRole(role);
  const nextRoles: readonly Role[] = roleGiven ? LEGACY_CASQUETTES[role] : currentRoles;
  const touchesRole = roleGiven || clientGiven;
  const nextRole: string = roleGiven ? principalRoleFor(nextRoles, null) : user.role;
  const requestedClientId = clientGiven ? readClientId(fields.clientId) : undefined;
  // Leaving the portal role clears the client; staying on it keeps the
  // current one unless another is given.
  const nextClientId =
    nextRole === PORTAL_ROLE
      ? requestedClientId !== undefined
        ? requestedClientId
        : user.clientId
      : requestedClientId ?? null;

  let client: { id: string; name: string; archived: boolean; mergedIntoId: string | null } | null = null;
  if (touchesRole) {
    client = nextClientId
      ? await prisma.client.findUnique({
          where: { id: nextClientId },
          select: { id: true, name: true, archived: true, mergedIntoId: true },
        })
      : null;
    const refusal = userClientRefusal(roleGiven ? nextRoles : nextRole, nextClientId, client);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
  }

  const banChanged = typeof banned === "boolean";
  // ISO (d): disabling an administrator must leave another active one —
  // checked in the writing transaction, below.
  const disablesAdmin = banChanged && banned === true && !user.banned && currentRoles.includes("ADMIN");

  // ---- Writes -------------------------------------------------------------
  // One transaction for the whole request: the role/client, the ban and the
  // password — with its « mot de passe à changer » — land together or not
  // at all, and the sessions are closed in the same breath. The hash is
  // computed first (it is slow, and outside the transaction it holds no
  // lock).
  // `{ role: X }` changes something when the account does not hold exactly
  // X's casquettes with X as its principal and its own accueil.
  const roleChanged =
    roleGiven &&
    (role !== user.role ||
      (current.rowsInForce && user.homeRole !== null) ||
      current.stale ||
      nextRoles.length !== currentRoles.length ||
      nextRoles.some((casquette) => !currentRoles.includes(casquette)));
  const clientChanged = touchesRole && nextClientId !== user.clientId;
  const scopeChanged = roleChanged || clientChanged;
  const nextDocumentName = documentName?.ok ? documentName.value : user.documentName;
  const documentNameChanged = nextDocumentName !== user.documentName;
  const passwordHash =
    typeof password === "string" ? await (await auth.$context).password.hash(password) : null;
  // A portal account that sees something else (role in or out of CLIENT,
  // another client), a disabled account, a new password: out now, not at
  // the next login.
  const kick = accountChangeClosesSessions(
    { role: user.role, clientId: user.clientId },
    { role: nextRole, clientId: nextClientId },
    { banned: banChanged ? banned : undefined, passwordReset: passwordHash !== null }
  );
  // Why those sessions end, for the person's next page (session-revocation.ts):
  // « Votre mot de passe a été réinitialisé par l'administrateur… » instead of
  // « Session fermée après inactivité. ». One marker per session, written
  // with the closing; a session opened between this read and the delete is
  // closed all the same, with the idle notice.
  const revocation = revocationCauseOf({
    closesSessions: kick,
    disabled: banChanged && banned === true,
    passwordReset: passwordHash !== null,
  });
  const revocationRows = revocation
    ? revocationMarkers(
        await prisma.session.findMany({ where: { userId: id }, select: { token: true, expiresAt: true } }),
        revocation,
        id,
        new Date()
      )
    : [];
  // A re-enabling: « Votre compte a été désactivé » is no longer true. The
  // markers the disabling left on the sessions it closed go, in the same
  // transaction — the person's next page then says the idle notice, and
  // signing in works again.
  const reEnabled = banChanged && banned === false;

  // Every write but the casquettes, for one database client: the array
  // transaction when the casquettes stay, the interactive one (after
  // writeHabilitations) when they move.
  const otherChanges = banChanged || documentNameChanged || passwordHash !== null;
  const writes = (db: Prisma.TransactionClient): Prisma.PrismaPromise<unknown>[] => [
    ...(otherChanges
      ? [
          db.user.update({
            where: { id },
            data: {
              ...(banChanged ? { banned } : {}),
              ...(documentNameChanged ? { documentName: nextDocumentName } : {}),
              // Q81: the password the administrator typed is never the person's own.
              ...(passwordHash !== null ? { mustChangePassword: true } : {}),
            },
          }),
        ]
      : []),
    // What Better Auth's `internalAdapter.updatePassword` writes: the
    // credential account's hash.
    ...(passwordHash !== null
      ? [db.account.updateMany({ where: { userId: id, providerId: "credential" }, data: { password: passwordHash } })]
      : []),
    ...(reEnabled
      ? [
          db.verification.deleteMany({
            where: { identifier: { startsWith: REVOCATION_MARKER_PREFIX }, value: revocationMarkerValue("DISABLED", id) },
          }),
        ]
      : []),
    ...(revocationRows.length > 0 ? [db.verification.createMany({ data: revocationRows })] : []),
    ...(kick ? [db.session.deleteMany({ where: { userId: id } })] : []),
  ];

  const portalMeta = {
    ...(user.clientId !== nextClientId ? { fromClientId: user.clientId, toClientId: nextClientId } : {}),
    ...(client && nextClientId ? { clientName: client.name } : {}),
  };
  let heldAtBench = 0;
  try {
    if (scopeChanged || disablesAdmin) {
      // The casquettes (or the portal's client) through the one writer of
      // casquettes — its checks included (the last administrator) — then the
      // rest, in the same transaction: all or nothing. The ban of an
      // administrator takes the same lock and checks the administrators left.
      const held = effectivePrivileges(currentRoles, current.rowsInForce ? user : null);
      const keep = Object.fromEntries(PRIVILEGES.map((p) => [p, held.has(p)])) as Record<Privilege, boolean>;
      const outcome = await prisma.$transaction(async (tx) => {
        let result: { before: Habilitations; after: Habilitations } | null = null;
        if (scopeChanged) {
          const written = await writeHabilitations(tx, {
            userId: id,
            roles: nextRoles,
            privileges: roleChanged ? "standard" : keep,
            homeRole: roleChanged || !current.rowsInForce ? null : user.homeRole,
            clientId: nextClientId,
            actorId: session.id,
          });
          if ("refusal" in written) return written;
          result = written;
        } else {
          await lockHabilitations(tx, id);
        }
        if (
          disablesAdmin &&
          !(await adminRemainsAfter(tx, {
            userId: id,
            holdsAdmin: (result?.after.roles ?? currentRoles).includes("ADMIN"),
            active: false,
          }))
        ) {
          return { refusal: LAST_ADMIN_MESSAGE };
        }
        for (const write of writes(tx)) await write;

        // What the account still holds at the bench when it leaves it — the
        // samples it took and the legacy parameter lines it was handed, the
        // same rule as the bench's « Mes analyses » (`benchQueueWhereFor`).
        const leaving = leavesBench(
          { roles: currentRoles, banned: user.banned },
          { roles: result?.after.roles ?? currentRoles, banned: banChanged ? banned : user.banned }
        );
        const holding = leaving ? await tx.sample.count({ where: benchQueueWhereFor({ id, via: ["TECHNICIEN"] }) }) : 0;

        // ISO (e): the casquettes and the privileges before → after, in the
        // change's own transaction.
        if (scopeChanged && result) {
          const audit = habilitationsAudit(user.username, result.before, result.after, "standard");
          const benchMeta = holding > 0 ? { heldAtBench: holding } : {};
          if (audit.roles) {
            await logAuditInTx(tx, {
              actorId: session.id,
              actorRoles: session.roles,
              action: "USER_ROLES_CHANGED",
              entity: "User",
              entityId: id,
              metadata: { ...audit.roles, ...portalMeta, ...benchMeta },
            });
          } else if (clientChanged) {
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
        }
        return { heldAtBench: holding };
      }, HABILITATIONS_TX);
      if ("refusal" in outcome) return NextResponse.json({ error: outcome.refusal }, { status: 400 });
      heldAtBench = outcome.heldAtBench;
    } else if (otherChanges) {
      await prisma.$transaction(writes(prisma));
      if (leavesBench({ roles: currentRoles, banned: user.banned }, { roles: currentRoles, banned: banChanged ? banned : user.banned })) {
        heldAtBench = await prisma.sample.count({ where: benchQueueWhereFor({ id, via: ["TECHNICIEN"] }) });
      }
    }
  } catch (error) {
    if (isConcurrentChange(error)) {
      return NextResponse.json({ error: CONCURRENT_CHANGE_MESSAGE }, { status: 409 });
    }
    throw error;
  }
  const warning = benchHoldWarning(heldAtBench);
  const benchMeta = heldAtBench > 0 ? { heldAtBench } : {};

  if (banChanged) {
    await logAudit({
      actorId: session.id,
      action: banned ? "USER_DISABLED" : "USER_ENABLED",
      entity: "User",
      entityId: id,
      // A departure with samples still taken at the bench: how many.
      metadata: { username: user.username, ...(banned ? benchMeta : {}) },
    });
  }

  if (passwordHash !== null) {
    await logAudit({
      actorId: session.id,
      action: "USER_PASSWORD_RESET",
      entity: "User",
      entityId: id,
      metadata: { username: user.username },
    });
    await logAudit({
      actorId: session.id,
      action: "USER_PASSWORD_CHANGE_REQUIRED",
      entity: "User",
      entityId: id,
      metadata: { username: user.username, reason: "RESET" satisfies PasswordChangeCause },
    });
  }

  if (documentNameChanged) {
    // null = the default « Technicien de QUALILAB 'I.NOM' », computed at print.
    await logAudit({
      actorId: session.id,
      action: "USER_DOCUMENT_NAME_CHANGED",
      entity: "User",
      entityId: id,
      metadata: { username: user.username, from: user.documentName, to: nextDocumentName },
    });
  }

  // The account as the list reads it (`documentName` included).
  const updated = await prisma.user.findUnique({ where: { id }, select: USER_ROW_SELECT });
  const row = updated ? userRowOf(updated) : null;

  // The warning rides along with the account; the change itself is done.
  return NextResponse.json(warning ? { ...row, warning } : row);
}
