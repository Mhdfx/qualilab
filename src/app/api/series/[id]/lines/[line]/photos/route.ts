import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { AUDIT_ACTIONS, logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import {
  SAMPLE_PHOTO_FULL_MESSAGE,
  SAMPLE_PHOTO_MAX_BYTES,
  SAMPLE_PHOTO_MAX_PER_LINE,
  SAMPLE_PHOTO_REQUEST_MAX_BYTES,
  SAMPLE_PHOTO_THUMB_DIMENSIONS,
  SAMPLE_PHOTO_THUMB_MAX_BYTES,
  nextFreeSlot,
  parseLineNumber,
  photoStorageKey,
  samplePhotoAccess,
  samplePhotoEditRefusal,
  sniffJpeg,
  stripJpegMetadata,
} from "@/lib/sample-photos";
import { deleteSamplePhotoFiles, newPhotoId, sha256Hex, writeSamplePhotoFiles } from "@/lib/sample-photo-store";

/**
 * « Photos du prélèvement » of one line of a visit (lot 8, B1): the list
 * (GET) and one more photo (POST). The line is « Échantillon N » of the
 * protocol — `lineNumber`, shared by the M / P twins.
 *
 * GET: the roles that see the photos (`samplePhotoAccess`) — never the bench,
 * the accounting, the stock, the portal; the responsable des paramètres once
 * the laboratory says so (`PROGRAMMATEUR_SEES_SAMPLE_PHOTOS`). A préleveur:
 * his own visits only, 404 otherwise.
 *
 * POST (multipart, `file` + `thumb`, both JPEG — the phone re-encodes every
 * photo): the préleveur on his own visit until the reception, the reception
 * and the administrator always (`samplePhotoEditRefusal`). The request is
 * refused before it is read when it announces more than 2 MB, and each part
 * is measured again once parsed (a chunked body announces nothing). The
 * bytes are checked (magic bytes, structure, pixel size), stripped of their
 * metadata (EXIF / GPS), hashed, written to disk, then recorded in the first
 * free slot of six — the unique slot holds the limit when two uploads race.
 * Journalled SAMPLE_PHOTO_ADDED with the SHA-256.
 *
 * Idempotent per line (lot 8 review): the same photo sent again — a resend
 * after a lost answer on a weak network, « Réessayer » on a photo the
 * background queue had already sent — answers the photo already stored
 * (200), with no new file, slot or journal line. The stripped bytes of the
 * same compressed photo always hash the same. Checked before « line full »,
 * so that a resend to a full line also resolves.
 */

type Params = { params: Promise<{ id: string; line: string }> };

/** The série and whether its line exists — the two facts both handlers decide on. */
async function serieAndLine(id: string, line: string) {
  const lineNumber = parseLineNumber(line);
  if (lineNumber === null) return null;
  const [serie, samples] = await Promise.all([
    prisma.serie.findUnique({
      where: { id },
      select: { id: true, kind: true, serialNumber: true, createdById: true, receivedAt: true },
    }),
    prisma.sample.count({ where: { serieId: id, lineNumber } }),
  ]);
  if (!serie) return null;
  return { serie, lineNumber, lineExists: samples > 0 };
}

const notFound = (error = "Série introuvable.") => NextResponse.json({ error }, { status: 404 });

export async function GET(_request: Request, { params }: Params) {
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

  const { id, line } = await params;
  const found = await serieAndLine(id, line);
  const access = found ? samplePhotoAccess(session, found.serie) : "NOT_FOUND";
  if (access === "FORBIDDEN") return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  if (!found || access === "NOT_FOUND") return notFound();
  if (!found.lineExists) return notFound("Échantillon introuvable.");

  const photos = await prisma.sampleLinePhoto.findMany({
    where: { serieId: found.serie.id, lineNumber: found.lineNumber },
    select: { id: true, slot: true, width: true, height: true, createdAt: true },
    orderBy: { slot: "asc" },
  });
  const refusal = samplePhotoEditRefusal(session, found.serie);
  return NextResponse.json({
    lineNumber: found.lineNumber,
    max: SAMPLE_PHOTO_MAX_PER_LINE,
    editable: refusal === null,
    photos: photos.map((photo) => ({ ...photo, lineNumber: found.lineNumber })),
  });
}

/** A multipart part as bytes, or the refusal. */
async function partBytes(
  part: FormDataEntryValue | null,
  max: number,
  label: string
): Promise<{ bytes: Uint8Array } | { status: 400 | 413; error: string }> {
  if (!(part instanceof Blob) || part.size === 0) return { status: 400, error: `${label} manquante.` };
  if (part.size > max) return { status: 413, error: `${label} trop volumineuse (${Math.round(max / 1000)} ko maximum).` };
  return { bytes: new Uint8Array(await part.arrayBuffer()) };
}

/** Prisma's unique-constraint error: another upload took the slot first. */
function slotTaken(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

export async function POST(request: Request, { params }: Params) {
  const session = await requireApiRole("PRELEVEUR", "RECEPTIONNISTE", "ADMIN");
  if (session instanceof NextResponse) return session;

  const announced = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(announced) && announced > SAMPLE_PHOTO_REQUEST_MAX_BYTES) {
    return NextResponse.json({ error: "Photo trop volumineuse (2 Mo maximum)." }, { status: 413 });
  }

  const { id, line } = await params;
  const found = await serieAndLine(id, line);
  if (!found) return notFound();
  const refusal = samplePhotoEditRefusal(session, found.serie);
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  if (!found.lineExists) return notFound("Échantillon introuvable.");

  const where = { serieId: found.serie.id, lineNumber: found.lineNumber };
  const usedSlots = async () =>
    (await prisma.sampleLinePhoto.findMany({ where, select: { slot: true } })).map((row) => row.slot);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Requête invalide : envoyez la photo et sa vignette." }, { status: 400 });
  }
  const full = await partBytes(form.get("file"), SAMPLE_PHOTO_MAX_BYTES, "Photo");
  if ("error" in full) return NextResponse.json({ error: full.error }, { status: full.status });
  const thumb = await partBytes(form.get("thumb"), SAMPLE_PHOTO_THUMB_MAX_BYTES, "Vignette");
  if ("error" in thumb) return NextResponse.json({ error: thumb.error }, { status: thumb.status });
  if (full.bytes.length + thumb.bytes.length > SAMPLE_PHOTO_REQUEST_MAX_BYTES) {
    return NextResponse.json({ error: "Photo trop volumineuse (2 Mo maximum)." }, { status: 413 });
  }

  const fullInfo = sniffJpeg(full.bytes);
  if (!fullInfo.ok) return NextResponse.json({ error: fullInfo.error }, { status: 400 });
  const thumbInfo = sniffJpeg(thumb.bytes, SAMPLE_PHOTO_THUMB_DIMENSIONS);
  if (!thumbInfo.ok) return NextResponse.json({ error: `Vignette : ${thumbInfo.error}` }, { status: 400 });

  const fullBytes = stripJpegMetadata(full.bytes);
  const thumbBytes = stripJpegMetadata(thumb.bytes);
  const sha256 = sha256Hex(fullBytes);

  // The same photo already on this line: answered as stored, nothing written.
  const same = await prisma.sampleLinePhoto.findFirst({
    where: { ...where, sha256 },
    select: { id: true, slot: true, width: true, height: true, createdAt: true },
    orderBy: { slot: "asc" },
  });
  if (same) return NextResponse.json({ ...same, lineNumber: found.lineNumber }, { status: 200 });
  // A full line is refused before anything is written.
  if (nextFreeSlot(await usedSlots()) === null) {
    return NextResponse.json({ error: SAMPLE_PHOTO_FULL_MESSAGE }, { status: 409 });
  }

  // The files first, then the row: a row never points at a file that is not
  // there. A row that cannot be written takes its files away again.
  const photoId = newPhotoId();
  const createdAt = new Date();
  const storageKey = photoStorageKey(photoId, createdAt);
  try {
    await writeSamplePhotoFiles(storageKey, fullBytes, thumbBytes);
  } catch (error) {
    console.error("[sample-photos] write failed", { serieId: found.serie.id, error });
    return NextResponse.json({ error: "La photo n'a pas pu être enregistrée. Réessayez." }, { status: 500 });
  }

  let created: { id: string; slot: number; width: number; height: number; createdAt: Date } | null = null;
  try {
    // A concurrent upload may take the slot between the read and the write:
    // try the next free one, until the line really holds six (each lost race
    // means one more slot taken, so six attempts always settle it).
    for (let attempt = 0; attempt < SAMPLE_PHOTO_MAX_PER_LINE && created === null; attempt += 1) {
      const slot = nextFreeSlot(await usedSlots());
      if (slot === null) break;
      try {
        created = await prisma.sampleLinePhoto.create({
          data: {
            id: photoId,
            ...where,
            slot,
            contentType: "image/jpeg",
            bytes: fullBytes.length,
            thumbBytes: thumbBytes.length,
            width: fullInfo.width,
            height: fullInfo.height,
            sha256,
            storageKey,
            takenById: session.id,
            createdAt,
          },
          select: { id: true, slot: true, width: true, height: true, createdAt: true },
        });
      } catch (error) {
        if (!slotTaken(error)) throw error;
      }
    }
  } catch (error) {
    await deleteSamplePhotoFiles(storageKey);
    console.error("[sample-photos] row not written", { serieId: found.serie.id, error });
    return NextResponse.json({ error: "La photo n'a pas pu être enregistrée. Réessayez." }, { status: 500 });
  }
  if (!created) {
    await deleteSamplePhotoFiles(storageKey);
    return NextResponse.json({ error: SAMPLE_PHOTO_FULL_MESSAGE }, { status: 409 });
  }

  await logAudit({
    actorId: session.id,
    action: AUDIT_ACTIONS.SAMPLE_PHOTO_ADDED,
    entity: "Serie",
    entityId: found.serie.id,
    metadata: {
      serialNumber: found.serie.serialNumber,
      lineNumber: found.lineNumber,
      slot: created.slot,
      photoId: created.id,
      bytes: fullBytes.length,
      sha256,
    },
  });

  return NextResponse.json({ ...created, lineNumber: found.lineNumber }, { status: 201 });
}
