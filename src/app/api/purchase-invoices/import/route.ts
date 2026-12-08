import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { labDayOf } from "@/lib/lab-time";
import { loadAchatSettings } from "@/lib/achat-settings";
import { MAX_EXCHANGE_RATE } from "@/lib/achat-validation";
import { cellNumber } from "@/lib/stock-import";
import { importRequestTooLarge, readImportFile } from "@/lib/stock-import-file";
import { parsePurchaseJournal } from "@/lib/purchase-import";
import {
  cellsAttachPlanFromDatabase,
  cellsAttachReport,
  purchasePlanFromDatabase,
  purchasePlanReport,
  purchasePlanWrites,
  writeCellsAttach,
  writePurchasePlan,
} from "@/lib/purchase-import-server";
import { buildNonImportedWorkbook, nonImportedFileName, nonImportedSummary } from "@/lib/purchase-import-refused-workbook";

/**
 * Import of the supplier invoices of the laboratory's « Journal Achat »
 * (lot 6B, RETOUR-LABO-25-11.md M16) — ACHATS, ADMIN, the roles of
 * `/api/purchase-invoices` (decision of 25/10: the magasinier keeps the
 * supplier invoices; lot 9, D3 of 07/12: through the « Achats Fournisseurs »
 * casquette, which every former magasinier holds).
 *
 * - `mode=analyse`: the suppliers to create / matched, the invoices to
 *   create (with their due day, payments and retenue), those already there
 *   (supplier + number — skipped, never modified), the rows « à trancher »
 *   and the refusals with their reason, the totals HT / TVA / TTC, how many
 *   will be « à payer » and « en retard ».
 * - `mode=commit`: the same analysis, read again from the database, then
 *   written in one transaction. **Idempotent** on the key supplier +
 *   number: a second import of the same file writes nothing.
 * - `eurRate` (optional): « Taux EUR → DH » for the rows in euros without
 *   their DH amount.
 *
 * Journalled (PURCHASE_INVOICES_IMPORTED) when something is written; 409
 * when a supplier or an invoice was created meanwhile.
 *
 * Lot 7B (RETOUR-LABO-06-12.md §4.3, B2) — « Rattacher les cellules
 * d'origine », for the invoices imported before lot 7B: the same file given
 * again, `mode=cellules` (analysis: rows found by their `importKey` — the
 * import's own key —, already attached, not found, and — relecture du
 * lot 7 — rows whose figures differ from the invoice's, never attached) then
 * `mode=cellules-commit`: writes `importedCells` / `importedLine` only, on
 * imported invoices without them; nothing else changes, no invoice is
 * created; a second pass writes 0. Journalled (PURCHASE_IMPORT_CELLS_ATTACHED)
 * when something is written.
 *
 * Lot 8, C1 (LOT8-AVANCEMENT.md §3) — `mode=analyse&format=xlsx`: the same
 * analysis (same guard, same limits), returned as the Excel file « Lignes non
 * reprises » (one row per row not taken: invoice, category, reason, action
 * expected, plus a summary sheet). Writes nothing but the journal entry
 * PURCHASE_IMPORT_REFUSED_EXPORTED — counts only. `format=xlsx` with any
 * other mode is refused (400).
 */
