import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 7C (RETOUR-LABO-06-12.md §5) — the server enforces the owner's rule,
 * whatever the browser sent: an invoice of a national « soumis » supplier
 * is refused without the answer Oui / Non, Oui withholds 75 % of the VAT
 * and Non 100 % (the settings), an international supplier never; no payment
 * while the answer is missing (409); a payment in a currency keeps its DH
 * equivalent; « Renseigner l'attestation » recomputes; an international
 * supplier « soumis » is refused. The handlers run for real; the database,
 * the session guard, the journal and the settings are stubbed. Invented
 * values only.
 */

const stubs = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "inv-1" }]),
    purchaseInvoice: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    purchasePayment: { create: vi.fn() },
  };
  const prisma = {
    supplier: { findUnique: vi.fn(), update: vi.fn() },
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
  return {
    ...original,
    loadAchatSettings: async () => ({
      ...original.ACHAT_SETTINGS_DEFAULTS,
      withholding: { scope: "FOURNISSEURS_SOUMIS", base: "TVA", rateWithCertificate: 75, rateWithoutCertificate: 100, certificateValidityMonths: 3 },
    }),
  };
});

import { POST } from "../app/api/purchase-invoices/route";
import { POST as PAY } from "../app/api/purchase-invoices/[id]/payments/route";
import { PATCH as ANSWER } from "../app/api/purchase-invoices/[id]/attestation/route";
import { PATCH as PATCH_SUPPLIER } from "../app/api/suppliers/[id]/route";

const MAGASINIER = { id: "u-mag", username: "magasin", name: "Magasinier", role: "MAGASINIER", mustChangePassword: false };
const NATIONAL_SUBJECT = {
  id: "sup-1",
  name: "Fournisseur Soumis Exemple",
  ice: null,
  paymentTermDays: 30,
  archived: false,
  withholdingSubject: true,
  taxCertificateDate: null,
  taxCertificateValidUntil: null,
  kind: "NATIONAL",
  currency: null,
};
const INTERNATIONAL = { ...NATIONAL_SUBJECT, id: "sup-2", name: "Supplier Abroad Example", withholdingSubject: false, kind: "INTERNATIONAL", currency: "EUR" };

function stored(data: Record<string, unknown>, supplier: Record<string, unknown> = NATIONAL_SUBJECT) {
  return {
    id: "inv-1",
    supplierId: supplier.id,
    number: "FX-7C-1",
    label: null,
    amount: 1200,
    amountHT: 1000,
    vatRate: 20,
    vatAmount: 200,
    issueDate: new Date("2026-12-01T00:00:00Z"),
    dueDate: new Date("2026-12-31T00:00:00Z"),
    status: "A_PAYER",
    paidAt: null,
    createdById: MAGASINIER.id,
    createdAt: new Date("2026-12-01T10:00:00Z"),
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
    taxCertificateState: "ABSENTE",
    correctedAt: null,
    cancelledAt: null,
    cancelReason: null,
    importedFrom: null,
    importKey: null,
    paymentTermDays: 30,
    dueDateManual: false,
    importedCells: null,
    importedLine: null,
    taxCertificateAnswer: null,
    taxCertificateAnsweredAt: null,
    ...data,
    supplier,
    payments: (data.payments as unknown[]) ?? [],
  };
}

const json = (payload: unknown) => ({ method: "POST", body: JSON.stringify(payload) });
const params = { params: Promise.resolve({ id: "inv-1" }) };
const create = (payload: Record<string, unknown>) => POST(new Request("http://localhost/api/purchase-invoices", json(payload)));
const invoiceBody = (over: Record<string, unknown> = {}) => ({ supplierId: "sup-1", number: "FX-7C-1", issueDate: "2026-12-01", amountHT: "1000", vatRate: "20", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  stubs.session.current = MAGASINIER;
  stubs.prisma.supplier.findUnique.mockResolvedValue(NATIONAL_SUBJECT);
  stubs.prisma.purchaseInvoice.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => stored(data));
});

