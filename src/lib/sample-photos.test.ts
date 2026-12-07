import { describe, expect, it } from "vitest";
import { ROLES, type Role } from "./roles";
import { PROGRAMMATEUR_SEES_SAMPLE_PHOTOS } from "./lab-proposals";
import {
  SAMPLE_PHOTO_DIMENSIONS,
  SAMPLE_PHOTO_EDIT_ROLES,
  SAMPLE_PHOTO_MAX_PER_LINE,
  STORAGE_KEY,
  SWEEP_GRACE_MS,
  canEditSamplePhotos,
  canSeeSamplePhotos,
  nextFreeSlot,
  oldEnoughToSweep,
  parseLineNumber,
  photoStorageKey,
  photoSweepPlan,
  photosByLine,
  samplePhotoAccess,
  samplePhotoEditRefusal,
  samplePhotoHref,
  sniffJpeg,
  stripJpegMetadata,
} from "./sample-photos";
import { isPermanentPhotoRefusal } from "./sample-photo-upload";

/**
 * « Photos du prélèvement » (lot 8, B1): who sees them, who adds or deletes
 * them and until when, and the bytes the server keeps. The JPEGs below are
 * built by hand (structure only); the GPS « position » is an invented string.
 */

// ---- a JPEG, segment by segment ----------------------------------------------

const segment = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

function jpeg({
  width = 1600,
  height = 1200,
  sof = 0xc0,
  extra = [] as number[][],
  scan = 200,
} = {}): Uint8Array {
  const bytes = [
    0xff,
    0xd8,
    ...segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...extra.flat(),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(sof, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...segment(0xc4, [0, ...new Array(16).fill(0), 0]),
    ...segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
    ...Array.from({ length: scan }, (_, i) => (i * 7) % 255),
    0xff,
    0xd9,
  ];
  return new Uint8Array(bytes);
}

const EXIF_GPS = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS 33.5731N 7.5898W Telephone-Test")]);
const XMP = segment(0xe1, [...ascii("http://ns.adobe.com/xap/1.0/"), 0, ...ascii("<x:xmpmeta>auteur test</x:xmpmeta>")]);
const ICC = segment(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1, 9, 9, 9]);
const COMMENT = segment(0xfe, ascii("commentaire test"));
const ADOBE = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]);

const contains = (haystack: Uint8Array, needle: string) => Buffer.from(haystack).includes(Buffer.from(needle, "latin1"));

// ---- who --------------------------------------------------------------------

const owner = { id: "u-pre-1", role: "PRELEVEUR" as Role };
const otherPreleveur = { id: "u-pre-2", role: "PRELEVEUR" as Role };
const visit = (receivedAt: Date | null = null) => ({ createdById: owner.id, receivedAt, kind: "VISITE" });
const as = (role: Role) => ({ id: `u-${role.toLowerCase()}`, role });

describe("who sees the photos", () => {
  it("the préleveur, the reception, the validation desks, the Direction, the gestionnaire, the administrator", () => {
    for (const role of ["PRELEVEUR", "RECEPTIONNISTE", "VALIDATEUR", "DIRECTION", "GESTIONNAIRE", "ADMIN"] as Role[]) {
      expect(canSeeSamplePhotos(role), role).toBe(true);
    }
  });

  it("never the blind bench, the accounting, the stock nor the portal", () => {
    for (const role of ["TECHNICIEN", "COMPTABLE", "MAGASINIER", "CLIENT"] as Role[]) {
      expect(canSeeSamplePhotos(role), role).toBe(false);
      expect(samplePhotoAccess(as(role), visit()), role).toBe("FORBIDDEN");
    }
  });

  it("the responsable des paramètres only once the laboratory says so (switch, off by default)", () => {
    expect(PROGRAMMATEUR_SEES_SAMPLE_PHOTOS).toBe(false);
    expect(canSeeSamplePhotos("PROGRAMMATEUR")).toBe(PROGRAMMATEUR_SEES_SAMPLE_PHOTOS);
  });

  it("a préleveur sees his own visits only — another préleveur's does not exist for him (404)", () => {
    expect(samplePhotoAccess(owner, visit())).toBe("ALLOWED");
    expect(samplePhotoAccess(otherPreleveur, visit())).toBe("NOT_FOUND");
    expect(samplePhotoAccess(as("RECEPTIONNISTE"), visit())).toBe("ALLOWED");
  });

  it("every role is decided (none forgotten)", () => {
    for (const role of ROLES) expect(["ALLOWED", "FORBIDDEN", "NOT_FOUND"]).toContain(samplePhotoAccess(as(role), visit()));
  });
});

