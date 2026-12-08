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
  holdsRoleWhere,
  loadRoles,
  writeHabilitations,
  type HabilitationsInput,
} from "./habilitations-server";
import { NO_CASQUETTE_MESSAGE, PORTAL_EXCLUSIVE_MESSAGE } from "./casquettes";

type Row = { role: string };
type Current = {
  role: string;
  homeRole: string | null;
  banned: boolean | null;
  clientId: string | null;
  privPrices: boolean | null;
  privClientRecords: boolean | null;
  privReportSend: boolean | null;
  privExports: boolean | null;
  roleGrants: Row[];
};

function txWith(current: Current | null, otherAdmins = 1) {
  return {
    user: {
      findUnique: vi.fn(async () => current),
      count: vi.fn(async () => otherAdmins),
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
  const ADMIN: Current = { ...RECEPTION, role: "ADMIN", roleGrants: [{ role: "ADMIN" }] };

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
    const where = (tx.user.count.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0].where;
    expect(where.AND).toContainEqual(holdsRoleWhere("ADMIN"));
    expect(where.AND).toContainEqual({ id: { not: "u-1" } });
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
    const tx = txWith({ ...RECEPTION, role: "VALIDATEUR", roleGrants: [] });
    await write(tx, input({ roles: ["VALIDATEUR", "QUALITE"] }));
    expect(tx.userRole.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ role: "VALIDATEUR" }), expect.objectContaining({ role: "QUALITE" })] }));
  });

  it("chosen privileges: the choice over the standard, the forced ones always", () => {
    expect([...chosenPrivileges(["COMPTABLE"], { PRIX: false, EXPORTS: false })]).toEqual(["PRIX"]);
    expect([...chosenPrivileges(["TECHNICIEN"], { EXPORTS: true })]).toEqual(["EXPORTS"]);
    expect([...chosenPrivileges(["CLIENT"], { PRIX: true })]).toEqual([]);
  });
});

describe("reading another account's casquettes", () => {
  it("loadRoles: its rows, else the legacy bundle of its role", async () => {
    const db = (user: unknown) => ({ user: { findUnique: async () => user } }) as never;
    expect(await loadRoles("u-1", db({ role: "MAGASINIER", roleGrants: [] }))).toEqual(["MAGASINIER", "ACHATS"]);
    expect(await loadRoles("u-1", db({ role: "MAGASINIER", roleGrants: [{ role: "ACHATS" }] }))).toEqual(["ACHATS"]);
    expect(await loadRoles("u-1", db(null))).toEqual([]);
  });

  it("holdsRoleWhere: a row, or no row and a principal whose legacy bundle includes it", () => {
    expect(holdsRoleWhere("QUALITE")).toEqual({
      OR: [{ roleGrants: { some: { role: "QUALITE" } } }, { role: { in: ["VALIDATEUR", "DIRECTION", "QUALITE"] }, roleGrants: { none: {} } }],
    });
  });
});
