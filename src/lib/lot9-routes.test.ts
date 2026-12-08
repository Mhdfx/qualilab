import { beforeEach, describe, expect, it, vi } from "vitest";
import { programmeVersion } from "./programme-input";
import { NEGATIVE_READING_MESSAGE } from "./result-value";
import { SHEET_SAVED_BY_COLLEAGUE, SHEET_SAVED_ELSEWHERE } from "./take-over-sheet";

/**
 * Review of lot 9: the corrections of cluster A were guarded by tests that
 * read the sources. Here the three route handlers run for real; the
 * database (and its transaction), the session guard, the journal and the
 * loaders the routes delegate to are stubbed, and what each handler answers
 * and asks to write is checked.
 *
 * - PATCH /api/series/[id]: the préleveur's lock after the reception, the
 *   missing protocol photo still addable, the journal's before / after.
 * - PUT /api/samples/[id]/programme: a sheet loaded before another save → 409.
 * - PUT /api/samples/[id]/results: a reading below zero → 400 (but not in
 *   °C), a save from another tab → 409, the sheet's own save → no 409.
 */

const stubs = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    sample: { findUnique: vi.fn(), updateMany: vi.fn() },
    sampleParameter: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    result: { findMany: vi.fn(), count: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
    resultUnit: { deleteMany: vi.fn(), createMany: vi.fn() },
    user: { findUnique: vi.fn() },
  };
  return {
    tx,
    prisma: {
      $transaction: vi.fn(),
      serie: { findUnique: vi.fn(), update: vi.fn(), count: vi.fn() },
      analysisParameter: { findMany: vi.fn() },
      productType: { findMany: vi.fn() },
    },
    logAudit: vi.fn(),
    session: { current: null as null | Record<string, unknown> },
    loadAssignedSample: vi.fn(),
    loadProgrammeSample: vi.fn(),
    validateProgramme: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.logAudit }));
vi.mock("@/lib/auth", () => ({
  requireApiRole: async () => stubs.session.current,
  requireRole: async () => stubs.session.current,
}));
vi.mock("@/lib/sample-access", () => ({ loadAssignedSample: stubs.loadAssignedSample }));
vi.mock("@/lib/bench-plan", async (original) => {
  const actual = await original<typeof import("./bench-plan")>();
  return { ...actual, loadBenchPlans: async () => actual.emptyBenchPlans() };
});
vi.mock("@/lib/programme-referential", () => ({
  loadProgrammeSample: stubs.loadProgrammeSample,
  loadProgrammeNatures: async () => [],
  loadProgrammeReferential: async () => ({}),
  normVersionsForParameters: async () => ({}),
  programmeNatureContext: () => ({}),
  programmeOf: () => ({}),
  serializeProgramme: (sample: { id: string }) => ({ id: sample.id }),
}));
vi.mock("@/lib/programme-input", async (original) => {
  const actual = await original<typeof import("./programme-input")>();
  return {
    ...actual,
    resolveProgrammeNature: () => ({ ok: true, changed: null, natureId: "n-1" }),
    validateProgramme: stubs.validateProgramme,
  };
});
vi.mock("@/lib/billing-hold", () => ({ heldInvoices: async () => new Map() }));

import { PATCH as patchSerie } from "../app/api/series/[id]/route";
import { PUT as putProgramme } from "../app/api/samples/[id]/programme/route";
import { PUT as putResults } from "../app/api/samples/[id]/results/route";

const PRELEVEUR = { id: "u-pre", username: "pre1", name: "Préleveur", role: "PRELEVEUR", roles: ["PRELEVEUR"], via: ["PRELEVEUR"] };
const RECEPTION = { id: "u-rec", username: "recep1", name: "Réception", role: "RECEPTIONNISTE", roles: ["RECEPTIONNISTE"], via: ["RECEPTIONNISTE"] };
const PROGRAMMATEUR = { id: "u-prog", username: "param1", name: "Programme", role: "PROGRAMMATEUR", roles: ["PROGRAMMATEUR"], via: ["PROGRAMMATEUR"] };
const TECH = { id: "u-tech", username: "tech1", name: "Technicien", role: "TECHNICIEN", roles: ["TECHNICIEN"], via: ["TECHNICIEN"] };

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U";