describe("who adds or deletes, and until when", () => {
  it("the préleveur on his own visit until the reception, then the laboratory's (409)", () => {
    expect(samplePhotoEditRefusal(owner, visit())).toBeNull();
    const locked = samplePhotoEditRefusal(owner, visit(new Date("2026-12-07T10:00:00Z")));
    expect(locked?.status).toBe(409);
    expect(locked?.error).toMatch(/réception/);
    expect(canEditSamplePhotos(owner, visit(new Date()))).toBe(false);
  });

  it("another préleveur: 404, as the série's own route", () => {
    expect(samplePhotoEditRefusal(otherPreleveur, visit())?.status).toBe(404);
  });

  it("the reception and the administrator always, received or not", () => {
    for (const role of ["RECEPTIONNISTE", "ADMIN"] as Role[]) {
      expect(samplePhotoEditRefusal(as(role), visit()), role).toBeNull();
      expect(samplePhotoEditRefusal(as(role), visit(new Date())), role).toBeNull();
    }
  });

  it("no other role ever (403), the validation desks included", () => {
    for (const role of ROLES.filter((r) => !(SAMPLE_PHOTO_EDIT_ROLES as readonly Role[]).includes(r))) {
      expect(samplePhotoEditRefusal(as(role), visit())?.status, role).toBe(403);
    }
    expect([...SAMPLE_PHOTO_EDIT_ROLES].sort()).toEqual(["ADMIN", "PRELEVEUR", "RECEPTIONNISTE"]);
  });

  it("a deposit at the counter has no « Photos du prélèvement » (400)", () => {
    expect(samplePhotoEditRefusal(as("RECEPTIONNISTE"), { ...visit(), kind: "DEPOT" })?.status).toBe(400);
  });
});

describe("six per line", () => {
  it("takes the first free slot, then none", () => {
    expect(nextFreeSlot([])).toBe(1);
    expect(nextFreeSlot([1, 2, 4])).toBe(3);
    expect(nextFreeSlot([1, 2, 3, 4, 5, 6])).toBeNull();
    expect(SAMPLE_PHOTO_MAX_PER_LINE).toBe(6);
  });

  it("reads « Échantillon N » from the URL: a whole number 1–999 only", () => {
    expect(parseLineNumber("1")).toBe(1);
    expect(parseLineNumber("42")).toBe(42);
    for (const bad of ["0", "-1", "1.5", "01", "1000", "abc", "", "1e2", " 1"]) expect(parseLineNumber(bad), bad).toBeNull();
  });
});

describe("the stored file's path", () => {
  it("is « AAAA/MM/<id> », from the server's id and the date only", () => {
    expect(photoStorageKey("p0123456789abcdef01234567", new Date("2026-12-07T23:30:00Z"))).toBe("2026/12/p0123456789abcdef01234567");
    expect(STORAGE_KEY.test("2026/12/p0123456789abcdef01234567")).toBe(true);
  });

  it("refuses anything that could leave the folder", () => {
    expect(() => photoStorageKey("../../etc/passwd", new Date())).toThrow();
    for (const bad of ["../2026/12/abcdefghijklmnopqrstu", "2026/13/abcdefghijklmnopqrstuv", "2026/12/ABC", "/etc/passwd", "2026\\12\\abcdefghijklmnopqrstuv"]) {
      expect(STORAGE_KEY.test(bad), bad).toBe(false);
    }
  });

  it("links the thumbnail and the full image through the API", () => {
    expect(samplePhotoHref("abc")).toBe("/api/sample-photos/abc");
    expect(samplePhotoHref("abc", "thumb")).toBe("/api/sample-photos/abc?size=thumb");
  });
});

