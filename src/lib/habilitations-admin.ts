/**
 * Lot 9 — the administrator's side of the casquettes (ROLES-MULTI-CASQUETTES.md
 * §4 e, §5): reading the body of the user routes, the journal entries of a
 * change (before → after), how the journal prints them, and the account
 * rows of /admin/utilisateurs. Pure: the routes, the page and the tests
 * share it; the writes themselves are `writeHabilitations`.
 */
import { casquettesRead, inPoleOrder } from "@/lib/casquettes";
import type { Habilitations } from "@/lib/habilitations-server";
import {
  PRIVILEGES,
  PRIVILEGE_LABELS,
  effectivePrivileges,
  isPrivilege,
  type Privilege,
  type PrivilegeColumns,
} from "@/lib/privileges";
import { LEGACY_CASQUETTES, ROLE_HOME, ROLE_LABELS, ROLES, isRole, type Role } from "@/lib/roles";

export const INVALID_ROLE_MESSAGE = "Rôle invalide.";
export const INVALID_HABILITATIONS_MESSAGE = "Casquettes ou privilèges invalides.";
export const SELF_EDIT_MESSAGE = "Vous ne pouvez pas modifier votre propre compte ici.";
/** The creation's warning when another active account bears the same name (« un compte par personne »). */
export const HOMONYM_WARNING =
  "Un autre compte actif porte déjà ce nom : si c'est la même personne, donnez-lui ses casquettes sur son compte existant (un compte par personne).";

/** The casquettes, privileges and accueil asked for (checked again by `writeHabilitations`). */
export type HabilitationsRequest = {
  roles: string[];
  privileges: Partial<Record<Privilege, boolean>> | "standard";
  homeRole: string | null;
  /** « standard » when the privileges were left to the casquettes (« Pré-cocher les droits standards »). */
  source: "standard" | "manuel";
};

/**
 * The new body `{ roles, privileges, homeRole }`: `roles` a list of
 * casquette codes (unknown ones are refused later, with their own message),
 * `privileges` « standard » or a yes/no per privilege, `homeRole` one code
 * or null. Anything else of the wrong shape is a 400.
 */
export function readHabilitationsRequest(
  body: Record<string, unknown>
): { ok: true; value: HabilitationsRequest } | { ok: false; error: string } {
  const { roles, privileges, homeRole } = body;
  if (!Array.isArray(roles) || roles.length > ROLES.length * 2 || roles.some((role) => typeof role !== "string")) {
    return { ok: false, error: INVALID_HABILITATIONS_MESSAGE };
  }
  let chosen: HabilitationsRequest["privileges"];
  if (privileges === undefined || privileges === "standard") {
    chosen = "standard";
  } else if (privileges && typeof privileges === "object" && !Array.isArray(privileges)) {
    const entries = Object.entries(privileges as Record<string, unknown>);
    if (entries.some(([key, value]) => !isPrivilege(key) || typeof value !== "boolean")) {
      return { ok: false, error: INVALID_HABILITATIONS_MESSAGE };
    }
    chosen = Object.fromEntries(entries) as Partial<Record<Privilege, boolean>>;
  } else {
    return { ok: false, error: INVALID_HABILITATIONS_MESSAGE };
  }
  if (homeRole !== undefined && homeRole !== null && typeof homeRole !== "string") {
    return { ok: false, error: INVALID_HABILITATIONS_MESSAGE };
  }
  return {
    ok: true,
    value: {
      roles: [...new Set(roles as string[])],
      privileges: chosen,
      homeRole: typeof homeRole === "string" && homeRole ? homeRole : null,
      source: chosen === "standard" ? "standard" : "manuel",
    },
  };
}

/**
 * The legacy body `{ role }` (the 93 `.ui-tests` scripts, older screens):
 * that role's casquettes (`LEGACY_CASQUETTES`) with their standard
 * privileges — exactly what the role gave before lot 9.
 */
