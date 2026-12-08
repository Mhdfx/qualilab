import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 9 — `writeHabilitations`, the only writer of the casquettes and the
 * privileges (ROLES-MULTI-CASQUETTES.md §1.3), with ISO (d): the laboratory
 * keeps an active administrator. The transaction is stubbed; invented
 * accounts only.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  HOME_NOT_HELD_MESSAGE,
  LAST_ADMIN_MESSAGE,
  PORTAL_CLIENT_REQUIRED_MESSAGE,
  UNKNOWN_CASQUETTE_MESSAGE,
  USER_NOT_FOUND_MESSAGE,
  adminRemainsAfter,
  chosenPrivileges,
  holdsRole,
  holdsRoleCandidatesWhere,
  isConcurrentChange,
  loadRoles,
  writeHabilitations,
  type HabilitationsInput,
} from "./habilitations-server";
import { NO_CASQUETTE_MESSAGE, PORTAL_EXCLUSIVE_MESSAGE } from "./casquettes";

type Row = { role: string };
type Current = {
  role: string;
  habilitationsRole: string | null;
  homeRole: string | null;
  banned: boolean | null;
  clientId: string | null;
  privPrices: boolean | null;
  privClientRecords: boolean | null;
  privReportSend: boolean | null;
  privExports: boolean | null;
  roleGrants: Row[];
};

/** An active administrator whose rows are in force. */
const OTHER_ADMIN = { role: "ADMIN", habilitationsRole: "ADMIN", roleGrants: [{ role: "ADMIN" }] };

function txWith(current: Current | null, otherAdmins = 1) {
  return {
    // lockHabilitations (SELECT … FOR UPDATE).
    $queryRaw: vi.fn(async () => []),
    user: {
      findUnique: vi.fn(async () => current),
      // The candidates of activeAdminCount: `otherAdmins` real ones, plus a
      // stale one (rows ADMIN, role changed to COMPTABLE by the previous
      // version) that must NOT count.
      findMany: vi.fn(async () => [
        ...Array.from({ length: otherAdmins }, () => OTHER_ADMIN),
        { role: "COMPTABLE", habilitationsRole: "ADMIN", roleGrants: [{ role: "ADMIN" }] },
      ]),
      update: vi.fn(async () => ({})),
    },
    userRole: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      createMany: vi.fn(async () => ({ count: 0 })),
    },
  };
}

const RECEPTION: Current = {
  role: "RECEPTIONNISTE",
  habilitationsRole: "RECEPTIONNISTE",
  homeRole: null,
  banned: false,
  clientId: null,
  privPrices: false,
  privClientRecords: true,
  privReportSend: false,
  privExports: true,
  roleGrants: [{ role: "RECEPTIONNISTE" }],
};

const input = (overrides: Partial<HabilitationsInput>): HabilitationsInput => ({
  userId: "u-1",
  roles: ["RECEPTIONNISTE"],
  privileges: "standard",
  homeRole: null,
  actorId: "u-admin",
  ...overrides,
});

// The stub stands for Prisma's transaction client.
const write = (tx: ReturnType<typeof txWith>, i: HabilitationsInput) => writeHabilitations(tx as never, i);

beforeEach(() => vi.clearAllMocks());

describe("writeHabilitations — the invariants, checked before anything is written", () => {
  it.each([
    [["INCONNU"], null, UNKNOWN_CASQUETTE_MESSAGE],
    [[], null, NO_CASQUETTE_MESSAGE],
    [["CLIENT", "ADMIN"], null, PORTAL_EXCLUSIVE_MESSAGE],
    [["TECHNICIEN", "RECEPTIONNISTE"], null, /aveugle/],
    [["RECEPTIONNISTE"], "ADMIN", HOME_NOT_HELD_MESSAGE],
  ] as const)("%j (accueil %s) is refused in French", async (roles, homeRole, message) => {
    const tx = txWith(RECEPTION);
    const outcome = await write(tx, input({ roles, homeRole }));
    expect("refusal" in outcome && outcome.refusal).toMatch(message);
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.userRole.createMany).not.toHaveBeenCalled();
  });

  it("an unknown account", async () => {
    expect(await write(txWith(null), input({}))).toEqual({ refusal: USER_NOT_FOUND_MESSAGE });
  });

  it("a portal account needs its client", async () => {
    const tx = txWith({ ...RECEPTION, clientId: null });
    expect(await write(tx, input({ roles: ["CLIENT"] }))).toEqual({ refusal: PORTAL_CLIENT_REQUIRED_MESSAGE });
    expect("after" in (await write(tx, input({ roles: ["CLIENT"], clientId: "c-1" })))).toBe(true);
  });
});