function call<T>(handler: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<T>, method: string, id: string, body: unknown) {
  return handler(
    new Request(`http://localhost/x/${id}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  stubs.prisma.$transaction.mockImplementation(async (fn: (client: typeof stubs.tx) => unknown) => fn(stubs.tx));
});

// ─── PATCH /api/series/[id] ─────────────────────────────────────────────────

/** A visit of the préleveur, received by the laboratory. */
const RECEIVED_SERIE = {
  id: "s-1",
  createdById: PRELEVEUR.id,
  cadre: "CONVENTION",
  cadreNote: null,
  controleOfficiel: false,
  organismePreleveur: null,
  etablissement: null,
  origine: null,
  startedAt: new Date("2026-12-07T08:00:00Z"),
  samplingTimeDeclared: true,
  endedAt: new Date("2026-12-07T09:00:00Z"),
  arrivedAt: new Date("2026-12-07T10:00:00Z"),
  coolerTemperature: 4,
  receivedAt: new Date("2026-12-07T10:30:00Z"),
  serialNumber: "TEST UI L9 1/26",
  interlocutor: "Mme Test",
  clientReference: "REF-TEST",
  notes: "Notes de test",
};

describe("PATCH /api/series/[id] — the préleveur after the reception (lot 9 and its review)", () => {
  beforeEach(() => {
    stubs.prisma.serie.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...RECEIVED_SERIE,
      ...data,
      samples: [],
    }));
    stubs.prisma.serie.count.mockResolvedValue(0);
  });

  it("refuses a change of the interlocutor, the client's reference or the notes (400), writes nothing", async () => {
    stubs.session.current = PRELEVEUR;
    for (const body of [{ interlocutor: "Autre" }, { clientReference: "REF-2" }, { notes: "Autre note" }]) {
      stubs.prisma.serie.findUnique.mockResolvedValueOnce(RECEIVED_SERIE);
      const response = await call(patchSerie, "PATCH", "s-1", body);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/^La série est réceptionnée : le laboratoire seul peut changer/);
    }
    expect(stubs.prisma.serie.update).not.toHaveBeenCalled();
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("never lets the préleveur replace or remove the attached photo", async () => {
    stubs.session.current = PRELEVEUR;
    for (const next of [PHOTO.replace("/9j", "/8j"), null]) {
      stubs.prisma.serie.findUnique
        .mockResolvedValueOnce(RECEIVED_SERIE)
        .mockResolvedValueOnce({ signedProtocolData: PHOTO, signedProtocolReceived: null });
      const response = await call(patchSerie, "PATCH", "s-1", { signedProtocolData: next });
      expect(response.status).toBe(400);
    }
    expect(stubs.prisma.serie.update).not.toHaveBeenCalled();
  });

  it("lets the préleveur add a photo still missing, journalled « ajoutée après la réception »", async () => {
    stubs.session.current = PRELEVEUR;
    stubs.prisma.serie.findUnique
      .mockResolvedValueOnce(RECEIVED_SERIE)
      .mockResolvedValueOnce({ signedProtocolData: null, signedProtocolReceived: false });
    const response = await call(patchSerie, "PATCH", "s-1", { signedProtocolData: PHOTO });
    expect(response.status).toBe(200);
    expect(stubs.prisma.serie.update.mock.calls[0][0].data).toEqual({ signedProtocolData: PHOTO });
    expect(stubs.logAudit.mock.calls[0][0].metadata.photo).toBe("ajoutée après la réception");
    expect((await response.json()).hasSignedProtocol).toBe(true);
  });

  it("refuses that addition once the reception noted the paper protocol received", async () => {
    stubs.session.current = PRELEVEUR;
    stubs.prisma.serie.findUnique
      .mockResolvedValueOnce(RECEIVED_SERIE)
      .mockResolvedValueOnce({ signedProtocolData: null, signedProtocolReceived: true });
    const response = await call(patchSerie, "PATCH", "s-1", { signedProtocolData: PHOTO });
    expect(response.status).toBe(400);
    expect(stubs.prisma.serie.update).not.toHaveBeenCalled();
  });

  it("lets the reception correct them, the journal keeping before → after", async () => {
    stubs.session.current = RECEPTION;
    stubs.prisma.serie.findUnique.mockResolvedValueOnce(RECEIVED_SERIE);
    const response = await call(patchSerie, "PATCH", "s-1", {
      interlocutor: "M. Autre",
      clientReference: "REF-NEW",
      notes: "Corrigé",
    });
    expect(response.status).toBe(200);
    const metadata = stubs.logAudit.mock.calls[0][0].metadata;
    expect(metadata.interlocutor).toEqual({ avant: "Mme Test", apres: "M. Autre" });
    expect(metadata.clientReference).toEqual({ avant: "REF-TEST", apres: "REF-NEW" });
    expect(metadata.notes).toEqual({ avant: "Notes de test", apres: "Corrigé" });
  });
});

// ─── PUT /api/samples/[id]/programme ────────────────────────────────────────

const STORED_PROGRAMME = {
  natureId: "n-1",
  productTypeId: null,
  unitCount: 1,
  testPortion: null,
  priority: "NORMALE" as const,
  dueAt: null,
  programmeNote: null,
  parameters: [{ parameterId: "p-1", normVersionId: null, dilutionFactor: null, note: null }],
};

describe("PUT /api/samples/[id]/programme — a sheet loaded before another save (lot 9)", () => {
  beforeEach(() => {
    stubs.session.current = PROGRAMMATEUR;
    stubs.loadProgrammeSample.mockResolvedValue({
      id: "sm-1",
      code: "TEST-1",
      controlCode: null,
      status: "PROGRAMME",
      analysisBlocked: false,
      clientId: "c-1",
      natureId: "n-1",
      type: "ALIMENTAIRE",
      nature: { id: "n-1", code: "A", label: "Alimentaire" },
      technician: null,
      parameters: [],
    });
    stubs.prisma.analysisParameter.findMany.mockResolvedValue([]);
    stubs.validateProgramme.mockReturnValue({
      ok: true,
      value: { ...STORED_PROGRAMME, parameters: [], parameterIds: [], confirm: false },
    });
    stubs.tx.$queryRaw.mockResolvedValue([{ id: "sm-1" }]);
    stubs.tx.sampleParameter.findMany.mockResolvedValue([]);
    stubs.tx.sampleParameter.deleteMany.mockResolvedValue({ count: 1 });
    stubs.tx.result.deleteMany.mockResolvedValue({ count: 0 });
    stubs.tx.sample.updateMany.mockResolvedValue({ count: 1 });
  });

  it("answers 409 PROGRAMME_CHANGED under the row lock and erases nothing", async () => {
    stubs.tx.sample.findUnique.mockResolvedValue({ ...STORED_PROGRAMME, programmeNote: "saved in another tab" });
    const response = await call(putProgramme, "PUT", "sm-1", { parameterIds: [], version: programmeVersion(STORED_PROGRAMME) });
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("PROGRAMME_CHANGED");
    expect(String(stubs.tx.$queryRaw.mock.calls[0][0].join("?"))).toContain("FOR UPDATE");
    expect(stubs.tx.sampleParameter.deleteMany).not.toHaveBeenCalled();
    expect(stubs.tx.sample.updateMany).not.toHaveBeenCalled();
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("writes when the stored programme is still the one the sheet loaded", async () => {
    stubs.tx.sample.findUnique.mockResolvedValue(STORED_PROGRAMME);
    const response = await call(putProgramme, "PUT", "sm-1", { parameterIds: [], version: programmeVersion(STORED_PROGRAMME) });
    expect(response.status).toBe(200);
    expect(stubs.tx.sampleParameter.deleteMany).toHaveBeenCalledTimes(1);
    expect(stubs.logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "SAMPLE_PROGRAMME_UPDATED" }));
  });

  it("keeps a save without version unchecked, as before", async () => {
    const response = await call(putProgramme, "PUT", "sm-1", { parameterIds: [] });
    expect(response.status).toBe(200);
    expect(stubs.tx.sample.findUnique).not.toHaveBeenCalled();
  });
});

// ─── PUT /api/samples/[id]/results ──────────────────────────────────────────

const LOADED_AT = new Date("2026-12-08T08:00:00.000Z");

function benchSample(unit: string) {
  return {
    id: "sm-2",
    code: "TEST-2",
    controlCode: "TEST UI L9 2",
    status: "EN_ANALYSE",
    technicianId: TECH.id,
    technician: { name: TECH.name },
    analysisBlocked: false,
    unitCount: 1,
    parameters: [
      {
        parameterId: "p-1",
        technicianId: null,
        technician: null,
        normVersionId: null,
        dilutionFactor: null,
        parameter: { id: "p-1", name: "Paramètre test", unit, threshold: null, limitValue: null, calcFactor: null },
      },
    ],
  };
}

/** The lines the database holds, filtered by the route's own `savedSince`. */
function storedLines(rows: { enteredById: string; enteredAt: Date }[]) {
  stubs.tx.result.findMany.mockImplementation(async ({ where }: { where: { enteredAt?: { gt: Date } } }) =>
    where.enteredAt ? rows.filter((row) => row.enteredAt > where.enteredAt!.gt) : []
  );
}

describe("PUT /api/samples/[id]/results — readings below zero and a second tab (lot 9 and its review)", () => {
  beforeEach(() => {
    stubs.session.current = TECH;
    stubs.loadAssignedSample.mockResolvedValue({ sample: benchSample("ufc/g") });
    stubs.tx.$queryRaw.mockResolvedValue([
      { status: "EN_ANALYSE", analysisBlocked: 0, technicianId: TECH.id, code: "TEST-2", controlCode: null, unitCount: 1, productTypeId: null },
    ]);
    stubs.tx.user.findUnique.mockResolvedValue({ name: TECH.name });
    stubs.tx.sampleParameter.findMany.mockImplementation(async ({ where }: { where: { technicianId?: unknown } }) =>
      where.technicianId ? [] : [{ parameterId: "p-1", dilutionFactor: null, normVersionId: null }]
    );
    stubs.tx.result.upsert.mockResolvedValue({ id: "r-1" });
    stubs.tx.resultUnit.deleteMany.mockResolvedValue({ count: 0 });
    storedLines([]);
  });

  it("refuses « -5 » on a count (400) before any write", async () => {
    const response = await call(putResults, "PUT", "sm-2", { results: [{ parameterId: "p-1", value: "-5" }] });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(`Paramètre test : ${NEGATIVE_READING_MESSAGE}`);
    expect(stubs.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("stores « -17 » on a parameter read in °C (a melting point)", async () => {
    stubs.loadAssignedSample.mockResolvedValue({ sample: benchSample("°C") });
    const response = await call(putResults, "PUT", "sm-2", { results: [{ parameterId: "p-1", value: "-17" }] });
    expect(response.status).toBe(200);
    const create = stubs.tx.result.upsert.mock.calls[0][0].create;
    expect(create.value).toBe("-17");
    expect(create.numericValue).toBe(-17);
  });

  it("refuses a save from a sheet opened before the viewer saved in another tab (409 « autre onglet »)", async () => {
    storedLines([{ enteredById: TECH.id, enteredAt: new Date(LOADED_AT.getTime() + 1) }]);
    const response = await call(putResults, "PUT", "sm-2", {
      loadedAt: LOADED_AT.toISOString(),
      results: [{ parameterId: "p-1", value: "12" }],
    });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe(SHEET_SAVED_ELSEWHERE);
    expect(stubs.tx.result.upsert).not.toHaveBeenCalled();
  });

  it("refuses it after a colleague's save with the colleague's message", async () => {
    storedLines([{ enteredById: "u-other", enteredAt: new Date(LOADED_AT.getTime() + 1) }]);
    const response = await call(putResults, "PUT", "sm-2", {
      loadedAt: LOADED_AT.toISOString(),
      results: [{ parameterId: "p-1", value: "12" }],
    });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe(SHEET_SAVED_BY_COLLEAGUE);
  });

  it("never refuses the sheet's own next save: its basis is the instant its last save answered", async () => {
    const first = await call(putResults, "PUT", "sm-2", {
      loadedAt: LOADED_AT.toISOString(),
      results: [{ parameterId: "p-1", value: "12" }],
    });
    expect(first.status).toBe(200);
    const { savedAt } = (await first.json()) as { savedAt: string };
    // The line the first save wrote, at that very instant.
    storedLines([{ enteredById: TECH.id, enteredAt: new Date(savedAt) }]);
    const second = await call(putResults, "PUT", "sm-2", { loadedAt: savedAt, results: [{ parameterId: "p-1", value: "13" }] });
    expect(second.status).toBe(200);
  });
});
