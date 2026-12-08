/**
 * Single source of truth for the application roles.
 *
 * Better Auth stores the role as a string on the user record; the LIMS uses
 * these values everywhere (guards, navigation, dashboards). Keep this list and
 * the Prisma `Role` enum in sync.
 */
export const ROLES = [
  "PRELEVEUR",
  "RECEPTIONNISTE",
  // Responsable des paramètres (PROGRAMME.md §2): confirms the programme
  // d'analyse of each received line, between the reception and the bench.
  "PROGRAMMATEUR",
  "TECHNICIEN",
  "VALIDATEUR",
  // « Direction » (answer of 12/10): the director and the deputy who sign
  // the validation administrative — every right of the validateur plus the
  // approval, none of the administrator's system powers.
  "DIRECTION",
  "GESTIONNAIRE",
  "COMPTABLE",
  "ADMIN",
  "CLIENT",
  "MAGASINIER",
  // Lot 9 (ROLES-MULTI-CASQUETTES.md §1.1) — two casquettes taken out of a
  // bundle of today: « Achats Fournisseurs » (D3, the supplier side of
  // MAGASINIER) and « Qualité & Reporting ONSSA » (pôle 3, the /qualite
  // screens of VALIDATEUR and DIRECTION). Appended last: every list that
  // walks ROLES keeps its order.
  "ACHATS",
  "QUALITE",
] as const;

export type Role = (typeof ROLES)[number];

/**
 * The roles that existed before lot 9: the only values the previous version
 * of the application reads in `User.role` (rollback, DEPLOY.md).
 * `principalRoleFor` (casquettes.ts) keeps `User.role` inside this list
 * whenever the account holds one of them.
 */
export const PRE_LOT9_ROLES = [
  "PRELEVEUR",
  "RECEPTIONNISTE",
  "PROGRAMMATEUR",
  "TECHNICIEN",
  "VALIDATEUR",
  "DIRECTION",
  "GESTIONNAIRE",
  "COMPTABLE",
  "ADMIN",
  "CLIENT",
  "MAGASINIER",
] as const satisfies readonly Role[];

/**
 * Lot 9 — the casquettes each pre-lot-9 role stands for (§1.5): today's
 * accesses of that role, split into casquettes. The migration wrote exactly
 * these rows; an account with no `UserRole` row reads them (`getSession`'s
 * fallback); the legacy `{ role }` body of the admin routes means them.
 */
export const LEGACY_CASQUETTES: Record<Role, readonly Role[]> = {
  PRELEVEUR: ["PRELEVEUR"],
  RECEPTIONNISTE: ["RECEPTIONNISTE"],
  PROGRAMMATEUR: ["PROGRAMMATEUR"],
  TECHNICIEN: ["TECHNICIEN"],
  VALIDATEUR: ["VALIDATEUR", "QUALITE"],
  DIRECTION: ["DIRECTION", "QUALITE"],
  GESTIONNAIRE: ["GESTIONNAIRE"],
  COMPTABLE: ["COMPTABLE"],
  ADMIN: ["ADMIN"],
  CLIENT: ["CLIENT"],
  MAGASINIER: ["MAGASINIER", "ACHATS"],
  ACHATS: ["ACHATS"],
  QUALITE: ["QUALITE"],
};

/** One role or the set of an account's casquettes — what every access helper takes (capacity.ts). */
export type RoleSet = Role | readonly Role[];

/** The casquettes of a `RoleSet`, unknown values dropped. */
export function rolesOf(x: RoleSet | null | undefined): readonly Role[] {
  if (x == null) return [];
  if (typeof x === "string") return isRole(x) ? [x] : [];
  return x.filter(isRole);
}

export const ROLE_LABELS: Record<Role, string> = {
  PRELEVEUR: "Préleveur",
  RECEPTIONNISTE: "Réceptionniste",
  PROGRAMMATEUR: "Responsable des paramètres",
  TECHNICIEN: "Technicien",
  // Step 1 of the double validation; step 2, the « Validation
  // administrative », is signed by the Direction (12/10) or an administrator.
  VALIDATEUR: "Validateur technique",
  DIRECTION: "Direction — validation administrative",
  GESTIONNAIRE: "Gestionnaire commercial",
  COMPTABLE: "Comptable",
  ADMIN: "Administrateur",
  CLIENT: "Client (portail)",
  MAGASINIER: "Magasinier",
  ACHATS: "Achats fournisseurs",
  QUALITE: "Qualité & reporting ONSSA",
};

/**
 * The roles of the sample circuit, in the order of the laboratory's list of
 * 08/10 (« Les rôles : 1. Prélèvement des échantillons … 6. Validation
 * administrative »): one role per function of that list, the sixth signed
 * by the Direction since 12/10 (« Directeur et son suppléant ») and still
 * by the administrator. Wording only — never a guard list: the API's own
 * `CIRCUIT_ROLES` also admit the gestionnaire and the comptable.
 */
