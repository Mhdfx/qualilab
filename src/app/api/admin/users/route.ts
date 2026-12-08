import { NextResponse } from "next/server";
import { isAPIError } from "better-auth/api";
import { requireApiRole } from "@/lib/auth";
import { auth } from "@/lib/auth-server";
import { internalEmailFor } from "@/lib/auth-server";
import { logAudit, logAuditInTx } from "@/lib/audit";
import type { PasswordChangeCause } from "@/lib/password-change";
import { prisma } from "@/lib/prisma";
import { USER_NAME_MAX_LENGTH, passwordRuleError, readClientId, userClientRefusal } from "@/lib/portal-access";
import { PORTAL_ROLE, isRole } from "@/lib/roles";
import { combinationRefusal, principalRoleFor } from "@/lib/casquettes";
import {
  HOMONYM_WARNING,
  USER_ROW_SELECT,
  legacyRoleRequest,
  readHabilitationsRequest,
  userRowOf,
} from "@/lib/habilitations-admin";
import {
  HABILITATIONS_TX,
  HOME_NOT_HELD_MESSAGE,
  UNKNOWN_CASQUETTE_MESSAGE,
  writeHabilitations,
} from "@/lib/habilitations-server";

/**
 * The laboratory's user accounts.
 *
 * Accounts are provisioned here by the admin — public sign-up is disabled.
 * Creation goes through Better Auth so the credentials are hashed exactly as
 * the runtime expects. A « Client (portail) » account carries its client
 * (PORTAIL.md §1): required for that role, refused for every other one.
 *
 * Lot 9 (ROLES-MULTI-CASQUETTES.md §5): an account is created with its
 * casquettes, privileges and accueil (`{ roles, privileges, homeRole }`) —
 * or with the legacy `{ role }`, which means that role's casquettes and
 * standard privileges (the `.ui-tests` scripts keep working). Better Auth
 * creates it DISABLED with its principal casquette, then one transaction
 * writes the rest (`writeHabilitations`), lifts that ban and journals
 * USER_CREATED; should it fail, the account simply stays disabled and the
 * answer is a 500 — never a half-made account that could sign in, not even
 * for the instant between the two steps. A
 * homonym (another active account with the same name) is not refused — one
 * person may share a name with another — but the answer warns: « un
 * compte par personne » keeps the two-signature rule meaningful.
 *
 * « Mot de passe à changer » (Q81, RETOUR-LABO-19-10.md H1): every account
 * created here — laboratory or portal — chooses its own password at its
 * first sign-in (`User.mustChangePassword`, written with the account;
 * journal USER_PASSWORD_CHANGE_REQUIRED). The list carries the flag for the
 * « Mot de passe à changer » badge.
 */
/** The ban reason of an account between its creation and its casquettes (lifted in the same request). */
const CREATION_PENDING_REASON = "Création en cours : casquettes non encore enregistrées.";

export async function GET() {
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  const users = await prisma.user.findMany({
    select: USER_ROW_SELECT,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });

  return NextResponse.json(users.map(userRowOf));
}

