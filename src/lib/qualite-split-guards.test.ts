import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEGACY_CASQUETTES, roleAllowed, type Role } from "./roles";

/**
 * Lot 9, pôle 3 of the lab's PDF of 06/12 (ROLES-MULTI-CASQUETTES.md §1.1,
 * §7 S3) — « Qualité & Reporting ONSSA » (QUALITE) is its own casquette:
 * métrologie, températures, EIL and the official ONSSA export. Before lot 9
 * they were bundled with the validateur and the Direction; every such
 * account holds QUALITE since the migration, so nobody loses them — but a
 * validateur-only account created from now on does not get them unless the
 * administrator ticks the casquette (behaviour change by the split, flagged).
 * « Correspondances ONSSA » stays the administrator's (onssa-guards.test.ts).
 */

const APP = fileURLToPath(new URL("../app", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const read = (rel: string) => readFileSync(join(APP, rel), "utf8");
const guardsOf = (source: string): Role[][] =>
  [...source.matchAll(/require(?:Api)?Role\(([^)]*)\)/g)].map((match) => [...match[1].matchAll(/"([A-Z_]+)"/g)].map((role) => role[1] as Role));
const opens = (rel: string, roles: readonly Role[]): boolean => {
  const guards = guardsOf(read(rel));
  expect(guards.length, rel).toBeGreaterThan(0);
  return guards.every((list) => roleAllowed(roles, list));
};

const QUALITY = ["qualite", "api/equipments", "api/eil", "api/onssa"].flatMap((dir) =>
  files(join(APP, dir))
    .map((path) => relative(APP, path).replaceAll("\\", "/"))
    .filter((rel) => !rel.endsWith("loading.tsx"))
);

describe("pôle 3 — « Qualité & Reporting ONSSA » is its own casquette", () => {
  it("every quality page and route admits exactly QUALITE and the administrator", () => {
    expect(QUALITY.length).toBeGreaterThan(10);
    for (const rel of QUALITY) {
      for (const list of guardsOf(read(rel))) expect(list, rel).toEqual(["QUALITE", "ADMIN"]);
    }
  });

  it("the temperatures keep the bench, which enters them", () => {
    const guards = guardsOf(read("api/temperatures/route.ts"));
    expect(guards.length).toBe(2);
    for (const list of guards) expect(list).toEqual(["QUALITE", "ADMIN", "TECHNICIEN"]);
  });

  it("a validateur or Direction account of before lot 9 (its bundle) keeps the quality system and its validation", () => {
    for (const role of ["VALIDATEUR", "DIRECTION"] as const) {
      expect(LEGACY_CASQUETTES[role]).toContain("QUALITE");
      for (const rel of QUALITY) expect(opens(rel, LEGACY_CASQUETTES[role]), `${role} ${rel}`).toBe(true);
      expect(opens("validation/layout.tsx", LEGACY_CASQUETTES[role]), role).toBe(true);
    }
  });

  it("a new validateur-only account: the validation, not the quality system", () => {
    for (const rel of QUALITY) expect(opens(rel, ["VALIDATEUR"]), rel).toBe(false);
    expect(opens("validation/layout.tsx", ["VALIDATEUR"])).toBe(true);
    expect(opens("api/temperatures/route.ts", ["VALIDATEUR"])).toBe(false);
  });

  it("a Qualité-only account: the quality system, never a signature", () => {
    for (const rel of QUALITY) expect(opens(rel, ["QUALITE"]), rel).toBe(true);
    expect(opens("api/temperatures/route.ts", ["QUALITE"])).toBe(true);
    expect(opens("validation/layout.tsx", ["QUALITE"])).toBe(false);
    expect(opens("api/samples/[id]/validation/route.ts", ["QUALITE"])).toBe(false);
  });

  it("the lab's example « Resp. Technique & Qualité » = Validateur + Qualité opens both", () => {
    for (const rel of [...QUALITY, "validation/layout.tsx"]) expect(opens(rel, ["VALIDATEUR", "QUALITE"]), rel).toBe(true);
  });

  it("the bench never enters the quality space", () => {
    for (const rel of QUALITY) expect(opens(rel, ["TECHNICIEN"]), rel).toBe(false);
  });
});