describe("ISO (d) — the laboratory keeps an active administrator", () => {
  const ADMIN: Current = { ...RECEPTION, role: "ADMIN", habilitationsRole: "ADMIN", roleGrants: [{ role: "ADMIN" }] };

  it("taking ADMIN from the last active administrator is refused", async () => {
    const tx = txWith(ADMIN, 0);
    expect(await write(tx, input({ roles: ["VALIDATEUR"] }))).toEqual({ refusal: LAST_ADMIN_MESSAGE });
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(LAST_ADMIN_MESSAGE).toBe("Le laboratoire doit garder au moins un administrateur actif.");
  });

  it("allowed while another active administrator remains, or while the account keeps ADMIN", async () => {
    expect("after" in (await write(txWith(ADMIN, 1), input({ roles: ["VALIDATEUR"] })))).toBe(true);
    expect("after" in (await write(txWith(ADMIN, 0), input({ roles: ["ADMIN", "VALIDATEUR"] })))).toBe(true);
  });

  it("a banned account holding ADMIN does not count as the one left", async () => {
    expect(await adminRemainsAfter(txWith(null, 0) as never, { userId: "u-1", holdsAdmin: true, active: false })).toBe(false);
    expect(await adminRemainsAfter(txWith(null, 0) as never, { userId: "u-1", holdsAdmin: true, active: true })).toBe(true);
  });

  it("counts the active holders of ADMIN, the account itself left out", async () => {
    const tx = txWith(null, 2);
    await adminRemainsAfter(tx as never, { userId: "u-1", holdsAdmin: false, active: true });
    const where = (tx.user.findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0].where;
    expect(where.AND).toContainEqual(holdsRoleCandidatesWhere("ADMIN"));
    expect(where.AND).toContainEqual({ id: { not: "u-1" } });
  });

  it("an administrator demoted by the previous version (stale rows) is not counted", async () => {
    // Only the stale candidate: no administrator left.
    expect(await adminRemainsAfter(txWith(null, 0) as never, { userId: "u-1", holdsAdmin: false, active: true })).toBe(false);
  });

  it("takes the lock first, before reading the account (serialised saves, ISO c and d)", async () => {
    const tx = txWith(RECEPTION);
    await write(tx, input({ roles: ["RECEPTIONNISTE", "PRELEVEUR"] }));
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const sql = (tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]]);
    expect(sql[0].join("?")).toMatch(/FOR UPDATE/);
    expect(sql.slice(1)).toEqual(["u-1"]);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.user.findUnique.mock.invocationCallOrder[0]);
  });

  it("a lost race is recognised (P2034 deadlock / write conflict, P2028 timeout), nothing else", () => {
    expect(isConcurrentChange({ code: "P2034" })).toBe(true);
    expect(isConcurrentChange({ code: "P2028" })).toBe(true);
    expect(isConcurrentChange(new Error("Deadlock found when trying to get lock"))).toBe(true);
    expect(isConcurrentChange(new Error("Lock wait timeout exceeded"))).toBe(true);
    expect(isConcurrentChange({ code: "P2002" })).toBe(false);
    expect(isConcurrentChange(new Error("boom"))).toBe(false);
    expect(isConcurrentChange(null)).toBe(false);
  });
});

