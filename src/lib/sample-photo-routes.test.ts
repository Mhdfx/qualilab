import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "./roles";

/**
 * The « Photos du prélèvement » routes (lot 8, B1) run for real, with the
 * guard deciding as `requireApiRole` does (`roleAllowed`); the database, the
 * disk and the journal are stubbed. Invented séries and bytes only.
 */

const stubs = vi.hoisted(() => {
  const prisma = {
    serie: { findUnique: vi.fn() },
    sample: { count: vi.fn() },
    sampleLinePhoto: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  };
  const store = {
    writeSamplePhotoFiles: vi.fn(),
    readSamplePhotoFile: vi.fn(),
    deleteSamplePhotoFiles: vi.fn(),
  };
  return { prisma, store, role: { current: "PRELEVEUR" as string, id: "u-pre-1" }, audit: vi.fn() };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./audit")>()),
  logAudit: stubs.audit,
}));
vi.mock("@/lib/sample-photo-store", async () => {
  const { createHash } = await import("node:crypto");
  return {
    ...stubs.store,
    newPhotoId: () => "p0123456789abcdef01234567",
    sha256Hex: (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex"),
  };
});
vi.mock("@/lib/auth", async () => {
  const { NextResponse } = await import("next/server");
  const { roleAllowed } = await import("@/lib/roles");
  return {
    requireApiRole: async (...allowed: Role[]) =>
      roleAllowed(stubs.role.current as Role, allowed)
        ? { id: stubs.role.id, username: "u", name: "U", role: stubs.role.current, mustChangePassword: false }
        : NextResponse.json({ error: "Accès refusé." }, { status: 403 }),
  };
});

import { createHash } from "node:crypto";
import { GET as listGet, POST as upload } from "../app/api/series/[id]/lines/[line]/photos/route";
import { DELETE as photoDelete, GET as photoGet } from "../app/api/sample-photos/[photoId]/route";

// ---- a JPEG (structure only) -------------------------------------------------

const segment = (marker: number, payload: number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
function jpeg(width: number, height: number, extra: number[][] = []): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    ...segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...extra.flat(),
    ...segment(0xdb, [0, ...new Array(64).fill(1)]),
    ...segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
    ...Array.from({ length: 300 }, (_, i) => (i * 13) % 255),
    0xff, 0xd9,
  ]);
}
const GPS = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS 33.5731N 7.5898W")]);

const SERIE = { id: "se1", kind: "VISITE", serialNumber: "12/26", createdById: "u-pre-1", receivedAt: null as Date | null };

function multipart(parts: Record<string, Uint8Array | string>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [name, value] of Object.entries(parts)) {
    if (typeof value === "string") form.append(name, value);
    else form.append(name, new Blob([new Uint8Array(value)], { type: "image/jpeg" }), `${name}.jpg`);
  }
  return new Request("http://localhost/api/series/se1/lines/1/photos", { method: "POST", body: form, headers });
}
const params = (line = "1") => ({ params: Promise.resolve({ id: "se1", line }) });
const photoParams = (photoId = "p0123456789abcdef01234567") => ({ params: Promise.resolve({ photoId }) });
const as = (role: string, id = `u-${role.toLowerCase()}`) => {
  stubs.role.current = role;
  stubs.role.id = id;
};

beforeEach(() => {
  vi.clearAllMocks();
  as("PRELEVEUR", "u-pre-1");
  stubs.prisma.serie.findUnique.mockResolvedValue({ ...SERIE });
  stubs.prisma.sample.count.mockResolvedValue(2);
  stubs.prisma.sampleLinePhoto.findMany.mockResolvedValue([]);
  stubs.prisma.sampleLinePhoto.findFirst.mockResolvedValue(null);
  stubs.prisma.sampleLinePhoto.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: data.id,
    slot: data.slot,
    width: data.width,
    height: data.height,
    createdAt: data.createdAt,
  }));
  stubs.store.writeSamplePhotoFiles.mockResolvedValue(undefined);
  stubs.store.deleteSamplePhotoFiles.mockResolvedValue(true);
});

