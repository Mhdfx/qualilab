import { describe, expect, it } from "vitest";
import {
  ESPACE_CASQUETTES,
  ESPACES,
  RESTRICTED_ROLES,
  actorVia,
  auditRoles,
  benchActor,
  espaceInit,
  holdsAny,
  holdsOnly,
  narrowToEspace,
  restrictedAs,
} from "./capacity";
import {
  CASQUETTES,
  FORBIDDEN_PAIRS,
  NO_CASQUETTE_MESSAGE,
  PORTAL_EXCLUSIVE_MESSAGE,
  casquettesCaption,
  casquettesOf,
  readCasquettes,
  combinationRefusal,
  combinationWarnings,
  forbiddenWith,
  homesOf,
  principalRoleFor,
  sessionRolesOf,
} from "./casquettes";
import {
  PRIVILEGES,
  effectivePrivileges,
  forcedPrivileges,
  hasPrivilege,
  inertPrivileges,
  privilegeColumnsOf,
  standardPrivileges,
} from "./privileges";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES, ROLES, admittedBy, roleAllowed, rolesOf, type Role } from "./roles";
import { idleTimeoutFor } from "./idle-policy";
import { accountPath, landingPath } from "./password-change";

/**
 * Lot 9 — « casquettes multiples », the core (ROLES-MULTI-CASQUETTES.md §1–§3):
 * the four rule kinds (Grant, Restriction, Bench, Person), the session's
 * casquettes, the combinations, the principal role and the privileges.
 * Invented accounts only.
 */

describe("Grant — holdsAny / holdsOnly / roleAllowed / admittedBy", () => {
  it("a single role reads as before; a set opens what any of its casquettes opens", () => {
    expect(holdsAny("ADMIN", ["ADMIN"])).toBe(true);
    expect(holdsAny("VALIDATEUR", ["ADMIN"])).toBe(false);
    expect(holdsAny(["VALIDATEUR", "ADMIN"], ["ADMIN"])).toBe(true);
    expect(holdsAny([], ["ADMIN"])).toBe(false);
    expect(roleAllowed(["PRELEVEUR", "RECEPTIONNISTE"], ["RECEPTIONNISTE"])).toBe(true);
    expect(roleAllowed(["PRELEVEUR"], ["RECEPTIONNISTE"])).toBe(false);
  });

  it("admittedBy is roles ∩ allowed — an empty list means every laboratory casquette, never the portal", () => {
    expect(admittedBy(["VALIDATEUR", "QUALITE", "ADMIN"], ["VALIDATEUR", "ADMIN"])).toEqual(["VALIDATEUR", "ADMIN"]);
    expect(admittedBy(["TECHNICIEN"], [])).toEqual(["TECHNICIEN"]);
    expect(admittedBy(["CLIENT"], [])).toEqual([]);
    expect(roleAllowed("CLIENT", [])).toBe(false);
  });

  it("holdsOnly: non-empty and every casquette in the list", () => {
    expect(holdsOnly(["TECHNICIEN", "PRELEVEUR"], RESTRICTED_ROLES)).toBe(true);
    expect(holdsOnly(["TECHNICIEN", "VALIDATEUR"], RESTRICTED_ROLES)).toBe(false);
    expect(holdsOnly([], RESTRICTED_ROLES)).toBe(false);
  });

  it("rolesOf drops unknown values", () => {
    expect(rolesOf(["ADMIN", "INCONNU" as Role])).toEqual(["ADMIN"]);
    expect(rolesOf("INCONNU" as Role)).toEqual([]);
    expect(rolesOf(null)).toEqual([]);
  });
});

describe("Restriction — restrictedAs", () => {
  it("for a single role it is exactly today's `role === X`", () => {
    for (const role of ROLES) {
      expect(restrictedAs(role, "TECHNICIEN"), role).toBe(role === "TECHNICIEN");
      expect(restrictedAs(role, "PRELEVEUR"), role).toBe(role === "PRELEVEUR");
    }
  });

  it("an unrestricted casquette admitting the request lifts it", () => {
    expect(restrictedAs(["PRELEVEUR", "RECEPTIONNISTE"], "PRELEVEUR")).toBe(false);
    expect(restrictedAs(["TECHNICIEN", "VALIDATEUR"], "TECHNICIEN")).toBe(false);
  });

  it("two restricted casquettes together apply both restrictions (the most restrictive reading)", () => {
    expect(restrictedAs(["TECHNICIEN", "PRELEVEUR"], "TECHNICIEN")).toBe(true);
    expect(restrictedAs(["TECHNICIEN", "PRELEVEUR"], "PRELEVEUR")).toBe(true);
  });
});