describe("POST /api/purchase-invoices — the answer is required for a national « soumis » supplier", () => {
  it("refuses an invoice without the answer", async () => {
    const response = await create(invoiceBody());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Répondez : l'attestation est-elle fournie avec cette facture ?");
    expect(stubs.prisma.purchaseInvoice.create).not.toHaveBeenCalled();
  });

  it("Oui → 75 % of the VAT; a rate typed by the browser is ignored", async () => {
    const response = await create(invoiceBody({ taxCertificateAnswer: "OUI", withholdingRate: "5" }));
    expect(response.status).toBe(201);
    const data = stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ withholdingRate: 75, withholdingAmount: 150, taxCertificateAnswer: "OUI", taxCertificateProvided: true });
    expect(data.taxCertificateAnsweredAt).toBeInstanceOf(Date);
    const view = await response.json();
    expect(view).toMatchObject({ net: 1050, remaining: 1050, byAnswer: true, answerMissing: false });
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ taxCertificateAnswer: "OUI", withholdingAmount: 150 });
  });

  it("Non → 100 % of the VAT", async () => {
    const response = await create(invoiceBody({ taxCertificateAnswer: "NON" }));
    expect(response.status).toBe(201);
    expect(stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data).toMatchObject({ withholdingRate: 100, withholdingAmount: 200, taxCertificateAnswer: "NON" });
    expect((await response.json()).net).toBe(1000);
  });

  it("refuses an answer that is neither Oui nor Non", async () => {
    const response = await create(invoiceBody({ taxCertificateAnswer: "peut-être" }));
    expect(response.status).toBe(400);
  });

  it("international: no retenue, no answer asked, even with a rate sent", async () => {
    stubs.prisma.supplier.findUnique.mockResolvedValue(INTERNATIONAL);
    const response = await create(invoiceBody({ supplierId: "sup-2", currency: "EUR", amountForeign: "100", withholdingRate: "100", taxCertificateAnswer: "NON" }));
    expect(response.status).toBe(201);
    expect(stubs.prisma.purchaseInvoice.create.mock.calls[0][0].data).toMatchObject({ withholdingRate: null, withholdingAmount: null, taxCertificateAnswer: null });
  });
});

describe("POST …/payments — no payment while the answer is missing; a payment in a currency", () => {
  it("409 with the message while « attestation à renseigner »", async () => {
    stubs.prisma.purchaseInvoice.findUnique.mockResolvedValue(stored({ withholdingRate: 100, withholdingAmount: 200, importedFrom: "journal" }));
    const response = await PAY(new Request("http://localhost/x", json({ method: "VIREMENT" })), params);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/^Attestation à renseigner/);
    expect(stubs.tx.purchasePayment.create).not.toHaveBeenCalled();
  });

  it("pays an invoice in EUR in EUR at the day's rate; the DH equivalent is kept", async () => {
    const invoice = stored({ amount: 10_800, amountHT: 10_800, vatRate: 0, vatAmount: 0, currency: "EUR", amountForeign: 1000, exchangeRate: 10.8 }, INTERNATIONAL);
    stubs.prisma.purchaseInvoice.findUnique.mockResolvedValue(invoice);
    stubs.prisma.purchaseInvoice.findUniqueOrThrow.mockResolvedValue(invoice);
    stubs.tx.purchaseInvoice.findUnique.mockResolvedValue({ status: "A_PAYER", amount: 10_800, withholdingAmount: null, amountForeign: 1000, payments: [] });
    const missingRate = await PAY(new Request("http://localhost/x", json({ method: "VIREMENT", amountForeign: "400" })), params);
    expect(missingRate.status).toBe(400);
    const response = await PAY(new Request("http://localhost/x", json({ method: "VIREMENT", amountForeign: "400", exchangeRate: "11,05" })), params);
    expect(response.status).toBe(201);
    expect(stubs.tx.purchasePayment.create.mock.calls[0][0].data).toMatchObject({ amount: 4420, currency: "EUR", amountForeign: 400, exchangeRate: 11.05 });
    // 600 EUR still to pay: not settled.
    expect(stubs.tx.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    expect(stubs.audit.mock.calls[0][0]).toMatchObject({ action: "PURCHASE_INVOICE_PARTLY_PAID", metadata: { amountForeign: 400, currency: "EUR" } });
  });

  it("settles once the amounts in the currency reach the invoice's", async () => {
    const invoice = stored({ amount: 10_800, currency: "EUR", amountForeign: 1000 }, INTERNATIONAL);
    stubs.prisma.purchaseInvoice.findUnique.mockResolvedValue(invoice);
    stubs.prisma.purchaseInvoice.findUniqueOrThrow.mockResolvedValue(invoice);
    stubs.tx.purchaseInvoice.findUnique.mockResolvedValue({ status: "A_PAYER", amount: 10_800, withholdingAmount: null, amountForeign: 1000, payments: [{ amount: 4420, amountForeign: 400 }] });
    const over = await PAY(new Request("http://localhost/x", json({ method: "VIREMENT", amountForeign: "700", exchangeRate: "11" })), params);
    expect(over.status).toBe(400);
    expect((await over.json()).error).toMatch(/600,00 EUR/);
    const response = await PAY(new Request("http://localhost/x", json({ method: "VIREMENT", exchangeRate: "11" })), params);
    expect(response.status).toBe(201);
    expect(stubs.tx.purchasePayment.create.mock.calls[0][0].data).toMatchObject({ amount: 6600, amountForeign: 600 });
    expect(stubs.tx.purchaseInvoice.updateMany.mock.calls[0][0].data).toMatchObject({ status: "PAYEE" });
  });
});

