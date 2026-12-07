import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROLES } from "./roles";
import { SAMPLE_PHOTO_EDIT_ROLES, canSeeSamplePhotos } from "./sample-photos";
import { LIVE_CAMERA } from "./lab-proposals";

/**
 * « Photos du prélèvement » (lot 8, B1/B3) — where the photos can never go.
 * A photo of a labelled bottle or of the client's premises names the
 * client: the blind bench (`BLIND_BENCH_SCREENS`), its bench sheet, its
 * search, `GET /api/samples`, the portal and every PDF must not reach them.
 * This test reads the sources, like bench-access and direction-guards: it
 * pins the photo routes' guards, and walks the imports of every blind or
 * printed surface (transitively) to fail as soon as one of them reaches a
 * photo module or the `SampleLinePhoto` table.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));
const APP = join(SRC, "app");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

// ---- the routes' guards ------------------------------------------------------------

const HANDLER = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g;

function guardsOf(rel: string): Record<string, string[]> {
  const source = read(rel);
  const starts = [...source.matchAll(HANDLER)].map((match) => ({ index: match.index, name: match[1] }));
  return Object.fromEntries(
    starts.map((start, i) => {
      const body = source.slice(start.index, starts[i + 1]?.index ?? source.length);
      const call = body.match(/requireApiRole\(([^)]*)\)/);
      expect(call, `${rel} ${start.name}`).not.toBeNull();
      return [start.name, [...call![1].matchAll(/["']([A-Z_]+)["']/g)].map((m) => m[1]).sort()];
    })
  );
}

const LIST_ROUTE = "app/api/series/[id]/lines/[line]/photos/route.ts";
const PHOTO_ROUTE = "app/api/sample-photos/[photoId]/route.ts";
/** Who may ask to see: every role that sees the photos, plus the responsable des paramètres, refused inside while his switch is off. */
const VIEW_GUARD = ["ADMIN", "DIRECTION", "GESTIONNAIRE", "PRELEVEUR", "PROGRAMMATEUR", "RECEPTIONNISTE", "VALIDATEUR"];
const EDIT_GUARD = [...SAMPLE_PHOTO_EDIT_ROLES].sort();

