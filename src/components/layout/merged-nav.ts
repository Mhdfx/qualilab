import { Search, User } from "lucide-react";
import { holdsAny, isEspace, type Espace } from "@/lib/capacity";
import { ESPACE_LABELS, espacesOf, inPoleOrder } from "@/lib/casquettes";
import { LEGACY_CASQUETTES, ROLES, rolesOf, type Role, type RoleSet } from "@/lib/roles";
import type { NavItem, NavSection } from "./nav-types";
import { adminNav } from "./admin-nav";
import { preleveurNav } from "./preleveur-nav";
import { programmationNav } from "./programmation-nav";
import {
  achatsNav,
  commercialNav,
  comptabiliteNav,
  directionNav,
  qualiteNav,
  receptionNav,
  stockNav,
  technicienNav,
  validationNav,
} from "./role-navs";

/**
 * Lot 9, slice S2 — the menu of an account holding several casquettes
 * (ROLES-MULTI-CASQUETTES.md §6, the lab's PDF of 06/12: « le menu de
 * gauche fusionne les menus de toutes les casquettes cochées »).
 *
 * Pure (no JSX, no server import): vitest imports it directly, RoleShell
 * calls it on the client (nav items carry Lucide components).
 *
 * Every account migrated from one role holds exactly that role's legacy
 * bundle (`LEGACY_CASQUETTES`) and keeps today's menu, untouched
 * (`legacyBundleOf`, nav-for-role.ts). Only an account an administrator
 * gave several casquettes gets the merged menu below.
 */

/** A block of the merged menu: the sections of one space, or the common links (`espace` null). */
export type MenuGroup = { espace: Espace | null; sections: NavSection[] };

/**
 * The role whose pre-lot-9 account holds exactly these casquettes, or null.
 * [VALIDATEUR, QUALITE] is a migrated validateur, [MAGASINIER, ACHATS] a
 * migrated magasinier, [RECEPTIONNISTE] a réceptionniste. [VALIDATEUR]
 * alone (a new account without the quality casquette) is no bundle.
 */
export function legacyBundleOf(roles: RoleSet): Role | null {
  const held = new Set(rolesOf(roles));
  if (held.size === 0) return null;
  for (const role of ROLES) {
    const bundle = LEGACY_CASQUETTES[role];
    if (bundle.length === held.size && bundle.every((r) => held.has(r))) return role;
  }
  return null;
}

/**
 * The menu of ONE casquette held alone without being a legacy bundle
 * (only possible for these three: their pre-lot-9 role came with a second
 * casquette). Its own half, under today's section titles.
 */
export const SINGLE_CASQUETTE_NAV: Partial<Record<Role, NavSection[]>> = {
  VALIDATEUR: validationNav,
  DIRECTION: directionNav,
  MAGASINIER: stockNav,
};

const SEARCH_HREF = "/recherche";
const ACCOUNT_HREF = "/compte";
const BENCH_SHEET_HREF = "/api/bench-sheet";

/**
 * The casquettes `/recherche` admits (recherche/layout.tsx — pinned by
 * merged-nav.test.ts): « Recherche des analyses » is listed once, in
 * « Commun », only for an account holding one of them.
 */
export const SEARCH_CASQUETTES: readonly Role[] = [
  "RECEPTIONNISTE",
  "PROGRAMMATEUR",
  "TECHNICIEN",
  "VALIDATEUR",
  "DIRECTION",
  "GESTIONNAIRE",
  "COMPTABLE",
  "ADMIN",
];

const SEARCH_ITEM: NavItem = { label: "Recherche des analyses", href: SEARCH_HREF, icon: Search };
const ACCOUNT_ITEM: NavItem = { label: "Mon compte", href: ACCOUNT_HREF, icon: User };

/** Title of the last block. */
export const COMMON_TITLE = "Commun";

function itemsOf(sections: NavSection[]): NavItem[] {
  return sections.flatMap((section) => section.items);
}

/**
 * The bench sheet declares the space it is printed for (`?espace=`, read by
 * api/bench-sheet: it can only narrow the casquettes) — a technician who is
 * also responsable des paramètres gets both sheets, each in its section.
 */
function withSheetEspace(items: NavItem[], espace: Espace): NavItem[] {
  return items.map((item) =>
    item.href === BENCH_SHEET_HREF ? { ...item, href: `${BENCH_SHEET_HREF}?espace=${espace}` } : item
  );
}

