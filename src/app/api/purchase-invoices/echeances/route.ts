import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { privilegeRefusal } from "@/lib/privilege-gates";
import { logAudit } from "@/lib/audit";
import { formatDecimal } from "@/lib/labels";
import { labDayOf } from "@/lib/lab-time";
import { loadAchatSettings } from "@/lib/achat-settings";
import { dueWindowFileName, dueWindowOptions } from "@/lib/purchase-due";
import { buildDueWorkbook } from "@/lib/purchase-due-workbook";
import { MAX_DUE_WINDOW_ROWS, loadDueWindow } from "@/lib/purchase-invoices-server";

/**
 * « Échéances du mois » (lot 7A, RETOUR-LABO-06-12.md §3.2, point 3 of
 * 06/12): the supplier invoices whose due date falls in `mois` (AAAA-MM,
 * the laboratory's month by default) and that are not fully paid; `payees=1`
 * adds the paid ones of the month, `retards=1` those still to pay due before
 * it. JSON `{ month, options, rows, totals }`, or the Excel file of the same
 * list with `format=xlsx` (journalled). Same guard as every route of the
 * supplier invoices.
 */
export async function GET(request: Request) {
  const session = await requireApiRole("ACHATS", "ADMIN");
  if (session instanceof NextResponse) return session;

  const now = new Date();
  const params = new URL(request.url).searchParams;
  // Lot 9 (slice S3): the Excel file needs the privilege « Exporter les
  // journaux et récapitulatifs Excel »; the list on screen does not.
  if (params.get("format") === "xlsx") {
    const notAllowed = privilegeRefusal(session, "EXPORTS");
    if (notAllowed) return NextResponse.json({ error: notAllowed }, { status: 403 });
  }
  const parsed = dueWindowOptions(params, labDayOf(now));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { options } = parsed;

  const settings = await loadAchatSettings();
  const dueList = await loadDueWindow(options, settings.withholding, now);
  if (!dueList) {
    return NextResponse.json(
      { error: `Trop de factures pour ce mois (${formatDecimal(MAX_DUE_WINDOW_ROWS, 0)} maximum) : retirez une option.` },
      { status: 400 }
    );
  }

  if (params.get("format") !== "xlsx") {
    return NextResponse.json({ options, rows: dueList.rows, totals: dueList.totals });
  }

  try {
    const buffer = await buildDueWorkbook(dueList.rows, dueList.totals, options);
    await logAudit({
      actorId: session.id,
      action: "PURCHASE_DUE_LIST_EXPORTED",
      entity: "PurchaseInvoice",
      metadata: {
        mois: options.month,
        payees: options.includePaid,
        retards: options.includeOverdue,
        rows: dueList.rows.length,
        remaining: dueList.totals.remaining,
      },
    });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${dueWindowFileName(options.month)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[purchase-invoices/echeances] export failed", error);
    return NextResponse.json({ error: "L'export n'a pas pu être généré. Réessayez." }, { status: 500 });
  }
}
