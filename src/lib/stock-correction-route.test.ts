import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

/**
 * Lot 8 (A3) — PATCH /api/stock/movements/[id], « Corriger l'entrée », and
 * (A2) the confirmation of an unusual amount on POST /api/stock/movements.
 * The handlers run for real; the database (and its transaction), the
 * session guard and the journal are stubbed — the guard admits the roles it
 * is called with, as the real one. Invented articles and amounts only.
 */

type Row = Record<string, unknown>;

const stubs = vi.hoisted(() => {
  const db = () => ({
    $queryRaw: vi.fn(async () => [{ id: "item-1" }]),
    stockItem: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    stockMovement: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  });
  const tx = db();
  const prisma = { ...db(), $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)) };
  return { tx, prisma, audit: vi.fn(), session: { current: null as null | { id: string; name: string; role: string } } };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./audit")>()),
  logAudit: stubs.audit,
}));
vi.mock("@/lib/auth", () => ({
  requireApiRole: async (...roles: string[]) => {
    const session = stubs.session.current;
    if (!session) return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
    if (!roles.includes(session.role)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
    return session;
  },
}));

import { PATCH } from "../app/api/stock/movements/[id]/route";
import { POST } from "../app/api/stock/movements/route";

const MAGASINIER = { id: "u-mag", name: "Magasinier Test", role: "MAGASINIER" };
const ADMIN = { id: "u-admin", name: "Administrateur", role: "ADMIN" };
const ITEM = { id: "item-1", name: "Boîtes de Petri test", unit: "unité", archived: false };

const at = (minute: number) => new Date(`2026-11-26T01:${String(minute).padStart(2, "0")}:00Z`);
const movement = (over: Row): Row => ({
  id: "m-1",
  itemId: ITEM.id,
  type: "ENTREE",
  quantity: 2_500,
  lot: "L-900",
  expiryDate: new Date("2026-04-30T00:00:00Z"),
  note: "Fiche de stock importée « fiche-test.xlsx », onglet « Boîtes test », ligne 5",
  createdById: "u-mag",
  createdAt: at(0),
  movementDate: new Date("2022-03-14T00:00:00Z"),
  levelBefore: 0,
  levelAfter: 2_500,
  unitPriceHT: 800,
  orderReference: "07/22",
  importKey: "k".repeat(64),
  ...over,
});

/** The article's chain: the entry of 2 500, an exit of 900, a later entry of 100 — the article at 1 700. */
const CHAIN = [
  movement({}),
  movement({ id: "m-2", type: "SORTIE", quantity: 900, createdAt: at(1), movementDate: new Date("2022-05-02T00:00:00Z"), levelBefore: 2_500, levelAfter: 1_600, unitPriceHT: null, lot: null, expiryDate: null, importKey: null }),
  movement({ id: "m-3", quantity: 100, createdAt: at(2), movementDate: new Date("2022-06-01T00:00:00Z"), levelBefore: 1_600, levelAfter: 1_700, unitPriceHT: 1, lot: null, expiryDate: null, importKey: null }),
];
const LEVEL = 1_700;

const params = (id = "m-1") => ({ params: Promise.resolve({ id }) });
const patch = (body: Row, id = "m-1") =>
  PATCH(new Request(`http://localhost/api/stock/movements/${id}`, { method: "PATCH", body: JSON.stringify(body) }), params(id));

function seed(chain: Row[] = CHAIN, itemQuantity = LEVEL) {
  const byId = new Map(chain.map((row) => [row.id as string, row]));
  stubs.prisma.stockMovement.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const row = byId.get(where.id);
    return row ? { ...row, item: ITEM } : null;
  });
  stubs.tx.stockMovement.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => byId.get(where.id) ?? null);
  stubs.tx.stockMovement.findMany.mockResolvedValue(chain);
  stubs.tx.stockItem.findUnique.mockResolvedValue({ quantity: itemQuantity, minQuantity: 0, unit: ITEM.unit });
  stubs.tx.stockMovement.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Row }) => ({
    ...byId.get(where.id),
    ...data,
    createdBy: { name: "Magasinier Test" },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  // « Corriger l'entrée » is the administrator's (LOT8-AVANCEMENT.md §3 A3).
  stubs.session.current = ADMIN;
  // No other priced entry unless a test says so (the 20× rule).
  stubs.prisma.stockMovement.findFirst.mockResolvedValue(null);
  seed();
});

