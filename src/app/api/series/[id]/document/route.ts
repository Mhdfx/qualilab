import { restrictedAs } from "@/lib/capacity";
import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { renderPdf } from "@/lib/pdf";
import { getCompany } from "@/lib/company-server";
import { getDocumentReference } from "@/lib/document-reference";
import { documentLogo } from "@/lib/document-logo";
import { DOC_TYPE_LABELS } from "@/lib/document-types";
import { cartoucheTemplate } from "@/lib/cartouche-html";
import { getLabSettings } from "@/lib/lab-settings";
import { sampleRef } from "@/lib/reception-input";
import { seesAdvance } from "@/lib/price-access";
import {
  BON_MARGIN,
  PROTOCOL_MARGIN,
  buildBonHtml,
  buildProtocolHtml,
  documentFooter,
  documentSamplerName,
  protocolHandsDesignation,
  surfaceText,
  type DocumentLine,
  type SerieDocumentData,
} from "@/lib/document-html";

/**
 * The entry document of a série, kind-aware: the protocole de prélèvement
 * of a visit (printed on site for the interlocutor's signature — the
 * préleveur may print their own), the bon de réception of a deposit (lab
 * side only: it carries the N° de contrôle).
 *
 * The two samples of an échantillon whose two families are ticked
 * (« 1M » / « 1P », RETOUR-LABO-06-10.md §5, V3) print as one row on the
 * protocol and as two rows — one N° de contrôle each — on the bon.
 *
 * Both carry the paper's quality cartouche at the head of every page
 * (cartouche-html.ts) and the eight notes of the bon, figures from the
 * laboratory's thresholds (the protocol since 12/10); the protocol keeps the
 * laboratory's coordinates as its footer (name, phone, fax, e-mail, ICE from
 * /admin/entreprise), the bon has none, as on the paper.
 *
 * Never the bench (TECHNICIEN): both name the client and the site, and the
 * analysis is blind — like the photo of the signed protocol.
 *
 * The bon's « Avance » (the amount paid at the counter and its mode) prints
 * for the réception and the billing roles only (`seesAdvance`, the owner's
 * rule of 25/10): printed by the validateur, it stays empty like « Reste ».
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireApiRole(
    "PRELEVEUR",
    "RECEPTIONNISTE",
    "VALIDATEUR",
    "DIRECTION",
    "GESTIONNAIRE",
    "ADMIN"
  );
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  const serie = await prisma.serie.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      serialNumber: true,
      clientReference: true,
      cadre: true,
      cadreNote: true,
      interlocutor: true,
      samplerKind: true,
      samplerName: true,
      startedAt: true,
      samplingTimeDeclared: true,
      endedAt: true,
      arrivedAt: true,
      coolerTemperature: true,
      advanceAmount: true,
      advanceMode: true,
      analysesMicro: true,
      analysesChimie: true,
      notes: true,
      createdById: true,
      client: { select: { name: true, address: true, phone: true } },
      site: { select: { name: true } },
      // « Prélèvement effectué par »: the préleveur's denomination (D6).
      samplerUser: { select: { name: true, documentName: true } },
      receivedBy: { select: { name: true } },
      samples: {
        select: {
          code: true,
          lineNumber: true,
          lineKind: true,
          status: true,
          cancelReason: true,
          produit: true,
          surfaceLabel: true,
          surfaceAreaCm2: true,
          // « Autre » of the area (16/10): printed in its place.
          surfaceAreaNote: true,
          surfaceState: true,
          airMethod: true,
          // « Boîte exposée 45 min » (16/10).
          airExposureMin: true,
          personName: true,
          personRole: true,
          handsState: true,
          numeroLot: true,
          productionDate: true,
          expiryDate: true,
          quantity: true,
          quantityUnit: true,
          lieu: true,
          productTemperature: true,
          ambientTemperature: true,
          receptionTemperature: true,
          remarks: true,
          unitCount: true,
          controlCode: true,
          conformity: true,
          conformityReason: true,
          receptionNote: true,
          // A9: the wait for the client (its agreement is not printed, Q75).
          analysisBlocked: true,
          awaitingClientSince: true,
          nature: { select: { family: true } },
          parameters: { select: { parameter: { select: { name: true } } } },
        },
        // Line order, the microbiology sample (« 1M ») before the other.
        orderBy: [{ lineNumber: "asc" }, { code: "asc" }],
      },
    },
  });

  if (!serie) {
    return NextResponse.json({ error: "Série introuvable." }, { status: 404 });
  }
  // The blind rule: a préleveur prints their own protocol, never a bon.
  if (restrictedAs(session.via, "PRELEVEUR") && (serie.createdById !== session.id || serie.kind !== "VISITE")) {
    return NextResponse.json({ error: "Série introuvable." }, { status: 404 });
  }

  const isDeposit = serie.kind === "DEPOT";
  const lines: DocumentLine[] = serie.samples.map((s) => ({
    cancelled: s.status === "ANNULE",
    destroyed: s.status === "ANNULE" && s.cancelReason === "DETRUIT_A_RECEPTION",
    // I9: rejected — given back to the client, not destroyed.
    rejected: s.status === "ANNULE" && s.cancelReason === "REJETE_A_RECEPTION",
    notReceived: s.status === "ANNULE" && s.cancelReason === "NON_RECU",
    lineNumber: s.lineNumber,
    ref: sampleRef(s.lineNumber, s.code),
    lineKind: s.lineKind,
    // The hands' own phrases (16/10): an old « non lavées » reprints
    // « mains en cours de travail » — never the surface's words.
    designation:
      s.lineKind === "MAINS"
        ? protocolHandsDesignation(s)
        : s.lineKind === "SURFACE"
          ? s.surfaceLabel ?? ""
          : s.produit ?? "",
    surface: surfaceText(s),
    surfaceState: s.surfaceState,
    numeroLot: s.numeroLot,
    productionDate: s.productionDate,
    expiryDate: s.expiryDate,
    quantity: s.quantity === null ? null : Number(s.quantity),
    quantityUnit: s.quantityUnit,
    lieu: s.lieu,
    productTemperature: s.productTemperature,
    ambientTemperature: s.ambientTemperature,
    receptionTemperature: s.receptionTemperature,
    remarks: s.remarks,
    unitCount: s.unitCount,
    family: s.nature.family,
    parameters: s.parameters.map((p) => p.parameter.name),
    // The protocol never carries the laboratory numbering.
    controlCode: isDeposit ? s.controlCode : null,
    conformity: isDeposit ? s.conformity : null,
    conformityReason: isDeposit ? s.conformityReason : null,
    // The bon prints the reception's observation under the line (A7).
    receptionNote: isDeposit ? s.receptionNote : null,
    // A9: « en attente de l'avis du client » (l'accord n'est plus imprimé, Q75).
    awaitingClient: isDeposit && s.status === "RECU" && s.analysisBlocked && s.awaitingClientSince !== null,
  }));

  const [company, reference, settings] = await Promise.all([
    getCompany(),
    getDocumentReference(isDeposit ? "BON_RECEPTION" : "PROTOCOLE"),
    // The notes (1) … (8) of both documents carry the laboratory's figures.
    getLabSettings(),
  ]);
  const header = cartoucheTemplate({
    title: DOC_TYPE_LABELS[reference.docType],
    reference,
    logoDataUri: await documentLogo(company),
  });

  const data: SerieDocumentData = {
    serialNumber: serie.serialNumber,
    clientReference: serie.clientReference,
    clientName: serie.client.name,
    clientAddress: serie.client.address,
    clientPhone: serie.client.phone,
    siteName: serie.site?.name ?? null,
    cadre: serie.cadre,
    cadreNote: serie.cadreNote,
    interlocutor: serie.interlocutor,
    samplerKind: serie.samplerKind,
    // « Technicien de QUALILAB 'I.NOM' » on a Qualilab sampling (D6, Q22):
    // the denomination carries the function, no « — Fonction : » after it.
    samplerName: documentSamplerName(serie),
    analysesMicro: serie.analysesMicro,
    analysesChimie: serie.analysesChimie,
    receivedByName: serie.receivedBy?.name ?? null,
    startedAt: serie.startedAt,
    samplingTimeDeclared: serie.samplingTimeDeclared,
    endedAt: serie.endedAt,
    arrivedAt: serie.arrivedAt,
    coolerTemperature: serie.coolerTemperature,
    advanceAmount: seesAdvance(session.via) && serie.advanceAmount !== null ? Number(serie.advanceAmount) : null,
    advanceMode: seesAdvance(session.via) ? serie.advanceMode : null,
    notes: serie.notes,
    lines,
  };

  const html = isDeposit ? buildBonHtml(data, settings) : buildProtocolHtml(data, settings);
  const stem = isDeposit ? "bon-reception" : "protocole";

  try {
    const pdf = await renderPdf(
      html,
      isDeposit
        ? { header, margin: BON_MARGIN }
        : { header, footer: documentFooter(company), margin: PROTOCOL_MARGIN }
    );
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${stem}-${serie.serialNumber.replace("/", "-")}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("[document] PDF generation failed", { serieId: id, error });
    return NextResponse.json({ error: "Impossible de générer le document." }, { status: 500 });
  }
}