describe("PATCH …/attestation — « Renseigner l'attestation »", () => {
  it("refuses anything but Oui / Non", async () => {
    const response = await ANSWER(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ answer: "" }) }), params);
    expect(response.status).toBe(400);
  });

  it("recomputes the retenue of an invoice to pay, journalled before / after", async () => {
    const invoice = stored({ withholdingRate: 100, withholdingAmount: 200 });
    stubs.tx.purchaseInvoice.findUnique.mockResolvedValue(invoice);
    stubs.prisma.purchaseInvoice.findUniqueOrThrow.mockResolvedValue({ ...invoice, taxCertificateAnswer: "OUI", withholdingRate: 75, withholdingAmount: 150 });
    const response = await ANSWER(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ answer: "OUI" }) }), params);
    expect(response.status).toBe(200);
    expect(stubs.tx.purchaseInvoice.update.mock.calls[0][0].data).toMatchObject({ taxCertificateAnswer: "OUI", withholdingRate: 75, withholdingAmount: 150 });
    const audit = stubs.audit.mock.calls[0][0];
    expect(audit.action).toBe("PURCHASE_CERTIFICATE_ANSWERED");
    expect(audit.metadata.before).toMatchObject({ answer: null, withholdingAmount: 200, net: 1000 });
    expect(audit.metadata.after).toMatchObject({ answer: "OUI", withholdingAmount: 150, net: 1050 });
    expect((await response.json()).net).toBe(1050);
  });

  it("refuses an international supplier's invoice", async () => {
    stubs.tx.purchaseInvoice.findUnique.mockResolvedValue(stored({}, INTERNATIONAL));
    const response = await ANSWER(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ answer: "NON" }) }), params);
    expect(response.status).toBe(409);
    expect(stubs.tx.purchaseInvoice.update).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/suppliers/[id] — the type", () => {
  const existing = {
    ...NATIONAL_SUBJECT,
    contact: null,
    email: null,
    phone: null,
    address: null,
    notes: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  const patch = (payload: Record<string, unknown>) =>
    PATCH_SUPPLIER(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(payload) }), { params: Promise.resolve({ id: "sup-1" }) });

  it("refuses an international supplier still « soumis »", async () => {
    stubs.prisma.supplier.findUnique.mockResolvedValue(existing);
    const response = await patch({ kind: "INTERNATIONAL" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/international n'est jamais soumis/);
    expect(stubs.prisma.supplier.update).not.toHaveBeenCalled();
  });

  it("« Marquer international »: unchecks « soumis », journalled SUPPLIER_KIND_CHANGED", async () => {
    stubs.prisma.supplier.findUnique.mockResolvedValue(existing);
    stubs.prisma.supplier.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...existing, ...data }));
    const response = await patch({ kind: "INTERNATIONAL", withholdingSubject: false, currency: "EUR" });
    expect(response.status).toBe(200);
    expect(stubs.prisma.supplier.update.mock.calls[0][0].data).toMatchObject({ kind: "INTERNATIONAL", withholdingSubject: false, currency: "EUR" });
    expect(stubs.audit.mock.calls.map((call) => call[0].action)).toEqual(["SUPPLIER_KIND_CHANGED", "SUPPLIER_UPDATED"]);
    expect(stubs.audit.mock.calls[0][0].metadata).toMatchObject({ before: { kind: "NATIONAL", withholdingSubject: true }, after: { kind: "INTERNATIONAL", withholdingSubject: false } });
  });
});
