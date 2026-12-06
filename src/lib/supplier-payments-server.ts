import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { toMoney } from "./money";
import {
  MAX_SUPPLIER_PAYMENT_ROWS,
  labInstantBounds,
  supplierPaymentRows,
  supplierPaymentTotals,
  type SupplierPaymentFilters,
  type SupplierPaymentRow,
  type SupplierPaymentTotals,
} from "./supplier-payments";

/**
 * « Paiements fournisseurs » (lot 7C) — the one query of the page and of
 * `GET /api/purchase-payments`, so the list, its totals and its Excel file
 * agree. Null when the period holds more than `MAX_SUPPLIER_PAYMENT_ROWS`.
 */

const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);
const nextDay = (day: string) => new Date(dayStart(day).getTime() + 86_400_000);

export async function loadSupplierPayments(
  filters: SupplierPaymentFilters
): Promise<{ rows: SupplierPaymentRow[]; totals: SupplierPaymentTotals; legacyPaidCount: number } | null> {
  const supplier: Prisma.SupplierWhereInput = {
    ...(filters.kind ? { kind: filters.kind } : {}),
    ...(filters.supplierId ? { id: filters.supplierId } : {}),
  };
  const invoice: Prisma.PurchaseInvoiceWhereInput = { status: { not: "ANNULEE" }, supplier };
  const [payments, legacyPaidCount] = await Promise.all([
    prisma.purchasePayment.findMany({
      where: {
        paidOn: { gte: dayStart(filters.from), lt: nextDay(filters.until) },
        ...(filters.method ? { method: filters.method } : {}),
        invoice,
      },
      orderBy: [{ paidOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: MAX_SUPPLIER_PAYMENT_ROWS + 1,
      select: {
        id: true,
        paidOn: true,
        amount: true,
        method: true,
        reference: true,
        currency: true,
        amountForeign: true,
        exchangeRate: true,
        invoice: { select: { id: true, number: true, supplier: { select: { id: true, name: true, kind: true } } } },
      },
    }),
    // Paid without a detailed payment (reprise, or before lot 3D): not a payment, counted in the note.
    prisma.purchaseInvoice.count({
      where: {
        status: "PAYEE",
        payments: { none: {} },
        paidAt: labInstantBounds(filters.from, filters.until),
        ...(filters.method ? { paymentMethod: filters.method } : {}),
        supplier,
      },
    }),
  ]);
  if (payments.length > MAX_SUPPLIER_PAYMENT_ROWS) return null;
  const rows = supplierPaymentRows(
    payments.map((payment) => ({
      ...payment,
      amount: toMoney(payment.amount),
      amountForeign: payment.amountForeign === null ? null : toMoney(payment.amountForeign),
      exchangeRate: payment.exchangeRate === null ? null : Number(payment.exchangeRate.toString()),
    }))
  );
  return { rows, totals: supplierPaymentTotals(rows), legacyPaidCount };
}
