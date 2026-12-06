import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 7A (RETOUR-LABO-06-12.md §3.1) — the routes of the supplier invoices
 * compute the due date THEMSELVES (date + the supplier's term), whatever
 * the browser sent; « Modifier l'échéance » (`dueDateManual`) is the only
 * way a typed day is kept, and it is journalled; a due date before the
 * invoice's day is still refused. The handlers run for real; the database,
 * the session guard, the journal and the settings are stubbed. Invented
 * values only.
 */

const stubs = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "inv-1" }]),
    purchaseInvoice: { findUnique: vi.fn(), update: vi.fn() },
  };
  const prisma = {
    supplier: { findUnique: vi.fn() },
    purchaseInvoice: { create: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return { tx, prisma, audit: vi.fn(), session: { current: null as unknown } };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.audit }));
vi.mock("@/lib/auth", () => ({ requireApiRole: async () => stubs.session.current }));
vi.mock("@/lib/achat-settings", async (importOriginal) => {
  const original = await importOriginal<typeof import("./achat-settings")>();
  return { ...original, loadAchatSettings: async () => original.ACHAT_SETTINGS_DEFAULTS };
});

import { POST } from "../app/api/purchase-invoices/route";
import { PUT } from "../app/api/purchase-invoices/[id]/route";

const MAGASINIER = { id: "u-mag", username: "magasin", name: "Magasinier", role: "MAGASINIER", mustChangePassword: false };
const SUPPLIER = {
  id: "sup-1",
  name: "Fournisseur Exemple",
  ice: null,
  paymentTermDays: 60,
  archived: false,
  withholdingSubject: false,
  taxCertificateDate: null,
  taxCertificateValidUntil: null,
};

/** A stored invoice as `PURCHASE_INVOICE_INCLUDE` reads it. */
function stored(data: Record<string, unknown>) {
  return {
    id: "inv-1",
    supplierId: SUPPLIER.id,
    number: "FX-001",
    label: null,
    amount: 1200,
    amountHT: 1000,
    vatRate: 20,
    vatAmount: 200,
    issueDate: new Date("2026-03-05T00:00:00Z"),
    dueDate: new Date("2026-05-04T00:00:00Z"),
    status: "A_PAYER",
    paidAt: null,
    createdById: MAGASINIER.id,
    createdAt: new Date("2026-03-05T10:00:00Z"),
    currency: null,
    amountForeign: null,
    exchangeRate: null,
    paymentMethod: null,
    paymentReference: null,
    taxCertificateProvided: false,
    taxCertificateDate: null,
    withholdingRate: null,
    withholdingAmount: null,
    withholdingBase: null,
    taxCertificateState: "AUCUNE",
    correctedAt: null,
    cancelledAt: null,
    cancelReason: null,
    importedFrom: null,
    importKey: null,
    paymentTermDays: null,
    dueDateManual: null,
    ...data,
    supplier: SUPPLIER,
    payments: [],
  };
}

