import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ESPACES, type Espace } from "@/lib/capacity";
import { ESPACE_LABELS, combinationRefusal } from "@/lib/casquettes";
import { LAB_ROLES, LEGACY_CASQUETTES, ROLES, ROLE_HOME, ROLE_LABELS, type Role } from "@/lib/roles";
import { accountCaption, accountMenu, navFor } from "./nav-for-role";
import {
  ALL_ESPACES,
  COMMON_TITLE,
  ESPACE_COOKIE,
  SEARCH_CASQUETTES,
  espaceCookie,
  espaceFilterFrom,
  filterMenu,
  legacyBundleOf,
  mergedNav,
} from "./merged-nav";
import { achatsNav, directionNav, magasinNav, stockNav, validationNav } from "./role-navs";
import type { NavSection } from "./nav-types";

function hrefs(sections: NavSection[]) {
  return sections.flatMap((section) => section.items).flatMap((item) => (item.href ? [item.href] : []));
}

function sectionsOf(roles: readonly Role[], espace: Espace | null = null) {
  return filterMenu(accountMenu(roles).groups, espace);
}

/** Every pair, triple… of lab casquettes the editor lets an administrator save (D2 and the portal excluded). */
function savableSets(maxSize: number): Role[][] {
  const out: Role[][] = [];
  const walk = (start: number, current: Role[]) => {
    if (current.length >= 2 && combinationRefusal(current) === null) out.push([...current]);
    if (current.length === maxSize) return;
    for (let i = start; i < LAB_ROLES.length; i++) walk(i + 1, [...current, LAB_ROLES[i]]);
  };
  walk(0, []);
  return out;
}

/**
 * Who opens the space of a menu link (its first path segment): each space
 * layout's guard — ADMIN everywhere but the préleveur's — with /qualite and
 * /magasin as the casquette split makes them (slice S3: [QUALITE, ADMIN],
 * [MAGASINIER, ACHATS, ADMIN]).
 */
const SEGMENT_OPENERS: Record<string, readonly Role[]> = {
  preleveur: ["PRELEVEUR"],
  reception: ["RECEPTIONNISTE", "ADMIN"],
  programmation: ["PROGRAMMATEUR", "ADMIN"],
  technicien: ["TECHNICIEN", "ADMIN"],
  validation: ["VALIDATEUR", "DIRECTION", "ADMIN"],
  qualite: ["QUALITE", "ADMIN"],
  commercial: ["GESTIONNAIRE", "ADMIN"],
  comptabilite: ["COMPTABLE", "ADMIN"],
  magasin: ["MAGASINIER", "ACHATS", "ADMIN"],
  admin: ["ADMIN"],
  recherche: SEARCH_CASQUETTES,
  compte: LAB_ROLES,
  // The bench sheet (api/bench-sheet's guard).
  api: ["PROGRAMMATEUR", "TECHNICIEN", "VALIDATEUR", "DIRECTION", "ADMIN"],
};

describe("legacyBundleOf: the account as migrated from one role", () => {
  it("recognises every role's legacy bundle, in any order", () => {
    for (const role of ROLES) {
      expect(legacyBundleOf(LEGACY_CASQUETTES[role]), role).toBe(role);
      expect(legacyBundleOf([...LEGACY_CASQUETTES[role]].reverse()), role).toBe(role);
    }
  });

  it("is null for a lone casquette whose role came with a second one, for a mix, and for nothing", () => {
    expect(legacyBundleOf(["VALIDATEUR"])).toBeNull();
    expect(legacyBundleOf(["DIRECTION"])).toBeNull();
    expect(legacyBundleOf(["MAGASINIER"])).toBeNull();
    expect(legacyBundleOf(["RECEPTIONNISTE", "PROGRAMMATEUR"])).toBeNull();
    expect(legacyBundleOf(["VALIDATEUR", "QUALITE", "DIRECTION"])).toBeNull();
    expect(legacyBundleOf([])).toBeNull();
  });
});

