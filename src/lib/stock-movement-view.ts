import { toMoney } from "./money";
import { isoDayOf } from "./date-only";
import { labDayOf } from "./lab-time";

/**
 * A stock movement as the routes answer it — `GET /api/stock/movements`,
 * its POST, and lot 8's « Corriger l'entrée » (`PATCH
 * /api/stock/movements/[id]`): one shape for the history the screen shows.
 */

type StoredMovement = {
  quantity: unknown;
  levelBefore: unknown;
  levelAfter: unknown;
  unitPriceHT: unknown;
  movementDate: Date | null;
  createdAt: Date;
};

/** Decimals as numbers, the day as « AAAA-MM-JJ » (its recording day before lot 3D). */
export function serializeMovement<T extends StoredMovement>(movement: T) {
  const optional = (value: unknown) => (value === null || value === undefined ? null : toMoney(value as string));
  return {
    ...movement,
    quantity: toMoney(movement.quantity as string),
    levelBefore: optional(movement.levelBefore),
    levelAfter: optional(movement.levelAfter),
    unitPriceHT: optional(movement.unitPriceHT),
    day: movement.movementDate ? isoDayOf(movement.movementDate) : labDayOf(movement.createdAt),
  };
}
