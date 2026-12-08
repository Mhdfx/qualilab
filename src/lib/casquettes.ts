/**
 * Lot 9 — the catalogue of casquettes (ROLES-MULTI-CASQUETTES.md §1.1) in
 * the lab's 5 pôles (PDF of 06/12), and the pure rules of a set of
 * casquettes: forbidden combinations (D2, portal), warnings, the principal
 * casquette kept in `User.role`, the spaces and homes it opens.
 *
 * Pure: shared by the server (writeHabilitations) and the admin editor.
 */
import { ESPACE_CASQUETTES, type Espace } from "@/lib/capacity";
import {
  LEGACY_CASQUETTES,
  PORTAL_ROLE,
  PRE_LOT9_ROLES,
  ROLE_HOME,
  ROLE_LABELS,
  ROLES,
  isRole,
  rolesOf,
  type Role,
  type RoleSet,
} from "@/lib/roles";

export type Pole = 1 | 2 | 3 | 4 | 5;

/** The lab's 5 pôles, in the order of its PDF. */
export const POLES: readonly { pole: Pole; label: string }[] = [
  { pole: 1, label: "Terrain, réception & programmation" },
  { pole: 2, label: "Paillasse & double validation" },
  { pole: 3, label: "Qualité & ONSSA" },
  { pole: 4, label: "Commercial, ventes, achats & stock" },
  { pole: 5, label: "Administration" },
];

export type Casquette = {
  role: Role;
  /** null: the portal account, outside the lab's pôles. */
  pole: Pole | null;
  /** The lab's wording. */
  label: string;
  /** The lab's one-line description: what the casquette does, the screens it opens. */
  description: string;
  espace: Espace;
};

/** Every casquette, in pôle order (the editor's cards, the merged menu). */
export const CASQUETTES: readonly Casquette[] = [
  { role: "PRELEVEUR", pole: 1, label: "Préleveur", espace: "preleveur",
    description: "Visites et prélèvements sur le terrain, fiches de visite." },
  { role: "RECEPTIONNISTE", pole: 1, label: "Réceptionniste", espace: "reception",
    description: "Réception des échantillons, dépôts au comptoir, étiquettes." },
  { role: "PROGRAMMATEUR", pole: 1, label: "Responsable paramètres", espace: "programmation",
    description: "Programme d'analyse de chaque ligne reçue, familles et critères." },
  { role: "TECHNICIEN", pole: 2, label: "Technicien (paillasse)", espace: "technicien",
    description: "Saisie des résultats à la paillasse, strictement à l'aveugle." },
  { role: "VALIDATEUR", pole: 2, label: "Validateur technique", espace: "validation",
    description: "Première validation : validation technique des résultats." },
  { role: "DIRECTION", pole: 2, label: "Direction", espace: "validation",
    description: "Seconde validation, corrections avant envoi et amendements (inclut la validation technique)." },
  { role: "QUALITE", pole: 3, label: "Qualité & reporting ONSSA", espace: "qualite",
    description: "Métrologie, suivi des températures, campagnes EIL, export officiel ONSSA (7 feuilles)." },
  { role: "GESTIONNAIRE", pole: 4, label: "Gestionnaire commercial", espace: "commercial",
    description: "Clients, sites, tarifs et suivi commercial." },
  { role: "COMPTABLE", pole: 4, label: "Comptable (ventes)", espace: "comptabilite",
    description: "Factures clients, forfaits, avoirs, encaissements, journal des ventes." },
  { role: "ACHATS", pole: 4, label: "Achats fournisseurs", espace: "achats",
    description: "Fournisseurs, factures, échéances, paiements DH et devises, journal des achats." },
  { role: "MAGASINIER", pole: 4, label: "Magasinier (stock)", espace: "magasin",
    description: "Articles, lots, péremptions, mouvements et inventaires du stock." },
  { role: "ADMIN", pole: 5, label: "Administrateur système", espace: "admin",
    description: "Utilisateurs et privilèges, catalogue, correspondances ONSSA, réglages, audit et sauvegardes." },
  { role: "CLIENT", pole: null, label: "Portail client", espace: "portail",
    description: "Compte d'un client du laboratoire, rattaché à ce client. Jamais cumulable." },
];

/** The space of each casquette (VALIDATEUR and DIRECTION share « validation »). */
export const ESPACE_OF: Record<Role, Espace> = Object.fromEntries(
  CASQUETTES.map((c) => [c.role, c.espace])
) as Record<Role, Espace>;

export const ESPACE_LABELS: Record<Espace, string> = {
  preleveur: "Prélèvement",
  reception: "Réception",
  programmation: "Paramètres",
  technicien: "Paillasse",
  validation: "Validation",
  qualite: "Qualité & ONSSA",
  commercial: "Commercial",
  comptabilite: "Ventes",
  achats: "Achats fournisseurs",
  magasin: "Stock",
  admin: "Administration",
  portail: "Portail client",
};

const CASQUETTE_ORDER: readonly Role[] = CASQUETTES.map((c) => c.role);