export async function POST(request: Request) {
  const session = await requireApiRole("ACHATS", "ADMIN");
  if (session instanceof NextResponse) return session;

  if (importRequestTooLarge(request)) return NextResponse.json({ error: "Fichier trop volumineux (8 Mo maximum)." }, { status: 413 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const file = form.get("file");
  const mode = form.get("mode");
  const commit = mode === "commit";
  const cells = mode === "cellules" || mode === "cellules-commit";
  const format = form.get("format");
  const workbook = format === "xlsx";
  if (format !== null && !workbook) return NextResponse.json({ error: "Format inconnu." }, { status: 400 });
  if (workbook && mode !== "analyse") {
    return NextResponse.json({ error: "Le fichier des lignes non reprises se télécharge depuis l'analyse." }, { status: 400 });
  }
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "Choisissez le fichier du journal des achats." }, { status: 400 });
  }
  const typedRate = String(form.get("eurRate") ?? "").trim();
  let eurRate: number | null = null;
  if (typedRate) {
    eurRate = cellNumber(typedRate);
    if (eurRate === null || eurRate <= 0 || eurRate > MAX_EXCHANGE_RATE) {
      return NextResponse.json({ error: "Le taux EUR → DH doit être un nombre positif (par exemple 10,85)." }, { status: 400 });
    }
    eurRate = Math.round(eurRate * 1_000_000) / 1_000_000;
  }

  const read = await readImportFile(file);
  if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });

  const today = labDayOf(new Date());
  const settings = await loadAchatSettings();
  const journal = parsePurchaseJournal(read.rows, { today, eurRate, defaultVatRate: settings.defaultVatRate, dateCells: read.dateCells, zeroCells: read.zeroCells });
  if ("error" in journal) return NextResponse.json({ error: journal.error }, { status: 400 });

  if (cells) {
    const attach = await cellsAttachPlanFromDatabase(journal);
    const attachReport = { file: file.name.slice(0, 191), eurRate, ...cellsAttachReport(journal, attach) };
    if (mode === "cellules") return NextResponse.json({ mode, ...attachReport, written: null });
    const attached = attach.toAttach.length > 0 ? await writeCellsAttach(attach) : 0;
    if (attached > 0) {
      await logAudit({
        actorId: session.id,
        action: "PURCHASE_IMPORT_CELLS_ATTACHED",
        entity: "PurchaseInvoice",
        metadata: {
          file: file.name.slice(0, 191),
          rows: journal.rows,
          attached,
          already: attach.already,
          notFound: attach.notFound.length,
          mismatch: attach.mismatch.length,
          ...(eurRate !== null ? { eurRate } : {}),
        },
      });
    }
    return NextResponse.json({ mode, ...attachReport, written: { attached } });
  }

  const plan = await purchasePlanFromDatabase(journal, { today, settings: settings.withholding });
  if (workbook) {
    try {
      const buffer = await buildNonImportedWorkbook({ file: file.name.slice(0, 191), day: today, eurRate, journal, plan });
      const summary = nonImportedSummary(journal, plan);
      await logAudit({
        actorId: session.id,
        action: "PURCHASE_IMPORT_REFUSED_EXPORTED",
        entity: "PurchaseInvoice",
        metadata: {
          rows: summary.rows,
          templateRows: summary.templateRows,
          taken: summary.taken,
          notTaken: summary.notTaken,
          devise: summary.byCategory.devise,
          doublon: summary.byCategory.doublon,
          anomalie: summary.byCategory.anomalie,
        },
      });
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${nonImportedFileName(today)}"`,
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      console.error("[purchase-invoices/import] non-imported export failed", error);
      return NextResponse.json({ error: "Le fichier n'a pas pu être généré. Réessayez." }, { status: 500 });
    }
  }

  const report = { file: file.name.slice(0, 191), eurRate, ...purchasePlanReport(journal, plan, today) };
  if (!commit) return NextResponse.json({ mode: "analyse", ...report, written: null });
  if (!purchasePlanWrites(plan)) {
    return NextResponse.json({ mode: "commit", ...report, written: { suppliersCreated: 0, invoices: 0, payments: 0 } });
  }

  let written;
  try {
    written = await writePurchasePlan(plan, { actorId: session.id, fileName: file.name, today });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return NextResponse.json(
        { error: "Un fournisseur ou une facture du fichier vient d'être enregistré par ailleurs — relancez l'analyse : ce qui existe déjà sera sauté." },
        { status: 409 }
      );
    }
    throw error;
  }

  await logAudit({
    actorId: session.id,
    action: "PURCHASE_INVOICES_IMPORTED",
    entity: "PurchaseInvoice",
    metadata: {
      file: file.name.slice(0, 191),
      rows: journal.rows,
      invoicesCreated: written.invoices,
      suppliersCreated: written.suppliersCreated,
      payments: written.payments,
      paid: plan.totals.paid,
      toPay: plan.totals.toPay,
      skipped: plan.existing.length,
      conflicts: journal.conflicts.length,
      refused: plan.refused.length,
      warnings: plan.warnings.length,
      ...(eurRate !== null ? { eurRate } : {}),
      totals: { ht: plan.totals.ht, vat: plan.totals.vat, ttc: plan.totals.ttc, withheld: plan.totals.withheld },
    },
  });

  return NextResponse.json({ mode: "commit", ...report, written });
}