describe("accountMenu: every migrated account keeps today's sidebar exactly", () => {
  it("gives each role's legacy bundle today's menu (deep-equal), with no selector", () => {
    for (const role of ROLES) {
      const menu = accountMenu(LEGACY_CASQUETTES[role]);
      expect(filterMenu(menu.groups, null), role).toEqual(navFor(role));
      expect(menu.espaces, role).toEqual([]);
    }
  });

  it("keeps the portal's history entry (lot 5B, HA4)", () => {
    expect(filterMenu(accountMenu(["CLIENT"], { portalHistory: true }).groups, null)).toEqual(
      navFor("CLIENT", { portalHistory: true })
    );
  });

  it("keeps today's caption: the role's label, never « 2 espaces »", () => {
    for (const role of ROLES) expect(accountCaption(LEGACY_CASQUETTES[role]), role).toBe(ROLE_LABELS[role]);
  });

  it("ignores a stale filter for a one-space account", () => {
    const menu = accountMenu(LEGACY_CASQUETTES.VALIDATEUR);
    expect(filterMenu(menu.groups, "qualite")).toEqual(navFor("VALIDATEUR"));
  });
});

describe("accountMenu: a lone casquette that is no legacy bundle", () => {
  it("[VALIDATEUR] (a new account without the quality casquette): validation only", () => {
    expect(sectionsOf(["VALIDATEUR"])).toEqual(validationNav);
    expect(hrefs(sectionsOf(["VALIDATEUR"])).some((h) => h.startsWith("/qualite"))).toBe(false);
    expect(accountCaption(["VALIDATEUR"])).toBe(ROLE_LABELS.VALIDATEUR);
  });

  it("[DIRECTION]: the Direction's queue only", () => {
    expect(sectionsOf(["DIRECTION"])).toEqual(directionNav);
  });

  it("[MAGASINIER] (D3): the stock half, no supplier screen", () => {
    expect(sectionsOf(["MAGASINIER"])).toEqual(stockNav);
    const all = hrefs(sectionsOf(["MAGASINIER"]));
    expect(all.filter((h) => /fournisseur|factur|paiement/.test(h))).toEqual([]);
  });

  it("[ACHATS] (D3): the supplier half, no stock screen", () => {
    expect(sectionsOf(["ACHATS"])).toEqual(achatsNav);
    const all = hrefs(sectionsOf(["ACHATS"]));
    expect(all.some((h) => h.startsWith("/magasin/stock"))).toBe(false);
  });

  it("splits the magasin menu without losing or moving a link", () => {
    expect(new Set([...hrefs(stockNav), ...hrefs(achatsNav)])).toEqual(new Set(hrefs(magasinNav)));
  });
});

