/**
 * Lot 9, slice S3 — the 4 transverse privileges enforced
 * (ROLES-MULTI-CASQUETTES.md §3.2). Pure: the routes, the pages and the
 * client components read the same rules.
 *
 * A privilege never opens a screen: the casquette's guard does. On a screen
 * it opened, the privilege decides the figures (PRIX) and the actions
 * (FICHE_CLIENT, ENVOI_RAPPORTS, EXPORTS). Effective right = lab-proposals
 * switch AND casquette AND privilege (§3.3): a tick box never overrides a
 * switch.
 *
 * What the gates read (`PrivilegeHolder`):
 * - a session (`SessionUser`, or a copy narrowed by a guard): its
 *   `privileges` — the person's, set by the administrator — and its `via`;
 * - a role, a set of casquettes, or an actor without `privileges` (a unit
 *   table, a script, a stubbed session): the STANDARD privileges of those
 *   casquettes (`standardPrivileges`), which are exactly what that role
 *   allowed before lot 9 — the backward-compatibility proof at unit level.
 */
import { restrictedAs } from "@/lib/capacity";
import { standardPrivileges, type Privilege } from "@/lib/privileges";
import { rolesOf, type Role } from "@/lib/roles";

/**
 * A session, an actor (`{ id, via }` or `{ id, role }`), or a role / set of
 * casquettes — see the module comment. Typed `unknown` on purpose: the
 * gates read it defensively, and any other value holds nothing.
 */
export type PrivilegeHolder = unknown;

type HolderObject = {
  via?: unknown;
  roles?: unknown;
  role?: unknown;
  privileges?: unknown;
};

function isObject(holder: unknown): holder is HolderObject {
  return typeof holder === "object" && holder !== null && !Array.isArray(holder);
}

/** The known casquettes of a value: a role, a list of roles; anything else is none. */
function casquettesOf(value: unknown): readonly Role[] {
  if (typeof value === "string") return rolesOf(value as Role);
  if (Array.isArray(value)) return rolesOf(value.filter((entry): entry is Role => typeof entry === "string"));
  return [];
}

/**
 * The casquettes a holder acts with on this request: `via`, else its
 * roles, else its one role. Anything else (a value that is no role) holds
 * none — and so no privilege.
 */
export function holderVia(holder: PrivilegeHolder): readonly Role[] {
  if (!isObject(holder)) return casquettesOf(holder);
  if (holder.via !== undefined) return casquettesOf(holder.via);
  if (holder.roles !== undefined) return casquettesOf(holder.roles);
  return casquettesOf(holder.role);
}

/**
 * Whether the holder holds the privilege: its `privileges` when it carries
 * them (a session), else the standard of its casquettes — every casquette
 * of the person when known (`roles`), the request's otherwise.
 */
export function holderHolds(holder: PrivilegeHolder, privilege: Privilege): boolean {
  if (isObject(holder) && holder.privileges instanceof Set) return holder.privileges.has(privilege);
  const roles = isObject(holder) && holder.roles !== undefined ? casquettesOf(holder.roles) : holderVia(holder);
  return standardPrivileges(roles).has(privilege);
}

/** The 403 of a route whose privilege is not held (French, the lab's wording). */
export const PRIVILEGE_REFUSALS: Record<Privilege, string> = {
  PRIX: "Votre profil n'est pas autorisé à voir les prix et tarifs.",
  FICHE_CLIENT: "Votre profil n'est pas autorisé à créer ou modifier une fiche client.",
  ENVOI_RAPPORTS: "Votre profil n'est pas autorisé à envoyer ou renvoyer les rapports par e-mail.",
  EXPORTS: "Votre profil n'est pas autorisé à exporter les journaux et récapitulatifs Excel.",
};

/** The refusal of a route gated by `privilege`, or null when the holder holds it. */
export function privilegeRefusal(holder: PrivilegeHolder, privilege: Privilege): string | null {
  return holderHolds(holder, privilege) ? null : PRIVILEGE_REFUSALS[privilege];
}

/**
 * « Voir les prix et tarifs »: the privilege, never on the blind bench — a
 * request admitted through the technician's casquette alone (with, at
 * most, another restricted one) sees no figure whatever is ticked.
 */
export function holdsPrices(holder: PrivilegeHolder): boolean {
  return holderHolds(holder, "PRIX") && !restrictedAs(holderVia(holder), "TECHNICIEN");
}

/** « Créer / modifier une fiche client ou un site ». */
export function holdsClientRecords(holder: PrivilegeHolder): boolean {
  return holderHolds(holder, "FICHE_CLIENT");
}

/** « Envoyer / renvoyer les rapports validés par e-mail ». */
export function holdsReportSend(holder: PrivilegeHolder): boolean {
  return holderHolds(holder, "ENVOI_RAPPORTS");
}

/**
 * « Exporter les journaux et récapitulatifs Excel ». The routes' guards keep
 * their casquettes (the bench is admitted to none of them); /recherche adds
 * its own bench rule (`canExport`).
 */
export function holdsExports(holder: PrivilegeHolder): boolean {
  return holderHolds(holder, "EXPORTS");
}