describe("PATCH /api/stock/movements/[id] — who may correct", () => {
  it.each(["MAGASINIER", "TECHNICIEN", "COMPTABLE", "DIRECTION", "VALIDATEUR", "RECEPTIONNISTE", "PRELEVEUR", "PROGRAMMATEUR", "GESTIONNAIRE", "CLIENT"])("refuses %s (403), writing nothing", async (role) => {
    stubs.session.current = { id: "u-x", name: "X", role };
    const response = await patch({ unitPriceHT: "800", quantity: "2", reason: "2 cartons de 1250" });
    expect(response.status).toBe(403);
    expect(stubs.prisma.$transaction).not.toHaveBeenCalled();
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("answers 401 signed out", async () => {
    stubs.session.current = null;
    expect((await patch({ quantity: "3", reason: "motif valable" })).status).toBe(401);
  });

  it("never the magasinier, even on an entry he typed (four eyes on the stock's value)", async () => {
    stubs.session.current = MAGASINIER;
    expect((await patch({ quantity: "2", unit: "carton de 1250", reason: "2 cartons de 1250" })).status).toBe(403);
    expect(stubs.prisma.stockMovement.findUnique).not.toHaveBeenCalled();
  });

  it("admits the administrator", async () => {
    stubs.session.current = ADMIN;
    expect((await patch({ unitPriceHT: "0,64", reason: "prix d'une boîte" })).status).toBe(200);
    expect(stubs.audit.mock.calls[0][0].actorId).toBe(ADMIN.id);
  });
});

describe("PATCH /api/stock/movements/[id] — what may be corrected", () => {
  it("refuses an exit or an adjustment (400)", async () => {
    const response = await patch({ quantity: "100", reason: "motif valable" }, "m-2");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("Seule une entrée se corrige ainsi");
    expect(stubs.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuses without a reason of 5 characters", async () => {
    const response = await patch({ quantity: "3", reason: "abc" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Indiquez le motif de la correction (5 caractères au moins).");
  });

  it("answers 404 for an unknown movement", async () => {
    expect((await patch({ quantity: "3", reason: "motif valable" }, "m-404")).status).toBe(404);
  });

  it("refuses an unusual amount until it is confirmed", async () => {
    const response = await patch({ unitPriceHT: "800", quantity: "2600", reason: "quantité recomptée" });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.needsConfirmation).toBe(true);
    expect(body.error).toContain("plus de 100 000 DH HT");
    expect((await patch({ unitPriceHT: "800", quantity: "2600", reason: "quantité recomptée", confirmLargeAmount: true })).status).toBe(200);
    // The journal says the warning was shown and overridden — as a new entry's does.
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ largeAmountConfirmed: true });
  });

  it("journals no confirmation for an ordinary correction", async () => {
    expect((await patch({ unitPriceHT: "0,5", reason: "prix d'une boîte", confirmLargeAmount: true })).status).toBe(200);
    expect(stubs.audit.mock.calls[0][0].metadata).not.toHaveProperty("largeAmountConfirmed");
  });

  it("applies the 20× rule against the article's latest OTHER priced entry, never the corrected one", async () => {
    // 100 DH before; 2 500 × 1 = 2 500 DH now = 25 times.
    stubs.prisma.stockMovement.findFirst.mockResolvedValue({ quantity: 100, unitPriceHT: 1 });
    const refused = await patch({ unitPriceHT: "1", reason: "prix relu sur la facture" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).needsConfirmation).toBe(true);
    expect(stubs.prisma.stockMovement.findFirst.mock.calls[0][0].where).toEqual({
      itemId: ITEM.id,
      type: "ENTREE",
      unitPriceHT: { gt: 0 },
      id: { not: "m-1" },
    });
    expect((await patch({ unitPriceHT: "1", reason: "prix relu sur la facture", confirmLargeAmount: true })).status).toBe(200);
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ largeAmountConfirmed: true });
  });
});