describe("Bench — benchActor", () => {
  const session = (roles: Role[], via: Role[] = roles) => ({ id: "u-x", roles, via });

  it("a holder of TECHNICIEN works as a technician at the bench, whatever else it holds", () => {
    expect(benchActor(session(["TECHNICIEN", "ADMIN"])).via).toEqual(["TECHNICIEN"]);
    expect(benchActor(session(["TECHNICIEN", "VALIDATEUR", "QUALITE"])).via).toEqual(["TECHNICIEN"]);
  });

  it("reads `roles`, not `via`: a space declared to narrow the request cannot lift it", () => {
    expect(benchActor(session(["TECHNICIEN", "ADMIN"], ["ADMIN"])).via).toEqual(["TECHNICIEN"]);
  });

  it("a pure administrator keeps today's bench", () => {
    expect(benchActor(session(["ADMIN"])).via).toEqual(["ADMIN"]);
  });
});

describe("Person — actorVia / auditRoles", () => {
  it("an actor of before lot 9 ({ id, role }) reads as its one casquette", () => {
    expect(actorVia({ id: "u-1", role: "DIRECTION" })).toEqual(["DIRECTION"]);
    expect(actorVia({ id: "u-1", via: ["DIRECTION", "ADMIN"] })).toEqual(["DIRECTION", "ADMIN"]);
  });

  it("the journal records the capacity acted in and every admitting casquette", () => {
    expect(auditRoles(["RECEPTIONNISTE"])).toEqual({ role: "RECEPTIONNISTE", roles: ["RECEPTIONNISTE"] });
    expect(auditRoles(["VALIDATEUR", "ADMIN"])).toEqual({ role: "VALIDATEUR", roles: ["VALIDATEUR", "ADMIN"] });
    expect(auditRoles([])).toEqual({ role: null, roles: [] });
  });
});

describe("Espaces — narrowToEspace / espaceInit", () => {
  it("every casquette belongs to exactly one space", () => {
    for (const role of ROLES) {
      const spaces = ESPACES.filter((espace) => ESPACE_CASQUETTES[espace].includes(role));
      expect(spaces.length, role).toBe(1);
    }
  });

  it("only ever narrows: an unknown, missing or unheld space leaves `via` as it is", () => {
    const via: Role[] = ["PRELEVEUR", "RECEPTIONNISTE"];
    expect(narrowToEspace(via, "preleveur")).toEqual(["PRELEVEUR"]);
    expect(narrowToEspace(via, "admin")).toEqual(via);
    expect(narrowToEspace(via, "nimporte")).toEqual(via);
    expect(narrowToEspace(via, null)).toEqual(via);
    expect(narrowToEspace(["VALIDATEUR", "DIRECTION", "ADMIN"], "validation")).toEqual(["VALIDATEUR", "DIRECTION"]);
  });

  it("espaceInit declares the space and keeps the caller's headers", () => {
    const init = espaceInit("preleveur", { method: "POST", headers: { "content-type": "application/json" } });
    const headers = new Headers(init.headers);
    expect(init.method).toBe("POST");
    expect(headers.get("x-qualilab-espace")).toBe("preleveur");
    expect(headers.get("content-type")).toBe("application/json");
  });
});

