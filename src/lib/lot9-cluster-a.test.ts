import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Lot 9 (audit of 07/12, cluster A — cœur LIMS): the corrections that live
 * in routes and screens, read from the sources (their database and browser
 * paths are proven by the .ui-tests/l9A-* scripts, not by a unit test).
 */

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

describe("préleveur — what the protocol prints is the laboratory's once the série is received", () => {
  const route = read("../app/api/series/[id]/route.ts");

  it("refuses the interlocutor, the client's reference and the notes to the préleveur after the reception", () => {
    expect(route).toContain('const receivedLock = session.role === "PRELEVEUR" && serie.receivedAt !== null;');
    expect(route).toMatch(/if \(\(v \|\| null\) === serie\[key\]\) continue;\n\s+if \(receivedLock\) return fail\(`La série est réceptionnée : le laboratoire seul peut changer \$\{label\}\.`\);/);
    expect(route).toMatch(/if \(notes !== serie\.notes\) \{\n\s+if \(receivedLock\) return fail\("La série est réceptionnée : le laboratoire seul peut changer les notes de visite\."\);/);
  });

  it("never lets the préleveur replace or remove the signed protocol's photo after the reception", () => {
    expect(route).toMatch(/if \(receivedLock\) \{\n\s+const stored = await prisma\.serie\.findUnique\(\{ where: \{ id: serie\.id \}, select: \{ signedProtocolData: true \} \}\);/);
    expect(route).toContain('return fail("La série est réceptionnée : le laboratoire seul peut changer la photo du protocole signé.");');
    expect(route).toContain("} else data.signedProtocolData = next;");
  });

  it("the visit's page no longer offers the photo once received, and never sends it", () => {
    const screen = read("../components/preleveur/VisitDetail.tsx");
    expect(screen).toContain("const protocolPhotoLocked = Boolean(visit.receivedAt);");
    expect(screen).toContain("...(photo && !protocolPhotoLocked ? { signedProtocolData: photo } : {}),");
    expect(screen).toMatch(/\{protocolPhotoLocked \? \(\n\s+<p id="photo-locked"/);
  });
});

describe("préleveur — step 1 checks the visit with the server's own validator", () => {
  it("runs validateSerie on the very payload POST /api/series reads", () => {
    const form = read("../components/preleveur/VisitForm.tsx");
    expect(form).toContain('const served = validateSerie(visitPayload(), natureRefs(natures), { kind: "VISITE" });');
    expect(form).toContain("body: JSON.stringify(visitPayload()),");
    // The refusal lands on the field of the sample, not on the centre of its card.
    expect(form).toContain('if (key) reveal(`${lineErrorField(message) ?? "error"}-${key}`, true);');
  });
});

describe("programme d'analyse — a stale sheet never erases another save", () => {
  const route = read("../app/api/samples/[id]/programme/route.ts");

  it("compares the sheet's version under the row lock, and answers 409", () => {
    const lock = route.indexOf("FOR UPDATE`;");
    const check = route.indexOf("if (!stored || programmeVersion(stored) !== basis) throw new ChangedProgramme();");
    expect(lock).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(lock);
    expect(check).toBeLessThan(route.indexOf("const saved = await tx.sample.updateMany("));
    expect(route).toContain('return NextResponse.json({ error: PROGRAMME_CHANGED_MESSAGE, code: "PROGRAMME_CHANGED" }, { status: 409 });');
    // The guard of the route is unchanged.
    expect(route).toContain('const session = await requireApiRole("PROGRAMMATEUR", "ADMIN");');
  });

  it("the sheet sends the version it was loaded with, and adopts the new one after each save", () => {
    const sheet = read("../components/programmation/ProgrammeSheet.tsx");
    expect(sheet).toContain("body: JSON.stringify({ ...toRequestBody(draft, confirm), version }),");
    expect(sheet).toContain("setVersion(data.programme.version);");
    expect(read("./programme-referential.ts")).toContain("version: programmeVersion({ ...sample, parameters: sample.parameters }),");
  });
});

describe("paillasse — a reading below zero", () => {
  it("the sheet flags it on its line and never counts the line as complete", () => {
    const form = read("../components/technicien/ResultEntryForm.tsx");
    expect(form).toContain("if (negativeLine(line)) return false;");
    expect(form).toMatch(/\{negativeLine\(line\) \? \(\n\s+<p\n\s+role="alert"/);
  });
});

describe("réception — the cancel dialog", () => {
  it("clears the refusal when the motif changes", () => {
    const verbs = read("../components/samples/SampleVerbs.tsx");
    expect(verbs).toMatch(/setReason\(e\.target\.value as CancelReason \| ""\);\n\s+\/\/ The refusal was about the former motif\.\n\s+setError\(""\);/);
  });
});