describe("PATCH /api/stock/movements/[id] — the levels after it", () => {
  const updates = () => stubs.tx.stockMovement.update.mock.calls.map((call) => call[0] as { where: { id: string }; data: Row });

  it("replays the later movements and moves the article's quantity, in the locked transaction, and journals it", async () => {
    const response = await patch({ unitPriceHT: "0,5", quantity: "2600", reason: "quantité recomptée sur le bon" });
    expect(response.status).toBe(200);
    // The article's row locked first, then read.
    expect(String((stubs.tx.$queryRaw.mock.calls[0] as unknown[])[0])).toContain("FOR UPDATE");
    expect(stubs.tx.stockMovement.findMany).toHaveBeenCalledWith(expect.objectContaining({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }));

    expect(updates().map((update) => [update.where.id, update.data.levelBefore, update.data.levelAfter])).toEqual([
      ["m-1", 0, 2_600],
      ["m-2", 2_600, 1_700],
      ["m-3", 1_700, 1_800],
    ]);
    expect(updates()[0].data).toMatchObject({ quantity: 2_600, unitPriceHT: 0.5, lot: "L-900" });
    expect(updates()[0].data.note).toMatch(/— Corrigée le \d{2}\/\d{2}\/\d{4} par Administrateur : quantité recomptée sur le bon \(quantité 2500 → 2600, prix unitaire HT 800 → 0.5\)$/);
    expect(stubs.tx.stockItem.update).toHaveBeenCalledWith({ where: { id: ITEM.id }, data: { quantity: 1_800 } });

    const body = await response.json();
    expect(body).toMatchObject({ item: { id: ITEM.id, quantity: 1_800, unit: "unité" }, relevelled: 2 });
    expect(body.movement).toMatchObject({ id: "m-1", quantity: 2_600, unitPriceHT: 0.5, levelAfter: 2_600, day: "2022-03-14" });

    expect(stubs.audit).toHaveBeenCalledTimes(1);
    expect(stubs.audit.mock.calls[0][0]).toMatchObject({
      actorId: ADMIN.id,
      action: "STOCK_MOVEMENT_CORRECTED",
      entity: "StockItem",
      entityId: ITEM.id,
      metadata: {
        name: ITEM.name,
        movementId: "m-1",
        reason: "quantité recomptée sur le bon",
        before: { quantity: 2_500, unitPriceHT: 800, lot: "L-900", expiryDay: "2026-04-30", unit: "unité" },
        after: { quantity: 2_600, unitPriceHT: 0.5, lot: "L-900", expiryDay: "2026-04-30", unit: "unité" },
        level: { from: LEVEL, to: 1_800 },
        relevelled: 2,
      },
    });
  });

  it("refuses a correction that would take a later level below zero, writing nothing", async () => {
    const response = await patch({ unitPriceHT: "800", quantity: "2", unit: "carton de 1250", reason: "2500 pièces = 2 cartons de 1250" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(
      "Correction impossible : le stock deviendrait négatif — la sortie du 2022-05-02 (900) dépasserait le stock (2)."
    );
    expect(stubs.tx.stockMovement.update).not.toHaveBeenCalled();
    expect(stubs.tx.stockItem.update).not.toHaveBeenCalled();
    expect(stubs.audit).not.toHaveBeenCalled();
  });

  it("corrects the single-entry case (pieces → cartons) with the article's unit", async () => {
    seed([movement({})], 2_500);
    const response = await patch({ unitPriceHT: "800", quantity: "2", unit: "carton de 1250", reason: "2500 pièces = 2 cartons de 1250" });
    expect(response.status).toBe(200);
    expect(stubs.tx.stockItem.update).toHaveBeenCalledWith({ where: { id: ITEM.id }, data: { quantity: 2, unit: "carton de 1250" } });
    const metadata = stubs.audit.mock.calls[0][0].metadata;
    expect(metadata.after).toMatchObject({ quantity: 2, unitPriceHT: 800, unit: "carton de 1250" });
    expect(metadata.changes).toEqual(["quantité 2500 → 2", "unité « unité » → « carton de 1250 »"]);
  });

  it("stops at an inventory adjustment: the levels after it and the article's quantity do not move", async () => {
    seed(
      [
        movement({}),
        movement({ id: "m-2", type: "AJUSTEMENT", quantity: 50, createdAt: at(1), levelBefore: 2_500, levelAfter: 50, unitPriceHT: null, importKey: null }),
        movement({ id: "m-3", quantity: 10, createdAt: at(2), levelBefore: 50, levelAfter: 60, unitPriceHT: 2, importKey: null }),
      ],
      60
    );
    expect((await patch({ quantity: "2", reason: "2 cartons de 1250" })).status).toBe(200);
    expect(updates().map((update) => [update.where.id, update.data.levelBefore, update.data.levelAfter])).toEqual([
      ["m-1", 0, 2],
      ["m-2", 2, 50],
    ]);
    expect(stubs.tx.stockItem.update).not.toHaveBeenCalled();
  });

  it("corrects a price, a lot or an expiry without touching any level", async () => {
    const response = await patch({ unitPriceHT: "0,64", lot: "L-901", expiryDate: "", reason: "prix d'une boîte, lot relu" });
    expect(response.status).toBe(200);
    expect(stubs.tx.stockMovement.findMany).not.toHaveBeenCalled();
    expect(updates()).toHaveLength(1);
    expect(updates()[0].data).toMatchObject({ quantity: 2_500, unitPriceHT: 0.64, lot: "L-901", expiryDate: null });
    expect(updates()[0].data).not.toHaveProperty("levelAfter");
    expect(stubs.tx.stockItem.update).not.toHaveBeenCalled();
  });

  it("answers 409 when the entry changed since it was read", async () => {
    stubs.tx.stockMovement.findUnique.mockResolvedValue(movement({ unitPriceHT: 2 }));
    const response = await patch({ quantity: "2600", unitPriceHT: "0,5", reason: "quantité recomptée" });
    expect(response.status).toBe(409);
    expect(stubs.tx.stockMovement.update).not.toHaveBeenCalled();
  });

  it("answers 409 « réessayez » on a lock race", async () => {
    stubs.prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error("Deadlock found when trying to get lock"), { code: "P2034" }));
    expect((await patch({ quantity: "2600", unitPriceHT: "0,5", reason: "quantité recomptée" })).status).toBe(409);
  });
});

