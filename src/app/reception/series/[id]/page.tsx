import Link from "@/components/ui/AppLink";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getLabSettings } from "@/lib/lab-settings";
import { SERIE_LAB_SELECT, serializeSerie } from "@/lib/serie-select";
import { serieStatus } from "@/lib/series";
import { receivedChecklists } from "@/lib/reception-audit";
import { heldInvoices } from "@/lib/billing-hold";
import {
  SerieReceptionForm,
  type ReceptionSerieData,
} from "@/components/reception/SerieReceptionForm";
import { invoiceReadIds, withVerbFacts } from "@/components/reception/reception-verbs";
import { canEditSamplePhotos } from "@/lib/sample-photos";
import { seriePhotosFor } from "@/lib/sample-photos-server";
import { SeriePhotosCard } from "@/components/photos/SeriePhotosCard";

export const metadata = { title: "Réception de la série" };

/**
 * The lab's série, plus what « Annuler » says stays of each sample (D1): the
 * contamination alert already sent, and whether a report was issued (no
 * « Annuler » then) — in the série's one query; `withVerbFacts` keeps the
 * alert's date on the server for whoever cannot cancel the sample.
 */
const SERIE_RECEPTION_SELECT = {
  ...SERIE_LAB_SELECT,
  samples: {
    ...SERIE_LAB_SELECT.samples,
    select: {
      ...SERIE_LAB_SELECT.samples.select,
      alertsSentAt: true,
      report: { select: { id: true } },
      // I6 (Q75): the client's agreement, added or corrected here after the
      // reception until the technical validation (`consultationEditable`).
      clientConsultedName: true,
      clientConsultationChannel: true,
      clientConsultedAt: true,
      clientConsultationNote: true,
      validatedById: true,
    },
  },
} as const;

export default async function SerieReceptionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("RECEPTIONNISTE", "ADMIN");
  const { id } = await params;

  // No technician list: nobody assigns one (RETOUR-LABO-06-10.md §9.3) —
  // once programmed, a technician takes the sample from « À prendre »
  // (prise en charge libre, PROGRAMME.md §10); the summary of a received
  // série shows who took each one. The signed protocol's photo (C6) is
  // counted, never read: « Voir » opens it.
  // The « Photos du prélèvement » (lot 8, B3): metadata only, the images
  // are served by /api/sample-photos/[photoId].
  const [serie, settings, photos, linePhotos] = await Promise.all([
    prisma.serie.findUnique({ where: { id }, select: SERIE_RECEPTION_SELECT }),
    getLabSettings(),
    prisma.serie.count({ where: { id, signedProtocolData: { not: null } } }),
    seriePhotosFor(session.via, id),
  ]);

  if (!serie) notFound();

  // The checklist as decided at reception (A8): each received sample's
  // SAMPLE_RECEIVED entry — reception of a visit and deposit alike write it
  // on « Sample » / the sample's id. One bounded read on the journal's
  // [entity, entityId] index; newest first, the latest entry wins.
  const receivedIds = serie.samples.filter((s) => s.status !== "PRELEVE").map((s) => s.id);
  const [entries, held] = await Promise.all([
    receivedIds.length === 0
      ? []
      : prisma.auditLog.findMany({
          where: { entity: "Sample", entityId: { in: receivedIds }, action: "SAMPLE_RECEIVED" },
          select: { entityId: true, metadata: true },
          orderBy: { createdAt: "desc" },
          take: receivedIds.length * 3,
        }),
    // The invoice holding each billable sample this person may cancel or
    // correct, as /validation/[id] and /programmation/[id] read it for
    // theirs: one query for the whole série, none before the programme.
    heldInvoices(invoiceReadIds(serie.samples, session.via)),
  ]);
  const decided = receivedChecklists(receivedIds, entries);

  const lines = { ...serie, samples: withVerbFacts(serie.samples, held, session.via, session) };
  const data = JSON.parse(
    JSON.stringify({ ...serializeSerie(lines, serieStatus(serie.samples)), hasSignedProtocol: photos > 0 })
  ) as ReceptionSerieData;

  return (
    <div>
      <Link
        href="/reception"
        className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm font-medium text-slate-600 transition hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        File de réception
      </Link>
      <SerieReceptionForm
        serie={data}
        thresholds={settings}
        roles={session.via}
        decided={decided}
        consultationRequired={settings.consultationRequired}
      />
      {serie.kind === "VISITE" && (
        <SeriePhotosCard
          serieId={serie.id}
          lines={serie.samples
            .filter((s, i, all) => all.findIndex((o) => o.lineNumber === s.lineNumber) === i)
            .map(({ lineNumber, lineKind, produit, surfaceLabel, personName, surfaceState, airMethod, airExposureMin }) => ({
              lineNumber,
              lineKind,
              produit,
              surfaceLabel,
              personName,
              surfaceState,
              airMethod,
              airExposureMin,
            }))}
          photos={linePhotos}
          canEdit={canEditSamplePhotos(session, { createdById: serie.createdBy.id, receivedAt: serie.receivedAt, kind: serie.kind })}
        />
      )}
    </div>
  );
}