describe("sniffJpeg — the bytes, never the declared type", () => {
  it("accepts a JPEG and reads its size", () => {
    expect(sniffJpeg(jpeg())).toEqual({ ok: true, width: 1600, height: 1200 });
    expect(sniffJpeg(jpeg({ sof: 0xc2, width: 900, height: 1600 }))).toEqual({ ok: true, width: 900, height: 1600 });
  });

  it("refuses a PNG, a WebP, an HTML or SVG page, an empty or truncated upload", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(200).fill(0)]);
    const webp = new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBPVP8 "), ...new Array(200).fill(0)]);
    const html = new Uint8Array(ascii(`<html><script>alert(1)</script>${" ".repeat(200)}</html>`));
    const svg = new Uint8Array(ascii(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">${" ".repeat(200)}</svg>`));
    const truncated = jpeg().slice(0, 300);
    for (const [name, bytes] of Object.entries({ png, webp, html, svg, truncated, empty: new Uint8Array() })) {
      expect(sniffJpeg(bytes).ok, name).toBe(false);
    }
  });

  it("refuses an HTML page hidden behind a JPEG header, or bytes after the image", () => {
    const polyglot = new Uint8Array([...jpeg(), ...ascii("<script>alert(1)</script>")]);
    expect(sniffJpeg(polyglot).ok).toBe(false);
    const broken = jpeg();
    broken[4] = 0xff;
    broken[5] = 0xff; // the APP0 length now runs past the file
    expect(sniffJpeg(broken).ok).toBe(false);
  });

  it("refuses a JPEG kind no phone writes (lossless, arithmetic)", () => {
    expect(sniffJpeg(jpeg({ sof: 0xc3 })).ok).toBe(false);
    expect(sniffJpeg(jpeg({ sof: 0xc9 })).ok).toBe(false);
  });

  it("refuses a size outside the bounds", () => {
    expect(sniffJpeg(jpeg({ width: 32, height: 1200 }))).toMatchObject({ ok: false, error: expect.stringMatching(/32 × 1200/) });
    expect(sniffJpeg(jpeg({ width: 5000, height: 1200 })).ok).toBe(false);
    expect(sniffJpeg(jpeg({ width: SAMPLE_PHOTO_DIMENSIONS.max, height: SAMPLE_PHOTO_DIMENSIONS.min })).ok).toBe(true);
    // The thumbnail's own bounds.
    expect(sniffJpeg(jpeg({ width: 320, height: 240 }), { min: 16, max: 640 }).ok).toBe(true);
    expect(sniffJpeg(jpeg({ width: 1600, height: 1200 }), { min: 16, max: 640 }).ok).toBe(false);
  });
});

describe("stripJpegMetadata — no GPS position, no phone model, the image untouched", () => {
  const dirty = jpeg({ extra: [EXIF_GPS, XMP, ICC, COMMENT, ADOBE] });

  it("removes APP1 (EXIF, GPS, XMP), APP2 and the comments", () => {
    expect(contains(dirty, "GPS 33.5731N")).toBe(true);
    const clean = stripJpegMetadata(dirty);
    for (const text of ["Exif", "GPS 33.5731N", "Telephone-Test", "xmpmeta", "ICC_PROFILE", "commentaire test"]) {
      expect(contains(clean, text), text).toBe(false);
    }
  });

  it("keeps what decodes the image: JFIF, Adobe's colour transform, the tables, the frame, the scan — byte for byte", () => {
    const clean = stripJpegMetadata(dirty);
    expect(contains(clean, "JFIF")).toBe(true);
    expect(contains(clean, "Adobe")).toBe(true);
    expect(sniffJpeg(clean)).toEqual({ ok: true, width: 1600, height: 1200 });
    // Without the metadata, the result IS the plain file.
    expect(Buffer.from(stripJpegMetadata(jpeg({ extra: [EXIF_GPS, COMMENT] }))).equals(Buffer.from(jpeg()))).toBe(true);
    expect(clean.length).toBe(dirty.length - EXIF_GPS.length - XMP.length - ICC.length - COMMENT.length);
  });

  it("drops a second image appended after the first EOI (a phone's MPF / gain map), with its own EXIF", () => {
    const appended = new Uint8Array([...jpeg({ extra: [EXIF_GPS] }), ...jpeg({ width: 400, height: 300, extra: [EXIF_GPS] })]);
    expect(sniffJpeg(appended)).toEqual({ ok: true, width: 1600, height: 1200 });
    const clean = stripJpegMetadata(appended);
    expect(contains(clean, "GPS 33.5731N")).toBe(false);
    expect(contains(clean, "Exif")).toBe(false);
    // The primary image alone, ending at its EOI.
    expect(Buffer.from(clean).equals(Buffer.from(jpeg()))).toBe(true);
  });

  it("removes an APP1 or a comment placed between the scans of a progressive JPEG, keeps the scans' data", () => {
    const base = jpeg({ sof: 0xc2 });
    const eoi = base.length - 2;
    // A second scan: its own Huffman table and SOS, then data with a stuffed byte and a restart marker.
    const secondScan = [
      ...EXIF_GPS,
      ...COMMENT,
      ...segment(0xc4, [0x10, ...new Array(16).fill(0), 0]),
      ...segment(0xda, [1, 1, 0x11, 1, 0x3f, 0]),
      1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 5,
    ];
    const progressive = new Uint8Array([...base.subarray(0, eoi), ...secondScan, 0xff, 0xd9]);
    expect(sniffJpeg(progressive).ok).toBe(true);
    const clean = stripJpegMetadata(progressive);
    for (const text of ["Exif", "GPS 33.5731N", "commentaire test"]) expect(contains(clean, text), text).toBe(false);
    const expected = new Uint8Array([...base.subarray(0, eoi), ...secondScan.slice(EXIF_GPS.length + COMMENT.length), 0xff, 0xd9]);
    expect(Buffer.from(clean).equals(Buffer.from(expected))).toBe(true);
    expect(sniffJpeg(clean).ok).toBe(true);
  });

  it("refuses a file whose structure breaks after the first scan, even when it ends with FF D9", () => {
    const base = jpeg();
    // After the scan, an APP1 whose length runs past the file, then FF D9.
    const broken = new Uint8Array([...base.subarray(0, base.length - 2), 0xff, 0xe1, 0x7f, 0xff, 1, 2, 3, 0xff, 0xd9]);
    expect(sniffJpeg(broken).ok).toBe(false);
    expect(stripJpegMetadata(broken)).toBe(broken);
  });

  it("is idempotent", () => {
    const once = stripJpegMetadata(dirty);
    expect(Buffer.from(stripJpegMetadata(once)).equals(Buffer.from(once))).toBe(true);
    const plain = jpeg();
    expect(Buffer.from(stripJpegMetadata(plain)).equals(Buffer.from(plain))).toBe(true);
  });
});