describe("the session's casquettes — sessionRolesOf / readCasquettes (§1.6)", () => {
  const roles = (role: Parameters<typeof sessionRolesOf>[0], stamp: string | null, rows: string[]) =>
    sessionRolesOf(role, stamp, rows)?.roles ?? null;

  it("no UserRole row: exactly the legacy bundle of the role (an account written before lot 9 or by it during a rollback)", () => {
    for (const role of PRE_LOT9_ROLES) {
      expect(roles(role, null, []), role).toEqual(LEGACY_CASQUETTES[role]);
      expect(sessionRolesOf(role, null, []), role).toMatchObject({ rowsInForce: false, stale: false });
    }
  });

  it("rows stamped with the current role are authoritative: the principal role is NOT added, unknown values dropped", () => {
    expect(roles("VALIDATEUR", "VALIDATEUR", ["VALIDATEUR"])).toEqual(["VALIDATEUR"]);
    expect(roles("RECEPTIONNISTE", "RECEPTIONNISTE", ["PRELEVEUR", "RECEPTIONNISTE", "INCONNU"])).toEqual([
      "PRELEVEUR",
      "RECEPTIONNISTE",
    ]);
    expect(sessionRolesOf("VALIDATEUR", "VALIDATEUR", ["VALIDATEUR"])).toMatchObject({ rowsInForce: true, stale: false });
  });

  it("a role changed by the previous version (rollback) makes the rows stale: the NEW role's legacy bundle, never the former role's rights", () => {
    // Compat tester, defect 1: Magasinier → COMPTABLE by the old code.
    expect(sessionRolesOf("COMPTABLE", "MAGASINIER", ["MAGASINIER", "ACHATS"])).toEqual({
      roles: ["COMPTABLE"],
      rowsInForce: false,
      stale: true,
    });
    // Technicien → VALIDATEUR by the old code.
    expect(roles("VALIDATEUR", "TECHNICIEN", ["TECHNICIEN"])).toEqual(["VALIDATEUR", "QUALITE"]);
    // Direction → VALIDATEUR on a multi-casquette account holding both: the
    // stamp tells, although VALIDATEUR is among the rows.
    expect(roles("VALIDATEUR", "DIRECTION", ["VALIDATEUR", "DIRECTION", "QUALITE"])).toEqual(["VALIDATEUR", "QUALITE"]);
    // Rows without a stamp (written by hand) are not trusted either.
    expect(roles("RECEPTIONNISTE", null, ["RECEPTIONNISTE", "PRELEVEUR"])).toEqual(["RECEPTIONNISTE"]);
    // Old code moving an account into or out of the portal: what it meant.
    expect(roles("CLIENT", "TECHNICIEN", ["TECHNICIEN"])).toEqual(["CLIENT"]);
    expect(roles("TECHNICIEN", "CLIENT", ["CLIENT"])).toEqual(["TECHNICIEN"]);
  });

  it("fails closed: rows of unknown values only, a portal mixed with anything, a D2 pair, refuse the session", () => {
    expect(roles("ADMIN", "ADMIN", ["ADMIN", "INCONNU"])).toEqual(["ADMIN"]);
    // Stamped for its role but without it among the rows: broken by hand, refused.
    expect(sessionRolesOf("ADMIN", "ADMIN", ["INCONNU"])).toBeNull();
    expect(sessionRolesOf("ADMIN", "ADMIN", ["PRELEVEUR"])).toBeNull();
    expect(sessionRolesOf("CLIENT", "CLIENT", ["CLIENT", "ADMIN"])).toBeNull();
    expect(roles("CLIENT", "CLIENT", ["CLIENT"])).toEqual(["CLIENT"]);
    // D2 backstop (a race or a hand-written row): never a blind bench lost.
    expect(sessionRolesOf("RECEPTIONNISTE", "RECEPTIONNISTE", ["RECEPTIONNISTE", "TECHNICIEN"])).toBeNull();
    expect(sessionRolesOf("GESTIONNAIRE", "GESTIONNAIRE", ["GESTIONNAIRE", "TECHNICIEN"])).toBeNull();
    expect(readCasquettes("INCONNU", "INCONNU", ["INCONNU"]).roles).toEqual([]);
  });

  it("casquettesOf reads another account the same way", () => {
    expect(casquettesOf({ role: "MAGASINIER", habilitationsRole: null, roleGrants: [] })).toEqual(["MAGASINIER", "ACHATS"]);
    expect(casquettesOf({ role: "MAGASINIER", habilitationsRole: "MAGASINIER", roleGrants: [{ role: "MAGASINIER" }] })).toEqual([
      "MAGASINIER",
    ]);
    expect(casquettesOf({ role: "INCONNU", habilitationsRole: null, roleGrants: [] })).toEqual([]);
  });

  it("the legacy bundles only add the two new casquettes, to the roles that did their work", () => {
    for (const role of PRE_LOT9_ROLES) {
      const extra = LEGACY_CASQUETTES[role].filter((r) => r !== role);
      expect(LEGACY_CASQUETTES[role][0], role).toBe(role);
      for (const r of extra) expect(["ACHATS", "QUALITE"], role).toContain(r);
    }
    expect(LEGACY_CASQUETTES.MAGASINIER).toEqual(["MAGASINIER", "ACHATS"]);
    expect(LEGACY_CASQUETTES.VALIDATEUR).toEqual(["VALIDATEUR", "QUALITE"]);
    expect(LEGACY_CASQUETTES.DIRECTION).toEqual(["DIRECTION", "QUALITE"]);
  });
});