describe("POST /api/series/[id]/lines/[line]/photos", () => {
  it("keeps a JPEG without its EXIF / GPS, in slot 1, journalled with the SHA-256 of what is stored", async () => {
    const response = await upload(multipart({ file: jpeg(1600, 1200, [GPS]), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(201);
    const [key, full, thumb] = stubs.store.writeSamplePhotoFiles.mock.calls[0] as [string, Uint8Array, Uint8Array];
    expect(key).toMatch(/^\d{4}\/\d{2}\/p0123456789abcdef01234567$/);
    expect(Buffer.from(full).includes(Buffer.from("GPS"))).toBe(false);
    expect(Buffer.from(full).equals(Buffer.from(jpeg(1600, 1200)))).toBe(true);
    expect(thumb.length).toBeGreaterThan(0);
    const sha = createHash("sha256").update(full).digest("hex");
    expect(stubs.prisma.sampleLinePhoto.create.mock.calls[0][0].data).toMatchObject({
      serieId: "se1",
      lineNumber: 1,
      slot: 1,
      sha256: sha,
      width: 1600,
      height: 1200,
      takenById: "u-pre-1",
      contentType: "image/jpeg",
    });
    expect(stubs.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "SAMPLE_PHOTO_ADDED",
        entity: "Serie",
        entityId: "se1",
        metadata: expect.objectContaining({ serialNumber: "12/26", lineNumber: 1, slot: 1, sha256: sha, bytes: full.length }),
      })
    );
  });

  it("refuses the 7th photo of a line (409) and writes nothing", async () => {
    stubs.prisma.sampleLinePhoto.findMany.mockResolvedValue([1, 2, 3, 4, 5, 6].map((slot) => ({ slot })));
    const response = await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("6 photos maximum par échantillon.");
    expect(stubs.store.writeSamplePhotoFiles).not.toHaveBeenCalled();
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("loses a race for the last slot cleanly: 409 and the files removed again", async () => {
    stubs.prisma.sampleLinePhoto.findMany
      .mockResolvedValueOnce([1, 2, 3, 4, 5].map((slot) => ({ slot })))
      .mockResolvedValueOnce([1, 2, 3, 4, 5].map((slot) => ({ slot })))
      .mockResolvedValue([1, 2, 3, 4, 5, 6].map((slot) => ({ slot })));
    stubs.prisma.sampleLinePhoto.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    const response = await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(409);
    expect(stubs.store.deleteSamplePhotoFiles).toHaveBeenCalledTimes(1);
  });

  it("answers the photo already stored when the same photo is sent again (200): no file, no slot, no journal line", async () => {
    const stored = { id: "pstored00000000000000000", slot: 2, width: 1600, height: 1200, createdAt: new Date("2026-12-07T09:00:00Z") };
    stubs.prisma.sampleLinePhoto.findFirst.mockResolvedValue(stored);
    const response = await upload(multipart({ file: jpeg(1600, 1200, [GPS]), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: stored.id, slot: 2, lineNumber: 1 });
    // Looked up on this line, by the SHA-256 of the stripped bytes (the same whatever the metadata).
    const sha = createHash("sha256").update(jpeg(1600, 1200)).digest("hex");
    expect(stubs.prisma.sampleLinePhoto.findFirst.mock.calls[0][0].where).toEqual({ serieId: "se1", lineNumber: 1, sha256: sha });
    expect(stubs.store.writeSamplePhotoFiles).not.toHaveBeenCalled();
    expect(stubs.prisma.sampleLinePhoto.create).not.toHaveBeenCalled();
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("resolves a resend to a full line (200) instead of « 6 photos maximum »", async () => {
    stubs.prisma.sampleLinePhoto.findMany.mockResolvedValue([1, 2, 3, 4, 5, 6].map((slot) => ({ slot })));
    stubs.prisma.sampleLinePhoto.findFirst.mockResolvedValue({ id: "pstored00000000000000000", slot: 6, width: 1600, height: 1200, createdAt: new Date() });
    const response = await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(200);
    expect(stubs.store.writeSamplePhotoFiles).not.toHaveBeenCalled();
  });

  it("a third upload racing two others for the same slots still gets a free one (not « full » with 4 free)", async () => {
    stubs.prisma.sampleLinePhoto.findMany
      .mockResolvedValueOnce([]) // the « full » check
      .mockResolvedValueOnce([]) // attempt 1: slot 1, taken by A
      .mockResolvedValueOnce([{ slot: 1 }]) // attempt 2: slot 2, taken by B
      .mockResolvedValue([{ slot: 1 }, { slot: 2 }]); // attempt 3: slot 3
    stubs.prisma.sampleLinePhoto.create
      .mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }))
      .mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    const response = await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(201);
    expect((await response.json()).slot).toBe(3);
    expect(stubs.store.deleteSamplePhotoFiles).not.toHaveBeenCalled();
  });

  it("refuses more than 2 MB announced (413) before reading the body", async () => {
    const request = multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }, { "content-length": String(2_000_001) });
    const response = await upload(request, params());
    expect(response.status).toBe(413);
    expect(stubs.prisma.serie.findUnique).not.toHaveBeenCalled();
  });

  it("measures the parts once parsed too (a chunked body announces nothing): 413", async () => {
    const big = new Uint8Array(1_600_000);
    big.set(jpeg(1600, 1200));
    const response = await upload(multipart({ file: big, thumb: jpeg(320, 240) }), params());
    expect(response.status).toBe(413);
    expect(stubs.store.writeSamplePhotoFiles).not.toHaveBeenCalled();
  });

  it("refuses what is not a JPEG — a PNG, an HTML page — whatever its declared type (400)", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(400).fill(7)]);
    const html = new Uint8Array(ascii(`<html><script>alert(1)</script>${" ".repeat(300)}</html>`));
    for (const file of [png, html]) {
      const response = await upload(multipart({ file, thumb: jpeg(320, 240) }), params());
      expect(response.status).toBe(400);
    }
    const badThumb = await upload(multipart({ file: jpeg(1600, 1200), thumb: html }), params());
    expect(badThumb.status).toBe(400);
    expect(stubs.store.writeSamplePhotoFiles).not.toHaveBeenCalled();
  });

  it("refuses a missing part (400)", async () => {
    expect((await upload(multipart({ file: jpeg(1600, 1200) }), params())).status).toBe(400);
    expect((await upload(multipart({ file: "texte", thumb: jpeg(320, 240) }), params())).status).toBe(400);
  });

  it("locks the préleveur once the série is received (409), never the reception", async () => {
    stubs.prisma.serie.findUnique.mockResolvedValue({ ...SERIE, receivedAt: new Date("2026-12-07T10:00:00Z") });
    expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params())).status).toBe(409);
    as("RECEPTIONNISTE");
    expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params())).status).toBe(201);
  });

  it("another préleveur's visit: 404; a line that does not exist: 404; a bad line number: 404", async () => {
    as("PRELEVEUR", "u-pre-2");
    expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params())).status).toBe(404);
    as("PRELEVEUR", "u-pre-1");
    stubs.prisma.sample.count.mockResolvedValue(0);
    expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params("9"))).status).toBe(404);
    expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params("../1"))).status).toBe(404);
  });

  it("is refused to every role but the préleveur, the reception and the administrator (403)", async () => {
    for (const role of ["TECHNICIEN", "VALIDATEUR", "DIRECTION", "GESTIONNAIRE", "COMPTABLE", "MAGASINIER", "PROGRAMMATEUR", "CLIENT"]) {
      as(role);
      expect((await upload(multipart({ file: jpeg(1600, 1200), thumb: jpeg(320, 240) }), params())).status, role).toBe(403);
    }
  });
});