/** The links of one space for these casquettes (the search and « Mon compte » go to « Commun »). */
function espaceItems(espace: Espace, held: readonly Role[]): NavItem[] {
  const items = ((): NavItem[] => {
    switch (espace) {
      case "preleveur":
        return itemsOf(preleveurNav);
      case "reception":
        return itemsOf(receptionNav);
      case "programmation":
        return withSheetEspace(itemsOf(programmationNav), "programmation");
      case "technicien":
        return withSheetEspace(itemsOf(technicienNav), "technicien");
      case "validation":
        // The Direction's queue names both steps; it includes the technical one.
        return itemsOf(held.includes("DIRECTION") ? directionNav : validationNav);
      case "qualite":
        return itemsOf(qualiteNav);
      case "commercial":
        return itemsOf(commercialNav);
      case "comptabilite":
        return itemsOf(comptabiliteNav);
      case "achats":
        return itemsOf(achatsNav);
      case "magasin":
        return itemsOf(stockNav);
      // The administration is merged as a whole (`mergedNav`); the portal is
      // never combined with anything (invariant 2).
      case "admin":
      case "portail":
        return [];
    }
  })();
  return items.filter((item) => item.href !== SEARCH_HREF && item.href !== ACCOUNT_HREF);
}

/**
 * The merged menu of a set of casquettes, one block per space:
 * - with ADMIN, the administration menu first, whole (it already opens
 *   every space but the préleveur's); the other spaces then only add what
 *   it lacks;
 * - then one section per space in pôle order (Prélèvement → Réception →
 *   Paramètres → Paillasse → Validation → Qualité & ONSSA → Commercial →
 *   Ventes → Achats fournisseurs → Stock), titled with the space and
 *   starting with its own « Tableau de bord »;
 * - last, « Commun »: « Recherche des analyses » once, and « Mon compte »
 *   when the préleveur's menu had it.
 * A link already listed is never repeated (first occurrence wins, by href);
 * a block left empty is dropped.
 */
export function mergedNav(roles: RoleSet): MenuGroup[] {
  const held = inPoleOrder(roles);
  const seen = new Set<string>();
  const fresh = (items: NavItem[]) =>
    items.filter((item) => {
      if (!item.href) return true;
      if (seen.has(item.href)) return false;
      seen.add(item.href);
      return true;
    });

  const groups: MenuGroup[] = [];
  if (held.includes("ADMIN")) {
    const sections = adminNav.map((section, index) => ({
      // « Menu principal » would not say whose: the space's name.
      title: index === 0 ? ESPACE_LABELS.admin : section.title,
      items: fresh(section.items),
    }));
    groups.push({ espace: "admin", sections });
  }

  for (const espace of espacesOf(held)) {
    if (espace === "admin" || espace === "portail") continue;
    const items = fresh(espaceItems(espace, held));
    if (items.length > 0) groups.push({ espace, sections: [{ title: ESPACE_LABELS[espace], items }] });
  }

  const common = fresh([
    ...(holdsAny(held, SEARCH_CASQUETTES) ? [SEARCH_ITEM] : []),
    ...(held.includes("PRELEVEUR") ? [ACCOUNT_ITEM] : []),
  ]);
  if (common.length > 0) groups.push({ espace: null, sections: [{ title: COMMON_TITLE, items: common }] });
  return groups;
}

/** The spaces the « Tous mes espaces » selector offers: those with a block, in menu order. */
export function menuEspaces(groups: readonly MenuGroup[]): Espace[] {
  return groups.flatMap((group) => (group.espace ? [group.espace] : []));
}

/**
 * The sidebar's sections under a filter: every block for « Tous mes
 * espaces » (null, or a space the menu does not offer), else that space's
 * block plus « Commun ». Display only — never an access decision.
 */
export function filterMenu(groups: readonly MenuGroup[], espace: Espace | null): NavSection[] {
  const offered = espace !== null && groups.some((group) => group.espace === espace);
  return groups
    .filter((group) => !offered || group.espace === espace || group.espace === null)
    .flatMap((group) => group.sections);
}

/** « Tous mes espaces ▾ »: its cookie (display only, read by shell-user.ts so the first render is right). */
export const ESPACE_COOKIE = "qlb_espace";
/** One year, in seconds. */
export const ESPACE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
/** The cookie's value for « Tous mes espaces ». */
export const ALL_ESPACES = "tous";

/**
 * The filter a cookie value asks for, validated against the account: a
 * space its merged menu offers, else null (« Tous mes espaces »): an
 * unknown value, a space the account does not hold (another person on the
 * same computer), or an account with fewer than two spaces.
 */
export function espaceFilterFrom(value: string | null | undefined, offered: readonly Espace[]): Espace | null {
  if (offered.length < 2 || !isEspace(value)) return null;
  return offered.includes(value) ? value : null;
}

/** The `document.cookie` assignment that remembers the filter (null = « Tous mes espaces »). */
export function espaceCookie(espace: Espace | null): string {
  return `${ESPACE_COOKIE}=${espace ?? ALL_ESPACES}; Path=/; Max-Age=${ESPACE_COOKIE_MAX_AGE}; SameSite=Lax`;
}
