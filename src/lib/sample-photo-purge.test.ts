import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The go-live purge of the demonstration clients (lot 8, B4): the photo rows
 * cascade with the séries; their FILES go after the commit — never in the
 * dry run, never when the transaction fails. Database, disk and journal
 * stubbed; invented ids only.
 */

const stubs = vi.hoisted(() => {
  const tx = {
    emailLog: { deleteMany: vi.fn() },
    invoice: { deleteMany: vi.fn() },
    sample: { deleteMany: vi.fn(), findMany: vi.fn() },
    serie: { deleteMany: vi.fn(), findMany: vi.fn() },
    client: { deleteMany: vi.fn() },
    counter: { findMany: vi.fn(), update: vi.fn() },
  };
  const prisma = {
    client: { findMany: vi.fn() },
    serie: { findMany: vi.fn() },
    report: { count: vi.fn() },
    emailLog: { count: vi.fn() },
    invoice: { findMany: vi.fn() },
    sampleLinePhoto: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  return { tx, prisma, audit: vi.fn(), deleteFiles: vi.fn() };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.audit }));
vi.mock("@/lib/sample-photo-store", () => ({ deleteSamplePhotoFiles: stubs.deleteFiles }));
vi.mock("@/lib/auth", () => ({
  requireApiRole: async () => ({ id: "u-admin", username: "admin", name: "Admin", role: "ADMIN", mustChangePassword: false }),
}));

import { POST } from "../app/api/admin/maintenance/purge-clients/route";

const purge = (body: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/admin/maintenance/purge-clients", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  stubs.prisma.client.findMany.mockResolvedValue([{ id: "c-demo", name: "Client démo test", _count: {} }]);
  stubs.prisma.serie.findMany.mockResolvedValue([{ serialNumber: "1/26" }]);
  stubs.prisma.report.count.mockResolvedValue(0);
  stubs.prisma.emailLog.count.mockResolvedValue(0);
  stubs.prisma.invoice.findMany.mockResolvedValue([]);
  stubs.prisma.sampleLinePhoto.findMany.mockResolvedValue([
    { storageKey: "2026/12/pa00000000000000000000" },
    { storageKey: "2026/12/pb00000000000000000000" },
  ]);
  stubs.tx.counter.findMany.mockResolvedValue([]);
  stubs.prisma.$transaction.mockImplementation(async (work: (tx: typeof stubs.tx) => Promise<void>) => work(stubs.tx));
  stubs.deleteFiles.mockResolvedValue(true);
});

describe("purge-clients and the « Photos du prélèvement »", () => {
  it("the dry run counts the photos and deletes nothing", async () => {
    const response = await purge({ mode: "analyse", clientIds: ["c-demo"] });
    expect((await response.json()).samplePhotos).toBe(2);
    expect(stubs.deleteFiles).not.toHaveBeenCalled();
  });

  it("the commit removes each photo's files after the transaction, and journals what is left", async () => {
    stubs.deleteFiles.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const response = await purge({ mode: "commit", clientIds: ["c-demo"], confirm: "SUPPRIMER" });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(stubs.deleteFiles.mock.calls.map(([key]) => key)).toEqual(["2026/12/pa00000000000000000000", "2026/12/pb00000000000000000000"]);
    expect(body.photoFilesLeft).toBe(1);
    expect(stubs.audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ samplePhotos: 2, photoFilesLeft: 1 }) }));
  });

  it("a failed transaction leaves the files where they are", async () => {
    stubs.prisma.$transaction.mockRejectedValue(new Error("lock"));
    const response = await purge({ mode: "commit", clientIds: ["c-demo"], confirm: "SUPPRIMER" });
    expect(response.status).toBe(500);
    expect(stubs.deleteFiles).not.toHaveBeenCalled();
  });
});
