import { describe, it, expect } from "vitest";
import {
  applyMovement,
  dueDateFor,
  dueState,
  entriesInStock,
  entryAmount,
  expiredStockValue,
  expiryState,
  isLowStock,
  itemExpiry,
  knownLocations,
  largeEntry,
  lastUnitPrice,
  MAX_STOCK_LEVEL,
  movementDayError,
  replayLevels,
  stockTotals,
  stockValue,
  type ChainMovement,
  type StockEntry,
} from "./stock";
import {
  MAX_QUANTITY,
  parseFormDay,
  validateMovement,
  validateMovementCorrection,
  validatePurchaseInvoice,
  validateStockItem,
  validateSupplier,
} from "./achat-validation";

/**
 * Phase 6 arithmetic. Stock levels decide reorder alerts and due dates
 * decide payment alerts — both must be exact and both must refuse the
 * entries that would silently corrupt them.
 */

describe("applyMovement", () => {
  it("adds entries and subtracts exits, rounded to 2 decimals", () => {
    expect(applyMovement(10, "ENTREE", 2.5)).toEqual({ ok: true, next: 12.5 });
    expect(applyMovement(10, "SORTIE", 0.1)).toEqual({ ok: true, next: 9.9 });
  });

  it("refuses an exit that would take the stock below zero", () => {
    const result = applyMovement(3, "SORTIE", 5);
    expect(result.ok).toBe(false);
  });

  it("allows draining the stock to exactly zero", () => {
    expect(applyMovement(5, "SORTIE", 5)).toEqual({ ok: true, next: 0 });
  });

  it("AJUSTEMENT sets the counted quantity, including down to zero", () => {
    expect(applyMovement(42, "AJUSTEMENT", 38.25)).toEqual({ ok: true, next: 38.25 });
    expect(applyMovement(42, "AJUSTEMENT", 0)).toEqual({ ok: true, next: 0 });
  });

  it("refuses negative and unreadable quantities, and zero-sized movements", () => {
    expect(applyMovement(10, "ENTREE", -1).ok).toBe(false);
    expect(applyMovement(10, "SORTIE", Number.NaN).ok).toBe(false);
    expect(applyMovement(10, "ENTREE", 0).ok).toBe(false);
  });

  it("never accumulates float dust across repeated movements", () => {
    let level = 0;
    for (let i = 0; i < 10; i += 1) {
      const step = applyMovement(level, "ENTREE", 0.1);
      if (step.ok) level = step.next;
    }
    expect(level).toBe(1);
  });
});

describe("isLowStock", () => {
  it("alerts at or below the threshold", () => {
    expect(isLowStock(3, 5)).toBe(true);
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(6, 5)).toBe(false);
  });

  it("a threshold of zero disables the alert", () => {
    expect(isLowStock(0, 0)).toBe(false);
  });
});

describe("dueState", () => {
  const today = new Date("2026-08-27T10:00:00");

  it("flags overdue, due-soon and comfortable invoices", () => {
    expect(dueState(new Date("2026-08-26"), today)).toBe("RETARD");
    expect(dueState(new Date("2026-08-27"), today)).toBe("BIENTOT");
    expect(dueState(new Date("2026-09-03"), today)).toBe("BIENTOT");
    expect(dueState(new Date("2026-09-04"), today)).toBe("OK");
  });
});

describe("dueDateFor", () => {
  it("applies the supplier's payment convention", () => {
    expect(dueDateFor(new Date("2026-08-01"), 30)).toEqual(new Date("2026-08-31"));
    expect(dueDateFor(new Date("2026-08-01"), 0)).toEqual(new Date("2026-08-01"));
  });
});

