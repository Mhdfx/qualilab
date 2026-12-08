import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 9 — the administrator's routes of the casquettes (ROLES-MULTI-CASQUETTES.md
 * §4 c–e, §5): PUT /api/admin/users/[id]/habilitations, POST /api/admin/users
 * (new body and legacy `{ role }`), PATCH /api/admin/users/[id] (legacy
 * `{ role }`, the ban of the last administrator). The handlers and
 * `writeHabilitations` run for real on an in-memory stand-in for the
 * database; Better Auth, the journal and the guard are stubbed.
 *
 * ISO (c): the D2 pairs and the portal are refused at save time with the
 * exact French message, nothing written. ISO (d): at least one casquette,
 * never one's own account, an active administrator always left. ISO (e):
 * every change journalled before → after, under the actor's casquettes.
 * Invented accounts only.
 */

type Account = {
  id: string;
  name: string;
  username: string;
  role: string;
  /** The stamp of the rows (§1.6): the role they were written for. */
  habilitationsRole: string | null;
  homeRole: string | null;
  banned: boolean | null;
  clientId: string | null;
  documentName: string | null;
  mustChangePassword: boolean;
  privPrices: boolean | null;
  privClientRecords: boolean | null;
  privReportSend: boolean | null;
  privExports: boolean | null;
  roleGrants: { role: string; grantedById?: string | null }[];
};

