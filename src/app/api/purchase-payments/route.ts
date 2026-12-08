import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { privilegeRefusal } from "@/lib/privilege-gates";
import { logAudit } from "@/lib/audit";
import { formatDecimal } from "@/lib/labels";
import { labDayOf } from "@/lib/lab-time";
import {
  MAX_SUPPLIER_PAYMENT_ROWS,
  buildSupplierPaymentsWorkbook,
  supplierPaymentFilters,
  supplierPaymentsFileName,
} from "@/lib/supplier-payments";
import { loadSupplierPayments } from "@/lib/supplier-payments-server";

/**
 * « Paiements fournisseurs » (lot 7C, RETOUR-LABO-06-12.md §5.3, point 4 of
 * 06/12): the payments recorded on the supplier invoices, filtered by
 * `type` (national | international), `fournisseur`, `mois` (AAAA-MM, the
 * laboratory's month by default) or `du` / `au`, and `mode`. JSON
 * `{ filters, rows, totals, legacyPaidCount }` (totals per type in DH and
 * per currency), or the Excel file of the same list with `format=xlsx`
 * (journalled). Same guard as every route of the supplier invoices.
 */
export async function GET(request: Request) {
  const session = await requireApiRole("ACHATS", "ADMIN");
  if (session instanceof NextResponse) return session;

  const params = new URL(request.url).searchParams;
  // Lot 9 (slice S3): the Excel file needs the privilege « Exporter les
  // journaux et récapitulatifs Excel »; the list on screen does not.
  if (params.get("format") === "xlsx") {
    const notAllowed = privilegeRefusal(session, "EXPORTS");
    if (notAllowed) return NextResponse.json({ error: notAllowed }, { status: 403 });
  }
  const parsed = supplierPaymentFilters(params, labDayOf(new Date()));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { filters } = parsed;

  const list = await loadSupplierPayments(filters);
  if (!list) {
    return NextResponse.json(
      { error: `Trop de paiements sur cette période (${formatDecimal(MAX_SUPPLIER_PAYMENT_ROWS, 0)} maximum) : réduisez-la.` },
      { status: 400 }
    );
  }
  if (params.get("format") !== "xlsx") return NextResponse.json({ filters, ...list });

  try {
    const buffer = await buildSupplierPaymentsWorkbook(list.rows, list.totals, filters, list.legacyPaidCount);
    await logAudit({
      actorId: session.id,
      action: "PURCHASE_PAYMENTS_EXPORTED",
      entity: "PurchasePayment",
      metadata: { ...filters, rows: list.rows.length, total: list.totals.total },
    });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${supplierPaymentsFileName(filters)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[purchase-payments] export failed", error);
    return NextResponse.json({ error: "L'export n'a pas pu être généré. Réessayez." }, { status: 500 });
  }
}
