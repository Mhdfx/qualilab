import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { toMoney } from "@/lib/money";
import { applyMovement, entryAmount, isLowStock } from "@/lib/stock";
import { isLockConflict } from "@/lib/billing";
import { largeEntryRefusal, validateMovement } from "@/lib/achat-validation";
import { labDayOf } from "@/lib/lab-time";
import { isoDayOf } from "@/lib/date-only";
import { pageParams, toPage } from "@/lib/pagination";
import { serializeMovement } from "@/lib/stock-movement-view";

/**
 * One stock movement — the ONLY writer of an article's quantity, inside a
 * transaction whose update is guarded by the level it read: two
 * magasiniers moving the same article at the same instant cannot lose an
 * update, the second one simply retries.
 *
 * Lot 3D (RETOUR-LABO-28-10.md M1, M5): the movement carries its day
 * (`movementDate`, today on the lab's clock by default, never in the
 * future), the levels before and after it (written in the same guarded
 * transaction, so they are exactly the levels the update moved between) and,
 * for an entry, its unit price HT — and (lot 6A, M14) its bon de commande.
 *
 * Lot 8 (A2): an entry above 100 000 DH HT, or above 20 times the article's
 * previous priced entry, is refused (400, `needsConfirmation`) until the
 * person ticks « Je confirme ce montant » (`confirmLargeAmount`).
 */
export async function POST(request: Request) {
  const session = await requireApiRole("MAGASINIER", "ADMIN");
  if (session instanceof NextResponse) return session;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const validated = validateMovement((body ?? {}) as Record<string, unknown>, labDayOf(new Date()));
  if (!validated.ok) {
    return NextResponse.json(
      { error: validated.error, ...(validated.needsConfirmation ? { needsConfirmation: true } : {}) },
      { status: 400 }
    );
  }
  const input = validated.value;

  if (input.type === "ENTREE" && input.unitPriceHT !== null && !input.confirmLargeAmount) {
    // The article's previous priced entry (the « dernier prix » rule's): its amount bounds this one.
    const previous = await prisma.stockMovement.findFirst({
      where: { itemId: input.itemId, type: "ENTREE", unitPriceHT: { gt: 0 } },
      orderBy: [{ movementDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
      select: { quantity: true, unitPriceHT: true },
    });
    const previousAmount = previous ? entryAmount(toMoney(previous.quantity), toMoney(previous.unitPriceHT)) : null;
    const refusal = largeEntryRefusal(input.quantity, input.unitPriceHT, previousAmount, false);
    if (refusal) return NextResponse.json({ error: refusal.error, needsConfirmation: true }, { status: 400 });
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const item = await prisma.stockItem.findUnique({ where: { id: input.itemId } });
    if (!item || item.archived) {
      return NextResponse.json({ error: "Article invalide ou archivé." }, { status: 400 });
    }

    const before = toMoney(item.quantity);
    const result = applyMovement(before, input.type, input.quantity);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    let movement;
    try {
      movement = await prisma.$transaction(async (tx) => {
        // Guarded by the quantity we computed from, checked in the UPDATE
        // itself (`updateMany` counts the rows it changed): a concurrent
        // movement leaves 0 rows and we re-read instead of losing it. The
        // article row is written first, so the movement's insert (which
        // reads its parent) never waits on a lock the other side holds.
        const moved = await tx.stockItem.updateMany({
          where: { id: item.id, quantity: item.quantity },
          data: { quantity: result.next },
        });
        if (moved.count === 0) return null;
        return tx.stockMovement.create({
          data: {
            itemId: item.id,
            type: input.type,
            quantity: input.quantity,
            lot: input.lot,
            expiryDate: input.expiryDate,
            note: input.note,
            movementDate: input.movementDate,
            levelBefore: before,
            levelAfter: result.next,
            unitPriceHT: input.unitPriceHT,
            orderReference: input.orderReference,
            createdById: session.id,
          },
        });
      });
    } catch (error) {
      if (isLockConflict(error)) continue;
      throw error;
    }
    if (!movement) continue;

    await logAudit({
      actorId: session.id,
      action: "STOCK_MOVEMENT",
      entity: "StockItem",
      entityId: item.id,
      metadata: {
        name: item.name,
        type: input.type,
        quantity: input.quantity,
        from: before,
        to: result.next,
        lot: movement.lot,
        day: isoDayOf(input.movementDate),
        ...(input.unitPriceHT !== null ? { unitPriceHT: input.unitPriceHT } : {}),
        ...(input.orderReference ? { orderReference: input.orderReference } : {}),
        ...(input.confirmLargeAmount && input.type === "ENTREE" ? { largeAmountConfirmed: true } : {}),
      },
    });

    return NextResponse.json(
      {
        movement: serializeMovement(movement),
        item: {
          id: item.id,
          quantity: result.next,
          low: isLowStock(result.next, toMoney(item.minQuantity)),
        },
      },
      { status: 201 }
    );
  }

  return NextResponse.json(
    { error: "Mouvements simultanés sur cet article — réessayez." },
    { status: 409 }
  );
}

/**
 * The movements of one article — its explanation trail, newest first.
 * Without a limit (lot 3D, M3): `?cursor=` pages through it, 50 at a time
 * (`{ items, nextCursor }` with `?paged=1`; a bare array of the first page
 * otherwise, as before).
 */
export async function GET(request: Request) {
  const session = await requireApiRole("MAGASINIER", "ADMIN");
  if (session instanceof NextResponse) return session;

  const { searchParams } = new URL(request.url);
  const itemId = searchParams.get("itemId");
  if (!itemId) {
    return NextResponse.json({ error: "Article manquant." }, { status: 400 });
  }
  const page = pageParams(request);

  const movements = await prisma.stockMovement.findMany({
    where: { itemId },
    orderBy: [{ movementDate: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
    take: page.take + 1,
    ...(page.cursor ? { cursor: page.cursor, skip: page.skip } : {}),
    include: { createdBy: { select: { name: true } } },
  });

  const { items, nextCursor } = toPage(movements, page.take);
  const serialized = items.map(serializeMovement);
  return NextResponse.json(searchParams.get("paged") === "1" ? { items: serialized, nextCursor } : serialized);
}