describe("mergedNav: the menu of several casquettes", () => {
  it("« Accueil & Programmation »: one section per space, each with its own dashboard, then « Commun »", () => {
    const menu = accountMenu(["RECEPTIONNISTE", "PROGRAMMATEUR"]);
    const sections = filterMenu(menu.groups, null);
    expect(sections.map((s) => s.title)).toEqual(["Réception", "Paramètres", COMMON_TITLE]);
    expect(sections[0].items[0]).toMatchObject({ label: "Tableau de bord", href: "/reception" });
    expect(sections[1].items[0]).toMatchObject({ label: "Tableau de bord", href: "/programmation" });
    expect(hrefs(sections)).toContain("/programmation/familles");
    expect(hrefs(sections)).toContain("/api/bench-sheet?espace=programmation");
    expect(sections.at(-1)).toMatchObject({ title: COMMON_TITLE });
    expect(hrefs([sections.at(-1)!])).toEqual(["/recherche"]);
    expect(menu.espaces).toEqual(["reception", "programmation"]);
    expect(accountCaption(["RECEPTIONNISTE", "PROGRAMMATEUR"])).toBe("2 espaces : Réception · Paramètres");
  });

  it("never repeats a link, lists « Recherche des analyses » once, and keeps the spaces in pôle order", () => {
    for (const set of savableSets(3)) {
      const sections = sectionsOf(set);
      const all = hrefs(sections);
      expect(new Set(all).size, set.join("+")).toBe(all.length);
      expect(all.filter((h) => h === "/recherche").length, set.join("+")).toBeLessThanOrEqual(1);
      const order: Espace[] = accountMenu(set).groups.flatMap((g) => (g.espace && g.espace !== "admin" ? [g.espace] : []));
      const poleOrder = ESPACES.filter((e) => order.includes(e));
      expect(order, set.join("+")).toEqual(poleOrder);
    }
  });

  it("offers the search only to an account /recherche admits", () => {
    expect(hrefs(sectionsOf(["QUALITE", "ACHATS"]))).not.toContain("/recherche");
    expect(hrefs(sectionsOf(["PRELEVEUR", "MAGASINIER"]))).not.toContain("/recherche");
    expect(hrefs(sectionsOf(["PRELEVEUR", "RECEPTIONNISTE"]))).toContain("/recherche");
  });

  it("pins the search's casquettes to /recherche's own guard", () => {
    const layout = readFileSync(fileURLToPath(new URL("../../app/recherche/layout.tsx", import.meta.url)), "utf8");
    const guard = /requireRole\(([^)]*)\)/.exec(layout)?.[1] ?? "";
    const listed = [...guard.matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
    expect([...listed].sort()).toEqual([...SEARCH_CASQUETTES].sort());
  });

  it("never links a space none of the casquettes opens", () => {
    for (const set of savableSets(3)) {
      for (const href of hrefs(sectionsOf(set))) {
        const segment = href.split(/[?#]/)[0].split("/")[1];
        const openers = SEGMENT_OPENERS[segment];
        expect(openers, href).toBeDefined();
        expect(set.some((role) => openers.includes(role)), `${set.join("+")} → ${href}`).toBe(true);
      }
    }
  });

  it("never offers an invoice, a price list or the catalogue without a billing casquette", () => {
    const BILLING = /^\/(comptabilite|commercial|admin\/factures|admin\/catalogue|api\/invoices)(\/|$|\?|#)/;
    for (const set of savableSets(3).filter((s) => !s.some((r) => ["COMPTABLE", "GESTIONNAIRE", "ADMIN"].includes(r)))) {
      expect(hrefs(sectionsOf(set)).filter((h) => BILLING.test(h)), set.join("+")).toEqual([]);
    }
  });

  it("starts each space's section with that space's own dashboard (different hrefs)", () => {
    const set: Role[] = ["PRELEVEUR", "VALIDATEUR", "QUALITE", "COMPTABLE", "ACHATS"];
    const groups = accountMenu(set).groups.filter((g) => g.espace !== null);
    expect(groups.map((g) => g.sections[0].title)).toEqual(
      ["preleveur", "validation", "qualite", "comptabilite", "achats"].map((e) => ESPACE_LABELS[e as Espace])
    );
    const first = groups.map((g) => g.sections[0].items[0]);
    expect(first.map((i) => i.href)).toEqual(["/preleveur", "/validation", "/qualite", "/comptabilite", "/magasin"]);
    for (const [i, role] of (["PRELEVEUR", "VALIDATEUR", "QUALITE", "COMPTABLE", "ACHATS"] as const).entries()) {
      expect(first[i].href).toBe(ROLE_HOME[role]);
    }
  });

  it("Direction / Suppléant (Direction + Validateur + Qualité): the Direction's two steps, the quality system, the search", () => {
    const sections = sectionsOf(["DIRECTION", "VALIDATEUR", "QUALITE"]);
    expect(sections.map((s) => s.title)).toEqual(["Validation", "Qualité & ONSSA", COMMON_TITLE]);
    expect(hrefs(sections)).toEqual([...hrefs(directionNav).filter((h) => h !== "/recherche"), "/qualite", "/qualite/metrologie", "/qualite/temperatures", "/qualite/eil", "/qualite/onssa", "/recherche"]);
  });

  it("Comptabilité générale (Ventes + Achats): the sales, then the supplier half", () => {
    const sections = sectionsOf(["COMPTABLE", "ACHATS"]);
    expect(sections.map((s) => s.title)).toEqual(["Ventes", "Achats fournisseurs", COMMON_TITLE]);
    expect(hrefs(sections)).not.toContain("/magasin/stock");
  });

  it("Achats + Stock with another casquette: the two halves rebuild today's magasin links once", () => {
    const all = hrefs(sectionsOf(["COMPTABLE", "ACHATS", "MAGASINIER"]));
    expect(all.filter((h) => h.startsWith("/magasin")).sort()).toEqual(hrefs(magasinNav).sort());
  });

  it("Technicien + Responsable paramètres: each bench sheet declares its space", () => {
    const all = hrefs(sectionsOf(["TECHNICIEN", "PROGRAMMATEUR"]));
    expect(all).toContain("/api/bench-sheet?espace=technicien");
    expect(all).toContain("/api/bench-sheet?espace=programmation");
    expect(all).not.toContain("/api/bench-sheet");
  });

  it("with ADMIN: the administration menu first and whole, the other spaces only add what it lacks", () => {
    const menu = accountMenu(["ADMIN", "PRELEVEUR"]);
    const sections = filterMenu(menu.groups, null);
    expect(sections[0].title).toBe(ESPACE_LABELS.admin);
    expect(hrefs(sections).slice(0, hrefs(navFor("ADMIN")).length)).toEqual(hrefs(navFor("ADMIN")));
    expect(sections.map((s) => s.title)).toEqual([ESPACE_LABELS.admin, "Circuit des échantillons", "Gestion", "Système", "Prélèvement", COMMON_TITLE]);
    expect(hrefs(sections).filter((h) => h.startsWith("/preleveur"))).toEqual(["/preleveur", "/preleveur/nouvelle-visite", "/preleveur#visites"]);
    // The préleveur's « Mon compte » is kept; the search is already in the administration menu.
    expect(hrefs([sections.at(-1)!])).toEqual(["/compte"]);
    expect(menu.espaces).toEqual(["admin", "preleveur"]);
  });

  it("keeps, beside ADMIN, only the links the administration menu lacks", () => {
    // The administration already opens /comptabilite: the sales add their invoice screens.
    const groups = mergedNav(["ADMIN", "COMPTABLE"]);
    const ventes = groups.find((g) => g.espace === "comptabilite");
    expect(hrefs(ventes!.sections)).toEqual(["/comptabilite/factures", "/comptabilite/factures/nouvelle"]);
  });

  it("gives an account of two casquettes in one space no selector", () => {
    const menu = accountMenu(["VALIDATEUR", "DIRECTION"]);
    expect(menu.espaces).toEqual([]);
    expect(accountCaption(["VALIDATEUR", "DIRECTION"])).toBe(`${ROLE_LABELS.VALIDATEUR} · ${ROLE_LABELS.DIRECTION}`);
  });
});

describe("« Tous mes espaces ▾ »", () => {
  const groups = accountMenu(["RECEPTIONNISTE", "PROGRAMMATEUR", "COMPTABLE"]).groups;

  it("shows every space for « Tous », one space plus « Commun » otherwise", () => {
    expect(filterMenu(groups, null).map((s) => s.title)).toEqual(["Réception", "Paramètres", "Ventes", COMMON_TITLE]);
    expect(filterMenu(groups, "programmation").map((s) => s.title)).toEqual(["Paramètres", COMMON_TITLE]);
    expect(filterMenu(groups, "comptabilite").map((s) => s.title)).toEqual(["Ventes", COMMON_TITLE]);
  });

  it("reads a space the menu does not offer as « Tous »", () => {
    expect(filterMenu(groups, "magasin")).toEqual(filterMenu(groups, null));
  });

  it("validates the cookie against the account's own spaces", () => {
    const offered: Espace[] = ["reception", "programmation"];
    expect(espaceFilterFrom("programmation", offered)).toBe("programmation");
    expect(espaceFilterFrom("magasin", offered)).toBeNull();
    expect(espaceFilterFrom(ALL_ESPACES, offered)).toBeNull();
    expect(espaceFilterFrom("<script>", offered)).toBeNull();
    expect(espaceFilterFrom("", offered)).toBeNull();
    expect(espaceFilterFrom(undefined, offered)).toBeNull();
    expect(espaceFilterFrom("reception", ["reception"])).toBeNull();
  });

  it("is remembered one year on every path, readable by the shell, never sent cross-site", () => {
    expect(espaceCookie("reception")).toBe(`${ESPACE_COOKIE}=reception; Path=/; Max-Age=31536000; SameSite=Lax`);
    expect(espaceCookie(null)).toBe(`${ESPACE_COOKIE}=tous; Path=/; Max-Age=31536000; SameSite=Lax`);
    expect(espaceCookie(null)).not.toMatch(/HttpOnly/i);
  });
});

describe("the shell's wiring", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

  it("builds the menu from ALL the account's casquettes, never the principal role alone", () => {
    const shell = read("./RoleShell.tsx");
    expect(shell).toContain("accountMenu(user.roles, { portalHistory, clientRecords: user.clientRecords })");
    expect(shell).toContain("accountCaption(user.roles)");
    expect(shell).not.toMatch(/navFor\(user\.role\b/);
  });

  it("renders the selector in the desktop sidebar and in the phone drawer, from one state", () => {
    const shell = read("./DashboardShell.tsx");
    expect(shell.match(/filter=\{filter\}/g)?.length).toBe(2);
    expect(shell).toContain("document.cookie = espaceCookie(next)");
  });
});