/** The casquettes of `roles` in pôle order, without duplicates. */
export function inPoleOrder(roles: RoleSet): Role[] {
  const held = new Set(rolesOf(roles));
  return CASQUETTE_ORDER.filter((role) => held.has(role));
}

/** The distinct spaces the casquettes open, in pôle order (« Menu unifié : N espaces ouverts »). */
export function espacesOf(roles: RoleSet): Espace[] {
  const out: Espace[] = [];
  for (const role of inPoleOrder(roles)) {
    const espace = ESPACE_OF[role];
    if (!out.includes(espace)) out.push(espace);
  }
  return out;
}

/** The distinct home pages of the casquettes, first casquette per home (« Accueil principal »). */
export function homesOf(roles: RoleSet): { role: Role; href: string }[] {
  const out: { role: Role; href: string }[] = [];
  for (const role of inPoleOrder(roles)) {
    const href = ROLE_HOME[role];
    if (!out.some((home) => home.href === href)) out.push({ role, href });
  }
  return out;
}

export const NO_CASQUETTE_MESSAGE = "Cochez au moins une casquette.";
export const PORTAL_EXCLUSIVE_MESSAGE = "Un compte Portail client ne peut détenir aucune autre casquette.";

/** D2 (owner, 07/12): the bench stays blind — never these pairs on one account. */
export const FORBIDDEN_PAIRS: readonly { a: Role; b: Role; message: string }[] = [
  {
    a: "TECHNICIEN",
    b: "RECEPTIONNISTE",
    message:
      "Technicien (paillasse) et Réceptionniste ne peuvent pas être cumulés : la paillasse reste aveugle (décision du 07/12).",
  },
  {
    a: "TECHNICIEN",
    b: "GESTIONNAIRE",
    message:
      "Technicien (paillasse) et Gestionnaire commercial ne peuvent pas être cumulés : la paillasse reste aveugle (décision du 07/12).",
  },
];

/**
 * ISO (c) — why a set of casquettes cannot be saved, or null. In order: an
 * empty set; the portal with anything else; the D2 pairs. Unknown values
 * are dropped before the check (the routes refuse them separately).
 */
export function combinationRefusal(roles: RoleSet): string | null {
  const held = rolesOf(roles);
  if (held.length === 0) return NO_CASQUETTE_MESSAGE;
  if (held.includes("CLIENT") && held.some((role) => role !== "CLIENT")) return PORTAL_EXCLUSIVE_MESSAGE;
  for (const pair of FORBIDDEN_PAIRS) {
    if (held.includes(pair.a) && held.includes(pair.b)) return pair.message;
  }
  return null;
}

/** The casquettes that, ticked, grey `role` in the editor (D2 partners, the portal). */
export function forbiddenWith(role: Role): Role[] {
  if (role === "CLIENT") return ROLES.filter((r) => r !== "CLIENT");
  const partners: Role[] = ["CLIENT"];
  for (const pair of FORBIDDEN_PAIRS) {
    if (pair.a === role) partners.push(pair.b);
    if (pair.b === role) partners.push(pair.a);
  }
  return partners;
}

// Every casquette that reads clients off the bench. ADMIN too: it opens
// /reception, /commercial and the clients list (their guards admit it).
const BENCH_SENSITIVE: readonly Role[] = [
  "ADMIN",
  "PROGRAMMATEUR",
  "VALIDATEUR",
  "DIRECTION",
  "COMPTABLE",
  "PRELEVEUR",
  "QUALITE",
];

/** Allowed but sensitive combinations: shown above « Enregistrer », never blocking. */
export function combinationWarnings(roles: RoleSet): string[] {
  const held = rolesOf(roles);
  const warnings: string[] = [];
  if (held.includes("TECHNICIEN") && held.some((role) => BENCH_SENSITIVE.includes(role))) {
    warnings.push("La paillasse reste aveugle, mais la personne voit les clients sur ses autres écrans.");
  }
  if (held.includes("TECHNICIEN") && held.some((role) => role === "VALIDATEUR" || role === "DIRECTION")) {
    warnings.push("Auto-validation bloquée par le serveur : la personne ne valide jamais techniquement les résultats qu'elle a saisis.");
  }
  if (held.includes("TECHNICIEN") && held.includes("ADMIN")) {
    warnings.push(
      "À la paillasse, ce compte travaille comme technicien : la supervision de la paillasse par l'administrateur (libérer l'échantillon d'un collègue) ne lui est pas offerte."
    );
  }
  if (held.includes("PRELEVEUR") && held.some((role) => role !== "PRELEVEUR")) {
    warnings.push("Avec une autre casquette, le préleveur est déconnecté après 30 minutes d'inactivité, même sur le terrain.");
  }
  return warnings;
}

const PRE_LOT9: readonly Role[] = PRE_LOT9_ROLES;

/**
 * Invariant 5 (§1.3) — the principal casquette written in `User.role`:
 * `homeRole` when it is a pre-lot-9 value; else the first pre-lot-9
 * casquette in ROLES order; else (ACHATS and/or QUALITE only) `homeRole`
 * or the first casquette. `User.role` holds a new value only for an account
 * with no pre-lot-9 casquette, so a rollback reads every other account.
 */
