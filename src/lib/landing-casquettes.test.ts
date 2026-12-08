import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { landingPath } from "@/lib/password-change";
import { homesOf } from "@/lib/casquettes";
import { LEGACY_CASQUETTES, ROLES, ROLE_HOME, type Role } from "@/lib/roles";
import { accountMenu } from "@/components/layout/nav-for-role";
import { filterMenu } from "@/components/layout/merged-nav";

/**
 * Lot 9, slice S2 (ROLES-MULTI-CASQUETTES.md §6) — where an account lands:
 * the sign-in form goes to « / », « / » and /login redirect to
 * `landingPath(session)` = the home of the « Accueil principal »
 * (`homeRole`), and that home is always the dashboard one of the menu's
 * sections starts with.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

function account(roles: readonly Role[], homeRole: Role, mustChangePassword = false) {
  return { role: roles[0], roles, homeRole, mustChangePassword };
}

describe("landing: every migrated account lands where it does today", () => {
  it("the home of its role, for each of the 13 legacy bundles", () => {
    for (const role of ROLES) {
      expect(landingPath(account(LEGACY_CASQUETTES[role], role)), role).toBe(ROLE_HOME[role]);
      // An account read before lot 9 (no casquettes, no homeRole in the session).
      expect(landingPath({ role, mustChangePassword: false }), role).toBe(ROLE_HOME[role]);
    }
  });

  it("« Mon compte » while the password must be changed (Q81) — the portal's own for a client", () => {
    expect(landingPath(account(["RECEPTIONNISTE", "PROGRAMMATEUR"], "PROGRAMMATEUR", true))).toBe("/compte");
    expect(landingPath(account(["CLIENT"], "CLIENT", true))).toBe("/portail/compte");
  });
});

describe("landing: a multi-casquette account lands on its « Accueil principal »", () => {
  it("whichever casquette the administrator chose, not the principal role", () => {
    const roles: Role[] = ["RECEPTIONNISTE", "PROGRAMMATEUR"];
    expect(landingPath(account(roles, "RECEPTIONNISTE"))).toBe("/reception");
    expect(landingPath(account(roles, "PROGRAMMATEUR"))).toBe("/programmation");
    expect(landingPath(account(["COMPTABLE", "ACHATS"], "ACHATS"))).toBe("/magasin");
    expect(landingPath(account(["VALIDATEUR", "QUALITE", "GESTIONNAIRE"], "QUALITE"))).toBe("/qualite");
    expect(landingPath(account(["ADMIN", "PRELEVEUR"], "PRELEVEUR"))).toBe("/preleveur");
  });

  it("each home the editor offers is a dashboard the merged menu links (one per section)", () => {
    const sets: Role[][] = [
      ["RECEPTIONNISTE", "PROGRAMMATEUR"],
      ["COMPTABLE", "ACHATS"],
      ["DIRECTION", "VALIDATEUR", "QUALITE"],
      ["TECHNICIEN", "PRELEVEUR"],
      ["GESTIONNAIRE", "VALIDATEUR", "QUALITE"],
      ["ADMIN", "PRELEVEUR"],
      ["COMPTABLE", "ACHATS", "MAGASINIER"],
    ];
    for (const roles of sets) {
      const linked = filterMenu(accountMenu(roles).groups, null)
        .flatMap((section) => section.items)
        .map((item) => item.href);
      for (const home of homesOf(roles)) {
        expect(linked, `${roles.join("+")} → ${home.href}`).toContain(home.href);
        expect(landingPath(account(roles, home.role))).toBe(home.href);
      }
    }
  });
});

describe("landing: the redirect path is wired through `landingPath`", () => {
  it("the sign-in form hands over to « / » (the server resolves the landing)", () => {
    expect(read("../components/LoginForm.tsx")).toContain('router.push("/")');
  });

  it("« / » and /login redirect a signed-in account to `landingPath(session)`", () => {
    expect(read("../app/page.tsx")).toContain("redirect(landingPath(session))");
    expect(read("../app/login/page.tsx")).toContain("redirect(landingPath(session))");
  });

  it("a space the account does not hold sends it to its landing too (the page guard)", () => {
    expect(read("./auth.ts")).toMatch(/if \(!roleAllowed\(session\.roles, allowed\)\) \{[\s\S]{0,300}redirect\(landingPath\(session\)\)/);
  });
});