describe("POST /api/stock/movements — an unusual entry amount is confirmed (A2)", () => {
  const post = (body: Row) => POST(new Request("http://localhost/api/stock/movements", { method: "POST", body: JSON.stringify(body) }));
  const entry = { itemId: ITEM.id, type: "ENTREE", movementDate: "2026-11-20" };

  beforeEach(() => {
    stubs.session.current = MAGASINIER;
    stubs.prisma.stockItem.findUnique.mockResolvedValue({ ...ITEM, quantity: 10, minQuantity: 0 });
    stubs.tx.stockItem.updateMany.mockResolvedValue({ count: 1 });
    stubs.tx.stockMovement.create.mockImplementation(async ({ data }: { data: Row }) => ({ id: "m-new", ...data, createdAt: at(5) }));
  });

  it("refuses above 100 000 DH HT without the confirmation, before reading the article", async () => {
    const response = await post({ ...entry, quantity: "2500", unitPriceHT: "800" });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.needsConfirmation).toBe(true);
    expect(body.error).toContain("2500 × 800");
    expect(stubs.tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it("refuses 20 times the article's previous priced entry, then accepts it confirmed and journals the confirmation", async () => {
    stubs.prisma.stockMovement.findFirst.mockResolvedValue({ quantity: 10, unitPriceHT: 12 });
    // 120 DH before; 3 000 DH now = 25 times.
    const refused = await post({ ...entry, quantity: "100", unitPriceHT: "30" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain("plus de 20 fois la précédente entrée de l'article");
    expect(stubs.prisma.stockMovement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { itemId: ITEM.id, type: "ENTREE", unitPriceHT: { gt: 0 } } })
    );

    const accepted = await post({ ...entry, quantity: "100", unitPriceHT: "30", confirmLargeAmount: true });
    expect(accepted.status).toBe(201);
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ unitPriceHT: 30, largeAmountConfirmed: true });
  });

  it("lets an ordinary entry through without asking", async () => {
    stubs.prisma.stockMovement.findFirst.mockResolvedValue({ quantity: 10, unitPriceHT: 12 });
    expect((await post({ ...entry, quantity: "10", unitPriceHT: "13" })).status).toBe(201);
  });
});