const stubs = vi.hoisted(() => {
  const db = { accounts: new Map<string, Account>(), heldAtBench: 0 };
  const view = (account: Account) => ({ ...account, roleGrants: account.roleGrants.map((row) => ({ role: row.role })), client: null });
  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const account = db.accounts.get(where.id);
        return account ? view(account) : null;
      }),
      findFirst: vi.fn(async ({ where }: { where: { username?: string; name?: string } }) => {
        for (const account of db.accounts.values()) {
          if (where.username !== undefined && account.username === where.username) return { id: account.id };
          if (where.name !== undefined && account.name === where.name && account.banned !== true) return { id: account.id };
        }
        return null;
      }),
      // The candidate administrators, active, one account left out
      // (activeAdminCount keeps those holding ADMIN, `readCasquettes`).
      findMany: vi.fn(async ({ where }: { where: { AND: { id?: { not: string } }[] } }) => {
        const except = where.AND.find((part) => part.id)?.id?.not;
        return [...db.accounts.values()].filter((a) => a.id !== except && a.banned !== true).map(view);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Account> }) => {
        const account = db.accounts.get(where.id);
        if (!account) throw new Error("no account");
        Object.assign(account, data);
        return view(account);
      }),
    },
    userRole: {
      deleteMany: vi.fn(async ({ where }: { where: { userId: string; role: { in: string[] } } }) => {
        const account = db.accounts.get(where.userId)!;
        account.roleGrants = account.roleGrants.filter((row) => !where.role.in.includes(row.role));
        return { count: 1 };
      }),
      createMany: vi.fn(async ({ data }: { data: { userId: string; role: string; grantedById: string | null }[] }) => {
        for (const row of data) db.accounts.get(row.userId)!.roleGrants.push({ role: row.role, grantedById: row.grantedById });
        return { count: data.length };
      }),
    },
    client: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id.startsWith("c-") ? { id: where.id, name: "TEST UI L9 Client", archived: false, mergedIntoId: null } : null
      ),
    },
    account: { updateMany: vi.fn(async () => ({ count: 1 })) },
    session: { findMany: vi.fn(async () => [] as { token: string; expiresAt: Date }[]), deleteMany: vi.fn(async () => ({ count: 0 })) },
    verification: { createMany: vi.fn(async () => ({ count: 0 })), deleteMany: vi.fn(async () => ({ count: 0 })) },
    sample: { count: vi.fn(async () => db.heldAtBench) },
    // lockHabilitations (SELECT … FOR UPDATE).
    $queryRaw: vi.fn(async () => []),
    // The second argument: the transaction's options (HABILITATIONS_TX).
    $transaction: vi.fn<(arg: unknown, options?: unknown) => Promise<unknown>>(async (arg): Promise<unknown> =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as unknown[])
    ),
  };
  return {
    db,
    prisma,
    logAudit: vi.fn<(entry: unknown) => Promise<boolean>>(async () => true),
    createUser: vi.fn(),
    session: {
      id: "u-admin",
      username: "admin.test",
      name: "TEST UI L9 Admin",
      role: "ADMIN",
      roles: ["ADMIN"],
      via: ["ADMIN"],
      mustChangePassword: false,
    },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
// The entries written in the change's transaction land in the same list.
vi.mock("@/lib/audit", () => ({
  logAudit: stubs.logAudit,
  logAuditInTx: (_tx: unknown, params: unknown) => stubs.logAudit(params),
}));
vi.mock("@/lib/auth-server", () => ({
  auth: {
    api: { createUser: stubs.createUser },
    $context: Promise.resolve({ password: { hash: async (value: string) => `hash(${value})` } }),
  },
  internalEmailFor: (userName: string) => `${userName}@qualilab.local`,
}));
vi.mock("@/lib/auth", () => ({ requireApiRole: async () => stubs.session }));

import { PUT as putHabilitations } from "../app/api/admin/users/[id]/habilitations/route";
import { POST as createAccount } from "../app/api/admin/users/route";
import { PATCH as patchAccount } from "../app/api/admin/users/[id]/route";
import { FORBIDDEN_PAIRS, NO_CASQUETTE_MESSAGE, PORTAL_EXCLUSIVE_MESSAGE } from "./casquettes";
import { LAST_ADMIN_MESSAGE, UNKNOWN_CASQUETTE_MESSAGE } from "./habilitations-server";
import { HOMONYM_WARNING, SELF_EDIT_MESSAGE } from "./habilitations-admin";

const D2_RECEPTION = FORBIDDEN_PAIRS[0].message;
const D2_COMMERCIAL = FORBIDDEN_PAIRS[1].message;

function account(id: string, role: string, extra: Partial<Account> = {}): Account {
  const created: Account = {
    id,
    name: `TEST UI L9 ${id}`,
    username: id,
    role,
    habilitationsRole: extra.roleGrants && extra.roleGrants.length > 0 ? role : null,
    homeRole: null,
    banned: false,
    clientId: null,
    documentName: null,
    mustChangePassword: false,
    privPrices: null,
    privClientRecords: null,
    privReportSend: null,
    privExports: null,
    roleGrants: [],
    ...extra,
  };
  stubs.db.accounts.set(id, created);
  return created;
}

const rolesOf = (id: string) => stubs.db.accounts.get(id)!.roleGrants.map((row) => row.role).sort();

function body(value: unknown, method = "PUT"): Request {
  return new Request("http://localhost/api", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}

const put = (id: string, value: unknown) => putHabilitations(body(value), { params: Promise.resolve({ id }) });
const patch = (id: string, value: unknown) => patchAccount(body(value, "PATCH"), { params: Promise.resolve({ id }) });
const create = (value: Record<string, unknown>) =>
  createAccount(body({ name: "TEST UI L9 Nouveau", username: "l9.nouveau", password: "initial-123", ...value }, "POST"));

/** The journal entries written, `{ action, metadata }`. */
const journal = () =>
  stubs.logAudit.mock.calls.map((call) => {
    const entry = (call as unknown[])[0] as { action: string; metadata: Record<string, unknown>; actorRoles?: unknown };
    return entry;
  });

/** Whether anything was written to the casquettes or the account. */
const wroteNothing = () =>
  stubs.prisma.user.update.mock.calls.length === 0 &&
  stubs.prisma.userRole.createMany.mock.calls.length === 0 &&
  stubs.prisma.userRole.deleteMany.mock.calls.length === 0 &&
  stubs.logAudit.mock.calls.length === 0;

beforeEach(() => {
  vi.clearAllMocks();
  stubs.db.accounts.clear();
  stubs.db.heldAtBench = 0;
  account("u-admin", "ADMIN", { roleGrants: [{ role: "ADMIN" }] });
  account("u-recep", "RECEPTIONNISTE", { roleGrants: [{ role: "RECEPTIONNISTE" }], privClientRecords: true, privExports: true, privPrices: false, privReportSend: false });
  account("u-tech", "TECHNICIEN", { roleGrants: [{ role: "TECHNICIEN" }] });
  stubs.createUser.mockImplementation(async ({ body: request }: { body: { role: string; name: string; data: Record<string, unknown> } }) => {
    const created = account("u-new", request.role, {
      name: request.name,
      username: String(request.data.username),
      clientId: (request.data.clientId as string | undefined) ?? null,
      mustChangePassword: true,
      banned: request.data.banned === true,
    });
    return { user: { id: created.id, mustChangePassword: true } };
  });
});

describe("ISO (c) — forbidden combinations are refused at save time, nothing written", () => {
  it("D2: Technicien with Réceptionniste or Gestionnaire commercial — 400 with the decision's wording", async () => {
    for (const [roles, message] of [
      [["TECHNICIEN", "RECEPTIONNISTE"], D2_RECEPTION],
      [["TECHNICIEN", "GESTIONNAIRE"], D2_COMMERCIAL],
    ] as const) {
      const response = await put("u-tech", { roles, privileges: "standard", homeRole: null });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: message });
    }
    expect(D2_RECEPTION).toContain("ne peuvent pas être cumulés");
    expect(wroteNothing()).toBe(true);
    expect(rolesOf("u-tech")).toEqual(["TECHNICIEN"]);
  });

  it("the portal is exclusive: Portail client with any internal casquette — 400", async () => {
    const response = await put("u-recep", { roles: ["CLIENT", "RECEPTIONNISTE"], privileges: "standard", homeRole: null, clientId: "c-1" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: PORTAL_EXCLUSIVE_MESSAGE });
    expect(wroteNothing()).toBe(true);
  });

  it("the creation is checked the same way, before Better Auth creates anything", async () => {
    for (const [roles, message] of [
      [["TECHNICIEN", "RECEPTIONNISTE"], D2_RECEPTION],
      [["GESTIONNAIRE", "TECHNICIEN"], D2_COMMERCIAL],
      [["CLIENT", "PRELEVEUR"], PORTAL_EXCLUSIVE_MESSAGE],
      [[], NO_CASQUETTE_MESSAGE],
    ] as const) {
      const response = await create({ roles, privileges: "standard", homeRole: null, clientId: "c-1" });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: message });
    }
    expect(stubs.createUser).not.toHaveBeenCalled();
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });
});

