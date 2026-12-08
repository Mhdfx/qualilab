import "server-only";
import { Prisma } from "@/generated/prisma/client";
import {
  CASQUETTES_SELECT,
  casquettesOf,
  casquettesRead,
  combinationRefusal,
  principalRoleFor,
  type CasquettesSource,
} from "@/lib/casquettes";
import {
  PRIVILEGES,
  effectivePrivileges,
  forcedPrivileges,
  privilegeColumnsOf,
  standardPrivileges,
  type Privilege,
  type PrivilegeColumns,
} from "@/lib/privileges";
import { prisma } from "@/lib/prisma";
import { LEGACY_CASQUETTES, ROLES, isRole, type Role } from "@/lib/roles";

/**
 * Lot 9 — the casquettes and privileges of accounts, server side
 * (ROLES-MULTI-CASQUETTES.md §1.3, §4 d). `writeHabilitations` is the ONLY
 * writer of `UserRole` and of the privilege columns: it checks every
 * invariant of §1.3 in the caller's transaction.
 */

type Tx = Prisma.TransactionClient;

/** What an account holds — the before / after of the journal. */
export type Habilitations = {
  roles: Role[];
  homeRole: Role | null;
  /** The principal casquette (`User.role`). */
  role: Role;
  privileges: Privilege[];
};

export const LAST_ADMIN_MESSAGE = "Le laboratoire doit garder au moins un administrateur actif.";
export const UNKNOWN_CASQUETTE_MESSAGE = "Casquette inconnue.";
export const HOME_NOT_HELD_MESSAGE = "L'accueil principal doit être l'une des casquettes cochées.";
export const PORTAL_CLIENT_REQUIRED_MESSAGE = "Choisissez le client de ce compte Portail.";
export const USER_NOT_FOUND_MESSAGE = "Utilisateur introuvable.";

export const CONCURRENT_CHANGE_MESSAGE =
  "Une autre modification de ce compte (ou d'un administrateur) est en cours. Réessayez dans un instant.";

export { casquettesOf };

/**
 * The options of every transaction that writes casquettes, privileges or a
 * ban (`writeHabilitations`, the ban of PATCH /api/admin/users/[id]): READ
 * COMMITTED, so that every read after `lockHabilitations` sees what the
 * transaction it waited for committed — never an older snapshot.
 */
export const HABILITATIONS_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeout: 15_000,
} as const;

/**
 * Serialises the writes of habilitations (ISO c and d under concurrency): an
 * exclusive lock, in id order, on the account being changed and on every
 * account that may hold ADMIN. Two saves of the same account (D2: one adds
 * Technicien, the other Réceptionniste) run one after the other, the second
 * reading the first's rows; two administrators removing each other's
 * Administrateur (or disabling each other) cannot both pass the « au moins
 * un administrateur actif » check. Held until the transaction ends.
 */
export async function lockHabilitations(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT \`id\` FROM \`User\`
    WHERE \`id\` = ${userId}
       OR \`role\` = 'ADMIN'
       OR \`id\` IN (SELECT \`userId\` FROM \`UserRole\` WHERE \`role\` = 'ADMIN')
    ORDER BY \`id\` FOR UPDATE`;
}

/**
 * Whether a transaction of habilitations failed because another one held the
 * same accounts (a deadlock or a lock wait the database gave up on): the
 * answer is then a 409 with `CONCURRENT_CHANGE_MESSAGE`, never a raw 500.
 */
export function isConcurrentChange(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "P2034" || code === "P2028") return true;
  const message = error instanceof Error ? error.message : "";
  return /deadlock|lock wait timeout|write conflict/i.test(message);
}

/** The casquettes an account holds (one indexed query). */
export async function loadRoles(userId: string, db: Tx = prisma): Promise<Role[]> {
  const user = await db.user.findUnique({ where: { id: userId }, select: CASQUETTES_SELECT });
  return user ? casquettesOf(user) : [];
}

/**
 * « The accounts that MAY hold `role` » as a `User` filter — a superset: a
 * `UserRole` row, or a principal role whose legacy bundle includes it.
 * Whether the rows are in force (the stamp, §1.6) is not expressible here:
 * read the candidates with `CASQUETTES_SELECT` and keep `holdsRole`.
 */
export function holdsRoleCandidatesWhere(role: Role): Prisma.UserWhereInput {
  const legacy = ROLES.filter((principal) => LEGACY_CASQUETTES[principal].includes(role));
  return { OR: [{ roleGrants: { some: { role } } }, { role: { in: legacy } }] };
}

/** Whether the account holds `role` (`readCasquettes`: its rows in force, else its role's bundle). */
export function holdsRole(account: CasquettesSource, role: Role): boolean {
  return casquettesOf(account).includes(role);
}

/** Active (not banned) accounts holding ADMIN, optionally leaving one account out. */
export async function activeAdminCount(db: Tx = prisma, exceptUserId?: string): Promise<number> {
  const candidates = await db.user.findMany({
    where: {
      AND: [
        holdsRoleCandidatesWhere("ADMIN"),
        { OR: [{ banned: false }, { banned: null }] },
        ...(exceptUserId ? [{ id: { not: exceptUserId } }] : []),
      ],
    },
    select: CASQUETTES_SELECT,
  });
  return candidates.filter((account) => holdsRole(account, "ADMIN")).length;
}

/**
 * ISO (d) — whether the laboratory keeps an active administrator once
 * `userId` holds ADMIN (`holdsAdmin`) and is active (`active`) or not. The
 * same check for a change of casquettes and for a ban (S1). Call it after
 * `lockHabilitations`, in a `HABILITATIONS_TX` transaction.
 */