export async function POST(request: Request) {
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const fields = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const { name, username, password, clientId } = fields;

  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanUsername =
    typeof username === "string" ? username.trim().toLowerCase() : "";

  if (!cleanName) {
    return NextResponse.json({ error: "Le nom est obligatoire." }, { status: 400 });
  }
  // The column is VARCHAR(191): refused here with a message, not by the
  // database as « Création refusée par le service d'authentification » (lot 9).
  if (cleanName.length > USER_NAME_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Le nom est trop long (${USER_NAME_MAX_LENGTH} caractères max).` },
      { status: 400 }
    );
  }
  if (!/^[a-z0-9._-]{3,30}$/.test(cleanUsername)) {
    return NextResponse.json(
      {
        error:
          "L'identifiant doit faire 3 à 30 caractères (lettres, chiffres, . _ -).",
      },
      { status: 400 }
    );
  }
  // Lot 9: 8 characters without the spaces around them — « ········ » was accepted.
  const passwordRefusal = passwordRuleError(password);
  if (passwordRefusal || typeof password !== "string") {
    return NextResponse.json({ error: passwordRefusal ?? "Mot de passe invalide." }, { status: 400 });
  }
  // The casquettes: the new body, else the legacy `{ role }`.
  const asked = Object.prototype.hasOwnProperty.call(fields, "roles")
    ? readHabilitationsRequest(fields)
    : legacyRoleRequest(fields.role);
  if (!asked.ok) return NextResponse.json({ error: asked.error }, { status: 400 });
  const wanted = asked.value;
  if (wanted.roles.some((role) => !isRole(role))) {
    return NextResponse.json({ error: UNKNOWN_CASQUETTE_MESSAGE }, { status: 400 });
  }
  const roles = wanted.roles.filter(isRole);
  const combination = combinationRefusal(roles);
  if (combination) return NextResponse.json({ error: combination }, { status: 400 });
  if (wanted.homeRole !== null && !roles.includes(wanted.homeRole as never)) {
    return NextResponse.json({ error: HOME_NOT_HELD_MESSAGE }, { status: 400 });
  }
  const homeRole = isRole(wanted.homeRole) ? wanted.homeRole : null;
  const role = principalRoleFor(roles, homeRole);
  const portal = roles.length === 1 && roles[0] === PORTAL_ROLE;

  const cleanClientId = readClientId(clientId);
  const client = cleanClientId
    ? await prisma.client.findUnique({
        where: { id: cleanClientId },
        select: { id: true, name: true, archived: true, mergedIntoId: true },
      })
    : null;
  const clientRefusal = userClientRefusal(roles, cleanClientId, client);
  if (clientRefusal) {
    return NextResponse.json({ error: clientRefusal }, { status: 400 });
  }

  const taken = await prisma.user.findFirst({
    where: { username: cleanUsername },
    select: { id: true },
  });
  if (taken) {
    return NextResponse.json(
      { error: "Cet identifiant est déjà utilisé." },
      { status: 409 }
    );
  }

  // « Un compte par personne » (lab PDF of 06/12): a homonym is warned, not refused.
  const homonym = await prisma.user.findFirst({
    where: { name: cleanName, OR: [{ banned: false }, { banned: null }] },
    select: { id: true },
  });

  // Through Better Auth, so the password hash matches what sign-in expects.
  let created: Awaited<ReturnType<typeof auth.api.createUser>>;
  try {
    created = await auth.api.createUser({
      body: {
        name: cleanName,
        email: internalEmailFor(cleanUsername),
        password,
        // The principal casquette (`User.role`); the others are written
        // just after by writeHabilitations — never an array here.
        role: role as never,
        // The client is written with the account, in the same insert
        // (`clientId` is a Better Auth additional field, auth-server.ts).
        // So is the password to change (Q81), a Better Auth additional field
        // too: the account never exists without it.
        data: {
          username: cleanUsername,
          displayUsername: cleanUsername,
          mustChangePassword: true,
          // Disabled until its casquettes are written (the transaction below
          // lifts it): between the two steps the account reads its principal
          // role's legacy casquettes, which may be more than was asked.
          banned: true,
          banReason: CREATION_PENDING_REASON,
          ...(portal && client ? { clientId: client.id } : {}),
        },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error("[admin/users] création refusée", { username: cleanUsername, message });
    // The same identifier created at the same instant (double click): the
    // unique index refuses the second — the answer of the check above.
    if ((error as { code?: unknown }).code === "P2002" || /unique constraint/i.test(message)) {
      return NextResponse.json({ error: "Cet identifiant est déjà utilisé." }, { status: 409 });
    }
    // A refusal of the auth layer (identifier or password it will not
    // accept) is the administrator's to fix, not a server failure. Only its
    // own message is shown: a database error carries SQL and server paths.
    const shown = isAPIError(error) ? message : "";
    return NextResponse.json(
      { error: shown ? `Création refusée : ${shown}` : "Création refusée par le service d'authentification." },
      { status: 400 }
    );
  }

  // The casquettes, privileges and accueil (and the portal's client, should
  // the auth layer ever drop the additional field), the ban lifted and the
  // journal entry, in one transaction. A failure leaves the account Better
  // Auth created disabled — never able to sign in with the wrong accesses.
  let written: Awaited<ReturnType<typeof writeHabilitations>> | null = null;
  try {
    written = await prisma.$transaction(async (tx) => {
      const result = await writeHabilitations(tx, {
        userId: created.user.id,
        roles,
        privileges: wanted.privileges,
        homeRole,
        clientId: portal && client ? client.id : null,
        actorId: session.id,
      });
      if ("refusal" in result) return result;
      const after = result.after;
      // The ban of the creation lifted. The password to change (Q81) is
      // written with the account by Better Auth; written here too should the
      // auth layer ever drop that additional field.
      const flagWritten = (created.user as { mustChangePassword?: unknown }).mustChangePassword === true;
      await tx.user.update({
        where: { id: created.user.id },
        data: { banned: false, banReason: null, banExpires: null, ...(flagWritten ? {} : { mustChangePassword: true }) },
      });
      await logAuditInTx(tx, {
        actorId: session.id,
        action: "USER_CREATED",
        entity: "User",
        entityId: created.user.id,
        actorRoles: session.roles,
        metadata: {
          username: cleanUsername,
          role: after.role,
          roles: after.roles,
          privileges: after.privileges,
          homeRole: after.homeRole,
          source: wanted.source,
          ...(client ? { clientId: client.id, clientName: client.name } : {}),
        },
      });
      return result;
    }, HABILITATIONS_TX);
  } catch (error) {
    console.error("[admin/users] casquettes non enregistrées", {
      username: cleanUsername,
      message: error instanceof Error ? error.message : "",
    });
  }
  if (!written || "refusal" in written) {
    await prisma.user
      .update({
        where: { id: created.user.id },
        data: { banned: true, banReason: "Création incomplète : casquettes non enregistrées." },
      })
      .catch(() => undefined);
    await logAudit({
      actorId: session.id,
      actorRoles: session.roles,
      action: "USER_DISABLED",
      entity: "User",
      entityId: created.user.id,
      metadata: { username: cleanUsername, reason: "CREATION_INCOMPLETE" },
    });
    return NextResponse.json(
      {
        error: written && "refusal" in written
          ? `Le compte n'a pas pu être créé complètement (${written.refusal}) : il a été désactivé.`
          : "Le compte n'a pas pu être créé complètement : il a été désactivé. Réessayez.",
      },
      { status: 500 }
    );
  }
  const after = written.after;

  await logAudit({
    actorId: session.id,
    actorRoles: session.roles,
    action: "USER_PASSWORD_CHANGE_REQUIRED",
    entity: "User",
    entityId: created.user.id,
    metadata: { username: cleanUsername, reason: "CREATED" satisfies PasswordChangeCause },
  });

  return NextResponse.json(
    {
      id: created.user.id,
      username: cleanUsername,
      role: after.role,
      roles: after.roles,
      privileges: after.privileges,
      homeRole: after.homeRole,
      clientId: client?.id ?? null,
      mustChangePassword: true,
      ...(homonym ? { warning: HOMONYM_WARNING } : {}),
    },
    { status: 201 }
  );
}
