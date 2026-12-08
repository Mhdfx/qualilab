import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { casquettesFromRows, combinationRefusal, principalRoleFor } from "@/lib/casquettes";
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

export { casquettesFromRows };

/** The casquettes an account holds (one indexed query). */
export async function loadRoles(userId: string, db: Tx = prisma): Promise<Role[]> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, roleGrants: { select: { role: true } } },
  });
  return user ? casquettesFromRows(user.role, user.roleGrants) : [];
}

/**
 * « The accounts holding `role` » as a `User` filter: a `UserRole` row, or —
 * for an account with no row at all (§1.6) — a principal role whose legacy
 * bundle includes it.
 */
export function holdsRoleWhere(role: Role): Prisma.UserWhereInput {
  const legacy = ROLES.filter((principal) => LEGACY_CASQUETTES[principal].includes(role));
  return {
    OR: [{ roleGrants: { some: { role } } }, { role: { in: legacy }, roleGrants: { none: {} } }],
  };
}

/** Active (not banned) accounts holding ADMIN, optionally leaving one account out. */
export async function activeAdminCount(db: Tx = prisma, exceptUserId?: string): Promise<number> {
  return db.user.count({
    where: {
      AND: [
        holdsRoleWhere("ADMIN"),
        { OR: [{ banned: false }, { banned: null }] },
        ...(exceptUserId ? [{ id: { not: exceptUserId } }] : []),
      ],
    },
  });
}

/**
 * ISO (d) — whether the laboratory keeps an active administrator once
 * `userId` holds ADMIN (`holdsAdmin`) and is active (`active`) or not. The
 * same check for a change of casquettes and for a ban (S1).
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
  homeRole: true,
  banned: true,
  clientId: true,
  privPrices: true,
  privClientRecords: true,
  privReportSend: true,
  privExports: true,
  roleGrants: { select: { role: true } },
} as const;

function habilitationsOf(user: {
  role: string;
  homeRole: string | null;
  roleGrants: { role: string }[];
} & PrivilegeColumns): Habilitations {
  const roles = casquettesFromRows(user.role, user.roleGrants);
  return {
    roles,
    homeRole: isRole(user.homeRole) ? user.homeRole : null,
    role: isRole(user.role) ? user.role : (roles[0] ?? "PRELEVEUR"),
    privileges: [...effectivePrivileges(roles, user)],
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
    data: { role: principal, homeRole, clientId, ...privilegeColumnsOf(privileges) },
  });

  return {
    before,
    after: { roles, homeRole, role: principal, privileges: PRIVILEGES.filter((p) => privileges.has(p)) },
  };
}