describe("the photo routes' guards (pinned)", () => {
  it("list and upload: GET for the viewers, POST for the préleveur, the reception and the administrator", () => {
    expect(guardsOf(LIST_ROUTE)).toEqual({ GET: VIEW_GUARD, POST: EDIT_GUARD });
  });

  it("one photo: GET for the viewers, DELETE for the préleveur, the reception and the administrator", () => {
    expect(guardsOf(PHOTO_ROUTE)).toEqual({ GET: VIEW_GUARD, DELETE: EDIT_GUARD });
  });

  it("the view guard is exactly the roles that see photos, plus the responsable des paramètres (decided inside)", () => {
    const seeing = ROLES.filter((role) => canSeeSamplePhotos(role));
    expect([...new Set([...seeing, "PROGRAMMATEUR"])].sort()).toEqual(VIEW_GUARD);
    for (const role of ["TECHNICIEN", "COMPTABLE", "MAGASINIER", "CLIENT"]) expect(VIEW_GUARD, role).not.toContain(role);
  });

  it("both routes decide with the shared rules, and journal", () => {
    for (const rel of [LIST_ROUTE, PHOTO_ROUTE]) {
      const source = read(rel);
      expect(source, rel).toMatch(/samplePhotoAccess\(session, /);
      expect(source, rel).toMatch(/samplePhotoEditRefusal\(session, /);
      expect(source, rel).toContain("logAudit(");
    }
    expect(read(LIST_ROUTE)).toContain("AUDIT_ACTIONS.SAMPLE_PHOTO_ADDED");
    expect(read(PHOTO_ROUTE)).toContain("AUDIT_ACTIONS.SAMPLE_PHOTO_VIEWED");
    expect(read(PHOTO_ROUTE)).toContain("AUDIT_ACTIONS.SAMPLE_PHOTO_DELETED");
    // The full image only: a thumbnail in a list is not a « consultation ».
    expect(read(PHOTO_ROUTE)).toMatch(/if \(size === "full"\) \{\s*await logAudit/);
  });
});

// ---- where the photos never go ---------------------------------------------------

/** What counts as « reaching the photos »: a photo module, or the table itself. */
const PHOTO_MODULE = /(?:^|\/)(?:sample-photos(?:-server)?|sample-photo-store|sample-photo-upload|photo-compress|visit-draft-store)\.tsx?$|\/components\/photos\//;
const PHOTO_TABLE = /\bsampleLinePhoto\b|\blinePhotos\b|seriePhotosFor/;

/** The file an import names, or null (a package). */
function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every source file an entry reaches through its imports (types included: they would carry the shapes). */
function closure(entries: string[]): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = entries.map((file) => ({ file, via: relative(SRC, file) }));
  while (queue.length > 0) {
    const { file, via } = queue.shift()!;
    if (seen.has(file) || file.includes(`${sep}generated${sep}`)) continue;
    seen.set(file, via);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const target = resolveImport(file, match[1] ?? match[2]);
      if (target) queue.push({ file: target, via: `${via} → ${relative(SRC, target)}` });
    }
  }
  return seen;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : walk(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The blind or printed surfaces (entry files). */
const BLIND_SURFACES: Record<string, string[]> = {
  "the bench (/technicien)": walk(join(APP, "technicien")),
  "the bench sheet": [join(APP, "api/bench-sheet/route.ts"), join(SRC, "lib/bench-sheet-html.ts")],
  "the search (/recherche)": walk(join(APP, "recherche")),
  "GET /api/samples": [join(APP, "api/samples/route.ts")],
  "the portal": [...walk(join(APP, "portail")), ...walk(join(APP, "api/portail"))],
  "the PDFs (report, protocol, bon, labels, invoice)": [
    join(SRC, "lib/report-pdf.ts"),
    join(SRC, "lib/report-html.ts"),
    join(SRC, "lib/document-html.ts"),
    join(SRC, "lib/labels-html.ts"),
    join(SRC, "lib/invoice-html.ts"),
    join(APP, "api/series/[id]/document/route.ts"),
    join(APP, "api/series/[id]/labels/route.ts"),
    join(APP, "api/invoices/[id]/pdf/route.ts"),
    join(APP, "api/samples/[id]/report/route.ts"),
  ],
};

describe("the photos never reach the blind bench, the portal nor a PDF (import closure)", () => {
  it("finds the surfaces it guards", () => {
    for (const [surface, entries] of Object.entries(BLIND_SURFACES)) {
      expect(entries.length, surface).toBeGreaterThan(0);
      for (const entry of entries) expect(existsSync(entry), entry).toBe(true);
    }
  });

  for (const [surface, entries] of Object.entries(BLIND_SURFACES)) {
    it(`${surface}: no photo module, no SampleLinePhoto read`, () => {
      const reached = closure(entries);
      const leaks = [...reached.entries()]
        .filter(([file]) => PHOTO_MODULE.test(file.split(sep).join("/")) || PHOTO_TABLE.test(readFileSync(file, "utf8")))
        .map(([, via]) => via);
      expect(leaks).toEqual([]);
    });
  }

  it("would catch a leak (the reception page, which shows the photos, is reached)", () => {
    const reached = closure([join(APP, "reception/series/[id]/page.tsx")]);
    expect([...reached.keys()].some((file) => PHOTO_MODULE.test(file.split(sep).join("/")))).toBe(true);
  });
});

describe("the série's own answers carry no photo (GET /api/series/[id] also admits the accounting)", () => {
  it("serie-select.ts and the série route select nothing of the photos", () => {
    for (const rel of ["lib/serie-select.ts", "app/api/series/[id]/route.ts", "app/api/series/route.ts", "app/api/samples/route.ts"]) {
      expect(read(rel), rel).not.toMatch(PHOTO_TABLE);
      expect(read(rel), rel).not.toMatch(/sample-photos|samplePhoto/);
    }
  });

  it("a page lists photos only through seriePhotosFor, which asks canSeeSamplePhotos first", () => {
    const server = read("lib/sample-photos-server.ts");
    expect(server).toMatch(/if \(!canSeeSamplePhotos\(role\)\) return \[\];[\s\S]*prisma\.sampleLinePhoto\.findMany/);
    const readers = walk(SRC)
      .filter((file) => /prisma\.sampleLinePhoto\.(findMany|findUnique|findFirst|count|groupBy)/.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file).split(sep).join("/"))
      .sort();
    // The two routes (guarded above), the pages' helper, the purge (ADMIN, storage keys only).
    expect(readers).toEqual([
      "app/api/admin/maintenance/purge-clients/route.ts",
      "app/api/sample-photos/[photoId]/route.ts",
      "app/api/series/[id]/lines/[line]/photos/route.ts",
      "lib/sample-photos-server.ts",
    ]);
  });
});

describe("the headers of a photo (next.config.ts)", () => {
  const config = readFileSync(fileURLToPath(new URL("../../next.config.ts", import.meta.url)), "utf8");

  it("a photo opened alone runs nothing: its own CSP, declared after the global one (the last rule wins)", () => {
    expect(config).toContain(`value: "default-src 'none'; sandbox; frame-ancestors 'none'"`);
    expect(config.indexOf('source: "/api/sample-photos/:path*"')).toBeGreaterThan(config.indexOf('source: "/:path*"'));
  });

  it("the camera stays forbidden until HTTPS (« Caméra en direct » is off: LIVE_CAMERA)", () => {
    expect(config).toContain('value: "camera=(), microphone=(), geolocation=(), interest-cohort=()"');
    expect(LIVE_CAMERA).toBe(false);
    // The button checks the secure context itself, whatever the switch says.
    expect(read("components/photos/PhotoCapture.tsx")).toMatch(/LIVE_CAMERA && window\.isSecureContext/);
  });
});
