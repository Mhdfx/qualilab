import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ONSSA_MAPPING_ROLES, ONSSA_REPORT_ROLES } from "./onssa-access";
import { LEGACY_CASQUETTES } from "./roles";
import { navFor } from "@/components/layout/nav-for-role";

/**
 * Lot 3E — who opens the ONSSA report and its correspondences, read from the
 * sources (HANDOFF §3: every page and route names its roles), and N1's
 * « imprimés nulle part »: no printed document reads the série's ONSSA
 * fields.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

describe("the ONSSA report's rights (N3)", () => {
  it("is the « Qualité & Reporting ONSSA » casquette's and the administrator's — never the bench nor a client", () => {
    // Lot 9 (slice S3, pôle 3 of the lab's PDF of 06/12) — behaviour change
    // by the casquette split, flagged: the report is QUALITE's. Every account
    // that was validateur or Direction holds QUALITE since the migration
    // (`LEGACY_CASQUETTES`), so nobody loses it; a validateur-only account
    // created from now on does not get it unless the administrator ticks it.
    expect([...ONSSA_REPORT_ROLES].sort()).toEqual(["ADMIN", "QUALITE"]);
    for (const role of ["VALIDATEUR", "DIRECTION"] as const) expect(LEGACY_CASQUETTES[role]).toContain("QUALITE");
  });

  it("guards the screen and the Excel with that list, inside the quality system's layout", () => {
    // Literal lists: the guard tests (direction, technician, prices) read the roles off the call.
    expect(read("app/qualite/onssa/page.tsx")).toMatch(/requireRole\("QUALITE", "ADMIN"\)/);
    expect(read("app/api/onssa/rapport/route.ts")).toMatch(/requireApiRole\("QUALITE", "ADMIN"\)/);
    expect(read("app/qualite/layout.tsx")).toMatch(/requireRole\("QUALITE", "ADMIN"\)/);
  });

  it("journals every export", () => {
    expect(read("app/api/onssa/rapport/route.ts")).toMatch(/action: "ONSSA_REPORT_EXPORTED"/);
  });

  it("serves both layouts behind the same guard, the format read and journalled (lot 6C, N6)", () => {
    const source = read("app/api/onssa/rapport/route.ts");
    // One guard, before the format is even read.
    expect(source.match(/requireApiRole\(/g)).toHaveLength(1);
    expect(source.indexOf("requireApiRole(")).toBeLessThan(source.indexOf("onssaExportFormat("));
    expect(source).toMatch(/onssaExportFormat\(params\.get\("format"\)\)/);
    expect(source).toMatch(/buildOnssaCanevasWorkbook\(/);
    expect(source).toMatch(/buildOnssaWorkbook\(/);
    expect(source).toMatch(/mois: month\.month,\s+format,/);
  });

  it("is in the menus of those roles", () => {
    for (const role of ONSSA_REPORT_ROLES) {
      const hrefs = navFor(role).flatMap((section) => section.items.map((item) => item.href));
      expect(hrefs, role).toContain("/qualite/onssa");
    }
    for (const role of ["TECHNICIEN", "RECEPTIONNISTE", "GESTIONNAIRE", "COMPTABLE", "CLIENT"] as const) {
      const hrefs = navFor(role).flatMap((section) => section.items.map((item) => item.href));
      expect(hrefs, role).not.toContain("/qualite/onssa");
    }
  });
});

describe("the correspondences' rights (N2)", () => {
  it("are the administrator's only, on the page and on every route", () => {
    expect([...ONSSA_MAPPING_ROLES]).toEqual(["ADMIN"]);
    expect(read("app/admin/onssa/page.tsx")).toMatch(/requireRole\("ADMIN"\)/);
    for (const route of [
      "app/api/admin/onssa/groups/route.ts",
      "app/api/admin/onssa/groups/[id]/route.ts",
      "app/api/admin/onssa/mappings/route.ts",
    ]) {
      const source = read(route);
      expect(source, route).toMatch(/requireApiRole\("ADMIN"\)/);
      expect(source, route).toMatch(/logAudit\(/);
    }
    const hrefs = navFor("ADMIN").flatMap((section) => section.items.map((item) => item.href));
    expect(hrefs).toContain("/admin/onssa");
  });
});

describe("the série's ONSSA fields (N1)", () => {
  it("are corrected through the série route, the préleveur stopped at the reception, journalled", () => {
    const source = read("app/api/series/[id]/route.ts");
    expect(source).toMatch(/patchOnssaControl\(/);
    expect(source).toMatch(/le laboratoire seul peut changer le contrôle officiel/);
    expect(source).toMatch(/onssa: onssa\.ok && onssa\.changed/);
  });

  it("are printed nowhere (no document, label, e-mail or report reads them)", () => {
    const printed = readdirSync(join(SRC, "lib"))
      .filter((name) => /(html|pdf|labels-html|templates|report-dispatch|destruction-notice|not-received-notice)\.ts$/.test(name))
      .filter((name) => !name.endsWith(".test.ts"))
      .map((name) => `lib/${name}`)
      .concat(["lib/emails/templates.ts", "app/api/series/[id]/document/route.ts"]);
    expect(printed.length).toBeGreaterThan(5);
    for (const path of printed) {
      expect(read(path), path).not.toMatch(/controleOfficiel|organismePreleveur|\betablissement\b|serie\.origine|\borigine:/);
    }
  });
});