export function legacyRoleRequest(role: unknown): { ok: true; value: HabilitationsRequest } | { ok: false; error: string } {
  if (!isRole(role)) return { ok: false, error: INVALID_ROLE_MESSAGE };
  return { ok: true, value: { roles: [...LEGACY_CASQUETTES[role]], privileges: "standard", homeRole: null, source: "standard" } };
}

function privilegeFlags(privileges: readonly Privilege[]): Record<Privilege, boolean> {
  return Object.fromEntries(PRIVILEGES.map((privilege) => [privilege, privileges.includes(privilege)])) as Record<
    Privilege,
    boolean
  >;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

/** The journal entries of one change of habilitations — none when nothing moved. */
export type HabilitationsAudit = {
  roles: Record<string, unknown> | null;
  privileges: Record<string, unknown> | null;
};

/**
 * ISO (e) — `USER_ROLES_CHANGED` `{ username, before: { roles, homeRole,
 * role }, after, added, removed }` when the casquettes, the accueil or the
 * principal moved; `USER_PRIVILEGES_CHANGED` `{ username, before: { PRIX:
 * bool, … }, after, added, removed, source }` when a privilege moved. For
 * the SEMAC audits: what the person held, then holds, and who changed it.
 */
export function habilitationsAudit(
  username: string | null,
  before: Habilitations,
  after: Habilitations,
  source: HabilitationsRequest["source"]
): HabilitationsAudit {
  const beforeRoles = inPoleOrder(before.roles);
  const afterRoles = inPoleOrder(after.roles);
  const rolesMoved =
    !sameList(beforeRoles, afterRoles) || before.homeRole !== after.homeRole || before.role !== after.role;
  const privilegesMoved = !sameList(before.privileges, after.privileges);
  return {
    roles: rolesMoved
      ? {
          username,
          before: { roles: beforeRoles, homeRole: before.homeRole, role: before.role },
          after: { roles: afterRoles, homeRole: after.homeRole, role: after.role },
          added: afterRoles.filter((role) => !beforeRoles.includes(role)),
          removed: beforeRoles.filter((role) => !afterRoles.includes(role)),
        }
      : null,
    privileges: privilegesMoved
      ? {
          username,
          before: privilegeFlags(before.privileges),
          after: privilegeFlags(after.privileges),
          added: PRIVILEGES.filter((p) => after.privileges.includes(p) && !before.privileges.includes(p)),
          removed: PRIVILEGES.filter((p) => before.privileges.includes(p) && !after.privileges.includes(p)),
          source,
        }
      : null,
  };
}

function rolesText(value: unknown): string {
  const roles = Array.isArray(value) ? inPoleOrder(value.filter(isRole)) : [];
  return roles.length > 0 ? roles.map((role) => ROLE_LABELS[role]).join(", ") : "aucune";
}

function privilegesText(value: unknown): string {
  const list = Array.isArray(value) ? PRIVILEGES.filter((p) => value.includes(p)) : [];
  return list.length > 0 ? list.map((p) => PRIVILEGE_LABELS[p]).join(", ") : "aucun";
}

/**
 * What the journal prints under an entry of the casquettes or privileges:
 * « Avant : … → Après : … » (casquettes, or the 4 privileges), the accueil,
 * the privileges added and removed.
 * Empty for any other entry, or a metadata the journal does not recognise.
 */
export function habilitationJournalLines(action: string, metadata: Record<string, unknown>): string[] {
  if (action === "USER_ROLES_CHANGED") {
    const before = (metadata.before ?? {}) as Record<string, unknown>;
    const after = (metadata.after ?? {}) as Record<string, unknown>;
    const lines = [`Avant : ${rolesText(before.roles)} → Après : ${rolesText(after.roles)}`];
    if (before.homeRole !== after.homeRole && isRole(after.homeRole)) {
      lines.push(`Accueil principal : ${ROLE_HOME[after.homeRole]}`);
    }
    if (typeof metadata.heldAtBench === "number" && metadata.heldAtBench > 0) {
      lines.push(`Échantillons encore pris à la paillasse : ${metadata.heldAtBench}`);
    }
    return lines;
  }
  if (action === "USER_PRIVILEGES_CHANGED") {
    const lines: string[] = [];
    // The whole list before → after (ISO e), then what moved.
    const flagged = (value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? PRIVILEGES.filter((p) => (value as Record<string, unknown>)[p] === true)
        : null;
    const before = flagged(metadata.before);
    const after = flagged(metadata.after);
    if (before && after) lines.push(`Avant : ${privilegesText(before)} → Après : ${privilegesText(after)}`);
    if (Array.isArray(metadata.added) && metadata.added.length > 0) lines.push(`Ajoutés : ${privilegesText(metadata.added)}`);
    if (Array.isArray(metadata.removed) && metadata.removed.length > 0) lines.push(`Retirés : ${privilegesText(metadata.removed)}`);
    if (metadata.source === "standard") lines.push("Droits standards des casquettes");
    return lines;
  }
  if (action === "USER_CREATED" && Array.isArray(metadata.roles)) {
    const lines = [`Casquettes : ${rolesText(metadata.roles)}`];
    if (Array.isArray(metadata.privileges)) lines.push(`Privilèges : ${privilegesText(metadata.privileges)}`);
    return lines;
  }
  return [];
}

/** « Casquettes au moment de l'action » of an entry, or the older entries' notice. */
export function actorRolesCaption(roles: readonly string[] | null): string {
  if (!roles || roles.length === 0) return "casquettes non enregistrées (avant le lot 9)";
  return rolesText(roles);
}

/** What /admin/utilisateurs and the user routes read of an account. */
export const USER_ROW_SELECT = {
  id: true,
  name: true,
  username: true,
  role: true,
  banned: true,
  // « Dénomination sur les documents » (lot 1b): null = the default.
  documentName: true,
  // « Mot de passe à changer » (Q81): created or reset here, not yet
  // replaced by the person's own.
  mustChangePassword: true,
  // The client of a « Client (portail) » account (PORTAIL.md §1), with
  // what closes its portal (archived or merged).
  clientId: true,
  client: { select: { id: true, name: true, archived: true, mergedIntoId: true } },
  createdAt: true,
  // Lot 9: the casquettes (with their stamp, §1.6), the accueil and the 4 privileges.
  habilitationsRole: true,
  homeRole: true,
  privPrices: true,
  privClientRecords: true,
  privReportSend: true,
  privExports: true,
  roleGrants: { select: { role: true } },
} as const;

type SelectedUser = {
  role: string;
  habilitationsRole: string | null;
  homeRole: string | null;
  roleGrants: { role: string }[];
} & PrivilegeColumns;

/**
 * One account of the list: its casquettes (`readCasquettes`: its rows in
 * force, else its role's legacy bundle, §1.6) in pôle order, its effective
 * privileges and its accueil — the raw columns are not handed to the
 * screen. `stale`: rows written for another role than today's (the
 * previous version changed it) — « désynchronisé » on the list until the
 * habilitations are saved again.
 */
export function userRowOf<T extends SelectedUser>(
  user: T
): Omit<
  T,
  "roleGrants" | "habilitationsRole" | "privPrices" | "privClientRecords" | "privReportSend" | "privExports"
> & {
  roles: Role[];
  privileges: Privilege[];
  homeRole: Role | null;
  stale: boolean;
} {
  const { roleGrants, habilitationsRole, privPrices, privClientRecords, privReportSend, privExports, ...rest } = user;
  const read = casquettesRead({ role: user.role, habilitationsRole, roleGrants });
  const roles = inPoleOrder(read.roles);
  const privileges = effectivePrivileges(
    roles,
    read.rowsInForce ? { privPrices, privClientRecords, privReportSend, privExports } : null
  );
  return {
    ...rest,
    roles,
    privileges: PRIVILEGES.filter((privilege) => privileges.has(privilege)),
    homeRole: read.rowsInForce && isRole(user.homeRole) && roles.includes(user.homeRole) ? user.homeRole : null,
    stale: read.stale,
  };
}
