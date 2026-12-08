/**
 * Lot 9 — ISO lock (b) (ROLES-MULTI-CASQUETTES.md §4 b): an account never
 * technically validates a sample whose results it entered itself, whatever
 * its casquettes (ADMIN included).
 *
 * « Entered », from the data — the account is an author of sample S when:
 *   1. it is `Result.enteredById` of a Result of S (written only when the
 *      reading changed, result-author.ts);
 *   2. a `RESULTS_SAVED` entry on S is its own and typed lines
 *      (`metadata.changed` non-empty), or names it in `metadata.replaced`
 *      (the original typist of a line retyped since);
 *   3. a `RESULTS_SUBMITTED` entry on S is its own.
 * Merely holding the sample (`Sample.technicianId`) is not entering it.
 *
 * Pure: the loader is result-authors-server.ts.
 */

export const OWN_RESULTS_MESSAGE =
  "Vous avez saisi des résultats de cet échantillon : sa validation technique revient à un autre validateur.";

/** The audit actions that make an author. */
export const RESULT_AUTHOR_ACTIONS = ["RESULTS_SAVED", "RESULTS_SUBMITTED"] as const;

function parseMetadata(metadata: string | null | undefined): Record<string, unknown> {
  if (!metadata) return {};
  try {
    const parsed: unknown = JSON.parse(metadata);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The authors of each sample from its Result rows and its journal entries. */
export function resultAuthorsOf(
  results: readonly { sampleId: string; enteredById: string | null }[],
  audits: readonly { entityId: string | null; action: string; actorId: string | null; metadata: string | null }[]
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (sampleId: string, userId: unknown) => {
    if (typeof userId !== "string" || userId === "") return;
    let set = out.get(sampleId);
    if (!set) out.set(sampleId, (set = new Set()));
    set.add(userId);
  };
  for (const result of results) add(result.sampleId, result.enteredById);
  for (const audit of audits) {
    if (!audit.entityId) continue;
    if (audit.action === "RESULTS_SUBMITTED") {
      add(audit.entityId, audit.actorId);
      continue;
    }
    if (audit.action !== "RESULTS_SAVED") continue;
    const metadata = parseMetadata(audit.metadata);
    const changed = metadata.changed;
    // Entries written before D-09 carry no `changed`: a save was a typing.
    if (!Array.isArray(changed) || changed.length > 0) add(audit.entityId, audit.actorId);
    const replaced = metadata.replaced;
    if (replaced && typeof replaced === "object") {
      for (const previous of Object.values(replaced as Record<string, unknown>)) add(audit.entityId, previous);
    }
  }
  return out;
}
