import { ROLE_LABELS, rolesOf, type Role, type RoleSet } from "@/lib/roles";
import { ESPACE_OF, casquettesCaption, inPoleOrder } from "@/lib/casquettes";
import type { Espace } from "@/lib/capacity";
import type { NavSection } from "./nav-types";
import { SINGLE_CASQUETTE_NAV, legacyBundleOf, mergedNav, menuEspaces, type MenuGroup } from "./merged-nav";
import { adminNav } from "./admin-nav";
import { preleveurNav } from "./preleveur-nav";
import { programmationNav } from "./programmation-nav";
import { portailNav, portailNavWithHistory } from "./portail-nav";
import {
  receptionNav,
  technicienNav,
  validationNav,
  directionNav,
  commercialNav,
  comptabiliteNav,
  magasinNav,
  qualiteNav,
  achatsNav,
} from "./role-navs";

/** The quality system as one block of a validation menu (validateur, Direction). */
const QUALITY_SECTION: NavSection = {
  title: "Système qualité",
  items: qualiteNav.flatMap((section) => section.items),
};

/**
 * The sidebar depends on WHO is signed in, never on which URL segment is
 * being rendered. An administrator keeps the administration menu while
 * working inside /reception; a validateur (or the Direction) sees validation
 * and the quality system as one menu whether the page lives under
 * /validation or /qualite.
 *
 * No JSX here so vitest (node environment) can import it directly. RoleShell
 * calls it on the client: nav items carry Lucide components, which cannot
 * cross the server/client boundary as props.
 */
const NAVS: Record<Role, NavSection[]> = {
  ADMIN: adminNav,
  PRELEVEUR: preleveurNav,
  RECEPTIONNISTE: receptionNav,
  PROGRAMMATEUR: programmationNav,
  TECHNICIEN: technicienNav,
  VALIDATEUR: [...validationNav, QUALITY_SECTION],
  // Everything the validateur opens, with the queue's two steps by name;
  // none of the administration (12/10).
  DIRECTION: [...directionNav, QUALITY_SECTION],
  GESTIONNAIRE: commercialNav,
  COMPTABLE: comptabiliteNav,
  MAGASINIER: magasinNav,
  // The client portal (PORTAIL.md §2): its own screens only.
  CLIENT: portailNav,
  // Lot 9 (D3): an account holding only one of the two new casquettes —
  // the supplier half of the magasin menu (role-navs.ts), the quality system.
  ACHATS: achatsNav,
  QUALITE: qualiteNav,
};

/** What a menu depends on besides the role. */
export type NavOptions = {
  /** Lot 5B, HA4: the portal account's client has a history of the old software. */
  portalHistory?: boolean;
  /**
   * Lot 9 (intégration S2 × S3): the account holds FICHE_CLIENT. Without it,
   * the links that only create a client record (CLIENT_RECORD_ONLY_HREFS)
   * are left out of the menu — the page would send the person back anyway.
   * Absent = true: every migrated account holds it through its standard.
   */
  clientRecords?: boolean;
};

/** Menu links whose page only creates a client record (FICHE_CLIENT, privilege-gates.ts). */
export const CLIENT_RECORD_ONLY_HREFS: readonly string[] = ["/commercial/nouveau"];

/** The menu without the links the privileges do not allow (display only — the pages still guard). */
function withoutRefusedLinks(groups: MenuGroup[], options: NavOptions): MenuGroup[] {
  if (options.clientRecords !== false) return groups;
  return groups
    .map((group) => ({
      ...group,
      sections: group.sections
        .map((section) => ({
          ...section,
          items: section.items.filter((item) => !item.href || !CLIENT_RECORD_ONLY_HREFS.includes(item.href)),
        }))
        .filter((section) => section.items.length > 0),
    }))
    .filter((group) => group.sections.length > 0);
}

/**
 * Sidebar sections of the account migrated from `role` (it holds
 * `LEGACY_CASQUETTES[role]`): today's menu of that role, unchanged by lot 9.
 */
export function navFor(role: Role, options: NavOptions = {}): NavSection[] {
  if (role === "CLIENT" && options.portalHistory) return portailNavWithHistory;
  return NAVS[role];
}

/** Caption under the logo: the role, never the space being browsed. */
export function roleLabelFor(role: Role): string {
  return ROLE_LABELS[role];
}

/**
 * Lot 9 (ROLES-MULTI-CASQUETTES.md §6) — the menu of an account from ALL
 * its casquettes, as blocks per space, and the spaces « Tous mes espaces ▾ »
 * offers (empty: no selector).
 * - A legacy bundle (every migrated account) or a lone casquette: one
 *   block, today's menu exactly, no selector.
 * - Several casquettes: the merged menu (merged-nav.ts); the selector when
 *   it spans at least two spaces.
 */
export function accountMenu(roles: RoleSet, options: NavOptions = {}): { groups: MenuGroup[]; espaces: Espace[] } {
  const { groups, espaces } = accountMenuOfCasquettes(roles, options);
  return { groups: withoutRefusedLinks(groups, options), espaces };
}

function accountMenuOfCasquettes(roles: RoleSet, options: NavOptions): { groups: MenuGroup[]; espaces: Espace[] } {
  const held = inPoleOrder(roles);
  const bundle = legacyBundleOf(held);
  if (bundle) return { groups: [{ espace: ESPACE_OF[bundle], sections: navFor(bundle, options) }], espaces: [] };
  if (held.length === 1) {
    const only = held[0];
    return { groups: [{ espace: ESPACE_OF[only], sections: SINGLE_CASQUETTE_NAV[only] ?? NAVS[only] }], espaces: [] };
  }
  const groups = mergedNav(held);
  const espaces = menuEspaces(groups);
  return { groups, espaces: espaces.length >= 2 ? espaces : [] };
}

/**
 * Caption under the logo for an account: its role's label for a legacy
 * bundle (today's caption: « Validateur », not two spaces), the label of a
 * lone casquette, « N espaces : Réception · Paramètres … » otherwise.
 */
export function accountCaption(roles: RoleSet): string {
  const bundle = legacyBundleOf(roles);
  if (bundle) return roleLabelFor(bundle);
  return rolesOf(roles).length > 0 ? casquettesCaption(roles) : "";
}
