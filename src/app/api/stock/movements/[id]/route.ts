import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { AUDIT_ACTIONS, logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { toMoney } from "@/lib/money";
import { isLockConflict } from "@/lib/billing";
import { CORRECTION_TRACE_PREFIX, NOTES_MAX, validateMovementCorrection, type EntryAsRecorded } from "@/lib/achat-validation";
import { formatDateOnly, isoDayOf, parseIsoDay } from "@/lib/date-only";
import { labDayOf } from "@/lib/lab-time";
import { entryAmount, isLowStock, replayLevels, type Relevelled } from "@/lib/stock";
import { serializeMovement } from "@/lib/stock-movement-view";

/**
 * Lot 8 (A3) — « Corriger l'entrée »: the audited correction of an entry
 * (the case of 06/12: an entry imported in pieces at a carton's price). The
 * administrator (only: four eyes on the stock's value) corrects its unit price HT, lot, expiry
 * and quantity — and, in the same request, the article's unit (« carton de
 * 1250 ») — with a reason. An exit or an adjustment is never corrected here
 * (a new movement rectifies it).
 *
 * One transaction, the article's row locked (`SELECT … FOR UPDATE`): a
 * movement typed meanwhile waits, then its guarded update sees the new
 * level and retries. A new quantity replays the levels of every later
 * movement of the article (`replayLevels`) and moves the article's quantity;
 * a level that would go below zero refuses the whole correction. The
 * entry's note keeps the trace (« Corrigée le … par … : motif »), the
 * journal `STOCK_MOVEMENT_CORRECTED` the before / after.
 */

const CONFLICT = "Mouvements simultanés sur cet article — réessayez.";

type Outcome =
  | { ok: false; status: number; error: string }
  | {
      ok: true;
      levelFrom: number;
      levelTo: number;
      relevelled: number;
      minQuantity: number;
      unit: string;
      movement: Awaited<ReturnType<typeof prisma.stockMovement.update>> & { createdBy: { name: string } | null };
    };

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The administrator only (LOT8-AVANCEMENT.md §3 A3): a correction rewrites the
  // money value of the stock and every later level — four eyes, not the
  // storekeeper who typed or imported the entry.
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const existing = await prisma.stockMovement.findUnique({
    where: { id },
    include: { item: { select: { id: true, name: true, unit: true, archived: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Mouvement introuvable." }, { status: 404 });
  }
  if (existing.type !== "ENTREE") {
    return NextResponse.json(
      { error: "Seule une entrée se corrige ainsi : une sortie ou un ajustement se rectifie par un nouveau mouvement." },
      { status: 400 }
    );
  }
  if (existing.item.archived) {
    return NextResponse.json({ error: "Article archivé : réactivez-le avant de corriger une de ses entrées." }, { status: 400 });
  }

  const current: EntryAsRecorded = {
    quantity: toMoney(existing.quantity),
    unitPriceHT: existing.unitPriceHT === null ? null : toMoney(existing.unitPriceHT),
    lot: existing.lot,
    expiryDay: existing.expiryDate ? isoDayOf(existing.expiryDate) : null,
    unit: existing.item.unit,
  };
  // The 20× rule of a new entry (A2), against the article's latest OTHER
  // priced entry — the corrected one never bounds itself.
  const previous = await prisma.stockMovement.findFirst({
    where: { itemId: existing.itemId, type: "ENTREE", unitPriceHT: { gt: 0 }, id: { not: id } },
    orderBy: [{ movementDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
    select: { quantity: true, unitPriceHT: true },
  });
  const previousAmount = previous ? entryAmount(toMoney(previous.quantity), toMoney(previous.unitPriceHT)) : null;
  const validated = validateMovementCorrection((body ?? {}) as Record<string, unknown>, current, previousAmount);
  if (!validated.ok) {
    return NextResponse.json(
      { error: validated.error, ...(validated.needsConfirmation ? { needsConfirmation: true } : {}) },
      { status: 400 }
    );
  }
  const correction = validated.value;
  const today = labDayOf(new Date());
  const trace = `${CORRECTION_TRACE_PREFIX}${formatDateOnly(parseIsoDay(today) as Date)} par ${session.name} : ${correction.reason} (${correction.changes.join(", ")})`;

  let outcome: Outcome;
  try {
    outcome = await prisma.$transaction(
      async (tx): Promise<Outcome> => {
        await tx.$queryRaw`SELECT \`id\` FROM \`StockItem\` WHERE \`id\` = ${existing.itemId} FOR UPDATE`;
        const item = await tx.stockItem.findUnique({
          where: { id: existing.itemId },
          select: { quantity: true, minQuantity: true, unit: true },
        });
        const movement = await tx.stockMovement.findUnique({ where: { id } });
        if (!item || !movement) return { ok: false, status: 404, error: "Mouvement introuvable." };
        // Corrected by someone else since it was read: the form is stale.
        const same =
          toMoney(movement.quantity) === current.quantity &&
          (movement.unitPriceHT === null ? null : toMoney(movement.unitPriceHT)) === current.unitPriceHT &&
          movement.lot === current.lot &&
          (movement.expiryDate ? isoDayOf(movement.expiryDate) : null) === current.expiryDay &&
          item.unit === current.unit;
        if (!same) return { ok: false, status: 409, error: "Cette entrée vient d'être modifiée — rechargez l'historique." };

        const levelFrom = toMoney(item.quantity);
        let levelTo = levelFrom;
        let changed: Relevelled[] = [];
        if (correction.quantity !== current.quantity) {
          const chain = await tx.stockMovement.findMany({
            where: { itemId: existing.itemId },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { id: true, type: true, quantity: true, movementDate: true, createdAt: true, levelBefore: true, levelAfter: true },
          });
          const replay = replayLevels(
            chain.map((row) => ({
              id: row.id,
              type: row.type,
              quantity: toMoney(row.quantity),
              day: row.movementDate ? isoDayOf(row.movementDate) : labDayOf(row.createdAt),
              levelBefore: row.levelBefore === null ? null : toMoney(row.levelBefore),
              levelAfter: row.levelAfter === null ? null : toMoney(row.levelAfter),
            })),
            id,
            correction.quantity,
            levelFrom
          );
          if (!replay.ok) return { ok: false, status: 400, error: replay.error };
          changed = replay.changed;
          levelTo = replay.quantity;
        }

        const own = changed.find((row) => row.id === id);
        const note = movement.note ? `${movement.note.slice(0, Math.max(0, NOTES_MAX - trace.length - 3))} — ${trace}` : trace;
        const updated = await tx.stockMovement.update({
          where: { id },
          data: {
            quantity: correction.quantity,
            unitPriceHT: correction.unitPriceHT,
            lot: correction.lot,
            expiryDate: correction.expiryDate,
            note: note.slice(0, NOTES_MAX),
            ...(own ? { levelBefore: own.levelBefore, levelAfter: own.levelAfter } : {}),
          },
          include: { createdBy: { select: { name: true } } },
        });
        for (const row of changed) {
          if (row.id === id) continue;
          await tx.stockMovement.update({ where: { id: row.id }, data: { levelBefore: row.levelBefore, levelAfter: row.levelAfter } });
        }
        if (levelTo !== levelFrom || correction.unit) {
          await tx.stockItem.update({
            where: { id: existing.itemId },
            data: { quantity: levelTo, ...(correction.unit ? { unit: correction.unit } : {}) },
          });
        }
        return {
          ok: true,
          levelFrom,
          levelTo,
          relevelled: changed.filter((row) => row.id !== id).length,
          minQuantity: toMoney(item.minQuantity),
          unit: correction.unit ?? item.unit,
          movement: updated,
        };
      },
      { maxWait: 10_000, timeout: 20_000 }
    );
  } catch (error) {
    if (isLockConflict(error)) return NextResponse.json({ error: CONFLICT }, { status: 409 });
    throw error;
  }
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });

  await logAudit({
    actorId: session.id,
    action: AUDIT_ACTIONS.STOCK_MOVEMENT_CORRECTED,
    entity: "StockItem",
    entityId: existing.itemId,
    metadata: {
      name: existing.item.name,
      movementId: id,
      day: existing.movementDate ? isoDayOf(existing.movementDate) : labDayOf(existing.createdAt),
      reason: correction.reason,
      changes: correction.changes,
      before: current,
      after: {
        quantity: correction.quantity,
        unitPriceHT: correction.unitPriceHT,
        lot: correction.lot,
        expiryDay: correction.expiryDate ? isoDayOf(correction.expiryDate) : null,
        unit: outcome.unit,
      },
      level: { from: outcome.levelFrom, to: outcome.levelTo },
      relevelled: outcome.relevelled,
      // As a new entry's: the unusual-amount warning was shown and overridden.
      ...(correction.largeAmountConfirmed ? { largeAmountConfirmed: true } : {}),
    },
  });

  return NextResponse.json({
    movement: serializeMovement(outcome.movement),
    item: {
      id: existing.itemId,
      quantity: outcome.levelTo,
      unit: outcome.unit,
      low: isLowStock(outcome.levelTo, outcome.minQuantity),
    },
    changes: correction.changes,
    relevelled: outcome.relevelled,
  });
}
