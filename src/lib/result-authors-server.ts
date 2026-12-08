import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { RESULT_AUTHOR_ACTIONS, resultAuthorsOf } from "@/lib/result-authors";

/**
 * Lot 9 — ISO lock (b): who entered results on each sample (result-authors.ts
 * for the definition). Two indexed queries whatever the number of samples:
 * Result by `sampleId`, AuditLog by `(entity, entityId)`.
 */
export async function resultAuthorIds(
  sampleIds: readonly string[],
  db: Prisma.TransactionClient = prisma
): Promise<Map<string, Set<string>>> {
  const ids = [...new Set(sampleIds)];
  if (ids.length === 0) return new Map();
  const [results, audits] = await Promise.all([
    db.result.findMany({
      where: { sampleId: { in: ids }, enteredById: { not: null } },
      select: { sampleId: true, enteredById: true },
    }),
    db.auditLog.findMany({
      where: { entity: "Sample", entityId: { in: ids }, action: { in: [...RESULT_AUTHOR_ACTIONS] } },
      select: { entityId: true, action: true, actorId: true, metadata: true },
    }),
  ]);
  return resultAuthorsOf(results, audits);
}

/** The authors of one sample, as the pure rules take them. */
export async function resultAuthorsOfSample(sampleId: string, db?: Prisma.TransactionClient): Promise<string[]> {
  return [...((await resultAuthorIds([sampleId], db)).get(sampleId) ?? [])];
}
