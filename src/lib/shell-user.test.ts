import { beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_CASQUETTES, ROLES, type Role } from "@/lib/roles";
import { ESPACE_COOKIE } from "@/components/layout/merged-nav";
import { compteHabilitations } from "@/lib/compte-habilitations";
import { effectivePrivileges, type Privilege } from "@/lib/privileges";

const cookieValue = vi.hoisted(() => ({ current: undefined as string | undefined, asked: [] as string[] }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      cookieValue.asked.push(name);
      return cookieValue.current === undefined ? undefined : { name, value: cookieValue.current };
    },
  }),
}));

const { shellUserFrom, shellUserOf } = await import("./shell-user");

function session(roles: readonly Role[], homeRole: Role = roles[0]) {
  return { name: "TEST UI L9 Personne", role: roles[0], roles, homeRole };
}

describe("shellUserFrom: the filter cookie, validated against the account", () => {
  it("keeps a space the account's merged menu offers", () => {
    const user = shellUserFrom(session(["RECEPTIONNISTE", "PROGRAMMATEUR"]), "programmation");
    expect(user.espaceFilter).toBe("programmation");
    expect(user.roles).toEqual(["RECEPTIONNISTE", "PROGRAMMATEUR"]);
    expect(user.homeRole).toBe("RECEPTIONNISTE");
  });

  it("reads « Tous mes espaces » for an unknown value, a space not held, « tous », no cookie", () => {
    const s = session(["RECEPTIONNISTE", "PROGRAMMATEUR"]);
    for (const value of ["magasin", "admin", "tous", "", "RECEPTION", undefined]) {
      expect(shellUserFrom(s, value).espaceFilter, String(value)).toBeNull();
    }
  });

  it("never filters a migrated account's menu, whatever the cookie says", () => {
    for (const role of ROLES) {
      for (const value of ["validation", "qualite", "magasin", "achats", "reception"]) {
        expect(shellUserFrom(session(LEGACY_CASQUETTES[role]), value).espaceFilter, `${role} ${value}`).toBeNull();
      }
    }
  });

  it("returns a copy of the casquettes (serializable, never the session's own array)", () => {
    const roles: Role[] = ["COMPTABLE", "ACHATS"];
    const user = shellUserFrom(session(roles), null);
    expect(user.roles).toEqual(roles);
    expect(user.roles).not.toBe(roles);
    expect(JSON.parse(JSON.stringify(user))).toEqual(user);
  });
});

describe("shellUserOf: reads the cookie on the server (no hydration flash)", () => {
  beforeEach(() => {
    cookieValue.current = undefined;
    cookieValue.asked = [];
  });

  it("reads `qlb_espace`", async () => {
    cookieValue.current = "comptabilite";
    const user = await shellUserOf(session(["COMPTABLE", "ACHATS"]));
    expect(cookieValue.asked).toEqual([ESPACE_COOKIE]);
    expect(user.espaceFilter).toBe("comptabilite");
  });

  it("without the cookie: every space", async () => {
    const user = await shellUserOf(session(["COMPTABLE", "ACHATS"]));
    expect(user.espaceFilter).toBeNull();
  });
});

describe("compteHabilitations: « Mon compte » of a multi-casquette account", () => {
  const standard = (roles: readonly Role[]) => effectivePrivileges(roles, null);

  it("is null for every account exactly as migrated (today's « Rôle » block)", () => {
    for (const role of ROLES) {
      const roles = LEGACY_CASQUETTES[role];
      expect(compteHabilitations({ roles, homeRole: role, privileges: standard(roles) }), role).toBeNull();
    }
  });

  it("shows the habilitations once the administrator changed a privilege of a migrated account", () => {
    const roles = LEGACY_CASQUETTES.RECEPTIONNISTE;
    const privileges = new Set<Privilege>([...standard(roles), "PRIX"]);
    const shown = compteHabilitations({ roles, homeRole: "RECEPTIONNISTE", privileges });
    expect(shown?.privileges.find((p) => p.privilege === "PRIX")?.held).toBe(true);
  });

  it("lists the casquettes in pôle order with the lab's wording, the accueil principal and the 4 privileges", () => {
    const roles: Role[] = ["PROGRAMMATEUR", "RECEPTIONNISTE"];
    const shown = compteHabilitations({ roles, homeRole: "PROGRAMMATEUR", privileges: new Set<Privilege>(["FICHE_CLIENT"]) });
    expect(shown?.casquettes.map((c) => c.label)).toEqual(["Réceptionniste", "Responsable paramètres"]);
    expect(shown?.casquettes.every((c) => c.description.length > 0)).toBe(true);
    expect(shown?.home).toBe("Paramètres");
    expect(shown?.privileges.map((p) => [p.privilege, p.held])).toEqual([
      ["PRIX", false],
      ["FICHE_CLIENT", true],
      ["ENVOI_RAPPORTS", false],
      ["EXPORTS", false],
    ]);
  });
});

describe("Lot 9 intégration S2 × S3: « Nouveau client » follows FICHE_CLIENT", () => {
  const withPrivileges = (roles: readonly Role[], privileges: readonly Privilege[]) => ({
    ...session(roles),
    privileges: new Set(privileges),
  });

  it("every migrated account keeps the link it has today (standard privileges)", async () => {
    const { accountMenu } = await import("@/components/layout/nav-for-role");
    for (const role of ROLES) {
      const roles = LEGACY_CASQUETTES[role];
      const user = shellUserFrom({ ...session(roles), privileges: effectivePrivileges(roles, null) }, null);
      const before = accountMenu(roles).groups;
      const after = accountMenu(roles, { clientRecords: user.clientRecords }).groups;
      expect(after, role).toEqual(before);
    }
  });

  it("a session without privileges reads the standard of its casquettes", () => {
    expect(shellUserFrom(session(["GESTIONNAIRE"]), null).clientRecords).toBe(true);
    expect(shellUserFrom(session(["TECHNICIEN"]), null).clientRecords).toBe(false);
  });

  it("a Gestionnaire commercial without FICHE_CLIENT no longer sees « Nouveau client »", async () => {
    const { accountMenu, CLIENT_RECORD_ONLY_HREFS } = await import("@/components/layout/nav-for-role");
    const user = shellUserFrom(withPrivileges(["GESTIONNAIRE"], ["PRIX", "EXPORTS"]), null);
    expect(user.clientRecords).toBe(false);
    const hrefs = (clientRecords: boolean) =>
      accountMenu(["GESTIONNAIRE", "COMPTABLE"], { clientRecords })
        .groups.flatMap((group) => group.sections)
        .flatMap((section) => section.items.map((item) => item.href));
    for (const href of CLIENT_RECORD_ONLY_HREFS) {
      expect(hrefs(true)).toContain(href);
      expect(hrefs(false)).not.toContain(href);
    }
    expect(hrefs(false)).toContain("/commercial");
  });

  it("with FICHE_CLIENT ticked the link stays", () => {
    expect(shellUserFrom(withPrivileges(["GESTIONNAIRE"], ["FICHE_CLIENT"]), null).clientRecords).toBe(true);
  });
});