describe("GET /api/sample-photos/[photoId]", () => {
  const PHOTO = {
    id: "p0123456789abcdef01234567",
    lineNumber: 1,
    slot: 2,
    sha256: "a".repeat(64),
    storageKey: "2026/12/p0123456789abcdef01234567",
    takenById: "u-pre-1",
    serie: { ...SERIE },
  };
  beforeEach(() => {
    stubs.prisma.sampleLinePhoto.findUnique.mockResolvedValue({ ...PHOTO, serie: { ...SERIE } });
    stubs.store.readSamplePhotoFile.mockResolvedValue(jpeg(1600, 1200));
  });
  const get = (query = "") => photoGet(new Request(`http://localhost/api/sample-photos/${PHOTO.id}${query}`), photoParams());

  it("serves a private, never-cached JPEG the browser must not sniff, in a sandbox", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox; frame-ancestors 'none'");
    expect(response.headers.get("content-disposition")).toBe('inline; filename="photo-12-26-1-2.jpg"');
  });

  it("journals the full image (SAMPLE_PHOTO_VIEWED), never a thumbnail", async () => {
    await get();
    expect(stubs.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "SAMPLE_PHOTO_VIEWED", entityId: "se1" }));
    stubs.audit.mockClear();
    await get("?size=thumb");
    expect(stubs.store.readSamplePhotoFile).toHaveBeenLastCalledWith(PHOTO.storageKey, "thumb");
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("never to the blind bench, the accounting, the stock, the portal (403) — nor the programme while the switch is off", async () => {
    for (const role of ["TECHNICIEN", "COMPTABLE", "MAGASINIER", "CLIENT", "PROGRAMMATEUR"]) {
      as(role);
      const response = await get("?size=thumb");
      expect(response.status, role).toBe(403);
      expect(response.headers.get("content-type"), role).not.toBe("image/jpeg");
    }
    expect(stubs.store.readSamplePhotoFile).not.toHaveBeenCalled();
  });

  it("another préleveur: 404; an id that is not one of ours: 404 without a query", async () => {
    as("PRELEVEUR", "u-pre-2");
    expect((await get()).status).toBe(404);
    as("VALIDATEUR");
    stubs.prisma.sampleLinePhoto.findUnique.mockClear();
    const odd = await photoGet(new Request("http://localhost/api/sample-photos/x"), photoParams("../../etc"));
    expect(odd.status).toBe(404);
    expect(stubs.prisma.sampleLinePhoto.findUnique).not.toHaveBeenCalled();
  });

  it("a file missing on the disk: 404, said plainly", async () => {
    as("RECEPTIONNISTE");
    stubs.store.readSamplePhotoFile.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
  });
});

