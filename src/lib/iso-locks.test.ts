import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 9 — the ISO locks that hold whatever the casquettes
 * (ROLES-MULTI-CASQUETTES.md §4): (a) the two signatures are two people,
 * (b) never the technical validation of results one entered — ADMIN
 * included —, run for real in validation-server.ts with the database
 * stubbed, and in the pure rules the panel and the série plan read.
 * (d), the last administrator, is in habilitations-server.test.ts.
 * Invented accounts only.
 */

const stubs = vi.hoisted(() => ({
  prisma: {
    sample: { updateMany: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    clientProduct: { update: vi.fn() },
    regulation: { findFirst: vi.fn(), findMany: vi.fn() },
    emailLog: { findFirst: vi.fn() },
    result: { findMany: vi.fn() },
    auditLog: { findMany: vi.fn() },
  },
  logAudit: vi.fn(),
  issueReportFor: vi.fn(),
  sendReport: vi.fn(),
  sendContaminationAlerts: vi.fn(),
  getLabSettings: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("./prisma", () => ({ prisma: stubs.prisma }));
vi.mock("./audit", () => ({ logAudit: stubs.logAudit }));
vi.mock("./report-dispatch", () => ({
  issueReportFor: stubs.issueReportFor,
  sendReport: stubs.sendReport,
  sendContaminationAlerts: stubs.sendContaminationAlerts,
}));
vi.mock("./lab-settings", () => ({ getLabSettings: stubs.getLabSettings }));

import { approveSample, validateTechnically, type ValidationSample } from "./validation-server";
import { canApprove, canValidateTechnically, validationControls } from "./sample-status";
import { serieStepRefusal } from "./serie-validation";
import { OWN_RESULTS_MESSAGE, resultAuthorsOf } from "./result-authors";
import type { Role } from "./roles";

const MULTI = (id: string, via: Role[]) => ({ id, via });
const REG = { id: "reg-1", title: "Règlement TEST" };

function sample(overrides: Partial<ValidationSample> = {}): ValidationSample {
  return {
    id: "s1",
    code: "991/26-1",
    status: "RESULTATS_SAISIS",
    validatedById: null,
    approvedById: null,
    productTypeId: "pt-1",
    productId: "cp-1",
    regulationId: null,
    regulation: null,
    report: null,
    technicianId: "u-tech1",
    technician: { name: "Personne Test" },
    parameters: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  stubs.logAudit.mockResolvedValue(undefined);
  stubs.prisma.sample.updateMany.mockResolvedValue({ count: 1 });
  stubs.prisma.clientProduct.update.mockResolvedValue({});
  stubs.prisma.result.findMany.mockResolvedValue([]);
  stubs.prisma.auditLog.findMany.mockResolvedValue([]);
  stubs.issueReportFor.mockResolvedValue({ id: "r1", number: "RAP-2026-00001" });
  stubs.sendReport.mockResolvedValue({ ok: true, status: "SIMULE", to: ["x@test.invalid"] });
  stubs.sendContaminationAlerts.mockResolvedValue({ ok: true, sent: 0 });
  stubs.getLabSettings.mockResolvedValue({ alertAfterTechnicalValidation: false, regulationMicroId: null, regulationChimieId: null });
});

describe("ISO (a) — the two signatures are two people, whatever the casquettes", () => {
  for (const via of [
    ["VALIDATEUR", "DIRECTION"],
    ["DIRECTION", "ADMIN"],
    ["VALIDATEUR", "QUALITE", "ADMIN"],
  ] as Role[][]) {
    it(`${via.join(" + ")}: may sign either step, never both on one sample`, () => {
      const me = MULTI("u-both", via);
      expect(canValidateTechnically({ status: "RESULTATS_SAISIS", validatedById: null, resultAuthorIds: [] }, me.via, me.id).ok).toBe(true);
      const afterOwnStep1 = canApprove({ status: "RESULTATS_SAISIS", validatedById: me.id }, me.via, me.id);
      expect(afterOwnStep1.ok).toBe(false);
      expect(afterOwnStep1.ok ? "" : afterOwnStep1.error).toMatch(/deux signataires différents/);
      expect(canApprove({ status: "RESULTATS_SAISIS", validatedById: "u-other" }, me.via, me.id).ok).toBe(true);
    });
  }

  it("approveSample refuses its own step 1 with a 409 and claims nothing", async () => {
    const me = MULTI("u-both", ["VALIDATEUR", "DIRECTION"]);
    const outcome = await approveSample(sample({ validatedById: me.id }), me, REG, { sendReport: false });
    expect(outcome).toMatchObject({ ok: false, status: 409 });
    expect(stubs.prisma.sample.updateMany).not.toHaveBeenCalled();
  });

  it("the approval's claim itself excludes the step-1 signer (a race cannot write approvedById = validatedById)", async () => {
    const me = MULTI("u-dir", ["DIRECTION", "QUALITE"]);
    await approveSample(sample({ validatedById: "u-valid" }), me, REG, { sendReport: false });
    const where = stubs.prisma.sample.updateMany.mock.calls[0][0].where;
    expect(where.AND).toEqual([{ validatedById: "u-valid" }, { NOT: { validatedById: "u-dir" } }]);
  });
});

describe("ISO (b) — never the technical validation of results one entered", () => {
  it("validateTechnically refuses an author with a 409 and the French reason — an administrator too", async () => {
    stubs.prisma.result.findMany.mockResolvedValue([{ sampleId: "s1", enteredById: "u-admin" }]);
    const outcome = await validateTechnically(sample(), MULTI("u-admin", ["ADMIN"]), REG);
    expect(outcome).toEqual({ ok: false, status: 409, error: OWN_RESULTS_MESSAGE });
    expect(stubs.prisma.sample.updateMany).not.toHaveBeenCalled();
  });

  it("an author found only in the journal (RESULTS_SUBMITTED) is refused too", async () => {
    stubs.prisma.auditLog.findMany.mockResolvedValue([{ entityId: "s1", action: "RESULTS_SUBMITTED", actorId: "u-tv", metadata: null }]);
    const outcome = await validateTechnically(sample(), MULTI("u-tv", ["TECHNICIEN", "VALIDATEUR"]), REG);
    expect(outcome).toMatchObject({ ok: false, status: 409, error: OWN_RESULTS_MESSAGE });
  });

  it("another validator signs; the claim re-checks that the signer typed no result", async () => {
    stubs.prisma.result.findMany.mockResolvedValue([{ sampleId: "s1", enteredById: "u-tech1" }]);
    const outcome = await validateTechnically(sample(), MULTI("u-valid", ["VALIDATEUR", "QUALITE"]), REG);
    expect(outcome.ok).toBe(true);
    const where = stubs.prisma.sample.updateMany.mock.calls[0][0].where;
    expect(where.results).toEqual({ none: { enteredById: "u-valid" } });
  });

  it("the panel: « Valider » hidden and the reason shown to an author", () => {
    const controls = validationControls("AWAITING_TECHNICAL", ["TECHNICIEN", "VALIDATEUR"], {
      validatedById: null,
      userId: "u-tv",
      resultAuthorIds: ["u-tv"],
    });
    expect(controls.validate).toBe(false);
    expect(controls.ownResults).toBe(true);
    expect(controls.reject).toBe(true);
    expect(validationControls("AWAITING_TECHNICAL", "VALIDATEUR", { validatedById: null, userId: "u-v", resultAuthorIds: ["u-t"] }).validate).toBe(true);
  });

  it("« Valider la série » sets the author's own samples aside with the reason", () => {
    const signer = MULTI("u-tv", ["TECHNICIEN", "VALIDATEUR"]);
    const step = { status: "RESULTATS_SAISIS" as const, validatedById: null, amendmentPending: false };
    expect(serieStepRefusal({ ...step, resultAuthorIds: ["u-tv"] }, "validate", signer)).toBe(OWN_RESULTS_MESSAGE);
    expect(serieStepRefusal({ ...step, resultAuthorIds: ["u-other"] }, "validate", signer)).toBeNull();
  });

  it("who is an author (result-authors.ts): Result.enteredById, a save that typed, the typist replaced, a submit", () => {
    const authors = resultAuthorsOf(
      [{ sampleId: "s1", enteredById: "u-a" }],
      [
        { entityId: "s1", action: "RESULTS_SAVED", actorId: "u-b", metadata: JSON.stringify({ changed: ["p1"], replaced: { p1: "u-c" } }) },
        { entityId: "s1", action: "RESULTS_SAVED", actorId: "u-d", metadata: JSON.stringify({ changed: [] }) },
        { entityId: "s1", action: "RESULTS_SAVED", actorId: "u-e", metadata: null },
        { entityId: "s2", action: "RESULTS_SUBMITTED", actorId: "u-f", metadata: null },
        { entityId: "s2", action: "OTHER", actorId: "u-g", metadata: null },
      ]
    );
    // u-d saved without typing anything: not an author. u-e: an entry from before `changed` existed — a save was a typing.
    expect([...(authors.get("s1") ?? [])].sort()).toEqual(["u-a", "u-b", "u-c", "u-e"]);
    expect([...(authors.get("s2") ?? [])]).toEqual(["u-f"]);
  });

  it("a malformed journal entry never throws", () => {
    expect(() => resultAuthorsOf([], [{ entityId: "s1", action: "RESULTS_SAVED", actorId: "u-x", metadata: "{oops" }])).not.toThrow();
  });
});