export const LAB_FUNCTION_ROLES = [
  "PRELEVEUR",
  "RECEPTIONNISTE",
  "PROGRAMMATEUR",
  "TECHNICIEN",
  "VALIDATEUR",
  "DIRECTION",
  "ADMIN",
] as const satisfies readonly Role[];

export type LabFunctionRole = (typeof LAB_FUNCTION_ROLES)[number];

/**
 * The function of each circuit role in the laboratory's own words (08/10),
 * shown under the role in /admin/utilisateurs so accounts are created from
 * the lab's list. Labels only: the role values, guards and audit codes are
 * unchanged. The administrator also keeps the administration of the system.
 */
export const ROLE_FUNCTIONS: Record<LabFunctionRole, string> = {
  PRELEVEUR: "Prélèvement des échantillons",
  RECEPTIONNISTE: "Réception des échantillons",
  PROGRAMMATEUR: "Enregistrement des paramètres",
  TECHNICIEN: "Saisie des résultats",
  VALIDATEUR: "Validation technique des résultats",
  DIRECTION: "Validation administrative",
  ADMIN: "Validation administrative et administration du système",
};

/**
 * What the administrator must know when giving a role whose rights its
 * function does not say — shown under the role picker of /admin/utilisateurs.
 * The Direction also signs the technical validation (two of the four people
 * of the laboratory's list do both), never both steps of one sample. The
 * two-signature rule compares accounts, not people: a second account for
 * someone who already has one would let that person sign both steps.
 */
const ROLE_HINTS: Partial<Record<Role, string>> = {
  DIRECTION:
    "Signe aussi la validation technique, jamais les deux étapes d'un même échantillon. Sans accès à l'administration du système. " +
    "À une personne qui a déjà un compte, donnez ce rôle sur ce compte : un second compte lui permettrait de signer les deux étapes.",
};

/** The hint of a role for the account screen, or null. */
export function roleHint(role: unknown): string | null {
  return isRole(role) ? (ROLE_HINTS[role] ?? null) : null;
}

/** The lab's function of a role, or null for a role outside the circuit (commercial, comptabilité, magasin, portail). */
export function roleFunction(role: unknown): string | null {
  return (LAB_FUNCTION_ROLES as readonly unknown[]).includes(role) ? ROLE_FUNCTIONS[role as LabFunctionRole] : null;
}

/** Landing page for each role after login. */
export const ROLE_HOME: Record<Role, string> = {
  PRELEVEUR: "/preleveur",
  RECEPTIONNISTE: "/reception",
  PROGRAMMATEUR: "/programmation",
  TECHNICIEN: "/technicien",
  VALIDATEUR: "/validation",
  // Both steps of the validation are on the same queue (12/10).
  DIRECTION: "/validation",
  GESTIONNAIRE: "/commercial",
  COMPTABLE: "/comptabilite",
  ADMIN: "/admin",
  CLIENT: "/portail",
  MAGASINIER: "/magasin",
  // Lot 9: the supplier screens live under /magasin; the quality ones under /qualite.
  ACHATS: "/magasin",
  QUALITE: "/qualite",
};

/**
 * The client portal role (PORTAIL.md): an account of a client of the
 * laboratory, tied to that client by `User.clientId`. It only ever opens
 * `/portail` and `/api/portail/**`; every laboratory guard leaves it out.
 */
export const PORTAL_ROLE = "CLIENT" satisfies Role;

/** The laboratory's own roles — everyone except the portal accounts. */
export const LAB_ROLES: readonly Role[] = ROLES.filter((role) => role !== PORTAL_ROLE);

/**
 * Roles an administrator can give to an account. Since the portal exists
 * (PORTAIL.md §1), CLIENT is one of them — with a required client, checked by
 * the /admin/utilisateurs routes (`userClientRefusal` in portal-access.ts).
 */
export const ASSIGNABLE_ROLES: readonly Role[] = ROLES;

export function isPortalRole(value: unknown): boolean {
  return value === PORTAL_ROLE;
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function getDashboardPath(role: unknown): string {
  return isRole(role) ? ROLE_HOME[role] : "/login";
}

/**
 * The authorization decision of every guard (`requireRole`, `requireApiRole`
 * in auth.ts): ANY of the account's casquettes must be one of `allowed`
 * (lot 9 — a single role still works). An empty list means « any
 * laboratory account » — never the portal (PORTAIL.md §3): a guard written
 * without roles must not open a laboratory screen to a client's account.
 */
export function roleAllowed(roles: RoleSet, allowed: readonly Role[]): boolean {
  return admittedBy(roles, allowed).length > 0;
}

/**
 * Lot 9 — the casquettes through which a guard admits the account:
 * `roles ∩ allowed` (`allowed` empty = LAB_ROLES). The request's `via`
 * (auth.ts): every decision of the page or route reads it.
 */
export function admittedBy(roles: RoleSet, allowed: readonly Role[]): readonly Role[] {
  const list = allowed.length > 0 ? allowed : LAB_ROLES;
  return rolesOf(roles).filter((role) => list.includes(role));
}
