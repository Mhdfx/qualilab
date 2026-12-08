import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Lot 9 (audit of 07/12, cluster A — cœur LIMS): the corrections that live
 * in screens, read from the sources. The routes' behaviour (série lock,
 * programme 409, negative reading, second tab) is run for real in
 * lot9-routes.test.ts (review of lot 9); the browser paths are proven by the
 * .ui-tests/l9A-* scripts.
 */

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

describe("préleveur — the visit's page after the reception (the route: lot9-routes.test.ts)", () => {
  it("offers the protocol photo only while none is attached and the paper sheet is not noted received", () => {
    const screen = read("../components/preleveur/VisitDetail.tsx");
    expect(screen).toContain(
      "const protocolPhotoLocked = Boolean(visit.receivedAt) && (hasPhoto || Boolean(initial.paperProtocolReceived));"
    );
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

describe("programme d'analyse — a stale sheet never erases another save (the route: lot9-routes.test.ts)", () => {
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
