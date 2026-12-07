import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_CHANGED_ERROR, checkClientVersion, clientVersion, type ClientVersionSource } from "./client-version";

/**
 * The same client fiche edited in two tabs (audit lot 9): the second save,
 * sent from a form opened before the first one, wrote back the phone and the
 * ICE as it had shown them — empty — and both answered 200. The route
 * handler runs here for real; the database (and its transaction), the
 * session guard and the journal are stubbed, and what the handler is asked
 * to write is checked.
 */

const stubs = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    client: { findUnique: vi.fn(), update: vi.fn() },
    clientEmail: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
    site: { findMany: vi.fn(), updateMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      $transaction: vi.fn(),
      client: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    },
    logAudit: vi.fn(),
    session: { current: null as null | Record<string, unknown> },
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.logAudit }));
vi.mock("@/lib/auth", () => ({ requireApiRole: async () => stubs.session.current }));

import { PATCH } from "../app/api/clients/[id]/route";

const GESTIONNAIRE = { id: "u-com", username: "commercial1", name: "Commercial", role: "GESTIONNAIRE" };

/** The fiche as both tabs opened it: a contact, no phone, no ICE. */
const OPENED: ClientVersionSource = {
  name: "TEST UI L9 Deux onglets",
  contact: "Initial",
  email: null,
  phone: null,
  address: null,
  ice: null,
  fiscalId: null,
  tradeRegister: null,
  emails: [{ email: "zeta@test-ui.invalid", label: null, forReports: true, forAlerts: true, siteId: null }],
};
/** The same fiche after tab 1 saved its phone and ICE. */
const SAVED_BY_TAB_1: ClientVersionSource = { ...OPENED, phone: "0611111111", ice: "009999999001234" };

/** What tab 2 sends: every field as it showed them, the contact edited. */
function formBody(version?: unknown) {
  return {
    name: OPENED.name,
    contact: "Contact onglet 2",
    email: "",
    phone: "",
    address: "",
    ice: "",
    fiscalId: "",
    tradeRegister: "",
    emails: [{ email: "zeta@test-ui.invalid", label: "", forReports: true, forAlerts: true, siteId: null }],
    ...(version === undefined ? {} : { version }),
  };
}

function patch(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/clients/c-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "c-1" }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  stubs.session.current = GESTIONNAIRE;
  stubs.prisma.$transaction.mockImplementation(async (fn: (client: typeof stubs.tx) => unknown) => fn(stubs.tx));
  stubs.prisma.client.findUnique.mockResolvedValue({ id: "c-1", name: OPENED.name, toComplete: false, mergedInto: null });
  stubs.tx.$queryRaw.mockResolvedValue([{ id: "c-1" }]);
  stubs.tx.client.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "c-1", ...data }));
  stubs.tx.clientEmail.findMany.mockResolvedValue([]);
  stubs.tx.clientEmail.deleteMany.mockResolvedValue({ count: 1 });
  stubs.tx.clientEmail.createMany.mockResolvedValue({ count: 1 });
  stubs.tx.site.findMany.mockResolvedValue([]);
});

describe("clientVersion", () => {
  it("does not change with the order of the addresses, the case of an address, nor null vs empty", () => {
    const reordered: ClientVersionSource = {
      ...OPENED,
      contact: "Initial",
      email: "",
      emails: [
        { email: "Alpha@test-ui.invalid", label: "", forReports: false, forAlerts: true, siteId: null },
        ...OPENED.emails,
      ],
    };
    const original: ClientVersionSource = {
      ...OPENED,
      emails: [...OPENED.emails, { email: "alpha@test-ui.invalid", label: null, forReports: false, forAlerts: true, siteId: null }],
    };
    expect(clientVersion(reordered)).toBe(clientVersion(original));
  });

  it("changes with any field the form writes, a recipient's site or flags included", () => {
    const base = clientVersion(OPENED);
    expect(clientVersion(SAVED_BY_TAB_1)).not.toBe(base);
    expect(clientVersion({ ...OPENED, tradeRegister: "RC 1" })).not.toBe(base);
    expect(clientVersion({ ...OPENED, emails: [{ ...OPENED.emails[0], siteId: "s-1" }] })).not.toBe(base);
    expect(clientVersion({ ...OPENED, emails: [{ ...OPENED.emails[0], forAlerts: false }] })).not.toBe(base);
    expect(clientVersion({ ...OPENED, emails: [] })).not.toBe(base);
  });

  it("checks what a save sent: none is not checked, another is stale, a non-string is invalid", () => {
    expect(checkClientVersion(undefined, OPENED)).toBe("ok");
    expect(checkClientVersion(null, OPENED)).toBe("ok");
    expect(checkClientVersion(clientVersion(OPENED), OPENED)).toBe("ok");
    expect(checkClientVersion(clientVersion(OPENED), SAVED_BY_TAB_1)).toBe("stale");
    expect(checkClientVersion(42, OPENED)).toBe("invalid");
  });
});

describe("PATCH /api/clients/[id] — a form opened before another save", () => {
  it("is refused (409) under the row lock and writes nothing: tab 1's phone and ICE stay", async () => {
    stubs.tx.client.findUnique.mockResolvedValue(SAVED_BY_TAB_1);
    const response = await patch(formBody(clientVersion(OPENED)));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: CLIENT_CHANGED_ERROR, changed: true });
    expect(stubs.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(String(stubs.tx.$queryRaw.mock.calls[0][0].join("?"))).toContain("FOR UPDATE");
    expect(stubs.tx.client.update).not.toHaveBeenCalled();
    expect(stubs.tx.clientEmail.deleteMany).not.toHaveBeenCalled();
    expect(stubs.logAudit).not.toHaveBeenCalled();
  });

  it("is written when the fiche is still the one the form opened", async () => {
    stubs.tx.client.findUnique.mockResolvedValue(OPENED);
    const response = await patch(formBody(clientVersion(OPENED)));
    expect(response.status).toBe(200);
    expect(stubs.tx.client.update).toHaveBeenCalledTimes(1);
    expect(stubs.tx.client.update.mock.calls[0][0].data.contact).toBe("Contact onglet 2");
    expect(stubs.logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "CLIENT_UPDATED", entityId: "c-1" }));
  });

  it("keeps a save without version (a script, an older screen) unchecked, as before", async () => {
    const response = await patch(formBody());
    expect(response.status).toBe(200);
    expect(stubs.tx.client.findUnique).not.toHaveBeenCalled();
    expect(stubs.tx.client.update).toHaveBeenCalledTimes(1);
  });

  it("refuses a version that is not a string (400) before any write", async () => {
    const response = await patch(formBody(123));
    expect(response.status).toBe(400);
    expect(stubs.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not check the version on an archiving alone (its own action, « Archiver »)", async () => {
    stubs.tx.site.updateMany.mockResolvedValue({ count: 0 });
    stubs.tx.client.update.mockResolvedValue({ id: "c-1", name: OPENED.name, archived: true });
    const response = await patch({ archived: true, version: "not-the-stored-one" });
    expect(response.status).toBe(200);
    expect(stubs.tx.client.findUnique).not.toHaveBeenCalled();
    expect(stubs.logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "CLIENT_ARCHIVED" }));
  });
});
