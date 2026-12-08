import "server-only";
import { prisma } from "./prisma";
import { canSeeSamplePhotos, type LinePhotoSummary } from "./sample-photos";
import type { RoleSet } from "./capacity";

/**
 * The « Photos du prélèvement » of a série as the pages list them (lot 8,
 * B3): the metadata only — the images are served by
 * `GET /api/sample-photos/[photoId]`. Read only for a role that may see
 * them (`canSeeSamplePhotos`): any other role gets an empty list without a
 * query, so a page cannot carry them to the bench by mistake.
 */

const PHOTO_SUMMARY_SELECT = {
  id: true,
  lineNumber: true,
  slot: true,
  width: true,
  height: true,
  createdAt: true,
} as const;

/** Every photo of a série, line by line then slot (one query on the (serieId, lineNumber, slot) index). */
export async function seriePhotosFor(role: RoleSet, serieId: string, lineNumber?: number): Promise<LinePhotoSummary[]> {
  if (!canSeeSamplePhotos(role)) return [];
  const rows = await prisma.sampleLinePhoto.findMany({
    where: { serieId, ...(lineNumber === undefined ? {} : { lineNumber }) },
    select: PHOTO_SUMMARY_SELECT,
    orderBy: [{ lineNumber: "asc" }, { slot: "asc" }],
  });
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
