import { describe, expect, it } from "vitest";
import { EMPTY_ONSSA_DRAFT } from "@/lib/onssa-control";
import {
  VISIT_DRAFT_VERSION,
  draftHasContent,
  lineNumbersByKey,
  linesWithoutPhotos,
  photosOfLines,
  readableDraft,
  restoredDraftText,
  restoreLines,
  type VisitDraftForm,
} from "./visit-draft";
import { emptyLine, type LineDraft } from "./visit-types";

/**
 * The visit kept on the phone (lot 8, B2): Android may reload the tab while
 * the camera app is open — the form comes back whole, photos included.
 * Invented data only.
 */

const line = (patch: Partial<LineDraft> = {}): LineDraft => ({ ...emptyLine([]), ...patch });

const form = (patch: Partial<VisitDraftForm> = {}): VisitDraftForm => ({
  version: VISIT_DRAFT_VERSION,
  client: null,
  siteId: "",
  interlocutor: "",
  startedAt: "2026-12-07T09:00",
  endedAt: "",
  samplerKind: "QUALILAB",
  samplerName: "",
  clientReference: "",
  notes: "",
  cadre: null,
  cadreNote: "",
  onssa: EMPTY_ONSSA_DRAFT,
  lines: [line()],
  ...patch,
});

const blob = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
const stored = (key: string, lineKey: string, takenAt: number) => ({
  key,
  lineKey,
  full: blob(),
  thumb: blob(),
  width: 1600,
  height: 1200,
  takenAt,
});

describe("what is worth keeping", () => {
  it("a form just opened is not a draft (no « Brouillon restauré » on every new visit)", () => {
    expect(draftHasContent(form())).toBe(false);
  });

  it("a client, a cadre, a typed field, a second line or a photo is", () => {
    expect(draftHasContent(form({ client: { id: "c1", name: "Client test", ice: null, sites: [] } }))).toBe(true);
    expect(draftHasContent(form({ cadre: "CONVENTION" }))).toBe(true);
    expect(draftHasContent(form({ notes: "Observation" }))).toBe(true);
    expect(draftHasContent(form({ lines: [line(), line()] }))).toBe(true);
    expect(draftHasContent(form({ lines: [line({ produit: "Produit test" })] }))).toBe(true);
    expect(draftHasContent(form({ lines: [line({ remarks: "flacon" })] }))).toBe(true);
    expect(draftHasContent(form(), 1)).toBe(true);
  });

  it("a draft of another shape is not restored", () => {
    expect(readableDraft(form())).not.toBeNull();
    expect(readableDraft({ ...form(), version: VISIT_DRAFT_VERSION + 1 })).toBeNull();
    expect(readableDraft({ ...form(), lines: [] })).toBeNull();
    expect(readableDraft(null)).toBeNull();
    expect(readableDraft("brouillon")).toBeNull();
  });
});

describe("the lines rebuilt with their photos", () => {
  it("keeps the lines without their photos (stored one by one)", () => {
    const kept = linesWithoutPhotos([line({ photos: [{ ...stored("p1", "x", 1) }] })]);
    expect(kept[0]).not.toHaveProperty("photos");
  });

  it("gives each line its photos back, in the order they were taken; a photo of a removed line is dropped", () => {
    const a = line({ key: "line-a" });
    const b = line({ key: "line-b" });
    const restored = restoreLines(linesWithoutPhotos([a, b]), [
      stored("p2", "line-a", 20),
      stored("p1", "line-a", 10),
      stored("p3", "line-gone", 5),
    ]);
    expect(restored[0].photos?.map((p) => p.key)).toEqual(["p1", "p2"]);
    expect(restored[1].photos).toBeUndefined();
    expect(JSON.stringify(restored)).not.toContain("p3");
  });

  it("numbers the lines as the server does (index + 1): the photos go to « Échantillon N »", () => {
    expect(lineNumbersByKey([{ key: "a" }, { key: "b" }, { key: "c" }])).toEqual({ a: 1, b: 2, c: 3 });
  });
});

describe("« Brouillon restauré » — the photos only when some came back", () => {
  it("counts the restored photos and says so, never « photos comprises » without any", () => {
    const blob = new Blob(["x"]);
    const photo = (key: string) => ({ key, full: blob, thumb: blob, width: 1, height: 1, takenAt: 0 });
    expect(photosOfLines([line({ photos: [photo("p1"), photo("p2")] }), line(), line({ photos: [photo("p3")] })])).toBe(3);
    expect(photosOfLines([line(), line()])).toBe(0);
    expect(restoredDraftText(0)).toBe("");
    expect(restoredDraftText(1)).toBe(", avec 1 photo retrouvée");
    expect(restoredDraftText(4)).toBe(", avec 4 photos retrouvées");
  });
});