describe("writeHabilitations — what it writes", () => {
  it("diffs the UserRole rows, records who granted, writes the principal role, the accueil and the privileges", async () => {
    const tx = txWith(RECEPTION);
    const outcome = await write(tx, input({ roles: ["RECEPTIONNISTE", "PRELEVEUR"], homeRole: "RECEPTIONNISTE" }));
    expect(tx.userRole.deleteMany).not.toHaveBeenCalled();
    expect(tx.userRole.createMany).toHaveBeenCalledWith({
      data: [{ userId: "u-1", role: "PRELEVEUR", grantedById: "u-admin" }],
      skipDuplicates: true,
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: "u-1" },
      data: {
        role: "RECEPTIONNISTE",
        habilitationsRole: "RECEPTIONNISTE",
        homeRole: "RECEPTIONNISTE",
        clientId: null,
        privPrices: false,
        privClientRecords: true,
        privReportSend: false,
        privExports: true,
      },
    });
    expect(outcome).toMatchObject({
      before: { roles: ["RECEPTIONNISTE"], role: "RECEPTIONNISTE", homeRole: null },
      after: { roles: ["RECEPTIONNISTE", "PRELEVEUR"], role: "RECEPTIONNISTE", homeRole: "RECEPTIONNISTE" },
    });
  });

  it("removes the casquettes unticked", async () => {
    const tx = txWith({ ...RECEPTION, roleGrants: [{ role: "RECEPTIONNISTE" }, { role: "PRELEVEUR" }] });
    await write(tx, input({ roles: ["PRELEVEUR"] }));
    expect(tx.userRole.deleteMany).toHaveBeenCalledWith({ where: { userId: "u-1", role: { in: ["RECEPTIONNISTE"] } } });
    expect(tx.userRole.createMany).not.toHaveBeenCalled();
  });

  it("an account with no row yet (written before lot 9) gets all of its rows", async () => {
    const tx = txWith({ ...RECEPTION, role: "VALIDATEUR", habilitationsRole: null, roleGrants: [] });
    await write(tx, input({ roles: ["VALIDATEUR", "QUALITE"] }));
    expect(tx.userRole.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ role: "VALIDATEUR" }), expect.objectContaining({ role: "QUALITE" })] }));
  });

  it("stale rows (role changed by the previous version): the « before » is what the account works with, the rows are rewritten and stamped", async () => {
    // Created Magasinier (rows MAGASINIER + ACHATS, privileges of a magasinier
    // + PRIX ticked by hand, accueil Achats), then made COMPTABLE by the
    // previous version: it works as a Comptable.
    const tx = txWith({
      ...RECEPTION,
      role: "COMPTABLE",
      habilitationsRole: "MAGASINIER",
      homeRole: "ACHATS",
      privPrices: true,
      privExports: true,
      roleGrants: [{ role: "MAGASINIER" }, { role: "ACHATS" }],
    });
    const outcome = await write(tx, input({ roles: ["COMPTABLE"] }));
    expect(outcome).toMatchObject({
      before: { roles: ["COMPTABLE"], role: "COMPTABLE", homeRole: null, privileges: ["PRIX", "EXPORTS"] },
      after: { roles: ["COMPTABLE"], role: "COMPTABLE" },
    });
    expect(tx.userRole.deleteMany).toHaveBeenCalledWith({ where: { userId: "u-1", role: { in: ["MAGASINIER", "ACHATS"] } } });
    expect(tx.userRole.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ role: "COMPTABLE" })] }));
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ habilitationsRole: "COMPTABLE" }) }));
  });

  it("chosen privileges: the choice over the standard, the forced ones always", () => {
    expect([...chosenPrivileges(["COMPTABLE"], { PRIX: false, EXPORTS: false })]).toEqual(["PRIX"]);
    expect([...chosenPrivileges(["TECHNICIEN"], { EXPORTS: true })]).toEqual(["EXPORTS"]);
    expect([...chosenPrivileges(["CLIENT"], { PRIX: true })]).toEqual([]);
  });
});

describe("reading another account's casquettes", () => {
  it("loadRoles: its rows while they are in force, else the legacy bundle of its role", async () => {
    const db = (user: unknown) => ({ user: { findUnique: async () => user } }) as never;
    expect(await loadRoles("u-1", db({ role: "MAGASINIER", habilitationsRole: null, roleGrants: [] }))).toEqual(["MAGASINIER", "ACHATS"]);
    expect(
      await loadRoles("u-1", db({ role: "MAGASINIER", habilitationsRole: "MAGASINIER", roleGrants: [{ role: "MAGASINIER" }] }))
    ).toEqual(["MAGASINIER"]);
    // Rows written for MAGASINIER, role changed to COMPTABLE since: the Comptable's.
    expect(
      await loadRoles("u-1", db({ role: "COMPTABLE", habilitationsRole: "MAGASINIER", roleGrants: [{ role: "MAGASINIER" }, { role: "ACHATS" }] }))
    ).toEqual(["COMPTABLE"]);
    expect(await loadRoles("u-1", db(null))).toEqual([]);
  });

  it("holdsRoleCandidatesWhere is a superset (rows, or a principal whose legacy bundle includes it); holdsRole decides", () => {
    expect(holdsRoleCandidatesWhere("QUALITE")).toEqual({
      OR: [{ roleGrants: { some: { role: "QUALITE" } } }, { role: { in: ["VALIDATEUR", "DIRECTION", "QUALITE"] } }],
    });
    expect(holdsRole({ role: "VALIDATEUR", habilitationsRole: null, roleGrants: [] }, "QUALITE")).toBe(true);
    expect(holdsRole({ role: "VALIDATEUR", habilitationsRole: "VALIDATEUR", roleGrants: [{ role: "VALIDATEUR" }] }, "QUALITE")).toBe(false);
    expect(holdsRole({ role: "COMPTABLE", habilitationsRole: "DIRECTION", roleGrants: [{ role: "DIRECTION" }, { role: "QUALITE" }] }, "QUALITE")).toBe(false);
  });
});