describe("the orphan sweep (scripts/sweep-sample-photos.ts)", () => {
  it("finds the files without a row, the rows without a file and the temporary leftovers", () => {
    const rows = [
      { id: "kept", storageKey: "2026/12/pkept0000000000000000000" },
      { id: "lost", storageKey: "2026/12/plost0000000000000000000" },
    ];
    const plan = photoSweepPlan(
      [
        "2026/12/pkept0000000000000000000.jpg",
        "2026/12/pkept0000000000000000000.thumb.jpg",
        "2026/12/porphan000000000000000000.jpg",
        "2026/12/porphan000000000000000000.thumb.jpg",
        "2026/12/pkept0000000000000000000.jpg.1a2b3c4d.tmp",
      ],
      rows
    );
    expect(plan.orphanFiles).toEqual(["2026/12/porphan000000000000000000.jpg", "2026/12/porphan000000000000000000.thumb.jpg"]);
    expect(plan.rowsWithoutFile.map((row) => row.id)).toEqual(["lost"]);
    expect(plan.temporaryFiles).toHaveLength(1);
  });

  it("never deletes what is younger than one hour: an upload writes its files before its row", () => {
    const now = Date.parse("2026-12-07T10:00:00Z");
    expect(SWEEP_GRACE_MS).toBe(60 * 60 * 1000);
    expect(oldEnoughToSweep(now - 5_000, now)).toBe(false);
    expect(oldEnoughToSweep(now - SWEEP_GRACE_MS, now)).toBe(false);
    expect(oldEnoughToSweep(now - SWEEP_GRACE_MS - 1, now)).toBe(true);
    expect(oldEnoughToSweep(Number.NaN, now)).toBe(false);
  });

  it("reports nothing when the folder and the rows agree", () => {
    const plan = photoSweepPlan(["2026/12/pa00000000000000000000.jpg", "2026/12/pa00000000000000000000.thumb.jpg"], [
      { id: "a", storageKey: "2026/12/pa00000000000000000000" },
    ]);
    expect(plan).toEqual({ orphanFiles: [], rowsWithoutFile: [], temporaryFiles: [] });
  });
});

describe("photosByLine", () => {
  it("groups the photos of a série by « Échantillon N »", () => {
    const photo = (id: string, lineNumber: number, slot: number) => ({ id, lineNumber, slot, width: 1, height: 1, createdAt: "" });
    expect(photosByLine([photo("a", 1, 1), photo("b", 2, 1), photo("c", 1, 2)])).toEqual({
      1: [photo("a", 1, 1), photo("c", 1, 2)],
      2: [photo("b", 2, 1)],
    });
  });
});

describe("isPermanentPhotoRefusal — what « Réessayer » can never fix", () => {
  it("a 4xx (line full, received, unreadable, too large, gone, refused) — not the network, the server or a session", () => {
    for (const status of [400, 403, 404, 409, 413]) expect(isPermanentPhotoRefusal(status), String(status)).toBe(true);
    for (const status of [0, 401, 408, 429, 500, 502, 503]) expect(isPermanentPhotoRefusal(status), String(status)).toBe(false);
  });
});