export async function adminRemainsAfter(
  db: Tx,
  change: { userId: string; holdsAdmin: boolean; active: boolean }
): Promise<boolean> {
  if (change.holdsAdmin && change.active) return true;
  return (await activeAdminCount(db, change.userId)) > 0;
}

/** Privileges as the admin screen sends them: a value per privilege, or the standard. */
export type PrivilegeChoice = Partial<Record<Privilege, boolean>> | "standard";

/** The privileges stored for a choice: the chosen values over the standard, plus the forced ones. */
export function chosenPrivileges(roles: readonly Role[], choice: PrivilegeChoice): Set<Privilege> {
  if (roles.includes("CLIENT")) return new Set();
  const standard = standardPrivileges(roles);
  const out = forcedPrivileges(roles);
  for (const privilege of PRIVILEGES) {
    const chosen = choice === "standard" ? undefined : choice[privilege];
    if (typeof chosen === "boolean" ? chosen : standard.has(privilege)) out.add(privilege);
  }
  return out;
}

const USER_HABILITATIONS_SELECT = {
  role: true,
  habilitationsRole: true,
  homeRole: true,
  banned: true,
  clientId: true,
  privPrices: true,
  privClientRecords: true,
  privReportSend: true,
  privExports: true,
  roleGrants: { select: { role: true } },
} as const;

/**
 * What an account holds today. Stale rows (§1.6) read as the role's legacy
 * casquettes, standard privileges and no accueil of its own — what the
 * account actually works with, so the journal's « before » is true.
 */
function habilitationsOf(user: CasquettesSource & { homeRole: string | null } & PrivilegeColumns): Habilitations {
  const { roles, rowsInForce } = casquettesRead(user);
  return {
    roles,
    homeRole: rowsInForce && isRole(user.homeRole) ? user.homeRole : null,
    role: isRole(user.role) ? user.role : (roles[0] ?? "PRELEVEUR"),
    privileges: [...effectivePrivileges(roles, rowsInForce ? user : null)],
  };
}

/** The habilitations of an account, as the journal records them. */
export async function loadHabilitations(userId: string, db: Tx = prisma): Promise<Habilitations | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: USER_HABILITATIONS_SELECT });
  return user ? habilitationsOf(user) : null;
}

export type HabilitationsInput = {
  userId: string;
  /** Unknown values are refused, duplicates dropped. */
  roles: readonly string[];
  privileges: PrivilegeChoice;
  homeRole: string | null;
  /** The portal account's client: undefined keeps the current one; cleared for a lab account. */
  clientId?: string | null;
  /** The administrator granting (`UserRole.grantedById`), null for a script. */
  actorId: string | null;
};

/**
 * Writes an account's casquettes, privileges and accueil in the caller's
 * transaction, after checking every invariant of §1.3: known casquettes,
 * at least one, the portal exclusive and tied to a client, the D2 pairs,
 * `homeRole` among the casquettes, `User.role` = `principalRoleFor`, and an
 * active administrator left in the laboratory (§4 d). Returns the before /
 * after for the journal, or the French refusal (400) — nothing written then.
 *
 * Run it in a `HABILITATIONS_TX` transaction: it first takes
 * `lockHabilitations`, so concurrent saves are serialised (a lost race is
 * a database error the routes answer with `isConcurrentChange` → 409). It
 * stamps the rows with the principal (`habilitationsRole`, §1.6).
 */
export async function writeHabilitations(
  tx: Tx,
  input: HabilitationsInput
): Promise<{ before: Habilitations; after: Habilitations } | { refusal: string }> {
  if (input.roles.some((role) => !isRole(role))) return { refusal: UNKNOWN_CASQUETTE_MESSAGE };
  const roles = [...new Set(input.roles.filter(isRole))];
  const refusal = combinationRefusal(roles);
  if (refusal) return { refusal };
  if (input.homeRole !== null && (!isRole(input.homeRole) || !roles.includes(input.homeRole))) {
    return { refusal: HOME_NOT_HELD_MESSAGE };
  }
  const homeRole = input.homeRole as Role | null;

  await lockHabilitations(tx, input.userId);
  const current = await tx.user.findUnique({ where: { id: input.userId }, select: USER_HABILITATIONS_SELECT });
  if (!current) return { refusal: USER_NOT_FOUND_MESSAGE };

  const portal = roles.length === 1 && roles[0] === "CLIENT";
  const clientId = portal ? (input.clientId === undefined ? current.clientId : input.clientId) : null;
  if (portal && !clientId) return { refusal: PORTAL_CLIENT_REQUIRED_MESSAGE };

  const active = current.banned !== true;
  if (!(await adminRemainsAfter(tx, { userId: input.userId, holdsAdmin: roles.includes("ADMIN"), active }))) {
    return { refusal: LAST_ADMIN_MESSAGE };
  }

  const before = habilitationsOf(current);
  const privileges = chosenPrivileges(roles, input.privileges);
  const principal = principalRoleFor(roles, homeRole);

  const held = new Set(current.roleGrants.map((row) => row.role));
  const removed = current.roleGrants.map((row) => row.role).filter((role) => !roles.includes(role as Role));
  const added = roles.filter((role) => !held.has(role));
  if (removed.length > 0) {
    await tx.userRole.deleteMany({ where: { userId: input.userId, role: { in: removed } } });
  }
  if (added.length > 0) {
    await tx.userRole.createMany({
      data: added.map((role) => ({ userId: input.userId, role, grantedById: input.actorId })),
      skipDuplicates: true,
    });
  }
  await tx.user.update({
    where: { id: input.userId },
    data: { role: principal, habilitationsRole: principal, homeRole, clientId, ...privilegeColumnsOf(privileges) },
  });

  return {
    before,
    after: { roles, homeRole, role: principal, privileges: PRIVILEGES.filter((p) => privileges.has(p)) },
  };
}