describe("ISO (d) — at least one casquette, never one's own account, an administrator left", () => {
  it("an empty set and an unknown casquette are refused", async () => {
    let response = await put("u-recep", { roles: [], privileges: "standard", homeRole: null });
    expect(await response.json()).toEqual({ error: NO_CASQUETTE_MESSAGE });
    response = await put("u-recep", { roles: ["RECEPTIONNISTE", "CHEF"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: UNKNOWN_CASQUETTE_MESSAGE });
    expect(wroteNothing()).toBe(true);
  });

  it("an administrator never edits their own habilitations (removing their own ADMIN)", async () => {
    const response = await put("u-admin", { roles: ["RECEPTIONNISTE"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: SELF_EDIT_MESSAGE });
    // The PATCH refuses the new fields on one's own account too (SELF_LOCKED_FIELDS).
    for (const fields of [{ roles: ["ADMIN"] }, { privileges: {} }, { homeRole: "ADMIN" }, { role: "TECHNICIEN" }]) {
      expect((await patch("u-admin", fields)).status, JSON.stringify(fields)).toBe(400);
    }
    expect(wroteNothing()).toBe(true);
  });

  it("taking ADMIN from the last active administrator is refused (belt and braces)", async () => {
    // The acting administrator's account was disabled meanwhile: u-admin2 is the last one.
    stubs.db.accounts.get("u-admin")!.banned = true;
    account("u-admin2", "ADMIN", { roleGrants: [{ role: "ADMIN" }] });
    const response = await put("u-admin2", { roles: ["VALIDATEUR"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: LAST_ADMIN_MESSAGE });
    expect(rolesOf("u-admin2")).toEqual(["ADMIN"]);
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("disabling the last active administrator is refused; another one can be disabled", async () => {
    stubs.db.accounts.get("u-admin")!.banned = true;
    account("u-admin2", "ADMIN", { roleGrants: [{ role: "ADMIN" }, { role: "DIRECTION" }] });
    let response = await patch("u-admin2", { banned: true });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: LAST_ADMIN_MESSAGE });
    expect(stubs.db.accounts.get("u-admin2")!.banned).toBe(false);

    stubs.db.accounts.get("u-admin")!.banned = false;
    response = await patch("u-admin2", { banned: true });
    expect(response.status).toBe(200);
    expect(stubs.prisma.$transaction).toHaveBeenCalled();
  });
});

describe("PUT …/habilitations — the save, and ISO (e) the journal before → after", () => {
  it("Accueil & Programmation: rows diffed with the granting administrator, principal and accueil written", async () => {
    const response = await put("u-recep", {
      roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"],
      privileges: "standard",
      homeRole: "PROGRAMMATEUR",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: "u-recep",
      roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"],
      privileges: ["FICHE_CLIENT", "EXPORTS"],
      homeRole: "PROGRAMMATEUR",
    });
    const saved = stubs.db.accounts.get("u-recep")!;
    expect(saved.roleGrants).toEqual([{ role: "RECEPTIONNISTE" }, { role: "PROGRAMMATEUR", grantedById: "u-admin" }]);
    expect(saved.role).toBe("PROGRAMMATEUR");
    expect(saved.homeRole).toBe("PROGRAMMATEUR");
    // The privileges did not move (the standard of both is the same): one entry only.
    expect(journal().map((entry) => entry.action)).toEqual(["USER_ROLES_CHANGED"]);
    expect(journal()[0]).toMatchObject({
      actorId: "u-admin",
      actorRoles: ["ADMIN"],
      entity: "User",
      entityId: "u-recep",
      metadata: {
        username: "u-recep",
        before: { roles: ["RECEPTIONNISTE"], homeRole: null, role: "RECEPTIONNISTE" },
        after: { roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"], homeRole: "PROGRAMMATEUR", role: "PROGRAMMATEUR" },
        added: ["PROGRAMMATEUR"],
        removed: [],
      },
    });
    // A laboratory account keeps its sessions: it reads the new casquettes at its next request.
    expect(stubs.prisma.session.deleteMany).not.toHaveBeenCalled();
  });

  it("privileges ticked by hand: USER_PRIVILEGES_CHANGED with each value before → after, source « manuel »", async () => {
    const response = await put("u-recep", {
      roles: ["RECEPTIONNISTE"],
      privileges: { PRIX: true, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: false },
      homeRole: null,
    });
    expect(response.status).toBe(200);
    expect(journal().map((entry) => entry.action)).toEqual(["USER_PRIVILEGES_CHANGED"]);
    expect(journal()[0].metadata).toEqual({
      username: "u-recep",
      before: { PRIX: false, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: true },
      after: { PRIX: true, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: false },
      added: ["PRIX"],
      removed: ["EXPORTS"],
      source: "manuel",
    });
    const saved = stubs.db.accounts.get("u-recep")!;
    expect([saved.privPrices, saved.privClientRecords, saved.privReportSend, saved.privExports]).toEqual([true, true, false, false]);
  });

  it("« Pré-cocher les droits standards »: the journal says source « standard »", async () => {
    stubs.db.accounts.get("u-recep")!.privExports = false;
    await put("u-recep", { roles: ["RECEPTIONNISTE"], privileges: "standard", homeRole: null });
    expect(journal()[0]).toMatchObject({ action: "USER_PRIVILEGES_CHANGED", metadata: { added: ["EXPORTS"], source: "standard" } });
  });

  it("a forced privilege cannot be removed (Comptable sees the prices)", async () => {
    account("u-compta", "COMPTABLE", { roleGrants: [{ role: "COMPTABLE" }] });
    await put("u-compta", { roles: ["COMPTABLE", "ACHATS"], privileges: { PRIX: false, EXPORTS: true }, homeRole: null });
    expect(stubs.db.accounts.get("u-compta")!.privPrices).toBe(true);
  });

  it("nothing changed: nothing journalled", async () => {
    const response = await put("u-recep", { roles: ["RECEPTIONNISTE"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(200);
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("the accueil must be one of the casquettes ticked", async () => {
    const response = await put("u-recep", { roles: ["RECEPTIONNISTE"], privileges: "standard", homeRole: "ADMIN" });
    expect(response.status).toBe(400);
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("an account written before lot 9 (no row) gets its rows, its before read from its role", async () => {
    account("u-old", "MAGASINIER");
    await put("u-old", { roles: ["MAGASINIER"], privileges: "standard", homeRole: null });
    expect(rolesOf("u-old")).toEqual(["MAGASINIER"]);
    expect(journal()[0].metadata).toMatchObject({ before: { roles: ["ACHATS", "MAGASINIER"] }, removed: ["ACHATS"] });
  });

  it("leaving the bench with samples still taken: saved, warned, the count journalled", async () => {
    stubs.db.heldAtBench = 2;
    const response = await put("u-tech", { roles: ["VALIDATEUR"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(200);
    expect((await response.json()).warning).toContain("2 échantillons");
    expect(journal()[0].metadata).toMatchObject({ removed: ["TECHNICIEN"], heldAtBench: 2 });
  });

  it("a laboratory account made a portal account: its client checked, its sessions closed with the reason", async () => {
    stubs.prisma.session.findMany.mockResolvedValueOnce([{ token: "tok-1", expiresAt: new Date(Date.now() + 3600e3) }]);
    let response = await put("u-recep", { roles: ["CLIENT"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(400);
    response = await put("u-recep", { roles: ["CLIENT"], privileges: "standard", homeRole: null, clientId: "c-1" });
    expect(response.status).toBe(200);
    const saved = stubs.db.accounts.get("u-recep")!;
    expect(saved).toMatchObject({ role: "CLIENT", clientId: "c-1", privPrices: false, privExports: false });
    expect(stubs.prisma.verification.createMany).toHaveBeenCalledTimes(1);
    expect(stubs.prisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "u-recep" } });
    expect(journal()[0].metadata).toMatchObject({ toClientId: "c-1", clientName: "TEST UI L9 Client" });
  });
});

describe("POST /api/admin/users — created with its casquettes", () => {
  it("the new body: Better Auth gets the principal as one string, then the rows, privileges and accueil", async () => {
    const response = await create({
      roles: ["VALIDATEUR", "QUALITE"],
      privileges: { PRIX: false, FICHE_CLIENT: false, ENVOI_RAPPORTS: true, EXPORTS: false },
      homeRole: "QUALITE",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      id: "u-new",
      role: "VALIDATEUR",
      roles: ["VALIDATEUR", "QUALITE"],
      privileges: ["ENVOI_RAPPORTS"],
      homeRole: "QUALITE",
      mustChangePassword: true,
    });
    expect(stubs.createUser.mock.calls[0][0].body.role).toBe("VALIDATEUR");
    expect(rolesOf("u-new")).toEqual(["QUALITE", "VALIDATEUR"]);
    expect(journal().map((entry) => entry.action)).toEqual(["USER_CREATED", "USER_PASSWORD_CHANGE_REQUIRED"]);
    expect(journal()[0].metadata).toMatchObject({
      roles: ["VALIDATEUR", "QUALITE"],
      privileges: ["ENVOI_RAPPORTS"],
      homeRole: "QUALITE",
      source: "manuel",
    });
  });

  it("the legacy `{ role }`: exactly that role's casquettes and standard privileges (the .ui-tests scripts)", async () => {
    const response = await create({ role: "MAGASINIER" });
    expect(response.status).toBe(201);
    expect(rolesOf("u-new")).toEqual(["ACHATS", "MAGASINIER"]);
    expect(stubs.db.accounts.get("u-new")).toMatchObject({ role: "MAGASINIER", privExports: true, privPrices: false });
    expect(journal()[0].metadata).toMatchObject({ role: "MAGASINIER", source: "standard" });
    expect((await create({ role: "CHEF" })).status).toBe(400);
  });

  it("a homonym is warned, not refused (« un compte par personne »)", async () => {
    account("u-same", "PRELEVEUR", { name: "TEST UI L9 Nouveau" });
    const response = await create({ roles: ["PRELEVEUR"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(201);
    expect((await response.json()).warning).toBe(HOMONYM_WARNING);
  });

  it("the casquettes cannot be written after Better Auth created the account: it is disabled, 500", async () => {
    stubs.prisma.userRole.createMany.mockRejectedValueOnce(new Error("lock wait timeout"));
    const response = await create({ roles: ["PRELEVEUR"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(500);
    expect(stubs.db.accounts.get("u-new")!.banned).toBe(true);
    expect(journal().map((entry) => entry.action)).toEqual(["USER_DISABLED"]);
  });
});

describe("PATCH /api/admin/users/[id] — the legacy `{ role }` and the new fields", () => {
  it("`{ role }` replaces the casquettes with that role's bundle and standard privileges, journalled before → after", async () => {
    account("u-multi", "RECEPTIONNISTE", {
      roleGrants: [{ role: "RECEPTIONNISTE" }, { role: "PROGRAMMATEUR" }],
      homeRole: "PROGRAMMATEUR",
      privPrices: true,
    });
    const response = await patch("u-multi", { role: "VALIDATEUR" });
    expect(response.status).toBe(200);
    expect(rolesOf("u-multi")).toEqual(["QUALITE", "VALIDATEUR"]);
    expect(stubs.db.accounts.get("u-multi")).toMatchObject({ role: "VALIDATEUR", homeRole: null, privPrices: false, privReportSend: true });
    expect(journal().map((entry) => entry.action)).toEqual(["USER_ROLES_CHANGED", "USER_PRIVILEGES_CHANGED"]);
    expect(journal()[0].metadata).toMatchObject({
      added: ["VALIDATEUR", "QUALITE"],
      removed: ["RECEPTIONNISTE", "PROGRAMMATEUR"],
    });
  });

  it("`{ role }` already held exactly: nothing written, nothing journalled", async () => {
    const response = await patch("u-tech", { role: "TECHNICIEN" });
    expect(response.status).toBe(200);
    expect(stubs.prisma.userRole.createMany).not.toHaveBeenCalled();
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("the casquettes, the privileges and the accueil are given by « Modifier les habilitations », not here", async () => {
    for (const fields of [{ roles: ["ADMIN"] }, { privileges: { PRIX: true } }, { homeRole: "TECHNICIEN" }]) {
      const response = await patch("u-tech", fields);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("Modifier les habilitations");
    }
    expect(wroteNothing()).toBe(true);
  });
});

describe("lot 9 closing — rollback, concurrency, creation (testers and reviewers of 08/12)", () => {
  it("a role changed by the previous version (stale rows): the account is read and journalled as that role, `{ role }` rewrites and stamps it", async () => {
    // Created Magasinier by lot 9, then made COMPTABLE by the previous version.
    account("u-stale", "COMPTABLE", {
      roleGrants: [{ role: "MAGASINIER" }, { role: "ACHATS" }],
      habilitationsRole: "MAGASINIER",
      privExports: true,
    });
    const response = await put("u-stale", { roles: ["COMPTABLE", "ACHATS"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(200);
    expect(rolesOf("u-stale")).toEqual(["ACHATS", "COMPTABLE"]);
    expect(stubs.db.accounts.get("u-stale")!.habilitationsRole).toBe("COMPTABLE");
    const entry = journal().find((e) => e.action === "USER_ROLES_CHANGED");
    // The « before » is what the account worked with: the Comptable's.
    expect(entry?.metadata).toMatchObject({ before: { roles: ["COMPTABLE"] }, after: { roles: ["COMPTABLE", "ACHATS"] } });

    vi.clearAllMocks();
    account("u-stale2", "VALIDATEUR", { roleGrants: [{ role: "TECHNICIEN" }], habilitationsRole: "TECHNICIEN" });
    expect((await patch("u-stale2", { role: "VALIDATEUR" })).status).toBe(200);
    expect(rolesOf("u-stale2")).toEqual(["QUALITE", "VALIDATEUR"]);
    expect(stubs.db.accounts.get("u-stale2")!.habilitationsRole).toBe("VALIDATEUR");
  });

  it("two saves at the same moment: the one that loses the race gets a French 409, never a raw 500", async () => {
    stubs.prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error("Transaction failed due to a write conflict or a deadlock"), { code: "P2034" }));
    const response = await put("u-recep", { roles: ["RECEPTIONNISTE", "PRELEVEUR"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/Réessayez/);
    stubs.prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error("deadlock"), { code: "P2034" }));
    expect((await patch("u-recep", { role: "PRELEVEUR" })).status).toBe(409);
  });

  it("every save takes the lock and runs READ COMMITTED; the ban of an administrator too", async () => {
    await put("u-recep", { roles: ["RECEPTIONNISTE", "PRELEVEUR"], privileges: "standard", homeRole: null });
    expect(stubs.prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(stubs.prisma.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "ReadCommitted" });

    vi.clearAllMocks();
    account("u-admin2", "ADMIN", { roleGrants: [{ role: "ADMIN" }] });
    expect((await patch("u-admin2", { banned: true })).status).toBe(200);
    expect(stubs.prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(stubs.prisma.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "ReadCommitted" });
  });

  it("a new account is created DISABLED and enabled in the transaction that writes its casquettes and USER_CREATED", async () => {
    const response = await create({ roles: ["MAGASINIER"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(201);
    expect(stubs.createUser.mock.calls[0][0].body.data).toMatchObject({ banned: true });
    expect(stubs.db.accounts.get("u-new")!.banned).toBe(false);
    expect(rolesOf("u-new")).toEqual(["MAGASINIER"]);
    expect(stubs.db.accounts.get("u-new")!.habilitationsRole).toBe("MAGASINIER");
  });

  it("should writing the casquettes fail, the new account stays disabled (500), its creation journalled as incomplete", async () => {
    stubs.prisma.userRole.createMany.mockRejectedValueOnce(new Error("down"));
    const response = await create({ roles: ["MAGASINIER"], privileges: "standard", homeRole: null });
    expect(response.status).toBe(500);
    expect(stubs.db.accounts.get("u-new")!.banned).toBe(true);
    expect(journal().map((e) => e.action)).toEqual(["USER_DISABLED"]);
  });

  it("GET /api/admin/users keeps `createdAt` (as before lot 9) and flags stale rows", async () => {
    const { GET } = await import("../app/api/admin/users/route");
    const { USER_ROW_SELECT } = await import("./habilitations-admin");
    expect(USER_ROW_SELECT).toMatchObject({ createdAt: true, habilitationsRole: true });
    expect(typeof GET).toBe("function");
  });
});
