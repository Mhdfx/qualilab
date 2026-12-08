import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 9 (ROLES-MULTI-CASQUETTES.md §1.6) — the session read of an account
 * WITH casquette rows, the path every migrated account takes: its rows, its
 * accueil and its privilege columns while the rows are in force (stamped
 * with today's `User.role`); its role's legacy casquettes and standard
 * privileges when the previous version changed the role since (a rollback)
 * — never the former role's rights (compat tester, defect 1). Then the
 * pins that tie the migrations to the tables of the code, and the HTTP
 * endpoints of Better Auth's admin plugin. Better Auth and the database are
 * stubbed; invented accounts only.
 */

const stubs = vi.hoisted(() => ({ getSession: vi.fn(), rows: [] as { role: string }[] }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect ${path}`); } }));
vi.mock("@/lib/prisma", () => ({ prisma: { userRole: { findMany: async () => stubs.rows } } }));
vi.mock("@/lib/auth-server", () => ({ auth: { api: { getSession: stubs.getSession } } }));

import { getSession } from "./auth";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES } from "./roles";
import { PRIVILEGES, standardPrivileges } from "./privileges";

function signedIn(user: Record<string, unknown>, rows: string[]) {
  stubs.rows = rows.map((role) => ({ role }));
  stubs.getSession.mockResolvedValue({
    session: { id: "s-1" },
    user: { id: "u-1", name: "TEST UI L9 Personne", username: "tui.l9", banned: false, banExpires: null, mustChangePassword: false, ...user },
  });
}

beforeEach(() => {
  stubs.getSession.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("getSession — an account with casquette rows", () => {
  it("rows in force: the rows, the chosen accueil and the privileges as stored (ticked by hand)", async () => {
    signedIn(
      { role: "RECEPTIONNISTE", habilitationsRole: "RECEPTIONNISTE", homeRole: "PRELEVEUR", privPrices: true, privExports: false },
      ["PRELEVEUR", "RECEPTIONNISTE"]
    );
    const session = await getSession();
    expect(session?.roles).toEqual(["PRELEVEUR", "RECEPTIONNISTE"]);
    expect(session?.homeRole).toBe("PRELEVEUR");
    expect([...(session?.privileges ?? [])].sort()).toEqual(["FICHE_CLIENT", "PRIX"]);
  });

  it("a Magasinier made COMPTABLE by the previous version keeps NO stock or supplier access (compat defect 1)", async () => {
    signedIn(
      { role: "COMPTABLE", habilitationsRole: "MAGASINIER", homeRole: "MAGASINIER", privPrices: false, privExports: true },
      ["MAGASINIER", "ACHATS"]
    );
    const session = await getSession();
    expect(session?.roles).toEqual(["COMPTABLE"]);
    expect(session?.homeRole).toBe("COMPTABLE");
    // The stored columns were written for the Magasinier: the Comptable's standard instead.
    expect([...(session?.privileges ?? [])].sort()).toEqual([...standardPrivileges(["COMPTABLE"])].sort());
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("a Technicien made VALIDATEUR by the previous version works as a Validateur, as that version meant", async () => {
    signedIn({ role: "VALIDATEUR", habilitationsRole: "TECHNICIEN" }, ["TECHNICIEN"]);
    const session = await getSession();
    expect(session?.roles).toEqual(["VALIDATEUR", "QUALITE"]);
    expect(session?.homeRole).toBe("VALIDATEUR");
  });

  it("every pre-lot-9 role, rows of another role: exactly that role's legacy casquettes and standard privileges", async () => {
    for (const role of PRE_LOT9_ROLES) {
      const other = role === "TECHNICIEN" ? "PRELEVEUR" : "TECHNICIEN";
      signedIn({ role, habilitationsRole: other, privPrices: true, privClientRecords: true, privReportSend: true, privExports: true }, [other]);
      const session = await getSession();
      expect(session?.roles, role).toEqual(LEGACY_CASQUETTES[role]);
      expect([...(session?.privileges ?? [])].sort(), role).toEqual(
        PRIVILEGES.filter((p) => standardPrivileges(LEGACY_CASQUETTES[role]).has(p)).sort()
      );
    }
  });

  it("fails closed: a D2 pair, a portal mixed in, or rows stamped for a role they do not hold", async () => {
    signedIn({ role: "RECEPTIONNISTE", habilitationsRole: "RECEPTIONNISTE" }, ["RECEPTIONNISTE", "TECHNICIEN"]);
    expect(await getSession()).toBeNull();
    signedIn({ role: "CLIENT", habilitationsRole: "CLIENT", clientId: "c-1" }, ["CLIENT", "ADMIN"]);
    expect(await getSession()).toBeNull();
    signedIn({ role: "ADMIN", habilitationsRole: "ADMIN" }, ["PRELEVEUR"]);
    expect(await getSession()).toBeNull();
  });
});

describe("pins — the migrations, the Better Auth field, the admin plugin's endpoints", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const migrations = join(root, "prisma", "migrations");
  const sql = (name: string) => readFileSync(join(migrations, name, "migration.sql"), "utf8");

  it("the data migration of lot 9 writes exactly LEGACY_CASQUETTES and the STANDARD privileges of each pre-lot-9 role", () => {
    const text = sql("20261208010000_lot9_casquettes");
    // Rows: each role itself, + ACHATS for MAGASINIER, + QUALITE for VALIDATEUR/DIRECTION.
    const extra: Record<string, string[]> = {};
    for (const match of text.matchAll(/SELECT UUID\(\), `id`, '(\w+)' FROM `User` WHERE `role` (?:= '(\w+)'|IN \(([^)]*)\))/g)) {
      const roles = match[2] ? [match[2]] : match[3].split(",").map((r) => r.trim().replace(/'/g, ""));
      for (const role of roles) (extra[role] ??= []).push(match[1]);
    }
    for (const role of PRE_LOT9_ROLES) {
      expect([role, ...(extra[role] ?? [])].sort(), role).toEqual([...LEGACY_CASQUETTES[role]].sort());
    }
    // Privileges: the 4 columns of the UPDATE, role by role.
    const columns: Record<string, string> = {
      privPrices: "PRIX",
      privClientRecords: "FICHE_CLIENT",
      privReportSend: "ENVOI_RAPPORTS",
      privExports: "EXPORTS",
    };
    const update = text.slice(text.indexOf("UPDATE `User` SET"));
    for (const [column, privilege] of Object.entries(columns)) {
      const list = update.match(new RegExp("`" + column + "`\\s*=\\s*\\(`role` IN \\(([^)]*)\\)"))?.[1] ?? "";
      const roles = list.split(",").map((r) => r.trim().replace(/'/g, "")).filter(Boolean);
      for (const role of PRE_LOT9_ROLES) {
        expect(roles.includes(role), `${column} ${role}`).toBe(
          standardPrivileges(LEGACY_CASQUETTES[role]).has(privilege as never)
        );
      }
    }
  });

  it("the stamp migration is additive and stamps only accounts whose role is among their rows", () => {
    const text = sql("20261208020000_lot9_habilitations_role");
    expect(text).toMatch(/ALTER TABLE `User` ADD COLUMN `habilitationsRole` VARCHAR\(32\) NULL;/);
    expect(text).toMatch(/SET u\.`habilitationsRole` = u\.`role`\s+WHERE EXISTS \(SELECT 1 FROM `UserRole` ur WHERE ur\.`userId` = u\.`id` AND ur\.`role` = u\.`role`\)/);
    const statements = text.replace(/^--.*$/gm, "");
    expect(statements).not.toMatch(/\b(DROP|RENAME|MODIFY|CHANGE)\b/i);
    expect(readdirSync(migrations)).toContain("20261208020000_lot9_habilitations_role");
  });

  it("the stamp travels with the session read and is never an input of Better Auth's endpoints", () => {
    const source = readFileSync(join(root, "src", "lib", "auth-server.ts"), "utf8");
    expect(source).toMatch(/habilitationsRole:\s*\{[^}]*input:\s*false/);
  });

  it("every HTTP endpoint of Better Auth's admin plugin is closed (set-role, impersonation… would bypass writeHabilitations)", () => {
    const source = readFileSync(join(root, "src", "lib", "auth-server.ts"), "utf8");
    const disabled = source.match(/disabledPaths:\s*\[([^\]]*)\]/)?.[1] ?? "";
    const plugin = readFileSync(join(root, "node_modules", "better-auth", "dist", "plugins", "admin", "routes.mjs"), "utf8");
    const paths = [...new Set([...plugin.matchAll(/"(\/admin\/[a-z-]+)"/g)].map((m) => m[1]))];
    expect(paths.length).toBeGreaterThanOrEqual(13);
    for (const path of [...paths, "/admin/impersonate-user", "/admin/stop-impersonating", "/admin/list-users"]) {
      expect(disabled, path).toContain(`"${path}"`);
    }
  });
});

describe("the users list — createdAt kept, stale rows flagged « désynchronisé »", () => {
  it("userRowOf", async () => {
    const { userRowOf } = await import("./habilitations-admin");
    const base = {
      id: "u-1",
      createdAt: new Date("2026-12-08T08:00:00Z"),
      homeRole: "MAGASINIER",
      privPrices: true,
      privClientRecords: null,
      privReportSend: null,
      privExports: true,
    };
    const fresh = userRowOf({ ...base, role: "MAGASINIER", habilitationsRole: "MAGASINIER", roleGrants: [{ role: "MAGASINIER" }] });
    expect(fresh).toMatchObject({ createdAt: base.createdAt, roles: ["MAGASINIER"], homeRole: "MAGASINIER", stale: false });
    expect(fresh.privileges).toEqual(["PRIX", "EXPORTS"]);
    expect(fresh).not.toHaveProperty("habilitationsRole");
    const stale = userRowOf({ ...base, role: "COMPTABLE", habilitationsRole: "MAGASINIER", roleGrants: [{ role: "MAGASINIER" }, { role: "ACHATS" }] });
    expect(stale).toMatchObject({ roles: ["COMPTABLE"], homeRole: null, stale: true, privileges: ["PRIX", "EXPORTS"] });
  });
});