export function principalRoleFor(roles: RoleSet, homeRole: Role | null | undefined): Role {
  const held = rolesOf(roles);
  if (held.length === 0) throw new Error("principalRoleFor: aucune casquette");
  if (homeRole && held.includes(homeRole) && PRE_LOT9.includes(homeRole)) return homeRole;
  const legacy = ROLES.find((role) => PRE_LOT9.includes(role) && held.includes(role));
  if (legacy) return legacy;
  if (homeRole && held.includes(homeRole)) return homeRole;
  return ROLES.find((role) => held.includes(role)) ?? held[0];
}

/** The caption of a set of casquettes: the label of one, « N espaces : A · B » otherwise. */
export function casquettesCaption(roles: RoleSet): string {
  const held = inPoleOrder(roles);
  if (held.length === 1) return ROLE_LABELS[held[0]];
  const espaces = espacesOf(held);
  if (espaces.length === 1) return held.map((role) => ROLE_LABELS[role]).join(" · ");
  return `${espaces.length} espaces : ${espaces.map((e) => ESPACE_LABELS[e]).join(" · ")}`;
}

/**
 * Lot 9 (§1.6) — what an account holds, read from its principal role
 * (`User.role`), the stamp `writeHabilitations` left with its rows
 * (`User.habilitationsRole`) and its `UserRole` rows:
 * - `rowsInForce`: the rows are the account's casquettes, unknown values
 *   dropped, `role` NOT added (fail closed) — only while the stamp still
 *   equals `role`; stamped for `role` but without `role` among them
 *   (invariant 5 broken by hand): no casquette at all, refused;
 * - otherwise `LEGACY_CASQUETTES[role]`: an account the previous version or
 *   a script created (no row), or whose role it changed since the rows were
 *   written (`stale`: rows present, not in force). That is exactly what the
 *   previous version meant — the new role's accesses, never the former
 *   role's (a rollback, DEPLOY.md « Lot 9 »).
 * The privilege columns and the accueil were written with the rows: they
 * count only while the rows are in force (`getSession`, `userRowOf`…).
 */
export type CasquettesRead = {
  roles: Role[];
  rowsInForce: boolean;
  /** Rows present but written for another role: the account reads its role's legacy casquettes. */
  stale: boolean;
};

export function readCasquettes(
  role: string,
  habilitationsRole: string | null,
  rowRoles: readonly string[]
): CasquettesRead {
  const legacy = isRole(role) ? [...LEGACY_CASQUETTES[role]] : [];
  if (rowRoles.length === 0) return { roles: legacy, rowsInForce: false, stale: false };
  if (habilitationsRole === role) {
    // Stamped for today's role but without it among the rows: no writer of
    // the application leaves that (invariant 5) — refused, fail closed.
    if (!rowRoles.includes(role)) return { roles: [], rowsInForce: false, stale: false };
    return { roles: [...new Set(rowRoles.filter(isRole))], rowsInForce: true, stale: false };
  }
  return { roles: legacy, rowsInForce: false, stale: true };
}

/** What every read of an account's casquettes selects (`readCasquettes`). */
export const CASQUETTES_SELECT = {
  role: true,
  habilitationsRole: true,
  roleGrants: { select: { role: true } },
} as const;

/** An account as `CASQUETTES_SELECT` reads it. */
export type CasquettesSource = {
  role: string;
  habilitationsRole: string | null;
  roleGrants: readonly { role: string }[];
};

/** `readCasquettes` of an account read with `CASQUETTES_SELECT`. */
export function casquettesRead(account: CasquettesSource): CasquettesRead {
  return readCasquettes(account.role, account.habilitationsRole, account.roleGrants.map((row) => row.role));
}

/**
 * The casquettes of an account (`readCasquettes`), for reads of OTHER
 * accounts (a sampler, the administrators, the journal's actor); the
 * session's own read is `sessionRolesOf`.
 */
export function casquettesOf(account: CasquettesSource): Role[] {
  return casquettesRead(account).roles;
}

/**
 * The session's casquettes (`readCasquettes`), or null when the account
 * must be refused (fail closed):
 * - no casquette at all (rows holding only unknown values, an unknown role);
 * - the portal is exclusive: a CLIENT principal must hold exactly [CLIENT],
 *   and CLIENT is never held with another casquette;
 * - a combination no save can write (D2, `combinationRefusal`) — the
 *   backstop of the locks of `writeHabilitations`.
 */
export function sessionRolesOf(
  role: Role,
  habilitationsRole: string | null,
  rowRoles: readonly string[]
): CasquettesRead | null {
  const read = readCasquettes(role, habilitationsRole, rowRoles);
  const { roles } = read;
  if (roles.length === 0) return null;
  const portal = role === PORTAL_ROLE || roles.includes(PORTAL_ROLE);
  if (portal && !(role === PORTAL_ROLE && roles.length === 1 && roles[0] === PORTAL_ROLE)) return null;
  if (combinationRefusal(roles)) return null;
  return read;
}

/** The casquettes of a space (re-exported for the slices). */
export { ESPACE_CASQUETTES };