describe("validateSupplier", () => {
  it("accepts a complete supplier and normalises the term", () => {
    const result = validateSupplier({
      name: "BioMérieux Maroc",
      email: "commande@biomerieux.ma",
      ice: "001 234 567 000 011",
      paymentTermDays: "60",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.paymentTermDays).toBe(60);
      expect(result.value.ice).toBe("001234567000011");
    }
  });

  it("defaults the payment term to 30 days when empty", () => {
    const result = validateSupplier({ name: "Fournisseur X", paymentTermDays: "" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.paymentTermDays).toBe(30);
  });

  it("refuses missing names, bad ICE and absurd terms", () => {
    expect(validateSupplier({ name: "" }).ok).toBe(false);
    expect(validateSupplier({ name: "X", ice: "12" }).ok).toBe(false);
    expect(validateSupplier({ name: "X", paymentTermDays: "500" }).ok).toBe(false);
    expect(validateSupplier({ name: "X", paymentTermDays: "-1" }).ok).toBe(false);
  });

  it("refuses notes beyond their TEXT column, and says it in agreed French", () => {
    expect(validateSupplier({ name: "X", notes: "n".repeat(5000) }).ok).toBe(true);
    expect(validateSupplier({ name: "X", notes: "n".repeat(5001) })).toEqual({
      ok: false,
      error: "Les notes sont trop longues (5000 caractères max).",
    });
    expect(validateSupplier({ name: "X", address: "a".repeat(192) })).toEqual({
      ok: false,
      error: "L'adresse est trop longue (191 caractères max).",
    });
    expect(validateSupplier({ name: "X", contact: "c".repeat(192) })).toEqual({
      ok: false,
      error: "Le contact est trop long (191 caractères max).",
    });
  });
});

describe("validatePurchaseInvoice", () => {
  const valid = { number: "F-2026-001", amount: "1250,50", issueDate: "2026-08-27" };

  it("accepts a decimal-comma amount and keeps centimes exact", () => {
    const result = validatePurchaseInvoice(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.amount).toBe(1250.5);
  });

  it("refuses a due date before the issue date", () => {
    const result = validatePurchaseInvoice({ ...valid, dueDate: "2026-08-01" });
    expect(result.ok).toBe(false);
  });

  it("refuses zero, negative or unreadable amounts", () => {
    for (const amount of ["0", "-5", "abc"]) {
      expect(validatePurchaseInvoice({ ...valid, amount }).ok).toBe(false);
    }
  });
});

describe("validateStockItem", () => {
  it("requires a name and a unit; empty threshold means no alert", () => {
    const result = validateStockItem({ name: "Gélose PCA", unit: "boîte", minQuantity: "" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.minQuantity).toBe(0);
    expect(validateStockItem({ name: "", unit: "boîte" }).ok).toBe(false);
    expect(validateStockItem({ name: "Gélose", unit: "" }).ok).toBe(false);
  });
});

/**
 * Inputs the database cannot hold (VARCHAR(191), DECIMAL(12,2)) or days that
 * do not exist were answered with a server error, or — for a day like
 * 30/02 — silently stored on another day. Each is a French refusal now.
 */
describe("Achat & Stock — what the columns cannot hold", () => {
  const long = "x".repeat(192);

  it("refuses a supplier field longer than its column", () => {
    expect(validateSupplier({ name: "X", contact: long }).ok).toBe(false);
    expect(validateSupplier({ name: "X", address: long }).ok).toBe(false);
    expect(validateSupplier({ name: "X", phone: long }).ok).toBe(false);
    expect(validateSupplier({ name: "X", contact: "x".repeat(191) }).ok).toBe(true);
  });

  it("refuses an invoice number or label longer than its column, and an amount beyond DECIMAL(12,2)", () => {
    const valid = { number: "F-1", amount: "10", issueDate: "2026-08-27" };
    expect(validatePurchaseInvoice({ ...valid, number: long }).ok).toBe(false);
    expect(validatePurchaseInvoice({ ...valid, label: long }).ok).toBe(false);
    expect(validatePurchaseInvoice({ ...valid, amount: 99_999_999_999 }).ok).toBe(false);
    expect(validatePurchaseInvoice({ ...valid, amount: "9999999999,99" }).ok).toBe(true);
  });

  it("refuses an invoice day that does not exist instead of rolling it over", () => {
    expect(validatePurchaseInvoice({ number: "F-1", amount: "10", issueDate: "2026-02-30" }).ok).toBe(false);
    expect(validatePurchaseInvoice({ number: "F-1", amount: "10", issueDate: "2026-02-28", dueDate: "2026-02-31" }).ok).toBe(false);
    const ok = validatePurchaseInvoice({ number: "F-1", amount: "10", issueDate: "2026-02-28" });
    expect(ok.ok && ok.value.issueDate.toISOString()).toBe("2026-02-28T00:00:00.000Z");
  });

  it("parseFormDay reads a form day or an ISO date-time, never an impossible day", () => {
    expect(parseFormDay("2027-03-31")?.toISOString()).toBe("2027-03-31T00:00:00.000Z");
    expect(parseFormDay("2027-03-31T10:00:00.000Z")?.toISOString()).toBe("2027-03-31T00:00:00.000Z");
    expect(parseFormDay("2027-02-30")).toBeNull();
    expect(parseFormDay("31/03/2027")).toBeNull();
  });

  it("refuses a stock category, unit or threshold beyond its column", () => {
    expect(validateStockItem({ name: "G", unit: "boîte", category: long }).ok).toBe(false);
    expect(validateStockItem({ name: "G", unit: long }).ok).toBe(false);
    expect(validateStockItem({ name: "G", unit: "L", minQuantity: 1e12 }).ok).toBe(false);
    expect(validateStockItem({ name: "G", unit: "L", minQuantity: MAX_QUANTITY }).ok).toBe(true);
  });

  it("refuses a movement, or a level after an entry, beyond DECIMAL(12,2)", () => {
    expect(applyMovement(0, "ENTREE", 1e12).ok).toBe(false);
    expect(applyMovement(MAX_STOCK_LEVEL, "ENTREE", 1).ok).toBe(false);
    expect(applyMovement(0, "AJUSTEMENT", 1e12).ok).toBe(false);
    expect(applyMovement(10, "SORTIE", 1e12).ok).toBe(false);
    expect(applyMovement(0, "ENTREE", MAX_STOCK_LEVEL)).toEqual({ ok: true, next: MAX_STOCK_LEVEL });
  });
});

// ————— Lot 3D (RETOUR-LABO-28-10.md M1, M4, M5) —————

describe("lot 3D — expiry (M4)", () => {
  it("says « Périmé » past the day, « Expire bientôt » within the window, the day included", () => {
    expect(expiryState("2026-10-31", "2026-11-01", 30)).toBe("PERIME");
    expect(expiryState("2026-11-01", "2026-11-01", 30)).toBe("BIENTOT");
    expect(expiryState("2026-12-01", "2026-11-01", 30)).toBe("BIENTOT");
    expect(expiryState("2026-12-02", "2026-11-01", 30)).toBeNull();
    expect(expiryState("2026-11-02", "2026-11-01", 0)).toBeNull();
  });

  const entry = (day: string, quantity: number, expiryDay: string | null, lot: string | null = null, unitPriceHT: number | null = null): StockEntry => ({
    day,
    quantity,
    lot,
    expiryDay,
    unitPriceHT,
  });

  it("presumes the oldest units left first (FIFO): the level is the newest entries", () => {
    const entries = [entry("2026-09-01", 10, "2026-10-15", "A"), entry("2026-10-01", 10, "2027-06-30", "B"), entry("2026-10-20", 5, "2026-11-20", "C")];
    expect(entriesInStock(entries, 12).map((kept) => [kept.lot, kept.remaining])).toEqual([
      ["C", 5],
      ["B", 7],
    ]);
    expect(entriesInStock(entries, 0)).toEqual([]);
    // Lot A (expired) is presumed consumed; C expires within 30 days.
    expect(itemExpiry(entries, 12, "2026-11-01", 30)).toEqual({ state: "BIENTOT", expiryDay: "2026-11-20", lot: "C" });
    // With 25 on the shelf, lot A is still there — and expired.
    expect(itemExpiry(entries, 25, "2026-11-01", 30)).toEqual({ state: "PERIME", expiryDay: "2026-10-15", lot: "A" });
    expect(itemExpiry(entries, 7, "2026-11-01", 10)).toBeNull();
    expect(itemExpiry([entry("2026-10-01", 5, null)], 5, "2026-11-01", 30)).toBeNull();
  });

  it("keeps the later of two entries of the same day first", () => {
    const entries = [entry("2026-10-01", 4, "2026-11-05", "early"), entry("2026-10-01", 4, "2027-01-01", "late")];
    expect(entriesInStock(entries, 4).map((kept) => kept.lot)).toEqual(["late"]);
  });

  it("prices the stock at the last unit price (M5)", () => {
    const entries = [entry("2026-09-01", 10, null, null, 12), entry("2026-10-01", 10, null, null, 13.5), entry("2026-10-20", 5, null, null, null)];
    expect(lastUnitPrice(entries)).toBe(13.5);
    expect(lastUnitPrice([entry("2026-10-01", 1, null)])).toBeNull();
    expect(stockValue(12, 13.5)).toBe(162);
    expect(stockValue(0.3, 0.1)).toBe(0.03);
    expect(stockValue(5, null)).toBeNull();
    expect(entryAmount(10, 12.5)).toBe(125);
    expect(entryAmount(10, null)).toBeNull();
    expect(stockTotals([{ value: 162, quantity: 12 }, { value: null, quantity: 3 }, { value: null, quantity: 0 }])).toEqual({
      value: 162,
      unpriced: 1,
      expired: 0,
      outliers: [],
    });
  });

  it("suggests the places already used, once each, in French order", () => {
    expect(knownLocations([{ location: "Réfrigérateur 2" }, { location: null }, { location: "Armoire A" }, { location: "Réfrigérateur 2" }, { location: " " }])).toEqual([
      "Armoire A",
      "Réfrigérateur 2",
    ]);
  });
});

describe("lot 3D — validateMovement (M1, M5)", () => {
  const today = "2026-11-01";
  const base = { itemId: "i1", type: "ENTREE", quantity: "10" };

  it("dates a movement today by default, never in the future", () => {
    const result = validateMovement(base, today);
    expect(result.ok && result.value.movementDate.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    const back = validateMovement({ ...base, movementDate: "2026-10-28" }, today);
    expect(back.ok && back.value.movementDate.toISOString().slice(0, 10)).toBe("2026-10-28");
    expect(validateMovement({ ...base, movementDate: "2026-11-02" }, today)).toEqual({
      ok: false,
      error: "La date du mouvement ne peut pas être dans le futur.",
    });
    expect(validateMovement({ ...base, movementDate: "2026-02-30" }, today).ok).toBe(false);
    expect(movementDayError("2026-11-01", today)).toBeNull();
  });

  it("keeps a unit price HT on an entry only", () => {
    const priced = validateMovement({ ...base, unitPriceHT: "12,5" }, today);
    expect(priced.ok && priced.value.unitPriceHT).toBe(12.5);
    const exit = validateMovement({ ...base, type: "SORTIE", unitPriceHT: "12,5" }, today);
    expect(exit.ok && exit.value.unitPriceHT).toBeNull();
    expect(validateMovement({ ...base, unitPriceHT: "-1" }, today).ok).toBe(false);
    const zero = validateMovement({ ...base, unitPriceHT: "0" }, today);
    expect(zero.ok && zero.value.unitPriceHT).toBeNull();
  });

  it("refuses what the route refused before: no article, a bad type, an unreadable quantity, a long lot", () => {
    expect(validateMovement({ ...base, itemId: "" }, today)).toEqual({ ok: false, error: "Article manquant." });
    expect(validateMovement({ ...base, type: "VOL" }, today)).toEqual({ ok: false, error: "Type de mouvement invalide." });
    expect(validateMovement({ ...base, quantity: "" }, today)).toEqual({ ok: false, error: "Quantité illisible." });
    expect(validateMovement({ ...base, quantity: "abc" }, today)).toEqual({ ok: false, error: "Quantité illisible." });
    expect(validateMovement({ ...base, lot: "x".repeat(192) }, today).ok).toBe(false);
    expect(validateMovement({ ...base, expiryDate: "2027-02-30" }, today)).toEqual({ ok: false, error: "Date de péremption invalide." });
    expect(validateMovement({ ...base, note: "n".repeat(5001) }, today).ok).toBe(false);
    const rounded = validateMovement({ ...base, quantity: "2,345" }, today);
    expect(rounded.ok && rounded.value.quantity).toBe(2.35);
  });
});

describe("lot 6A — the bon de commande of an entry (M14)", () => {
  const today = "2026-11-25";
  const base = { itemId: "i1", type: "ENTREE", quantity: "2" };

  it("keeps it on an entry, trimmed, and never on an exit or an adjustment", () => {
    const entry = validateMovement({ ...base, orderReference: " BC 12/26 " }, today);
    expect(entry.ok && entry.value.orderReference).toBe("BC 12/26");
    const blank = validateMovement({ ...base, orderReference: "  " }, today);
    expect(blank.ok && blank.value.orderReference).toBeNull();
    const exit = validateMovement({ ...base, type: "SORTIE", orderReference: "12/26" }, today);
    expect(exit.ok && exit.value.orderReference).toBeNull();
    const adjustment = validateMovement({ ...base, type: "AJUSTEMENT", orderReference: "12/26" }, today);
    expect(adjustment.ok && adjustment.value.orderReference).toBeNull();
  });

  it("refuses one longer than its column", () => {
    expect(validateMovement({ ...base, orderReference: "x".repeat(65) }, today)).toEqual({
      ok: false,
      error: "Le bon de commande est trop long (64 caractères max).",
    });
  });
});

describe("lot 3D — the article's place and the supplier's attestation (M1, M7)", () => {
  it("records the place of an article, bounded by its column", () => {
    const result = validateStockItem({ name: "Gélose", unit: "boîte", location: " Réfrigérateur 2 " });
    expect(result.ok && result.value.location).toBe("Réfrigérateur 2");
    expect(validateStockItem({ name: "Gélose", unit: "boîte", location: "x".repeat(192) }).ok).toBe(false);
    const none = validateStockItem({ name: "Gélose", unit: "boîte" });
    expect(none.ok && none.value.location).toBeNull();
  });

  it("records « soumis à la retenue » and the attestation's dates, the end never before the date", () => {
    const result = validateSupplier({
      name: "Fournisseur X",
      withholdingSubject: true,
      taxCertificateDate: "2026-10-01",
      taxCertificateValidUntil: "2026-12-31",
    });
    expect(result.ok && result.value.withholdingSubject).toBe(true);
    expect(result.ok && result.value.taxCertificateValidUntil?.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(validateSupplier({ name: "X", taxCertificateDate: "2026-10-01", taxCertificateValidUntil: "2026-09-30" }).ok).toBe(false);
    expect(validateSupplier({ name: "X", taxCertificateDate: "2026-02-30" }).ok).toBe(false);
    const plain = validateSupplier({ name: "X" });
    expect(plain.ok && [plain.value.withholdingSubject, plain.value.taxCertificateDate]).toEqual([false, null]);
  });
});

// ————— Lot 8 (the stock valuation of 06/12) —————

describe("lot 8 — « dont périmés » (A4)", () => {
  const entry = (day: string, quantity: number, expiryDay: string | null): StockEntry => ({ day, quantity, lot: null, expiryDay, unitPriceHT: 2 });

  it("values the units presumed on the shelf whose lot is expired, at the last price — a part of the value", () => {
    const entries = [entry("2026-01-10", 10, "2026-06-30"), entry("2026-09-01", 10, "2027-06-30"), entry("2026-10-01", 5, "2026-11-30")];
    // 22 on the shelf: 5 (C, expires 30/11) + 10 (B) + 7 of A (expired 30/06).
    expect(expiredStockValue(entries, 22, 2, "2026-12-07")).toBe(24);
    expect(stockValue(22, 2)).toBe(44);
    // A presumed consumed (FIFO): only C expired.
    expect(expiredStockValue(entries, 15, 2, "2026-12-07")).toBe(10);
    // The expiry day itself is not yet « périmé ».
    expect(expiredStockValue(entries, 5, 2, "2026-11-30")).toBe(0);
  });

  it("is null without a price and 0 when no expiry was recorded", () => {
    expect(expiredStockValue([entry("2026-01-10", 10, "2026-06-30")], 10, null, "2026-12-07")).toBeNull();
    expect(expiredStockValue([entry("2026-01-10", 10, null)], 10, 2, "2026-12-07")).toBe(0);
  });

  it("is summed by stockTotals over the priced articles", () => {
    expect(stockTotals([{ value: 44, quantity: 22, expiredValue: 24 }, { value: 10, quantity: 1, expiredValue: 0 }, { value: null, quantity: 3, expiredValue: null }])).toMatchObject({
      value: 54,
      expired: 24,
      unpriced: 1,
    });
  });
});

describe("lot 8 — « Valeur à vérifier » (A2)", () => {
  it("names an article worth more than half the stock and more than 100 000 DH", () => {
    const totals = stockTotals([
      { id: "a", name: "Boîtes test", value: 2_000_000, quantity: 2_500 },
      { id: "b", name: "Gants test", value: 45_000, quantity: 30 },
    ]);
    expect(totals.outliers).toEqual([{ id: "a", name: "Boîtes test", value: 2_000_000, share: 98 }]);
  });

  it("stays quiet below either threshold", () => {
    // More than half, but under 100 000 DH.
    expect(stockTotals([{ id: "a", name: "A", value: 90_000, quantity: 1 }, { id: "b", name: "B", value: 1_000, quantity: 1 }]).outliers).toEqual([]);
    // Over 100 000 DH, but not half of the total.
    expect(stockTotals([{ id: "a", name: "A", value: 150_000, quantity: 1 }, { id: "b", name: "B", value: 200_000, quantity: 1 }]).outliers).toEqual([
      { id: "b", name: "B", value: 200_000, share: 57 },
    ]);
    expect(stockTotals([{ id: "a", name: "A", value: 150_000, quantity: 1 }, { id: "b", name: "B", value: 150_000, quantity: 1 }]).outliers).toEqual([]);
  });
});

describe("lot 8 — an unusual entry amount (A2)", () => {
  it("largeEntry: above 100 000 DH, or above 20 times the previous entry", () => {
    expect(largeEntry(2_500, 800, null)).toEqual({ kind: "absolute", amount: 2_000_000, previousAmount: null });
    expect(largeEntry(100, 1_000, null)).toBeNull();
    expect(largeEntry(100, 1_000.01, null)).toMatchObject({ kind: "absolute" });
    expect(largeEntry(100, 30, 120)).toEqual({ kind: "relative", amount: 3_000, previousAmount: 120 });
    expect(largeEntry(100, 24, 120)).toBeNull();
    expect(largeEntry(10, null, 1)).toBeNull();
  });

  const today = "2026-11-25";
  const base = { itemId: "i1", type: "ENTREE", quantity: "2500", unitPriceHT: "800" };

  it("validateMovement refuses an entry above 100 000 DH HT until « Je confirme ce montant »", () => {
    const refused = validateMovement(base, today);
    expect(refused).toMatchObject({ ok: false, needsConfirmation: true });
    expect(!refused.ok && refused.error).toMatch(/^Montant inhabituel : 2500 × 800,00 DH = 2.000.000,00 DH HT, plus de 100 000 DH HT\. /);
    const confirmed = validateMovement({ ...base, confirmLargeAmount: true }, today);
    expect(confirmed.ok && confirmed.value.confirmLargeAmount).toBe(true);
    // An exit, an adjustment or an unpriced entry never asks.
    expect(validateMovement({ ...base, type: "SORTIE" }, today).ok).toBe(true);
    expect(validateMovement({ ...base, type: "AJUSTEMENT" }, today).ok).toBe(true);
    expect(validateMovement({ ...base, unitPriceHT: "" }, today).ok).toBe(true);
    const ordinary = validateMovement({ ...base, quantity: "3" }, today);
    expect(ordinary.ok && ordinary.value.confirmLargeAmount).toBe(false);
  });
});

describe("lot 8 — « Corriger l'entrée » (A3)", () => {
  const recorded = { quantity: 2_500, unitPriceHT: 800, lot: "L-900", expiryDay: "2026-04-30", unit: "unité" };

  it("keeps a field left out, clears an empty price / lot / expiry, and lists what changes", () => {
    const result = validateMovementCorrection({ quantity: "2", unit: "carton de 1250", reason: " 2 cartons de 1250 " }, recorded);
    expect(result).toEqual({
      ok: true,
      value: {
        quantity: 2,
        unitPriceHT: 800,
        lot: "L-900",
        expiryDate: new Date("2026-04-30T00:00:00Z"),
        unit: "carton de 1250",
        reason: "2 cartons de 1250",
        changes: ["quantité 2500 → 2", "unité « unité » → « carton de 1250 »"],
        largeAmountConfirmed: false,
      },
    });
    const cleared = validateMovementCorrection({ unitPriceHT: "", lot: " ", expiryDate: "", reason: "valeurs fausses" }, recorded);
    expect(cleared.ok && [cleared.value.unitPriceHT, cleared.value.lot, cleared.value.expiryDate, cleared.value.changes]).toEqual([
      null,
      null,
      null,
      ["prix unitaire HT 800 → vide", "lot L-900 → vide", "péremption 2026-04-30 → vide"],
    ]);
  });

  it("refuses no reason, nothing changed, a bad quantity, price or day", () => {
    expect(validateMovementCorrection({ quantity: "2", reason: "abcd" }, recorded)).toEqual({
      ok: false,
      error: "Indiquez le motif de la correction (5 caractères au moins).",
    });
    expect(validateMovementCorrection({ quantity: "2500", unitPriceHT: "800", unit: "unité", reason: "aucun changement" }, recorded)).toEqual({
      ok: false,
      error: "Aucune modification : changez au moins un champ.",
    });
    expect(validateMovementCorrection({ quantity: "0", reason: "quantité nulle" }, recorded).ok).toBe(false);
    expect(validateMovementCorrection({ quantity: "-3", reason: "quantité négative" }, recorded).ok).toBe(false);
    expect(validateMovementCorrection({ unitPriceHT: "abc", reason: "prix illisible" }, recorded).ok).toBe(false);
    expect(validateMovementCorrection({ expiryDate: "2027-02-30", reason: "jour impossible" }, recorded)).toEqual({ ok: false, error: "Date de péremption invalide." });
    expect(validateMovementCorrection({ unit: "u".repeat(192), reason: "unité longue" }, recorded).ok).toBe(false);
  });

  it("asks to confirm a corrected amount above 100 000 DH, never for a lot or an expiry only", () => {
    expect(validateMovementCorrection({ quantity: "2600", reason: "recompté" }, recorded)).toMatchObject({ ok: false, needsConfirmation: true });
    expect(validateMovementCorrection({ quantity: "2600", reason: "recompté", confirmLargeAmount: "true" }, recorded).ok).toBe(true);
    expect(validateMovementCorrection({ lot: "L-901", reason: "lot relu sur le carton" }, recorded).ok).toBe(true);
  });

  it("journals the confirmed unusual amount (largeAmountConfirmed), and applies the 20× rule to the article's other entry", () => {
    const confirmed = validateMovementCorrection({ quantity: "2600", reason: "recompté", confirmLargeAmount: "true" }, recorded);
    expect(confirmed.ok && confirmed.value.largeAmountConfirmed).toBe(true);
    // Ticked, but nothing unusual (or the amount untouched): nothing to journal.
    const small = validateMovementCorrection({ quantity: "2", reason: "recompté", confirmLargeAmount: "true" }, recorded);
    expect(small.ok && small.value.largeAmountConfirmed).toBe(false);
    const lotOnly = validateMovementCorrection({ lot: "L-902", reason: "lot relu", confirmLargeAmount: "true" }, recorded);
    expect(lotOnly.ok && lotOnly.value.largeAmountConfirmed).toBe(false);
    // 10 × 800 = 8 000 DH: under 100 000, but > 20× a previous entry of 300 DH.
    expect(validateMovementCorrection({ quantity: "10", reason: "recompté" }, recorded, 300)).toMatchObject({ ok: false, needsConfirmation: true });
    expect(validateMovementCorrection({ quantity: "10", reason: "recompté" }, recorded, null).ok).toBe(true);
    const relative = validateMovementCorrection({ quantity: "10", reason: "recompté", confirmLargeAmount: "true" }, recorded, 300);
    expect(relative.ok && relative.value.largeAmountConfirmed).toBe(true);
  });

  const chain: ChainMovement[] = [
    { id: "e1", type: "ENTREE", quantity: 2_500, day: "2022-03-14", levelBefore: 0, levelAfter: 2_500 },
    { id: "s1", type: "SORTIE", quantity: 900, day: "2022-05-02", levelBefore: 2_500, levelAfter: 1_600 },
    { id: "e2", type: "ENTREE", quantity: 100, day: "2022-06-01", levelBefore: 1_600, levelAfter: 1_700 },
  ];

  it("replayLevels moves every later level and the article's quantity by the replay", () => {
    expect(replayLevels(chain, "e1", 2_600, 1_700)).toEqual({
      ok: true,
      changed: [
        { id: "e1", levelBefore: 0, levelAfter: 2_600 },
        { id: "s1", levelBefore: 2_600, levelAfter: 1_700 },
        { id: "e2", levelBefore: 1_700, levelAfter: 1_800 },
      ],
      quantity: 1_800,
    });
    // Only the movements after the corrected one.
    expect(replayLevels(chain, "e2", 50, 1_700)).toEqual({ ok: true, changed: [{ id: "e2", levelBefore: 1_600, levelAfter: 1_650 }], quantity: 1_650 });
  });

  it("replayLevels refuses a level below zero, naming the exit", () => {
    expect(replayLevels(chain, "e1", 2, 1_700)).toEqual({
      ok: false,
      error: "Correction impossible : le stock deviendrait négatif — la sortie du 2022-05-02 (900) dépasserait le stock (2).",
    });
  });

  it("replayLevels stops moving at an inventory adjustment", () => {
    const adjusted: ChainMovement[] = [
      { id: "e1", type: "ENTREE", quantity: 2_500, day: "2022-03-14", levelBefore: 0, levelAfter: 2_500 },
      { id: "a1", type: "AJUSTEMENT", quantity: 2, day: "2026-11-26", levelBefore: 2_500, levelAfter: 2 },
    ];
    expect(replayLevels(adjusted, "e1", 2, 2)).toEqual({
      ok: true,
      changed: [
        { id: "e1", levelBefore: 0, levelAfter: 2 },
        { id: "a1", levelBefore: 2, levelAfter: 2 },
      ],
      quantity: 2,
    });
  });

  it("replayLevels keeps a drift between the chain and the article (moves it by the same difference)", () => {
    expect(replayLevels(chain, "e2", 50, 1_750)).toMatchObject({ ok: true, quantity: 1_700 });
  });

  it("replayLevels refuses an entry recorded before the levels were kept", () => {
    expect(replayLevels([{ id: "old", type: "ENTREE", quantity: 5, day: "2026-09-01", levelBefore: null, levelAfter: null }], "old", 3, 5)).toEqual({
      ok: false,
      error: "Entrée enregistrée avant le suivi des niveaux : corrigez la quantité par un ajustement d'inventaire.",
    });
  });
});