describe("DELETE /api/sample-photos/[photoId]", () => {
  const PHOTO = {
    id: "p0123456789abcdef01234567",
    lineNumber: 1,
    slot: 3,
    sha256: "b".repeat(64),
    storageKey: "2026/12/p0123456789abcdef01234567",
    takenById: "u-pre-1",
  };
  beforeEach(() => {
    stubs.prisma.sampleLinePhoto.findUnique.mockResolvedValue({ ...PHOTO, serie: { ...SERIE } });
    stubs.prisma.sampleLinePhoto.deleteMany.mockResolvedValue({ count: 1 });
  });
  const del = () => photoDelete(new Request(`http://localhost/api/sample-photos/${PHOTO.id}`, { method: "DELETE" }), photoParams());

  it("deletes the row, then the files, journalled with the SHA-256", async () => {
    const response = await del();
    expect(response.status).toBe(200);
    expect(stubs.prisma.sampleLinePhoto.deleteMany).toHaveBeenCalledWith({ where: { id: PHOTO.id } });
    expect(stubs.store.deleteSamplePhotoFiles).toHaveBeenCalledWith(PHOTO.storageKey);
    expect(stubs.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "SAMPLE_PHOTO_DELETED",
        metadata: expect.objectContaining({ sha256: PHOTO.sha256, slot: 3, takenById: "u-pre-1", lineNumber: 1 }),
      })
    );
  });

  it("the préleveur until the reception only (409), the reception after it", async () => {
    stubs.prisma.sampleLinePhoto.findUnique.mockResolvedValue({ ...PHOTO, serie: { ...SERIE, receivedAt: new Date() } });
    expect((await del()).status).toBe(409);
    expect(stubs.prisma.sampleLinePhoto.deleteMany).not.toHaveBeenCalled();
    as("RECEPTIONNISTE");
    expect((await del()).status).toBe(200);
  });

  it("never the validation desks nor the bench (403)", async () => {
    for (const role of ["VALIDATEUR", "DIRECTION", "TECHNICIEN", "GESTIONNAIRE"]) {
      as(role);
      expect((await del()).status, role).toBe(403);
    }
    expect(stubs.prisma.sampleLinePhoto.deleteMany).not.toHaveBeenCalled();
  });
});

describe("GET /api/series/[id]/lines/[line]/photos", () => {
  it("lists the line's photos and says whether this person may change them", async () => {
    stubs.prisma.sampleLinePhoto.findMany.mockResolvedValue([{ id: "p1", slot: 1, width: 1600, height: 1200, createdAt: new Date() }]);
    const response = await listGet(new Request("http://localhost/x"), params());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ lineNumber: 1, max: 6, editable: true, photos: [{ id: "p1", slot: 1, lineNumber: 1 }] });
    as("VALIDATEUR");
    expect((await (await listGet(new Request("http://localhost/x"), params())).json()).editable).toBe(false);
  });

  it("never to the bench (403)", async () => {
    as("TECHNICIEN");
    expect((await listGet(new Request("http://localhost/x"), params())).status).toBe(403);
  });
});
