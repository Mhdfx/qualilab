import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { AUDIT_ACTIONS, logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { PHOTO_ID, samplePhotoAccess, samplePhotoEditRefusal } from "@/lib/sample-photos";
import { deleteSamplePhotoFiles, readSamplePhotoFile } from "@/lib/sample-photo-store";

/**
 * One « Photo du prélèvement » (lot 8, B1).
 *
 * GET `?size=thumb|full` (default full): the image, for the roles that see
 * the photos (`samplePhotoAccess` — never the bench, the accounting, the
 * stock, the portal; a préleveur his own visits only, 404 otherwise). Served
 * as a private, never-cached JPEG that the browser must not sniff, in a
 * sandbox with no right to load anything. Opening the full image is
 * journalled (SAMPLE_PHOTO_VIEWED); a thumbnail in a list is not.
 *
 * DELETE: the préleveur on his own visit until the reception, the reception
 * and the administrator always (`samplePhotoEditRefusal`). The row goes
 * first, then the files; journalled SAMPLE_PHOTO_DELETED with the SHA-256.
 */

type Params = { params: Promise<{ photoId: string }> };

const PHOTO_SELECT = {
  id: true,
  lineNumber: true,
  slot: true,
  sha256: true,
  storageKey: true,
  takenById: true,
  serie: { select: { id: true, kind: true, serialNumber: true, createdById: true, receivedAt: true } },
} as const;

async function photoOf(photoId: string) {
  if (!PHOTO_ID.test(photoId)) return null;
  return prisma.sampleLinePhoto.findUnique({ where: { id: photoId }, select: PHOTO_SELECT });
}

const notFound = () => NextResponse.json({ error: "Photo introuvable." }, { status: 404 });

export async function GET(request: Request, { params }: Params) {
  const session = await requireApiRole(
    "PRELEVEUR",
    "RECEPTIONNISTE",
    "VALIDATEUR",
    "DIRECTION",
    "GESTIONNAIRE",
    "PROGRAMMATEUR",
    "ADMIN"
  );
  if (session instanceof NextResponse) return session;

  const { photoId } = await params;
  const size = new URL(request.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
  const photo = await photoOf(photoId);
  const access = photo ? samplePhotoAccess(session, photo.serie) : "NOT_FOUND";
  if (access === "FORBIDDEN") return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  if (!photo || access === "NOT_FOUND") return notFound();

  const bytes = await readSamplePhotoFile(photo.storageKey, size);
  if (!bytes) {
    console.error("[sample-photos] file missing", { photoId: photo.id, size });
    return NextResponse.json({ error: "Le fichier de cette photo est introuvable sur le serveur." }, { status: 404 });
  }

  if (size === "full") {
    await logAudit({
      actorId: session.id,
      action: AUDIT_ACTIONS.SAMPLE_PHOTO_VIEWED,
      entity: "Serie",
      entityId: photo.serie.id,
      metadata: { serialNumber: photo.serie.serialNumber, lineNumber: photo.lineNumber, slot: photo.slot, photoId: photo.id },
    });
  }

  const name = `photo-${photo.serie.serialNumber.replace(/[^0-9A-Za-z-]/g, "-")}-${photo.lineNumber}-${photo.slot}${size === "thumb" ? "-vignette" : ""}.jpg`;
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(bytes.length),
      "Content-Disposition": `inline; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // next.config.ts sends the same for this path (its global rule would replace this one).
      "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  const session = await requireApiRole("PRELEVEUR", "RECEPTIONNISTE", "ADMIN");
  if (session instanceof NextResponse) return session;

  const { photoId } = await params;
  const photo = await photoOf(photoId);
  if (!photo) return notFound();
  const refusal = samplePhotoEditRefusal(session, photo.serie);
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });

  // The row first: once it is gone, no screen links to the files any more.
  const { count } = await prisma.sampleLinePhoto.deleteMany({ where: { id: photo.id } });
  if (count === 0) return notFound();
  await deleteSamplePhotoFiles(photo.storageKey);

  await logAudit({
    actorId: session.id,
    action: AUDIT_ACTIONS.SAMPLE_PHOTO_DELETED,
    entity: "Serie",
    entityId: photo.serie.id,
    metadata: {
      serialNumber: photo.serie.serialNumber,
      lineNumber: photo.lineNumber,
      slot: photo.slot,
      photoId: photo.id,
      sha256: photo.sha256,
      takenById: photo.takenById,
    },
  });

  return NextResponse.json({ id: photo.id, deleted: true });
}
