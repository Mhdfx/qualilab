/**
 * Lot 9 — « casquettes multiples » (ROLES-MULTI-CASQUETTES.md §2.3, §2.4).
 *
 * An account holds several casquettes (`roles`). A guard admits a request
 * through some of them (`via` = roles ∩ guard list, auth.ts). Every access
 * decision reads `via` with one of four rule kinds:
 *
 * - Grant: a casquette opens something → `holdsAny(via, LIST)`;
 * - Restriction: a casquette narrows what is seen or done (TECHNICIEN's
 *   blind bench, PRELEVEUR's own séries) → `restrictedAs(via, ROLE)`: it
 *   applies only when every admitting casquette is a restricted one;
 * - Bench: on the paillasse a holder of TECHNICIEN always works as a
 *   technician (`benchActor`), whatever else the account holds;
 * - Person: by user id, never by role (ISO locks).
 *
 * Pure: no server import, used by the client components too.
 */
import { rolesOf, type Role, type RoleSet } from "@/lib/roles";

export { rolesOf, type RoleSet };

/** Whether any casquette of `x` is in `list` (a Grant). A single role still works. */
export function holdsAny(x: RoleSet, list: readonly Role[]): boolean {
  return rolesOf(x).some((role) => list.includes(role));
}

/**
 * Whether `x` is non-empty and EVERY casquette of it is in `restricted`.
 * One casquette outside the list lifts the restriction.
 */
export function holdsOnly(x: RoleSet, restricted: readonly Role[]): boolean {
  const roles = rolesOf(x);
  return roles.length > 0 && roles.every((role) => restricted.includes(role));
}

/**
 * The casquettes whose rules narrow what the account sees: the technician
 * (blind, bench scope) and the préleveur (own séries, field select).
 */
export const RESTRICTED_ROLES: readonly Role[] = ["TECHNICIEN", "PRELEVEUR"];

/**
 * A Restriction (§2.3): whether the rules of `role` (one of
 * RESTRICTED_ROLES) apply to a request admitted through `via` — `role` is
 * among them and no unrestricted casquette lifts it. Two restricted
 * casquettes together (TECHNICIEN + PRELEVEUR on a route both open) apply
 * BOTH restrictions, the most restrictive reading. For a single role it is
 * exactly `role === X`, today's rule.
 */
export function restrictedAs(via: RoleSet, role: Role): boolean {
  return holdsAny(via, [role]) && holdsOnly(via, RESTRICTED_ROLES);
}

/** What helpers that took `{ id, role }` take now: the user and the casquettes admitting the request. */
export type Actor = { id: string; via: readonly Role[] };

/**
 * What an actor-taking helper accepts: an `Actor` (a session: its `via`),
 * or the single-role shape of before lot 9 (`{ id, role }`: scripts, unit
 * tables), read as that one casquette — the backward-compatibility proof
 * at unit level (§2.4).
 */
export type ActorLike = Actor | { id: string; role: Role; via?: undefined };

/** The casquettes an actor acts with: its `via`, or its one role. */
export function actorVia(actor: ActorLike): readonly Role[] {
  return actor.via ?? rolesOf(actor.role);
}

export const ESPACES = [
  "preleveur",
  "reception",
  "programmation",
  "technicien",
  "validation",
  "qualite",
  "commercial",
  "comptabilite",
  "achats",
  "magasin",
  "admin",
  "portail",
] as const;

/** A space of the application (one per home page / menu section). */
export type Espace = (typeof ESPACES)[number];

export function isEspace(value: unknown): value is Espace {
  return typeof value === "string" && (ESPACES as readonly string[]).includes(value);
}

/**
 * The header a screen sends to say which of its spaces it works in. It can
 * only NARROW the request's casquettes (`narrowToEspace`), never widen them.
 */
export const ESPACE_HEADER = "x-qualilab-espace";

/** The casquettes of each space. */
export const ESPACE_CASQUETTES: Record<Espace, readonly Role[]> = {
  preleveur: ["PRELEVEUR"],
  reception: ["RECEPTIONNISTE"],
  programmation: ["PROGRAMMATEUR"],
  technicien: ["TECHNICIEN"],
  validation: ["VALIDATEUR", "DIRECTION"],
  qualite: ["QUALITE"],
  commercial: ["GESTIONNAIRE"],
  comptabilite: ["COMPTABLE"],
  achats: ["ACHATS"],
  magasin: ["MAGASINIER"],
  admin: ["ADMIN"],
  portail: ["CLIENT"],
};

/**
 * `via ∩ ESPACE_CASQUETTES[espace]` when that is not empty, `via` unchanged
 * otherwise (no space, an unknown one, or one the request does not hold).
 * Only narrows: a forged or missing declaration gets at most what the
 * account's casquettes already admit.
 */
export function narrowToEspace(via: readonly Role[], espace: Espace | string | null | undefined): readonly Role[] {
  if (!isEspace(espace)) return via;
  const narrowed = via.filter((role) => ESPACE_CASQUETTES[espace].includes(role));
  return narrowed.length > 0 ? narrowed : via;
}

/**
 * The Bench rule (§2.3): on the paillasse's screens and routes a holder of
 * TECHNICIEN works as a technician — blind, own samples, no administrator
 * supervision — whatever else the account holds, and whatever space the
 * request declared (read from `roles` when the session carries them, so a
 * forged header cannot lift it). A pure ADMIN keeps today's bench.
 */
export function benchActor<T extends Actor & { roles?: readonly Role[] }>(session: T): T {
  const holds = session.roles ?? session.via;
  if (!holds.includes("TECHNICIEN")) return session;
  return { ...session, via: ["TECHNICIEN"] };
}

/** A client fetch's init with the space declared (`ESPACE_HEADER`). */
export function espaceInit(espace: Espace, init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  headers.set(ESPACE_HEADER, espace);
  return { ...init, headers };
}

/**
 * What a journal entry records of the casquettes a request acted with:
 * `role`, the capacity acted in (the first admitting casquette — the one
 * role of before lot 9 for a single-casquette account), and `roles`, every
 * casquette admitting the request.
 */
export function auditRoles(via: readonly Role[]): { role: Role | null; roles: readonly Role[] } {
  return { role: via[0] ?? null, roles: via };
}