describe("ISO (c) — the combinations an account may hold", () => {
  it("refuses none, the portal with anything, and the D2 pairs — in French", () => {
    expect(combinationRefusal([])).toBe(NO_CASQUETTE_MESSAGE);
    expect(combinationRefusal(["CLIENT", "ADMIN"])).toBe(PORTAL_EXCLUSIVE_MESSAGE);
    for (const pair of FORBIDDEN_PAIRS) {
      expect(combinationRefusal([pair.a, pair.b])).toBe(pair.message);
      expect(pair.message).toMatch(/aveugle/);
    }
    expect(combinationRefusal(["TECHNICIEN", "RECEPTIONNISTE"])).not.toBeNull();
    expect(combinationRefusal(["TECHNICIEN", "GESTIONNAIRE"])).not.toBeNull();
  });

  it("accepts every single casquette and the sensitive pairs, with their warnings", () => {
    for (const role of ROLES) expect(combinationRefusal([role]), role).toBeNull();
    expect(combinationRefusal(["TECHNICIEN", "VALIDATEUR"])).toBeNull();
    expect(combinationWarnings(["TECHNICIEN", "VALIDATEUR"]).join(" ")).toMatch(/Auto-validation bloquée/);
    expect(combinationWarnings(["PRELEVEUR", "RECEPTIONNISTE"]).join(" ")).toMatch(/30 minutes/);
    expect(combinationWarnings(["VALIDATEUR"])).toEqual([]);
    // Security review 08/12 (finding 3): ADMIN opens /reception, /commercial
    // and the clients list — Technicien + Administrateur is warned like the others.
    expect(combinationWarnings(["TECHNICIEN", "ADMIN"]).join(" ")).toMatch(/voit les clients sur ses autres écrans/);
  });

  it("forbiddenWith: the portal greys everything, the technician its D2 partners", () => {
    expect(forbiddenWith("CLIENT")).toHaveLength(ROLES.length - 1);
    expect(forbiddenWith("TECHNICIEN").sort()).toEqual(["CLIENT", "GESTIONNAIRE", "RECEPTIONNISTE"]);
    expect(forbiddenWith("ADMIN")).toEqual(["CLIENT"]);
  });
});

describe("the principal casquette (User.role) and the homes", () => {
  it("a single pre-lot-9 role stays the principal — a rollback reads every such account", () => {
    for (const role of PRE_LOT9_ROLES) expect(principalRoleFor(LEGACY_CASQUETTES[role], null), role).toBe(role);
  });

  it("the chosen home when it is a pre-lot-9 casquette, else the first pre-lot-9 one", () => {
    expect(principalRoleFor(["RECEPTIONNISTE", "PRELEVEUR"], "RECEPTIONNISTE")).toBe("RECEPTIONNISTE");
    expect(principalRoleFor(["RECEPTIONNISTE", "PRELEVEUR"], null)).toBe("PRELEVEUR");
    expect(principalRoleFor(["QUALITE", "VALIDATEUR"], "QUALITE")).toBe("VALIDATEUR");
    expect(principalRoleFor(["ACHATS", "QUALITE"], "QUALITE")).toBe("QUALITE");
    expect(principalRoleFor(["ACHATS"], null)).toBe("ACHATS");
    expect(() => principalRoleFor([], null)).toThrow();
  });

  it("homes and caption", () => {
    expect(homesOf(["ACHATS"]).map((home) => home.href)).toEqual(["/magasin"]);
    expect(homesOf(["QUALITE"]).map((home) => home.href)).toEqual(["/qualite"]);
    expect(casquettesCaption(["ADMIN"])).toBe("Administrateur");
    expect(casquettesCaption(["PRELEVEUR", "RECEPTIONNISTE"])).toMatch(/^2 espaces : /);
    expect(CASQUETTES.map((c) => c.role).sort()).toEqual([...ROLES].sort());
  });

  it("the portal's « Mon compte » is for an account that is exactly [CLIENT]", () => {
    expect(accountPath(["CLIENT"])).toBe("/portail/compte");
    expect(accountPath("CLIENT")).toBe("/portail/compte");
    expect(accountPath(["ADMIN"])).toBe("/compte");
  });

  it("the landing page is the account's home casquette", () => {
    expect(landingPath({ role: "PRELEVEUR", roles: ["PRELEVEUR", "RECEPTIONNISTE"], homeRole: "RECEPTIONNISTE", mustChangePassword: false })).toBe(
      "/reception"
    );
    expect(landingPath({ role: "PRELEVEUR", mustChangePassword: false })).toBe("/preleveur");
  });
});