const body = (over: Record<string, unknown> = {}) => ({
  supplierId: SUPPLIER.id,
  number: "FX-001",
  issueDate: "2026-03-05",
  amountHT: "1000",
  vatRate: "20",
  ...over,
});
const post = (payload: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/purchase-invoices", { method: "POST", body: JSON.stringify(payload) }));
const put = (payload: Record<string, unknown>) =>
  PUT(new Request("http://localhost/api/purchase-invoices/inv-1", { method: "PUT", body: JSON.stringify(payload) }), {
    params: Promise.resolve({ id: "inv-1" }),
  });
const day = (value: unknown) => (value as Date).toISOString().slice(0, 10);

beforeEach(() => {
  vi.clearAllMocks();
  stubs.session.current = MAGASINIER;
  stubs.prisma.supplier.findUnique.mockResolvedValue(SUPPLIER);
  stubs.prisma.purchaseInvoice.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
});

describe("POST /api/purchase-invoices — the due date computed by the route", () => {
  it("computes date + the supplier's term, ignoring a day the browser sent without the exception", async () => {
    const response = await post(body({ dueDate: "2026-12-31", dueDateManual: false }));
    expect(response.status).toBe(201);
    const data = stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data;
    expect(day(data.dueDate)).toBe("2026-05-04");
    expect(data.dueDateManual).toBe(false);
    expect(data.paymentTermDays).toBe(60);
    const audit = stubs.audit.mock.calls[0][0];
    expect(audit.action).toBe("PURCHASE_INVOICE_CREATED");
    expect(audit.metadata).toMatchObject({ dueDateManual: false, paymentTermDays: 60 });
  });

  it("an empty due date, no flag (an API caller of before): computed too", async () => {
    const response = await post(body());
    expect(response.status).toBe(201);
    expect(day(stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data.dueDate)).toBe("2026-05-04");
  });

  it("keeps an explicit exception, journalled as such", async () => {
    const response = await post(body({ dueDate: "2026-04-15", dueDateManual: true }));
    expect(response.status).toBe(201);
    const data = stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data;
    expect(day(data.dueDate)).toBe("2026-04-15");
    expect(data.dueDateManual).toBe(true);
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ dueDateManual: true });
    const view = await response.json();
    expect(view.dueDateManual).toBe(true);
    expect(view.dueGap).toEqual({ computedDay: "2026-05-04", days: -19 });
  });

  it("refuses an exception without a day, and a due date before the invoice's day", async () => {
    const empty = await post(body({ dueDate: "", dueDateManual: true }));
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toMatch(/Saisissez l'échéance/);
    const before = await post(body({ dueDate: "2026-03-01", dueDateManual: true }));
    expect(before.status).toBe(400);
    expect((await before.json()).error).toMatch(/ne peut pas précéder/);
    expect(stubs.prisma.purchaseInvoice.create).not.toHaveBeenCalled();
  });

  it("comptant (term 0): due the invoice's day", async () => {
    stubs.prisma.supplier.findUnique.mockResolvedValue({ ...SUPPLIER, paymentTermDays: 0 });
    await post(body());
    const data = stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data;
    expect(day(data.dueDate)).toBe("2026-03-05");
    expect(data.paymentTermDays).toBe(0);
  });
});

describe("PUT /api/purchase-invoices/[id] — the correction", () => {
  beforeEach(() => {
    // An imported invoice: its due date (from the file) differs from date + term.
    const imported = stored({ dueDate: new Date("2026-05-10T00:00:00Z"), importedFrom: "journal", importKey: "k-1" });
    stubs.prisma.purchaseInvoice.findUnique.mockResolvedValue(imported);
    stubs.prisma.purchaseInvoice.findUniqueOrThrow.mockResolvedValue(imported);
    stubs.tx.purchaseInvoice.findUnique.mockResolvedValue({ status: "A_PAYER", _count: { payments: 0 } });
  });

  it("keeps the due date of an imported invoice the form sends back as an exception", async () => {
    const response = await put(body({ reason: "libellé", dueDate: "2026-05-10", dueDateManual: true }));
    expect(response.status).toBe(200);
    const data = stubs.tx.purchaseInvoice.update.mock.calls[0][0].data;
    expect(day(data.dueDate)).toBe("2026-05-10");
    expect(data.dueDateManual).toBe(true);
    const audit = stubs.audit.mock.calls[0][0];
    expect(audit.metadata.before).toMatchObject({ dueDay: "2026-05-10", dueDateManual: null });
    expect(audit.metadata.after).toMatchObject({ dueDay: "2026-05-10", dueDateManual: true });
  });

  it("« Appliquer l'échéance calculée »: the route computes it, journalled before / after", async () => {
    const response = await put(body({ reason: "échéance alignée", dueDate: "", dueDateManual: false }));
    expect(response.status).toBe(200);
    const data = stubs.tx.purchaseInvoice.update.mock.calls[0][0].data;
    expect(day(data.dueDate)).toBe("2026-05-04");
    expect(data.dueDateManual).toBe(false);
    expect(data.paymentTermDays).toBe(60);
    expect(stubs.audit.mock.calls[0][0].metadata.after).toMatchObject({ dueDay: "2026-05-04", dueDateManual: false });
  });

  it("refuses an exception before the invoice's day", async () => {
    const response = await put(body({ reason: "x", dueDate: "2026-03-04", dueDateManual: true }));
    expect(response.status).toBe(400);
    expect(stubs.tx.purchaseInvoice.update).not.toHaveBeenCalled();
  });
});
