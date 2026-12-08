import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SERIE_FIELD_SELECT, SERIE_LAB_SELECT } from "./serie-select";
import { canTransition } from "./sample-status";

/**
 * Audit of 06/12 — the corrections that live in routes and screens, read
 * from the sources (their database paths have no unit test of their own).
 */

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

describe("préleveur × réception", () => {
  const route = read("../app/api/series/[id]/route.ts");

  it("refuses the end of the sampling and the cooler temperature to the préleveur once the série is received", () => {
    expect(route).toContain('const receivedLock = restrictedAs(session.via, "PRELEVEUR") && serie.receivedAt !== null;');
    expect(route).toMatch(/if \(endedChanged\) \{\n\s+if \(receivedLock\) return fail\("La série est réceptionnée : le laboratoire seul peut changer l'heure de fin\."\);/);
    expect(route).toMatch(/if \(coolerChanged\) \{\n\s+if \(receivedLock\) \{\n\s+return fail\("La série est réceptionnée : le laboratoire seul peut changer la température à l'arrivée\."\);/);
    // Journalled before / after, as the arrival.
    expect(route).toMatch(/endedAt: endedChanged\n\s+\? \{ avant: serie\.endedAt/);
    expect(route).toContain("coolerTemperature: coolerChanged ? { avant: serie.coolerTemperature, apres: nextCooler } : undefined,");
  });

  it("locks both fields on the préleveur's screen as the arrival", () => {
    const screen = read("../components/preleveur/VisitDetail.tsx");
    expect(screen).toContain('describedBy={arrivalLocked ? "endedAt-locked" : undefined}');
    expect(screen).toContain('aria-describedby={arrivalLocked ? "cooler-locked" : undefined}');
    expect(screen).toContain("...(!arrivalLocked && coolerChanged(cooler, visit.coolerTemperature) ? { coolerTemperature: cooler } : {}),");
  });

  it("gives « Corriger la fiche » the sample's type at the reception (its analyses load by it), never to the préleveur's payload", () => {
    expect(SERIE_LAB_SELECT.samples.select.type).toBe(true);
    expect("type" in SERIE_FIELD_SELECT.samples.select).toBe(false);
  });

  it("pages the reception queue instead of stopping at 100", () => {
    const page = read("../app/reception/page.tsx");
    expect(page).toContain("take: shown,");
    expect(page).toContain('<ShowMore shown={pending.length} total={pendingSeries} href={moreHref("/reception", {}, shown)} />');
  });

  it("offers the labels only when there is one to print", () => {
    expect(read("../components/reception/SerieReceptionForm.tsx")).toMatch(/\{units > 0 && \(\n\s+<a\n\s+href=\{`\/api\/series\/\$\{serie\.id\}\/labels`\}/);
  });
});

describe("technicien", () => {
  it("takes a sample with room to wait for a connection, and answers 503 « réessayez » on a lock race", () => {
    const route = read("../app/api/samples/[id]/take/route.ts");
    expect(route).toContain("return await prisma.$transaction(work, { maxWait: 10_000, timeout: 15_000 });");
    expect(route).not.toContain("await prisma.$transaction(async (tx)");
  });

  it("answers a role refusal of the cancellation with 403, a state refusal with 409", () => {
    const refusal = canTransition("RECU", "ANNULE", "TECHNICIEN");
    expect(refusal).toMatchObject({ ok: false, forbidden: true });
    const route = read("../app/api/samples/[id]/cancel/route.ts");
    expect(route).toContain("{ status: transition.forbidden ? 403 : 409 }");
  });
});

describe("validation × Direction", () => {
  it("keeps the decision buttons disabled until the refreshed page arrives", () => {
    const panel = read("../components/validation/ValidationPanel.tsx");
    expect(panel).toContain('const busy = pending ?? (refreshing ? "refresh" : null);');
    expect(panel).not.toMatch(/^\s+router\.refresh\(\);/m);
  });

  it("checks the cancellation motif before sending", () => {
    expect(read("../components/samples/SampleVerbs.tsx")).toMatch(/if \(!reason\) \{\n\s+setError\("Choisissez le motif d'annulation\."\);\n\s+return;/);
  });
});