describe("idle timeout — exempt only when every casquette is the préleveur's", () => {
  it("as before for a single role; the shortest bound wins with another casquette", () => {
    expect(idleTimeoutFor("PRELEVEUR")).toBeNull();
    expect(idleTimeoutFor(["PRELEVEUR"])).toBeNull();
    expect(idleTimeoutFor(["PRELEVEUR", "RECEPTIONNISTE"])).not.toBeNull();
    expect(idleTimeoutFor("TECHNICIEN")).not.toBeNull();
    expect(idleTimeoutFor([])).not.toBeNull();
  });
});

describe("privileges", () => {
  it("the standard of a single pre-lot-9 role is exactly what that role allowed (§1.5)", () => {
    expect([...standardPrivileges("ADMIN")].sort()).toEqual([...PRIVILEGES].sort());
    expect([...standardPrivileges("TECHNICIEN")]).toEqual([]);
    expect([...standardPrivileges("COMPTABLE")].sort()).toEqual(["EXPORTS", "PRIX"]);
    expect([...standardPrivileges("CLIENT")]).toEqual([]);
  });

  it("a stored column wins over the standard; forced ones cannot be unticked; the portal holds none", () => {
    expect(effectivePrivileges(["VALIDATEUR"], { privExports: false }).has("EXPORTS")).toBe(false);
    expect(effectivePrivileges(["TECHNICIEN"], { privExports: true }).has("EXPORTS")).toBe(true);
    expect(effectivePrivileges(["COMPTABLE"], { privPrices: false }).has("PRIX")).toBe(true);
    expect([...effectivePrivileges(["ADMIN"], { privPrices: false, privClientRecords: false, privReportSend: false, privExports: false })].sort()).toEqual(
      [...PRIVILEGES].sort()
    );
    expect(effectivePrivileges(["CLIENT"], { privPrices: true }).size).toBe(0);
    expect([...forcedPrivileges(["GESTIONNAIRE"])]).toEqual(["PRIX"]);
  });

  it("the union over the casquettes", () => {
    expect([...standardPrivileges(["PRELEVEUR", "COMPTABLE"])].sort()).toEqual(["EXPORTS", "FICHE_CLIENT", "PRIX"]);
  });

  it("hasPrivilege / privilegeColumnsOf / inertPrivileges", () => {
    expect(hasPrivilege({ privileges: new Set(["PRIX"] as const) }, "PRIX")).toBe(true);
    expect(privilegeColumnsOf(new Set(["PRIX", "EXPORTS"] as const))).toEqual({
      privPrices: true,
      privClientRecords: false,
      privReportSend: false,
      privExports: true,
    });
    expect(inertPrivileges(["TECHNICIEN"], { commercialResendsReports: false }).has("PRIX")).toBe(true);
    expect(inertPrivileges(["GESTIONNAIRE"], { commercialResendsReports: false }).has("ENVOI_RAPPORTS")).toBe(true);
    expect(inertPrivileges(["GESTIONNAIRE"], { commercialResendsReports: true }).has("ENVOI_RAPPORTS")).toBe(false);
    expect(inertPrivileges(["CLIENT"], { commercialResendsReports: true }).size).toBe(PRIVILEGES.length);
  });
});

describe("lot 9 closing — the visit's client search declares its space (matrix tester, Technicien + Préleveur)", () => {
  it("ClientPicker sends the space when given one, and « Nouvelle visite » gives « preleveur »", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const picker = read("../components/commercial/ClientPicker.tsx");
    expect(picker).toMatch(/espace \? espaceInit\(espace, init\) : init/);
    const visit = read("../components/preleveur/VisitForm.tsx");
    // Other props may come first (`id="visit-client"`, the sweep's error focus).
    expect(visit).toMatch(/<ClientPicker\b[^>]*\sespace="preleveur"/);
  });
});

describe("lot 9 closing — the editor's sticky band never hides the keyboard focus (mobile tester, DES-S11 / IPH-S9)", () => {
  it("the whole casquette card clears the band, instantly (the page scrolls smoothly); the warnings stay ≤ 15vh on phones", async () => {
    const { readFileSync } = await import("node:fs");
    const editor = readFileSync(new URL("../components/admin/HabilitationsEditor.tsx", import.meta.url), "utf8");
    expect(editor).toMatch(/const shown = target\.closest\("label"\) \?\? target;/);
    expect(editor).toMatch(/scrollBy\(\{ top: hidden \+ 12, behavior: "instant" \}\)/);
    expect(editor).toMatch(/max-h-\[15vh\][^"]*sm:max-h-none/);
    // Keyboard focus only: a tap must never scroll its own target away (the click would be lost).
    expect(editor).toMatch(/band\.contains\(target\) \|\| !target\.matches\(":focus-visible"\)\) return;/);
  });
});
