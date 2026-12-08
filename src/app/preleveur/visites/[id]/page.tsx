import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SERIE_FIELD_SELECT, serializeSerie } from "@/lib/serie-select";
import { serieStatus } from "@/lib/series";
import { seriePhotosFor } from "@/lib/sample-photos-server";
import { VisitDetail, type VisitData } from "@/components/preleveur/VisitDetail";

export const metadata = { title: "Visite" };

export default async function VisitePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireRole("PRELEVEUR");
  const { id } = await params;

  // The préleveur's own visits only — and never the laboratory numbering
  // (SERIE_FIELD_SELECT has no controlCode). The photo of the signed
  // protocol is counted, never read here: « Voir » opens …/protocol-photo.
  // The « Photos du prélèvement » (lot 8): their metadata only, the images
  // are served one by one by /api/sample-photos/[photoId].
  // Whether the reception noted the paper protocol received (C6): a photo
  // still missing can then no longer be added (review of lot 9).
  const [serie, photos, paper, linePhotos] = await Promise.all([
    prisma.serie.findUnique({
      where: { id },
      select: SERIE_FIELD_SELECT,
    }),
    prisma.serie.count({ where: { id, signedProtocolData: { not: null } } }),
    prisma.serie.count({ where: { id, signedProtocolReceived: true } }),
    seriePhotosFor(session.role, id),
  ]);
  if (!serie || serie.createdBy.id !== session.id) notFound();

  const data = JSON.parse(
    JSON.stringify({ ...serializeSerie(serie, serieStatus(serie.samples)), hasSignedProtocol: photos > 0, paperProtocolReceived: paper > 0 })
  ) as VisitData;

  return <VisitDetail visit={data} ownerId={session.id} linePhotos={linePhotos} />;
}
