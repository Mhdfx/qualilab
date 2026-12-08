/**
 * Lot 9 — the 4 transverse privileges of the lab's PDF of 06/12
 * (ROLES-MULTI-CASQUETTES.md §3). A privilege is person-level: the
 * casquette opens a screen, the privilege decides the figures and actions
 * on it; it never opens a screen by itself.
 *
 * Stored as 4 nullable `User` columns (null = the standard of the
 * casquettes). Pure: shared by the session (auth.ts) and the admin editor.
 */
import { rolesOf, type Role, type RoleSet } from "@/lib/roles";

export const PRIVILEGES = ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"] as const;

export type Privilege = (typeof PRIVILEGES)[number];

export function isPrivilege(value: unknown): value is Privilege {
  return typeof value === "string" && (PRIVILEGES as readonly string[]).includes(value);
}

/** The lab's wording (PDF of 06/12). */
export const PRIVILEGE_LABELS: Record<Privilege, string> = {
  PRIX: "Voir les prix et tarifs",
  FICHE_CLIENT: "Créer / modifier une fiche client ou un site",
  ENVOI_RAPPORTS: "Envoyer / renvoyer les rapports validés par e-mail",
  EXPORTS: "Exporter les journaux et récapitulatifs Excel",
};

/** The `User` column of each privilege. */
export const PRIVILEGE_COLUMNS = {
  PRIX: "privPrices",
  FICHE_CLIENT: "privClientRecords",
  ENVOI_RAPPORTS: "privReportSend",
  EXPORTS: "privExports",
} as const satisfies Record<Privilege, string>;

export type PrivilegeColumn = (typeof PRIVILEGE_COLUMNS)[Privilege];

/** The 4 columns as read from the database (or the session): null = standard. */
export type PrivilegeColumns = Partial<Record<PrivilegeColumn, boolean | null | undefined>>;

/**
 * The standard privileges of each casquette (§3.1) — exactly what that role
 * allowed before lot 9 (§1.5, the migration's UPDATE).
 */
const STANDARD: Record<Role, readonly Privilege[]> = {
  PRELEVEUR: ["FICHE_CLIENT"],
  RECEPTIONNISTE: ["FICHE_CLIENT", "EXPORTS"],
  PROGRAMMATEUR: ["EXPORTS"],
  TECHNICIEN: [],
  VALIDATEUR: ["ENVOI_RAPPORTS", "EXPORTS"],
  DIRECTION: ["PRIX", "ENVOI_RAPPORTS", "EXPORTS"],
  QUALITE: [],
  GESTIONNAIRE: ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"],
  COMPTABLE: ["PRIX", "EXPORTS"],
  ACHATS: ["EXPORTS"],
  MAGASINIER: ["EXPORTS"],
  ADMIN: ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"],
  CLIENT: [],
};

/** Privileges a casquette holds by force (the editor shows them ticked and disabled). */
const FORCED: Partial<Record<Role, readonly Privilege[]>> = {
  // The commercial space shows tariffs; invoices are prices.
  GESTIONNAIRE: ["PRIX"],
  COMPTABLE: ["PRIX"],
  ADMIN: ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"],
};

function unionOf(roles: RoleSet, table: Partial<Record<Role, readonly Privilege[]>>): Set<Privilege> {
  const out = new Set<Privilege>();
  const held = rolesOf(roles);
  if (held.includes("CLIENT")) return out;
  for (const role of held) for (const privilege of table[role] ?? []) out.add(privilege);
  return out;
}

/** « Pré-cocher les droits standards »: the union over the casquettes (none for a portal account). */
export function standardPrivileges(roles: RoleSet): Set<Privilege> {
  return unionOf(roles, STANDARD);
}

/** The privileges that cannot be unticked for these casquettes. */
export function forcedPrivileges(roles: RoleSet): Set<Privilege> {
  return unionOf(roles, FORCED);
}

/**
 * The privileges an account holds: each column when set, else the
 * standard; plus the forced ones; none for a portal account.
 */
export function effectivePrivileges(roles: RoleSet, columns: PrivilegeColumns | null | undefined): Set<Privilege> {
  const held = rolesOf(roles);
  if (held.length === 0 || held.includes("CLIENT")) return new Set();
  const standard = standardPrivileges(held);
  const out = forcedPrivileges(held);
  for (const privilege of PRIVILEGES) {
    const column = columns?.[PRIVILEGE_COLUMNS[privilege]];
    const holds = typeof column === "boolean" ? column : standard.has(privilege);
    if (holds) out.add(privilege);
  }
  return out;
}

/** Whether the viewer holds the privilege. */
export function hasPrivilege(viewer: { privileges: ReadonlySet<Privilege> }, privilege: Privilege): boolean {
  return viewer.privileges.has(privilege);
}

/** The lab-proposals switches an inert privilege depends on (§3.3). */
export type PrivilegeSwitches = { commercialResendsReports: boolean };

/**
 * The privileges that have no effect for these casquettes, with the reason
 * (the editor greys them): PRIX for a bench-only account, ENVOI_RAPPORTS for
 * a gestionnaire-only account while the switch is off, everything for a
 * portal account.
 */
export function inertPrivileges(roles: RoleSet, switches: PrivilegeSwitches): Map<Privilege, string> {
  const held = rolesOf(roles);
  const out = new Map<Privilege, string>();
  if (held.length === 0) return out;
  if (held.includes("CLIENT")) {
    for (const privilege of PRIVILEGES) out.set(privilege, "sans objet pour un compte Portail client");
    return out;
  }
  if (held.every((role) => role === "TECHNICIEN")) {
    out.set("PRIX", "sans effet : la paillasse est aveugle");
  }
  const sends = held.some((role) => role === "VALIDATEUR" || role === "DIRECTION" || role === "ADMIN");
  if (!sends && held.includes("GESTIONNAIRE") && !switches.commercialResendsReports) {
    out.set("ENVOI_RAPPORTS", "sans effet (décision du 04/11)");
  } else if (!sends && !held.includes("GESTIONNAIRE")) {
    out.set("ENVOI_RAPPORTS", "sans effet : aucune casquette n'envoie de rapports");
  }
  return out;
}

/** The 4 columns for a set of privileges (writeHabilitations). */
export function privilegeColumnsOf(privileges: ReadonlySet<Privilege>): Record<PrivilegeColumn, boolean> {
  return {
    privPrices: privileges.has("PRIX"),
    privClientRecords: privileges.has("FICHE_CLIENT"),
    privReportSend: privileges.has("ENVOI_RAPPORTS"),
    privExports: privileges.has("EXPORTS"),
  };
}
