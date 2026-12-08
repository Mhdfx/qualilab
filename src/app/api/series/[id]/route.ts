import { restrictedAs } from "@/lib/capacity";
import { NextResponse } from "next/server";
import type { Cadre } from "@/generated/prisma/enums";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { CADRE_CHOICES, formatCadre, futureMessage } from "@/lib/labels";
import { prisma } from "@/lib/prisma";
import { serieSelectFor, serializeSerie } from "@/lib/serie-select";
import { arrivalChangeRefusal, arrivalRefusal, endRefusal } from "@/lib/serie-input";
import { serieStatus } from "@/lib/series";
import { IMAGE_DATA_URI, MAX_IMAGE_CHARS, canSeeProtocolPhoto } from "@/lib/protocol-photo-access";
import { formatOnssaControl, patchOnssaControl } from "@/lib/onssa-control";

// Never TECHNICIEN: a série names the client, the site and the interlocutor,
// and the bench works blind (as for the protocol photo).
const CIRCUIT_ROLES = [
  "PRELEVEUR",
  "RECEPTIONNISTE",
  "VALIDATEUR",
  "DIRECTION",
  "GESTIONNAIRE",
  "COMPTABLE",
  "ADMIN",
] as const;

/**
 * Whether the série carries a photo of its signed protocol (C6) — counted,
 * never read: the LongText is served alone by …/protocol-photo.
 */
async function hasSignedProtocol(id: string) {
  return (await prisma.serie.count({ where: { id, signedProtocolData: { not: null } } })) > 0;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireApiRole(...CIRCUIT_ROLES);
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  // The photo's existence only for the roles that may open it (never the bench).
  const showPhoto = canSeeProtocolPhoto(session.via);
  const [serie, photo] = await Promise.all([
    prisma.serie.findUnique({
      where: { id },
      select: serieSelectFor(session.via),
    }),
    showPhoto ? hasSignedProtocol(id) : Promise.resolve(false),
  ]);
  if (!serie) return NextResponse.json({ error: "Série introuvable." }, { status: 404 });
  if (restrictedAs(session.via, "PRELEVEUR") && serie.createdBy.id !== session.id) {
    return NextResponse.json({ error: "Série introuvable." }, { status: 404 });
  }
  return NextResponse.json({
    ...serializeSerie(serie, serieStatus(serie.samples)),
    ...(showPhoto ? { hasSignedProtocol: photo } : {}),
  });
}

/**
 * Header fields the préleveur completes after the sampling (end time,
 * arrival at the lab, cooler temperature, photo of the signed sheet, the
 * cadre and its precision), and that the réception may correct. The lines themselves are corrected through
 * the sample routes.
 *
 * Lot 3E, N1: « Contrôle officiel », the sampling body, the establishment and
 * the origin (`patchOnssaControl`) — by the préleveur until the série is
 * received, by the laboratory (reception, administrator) at any time, as the
 * cadre; journalled before / after.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireApiRole("PRELEVEUR", "RECEPTIONNISTE", "ADMIN");
  if (session instanceof NextResponse) return session;

  const { id } = await params;
  const serie = await prisma.serie.findUnique({
    where: { id },
    select: {
      id: true,
      createdById: true,
      cadre: true,
      cadreNote: true,
      controleOfficiel: true,
      organismePreleveur: true,
      etablissement: true,
      origine: true,
      startedAt: true,
      samplingTimeDeclared: true,
      endedAt: true,
      arrivedAt: true,
      coolerTemperature: true,
      receivedAt: true,
      serialNumber: true,
      interlocutor: true,
      clientReference: true,
      notes: true,
    },
  });
  if (!serie || (restrictedAs(session.via, "PRELEVEUR") && serie.createdById !== session.id)) {
    return NextResponse.json({ error: "Série introuvable." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const input = (body ?? {}) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  const fail = (error: string) => NextResponse.json({ error }, { status: 400 });

  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const date = (v: unknown): Date | null | "invalid" => {
    if (v === undefined) return "skip" as never;
    if (v === null || v === "") return null;
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? "invalid" : d;
  };

  const endedAt = date(input.endedAt);
  const arrivedAt = date(input.arrivedAt);
  if (endedAt === "invalid") return fail("L'heure de fin n'est pas valide.");
  if (arrivedAt === "invalid") return fail("L'heure d'arrivée n'est pas valide.");
  // Never in the future, as at creation (`validateSerie`, 5 min tolerance):
  // « 12345 » or « +010000-01-01 » read as dates past the DATETIME range (500).
  const latest = Date.now() + 5 * 60 * 1000;
  if (endedAt instanceof Date && endedAt.getTime() > latest) return fail(futureMessage("L'heure de fin"));
  if (arrivedAt instanceof Date && arrivedAt.getTime() > latest) return fail(futureMessage("L'heure d'arrivée"));

  const finalEnded = (endedAt as unknown) === "skip" ? serie.endedAt : (endedAt as Date | null);
  const finalArrived = (arrivedAt as unknown) === "skip" ? serie.arrivedAt : (arrivedAt as Date | null);
  // An undeclared start (« Prélevé le » left empty, 28/10 — I3) is a stand-in
  // (the arrival, or the save instant): never compared, as at creation.
  const endProblem = endRefusal(finalEnded, serie.startedAt, serie.samplingTimeDeclared);
  if (endProblem) return fail(endProblem);
  // Never before the end of the sampling — nor before its declared start when no end was typed.
  const arrivalProblem = finalArrived
    ? arrivalRefusal(finalArrived, serie.startedAt, finalEnded, serie.samplingTimeDeclared)
    : null;
  if (arrivalProblem) return fail(arrivalProblem);
  // The arrival is the report's « Date et heure de réception » (lot 1b) and
  // C1's end: a change of it is checked (`arrivalChangeRefusal`) — once the
  // série is received, the laboratory's only, never emptied, never after the
  // reception; 30 days back at most. Sent unchanged, it is not written.
  const arrivalChanged =
    (arrivedAt as unknown) !== "skip" && (finalArrived?.getTime() ?? null) !== (serie.arrivedAt?.getTime() ?? null);
  if (arrivalChanged) {
    const refusal = arrivalChangeRefusal({
      next: finalArrived,
      receivedAt: serie.receivedAt,
      byPreleveur: restrictedAs(session.via, "PRELEVEUR"),
    });
    if (refusal) return fail(refusal);
  }
  // Audit 06/12: the end of the sampling and the cooler temperature are
  // printed on the protocol and the report — once the série is received, the
  // laboratory's only (as the arrival and the cadre). Sent unchanged (the
  // préleveur's form posts every field), they are not written.
  const receivedLock = restrictedAs(session.via, "PRELEVEUR") && serie.receivedAt !== null;
  const endedChanged =
    (endedAt as unknown) !== "skip" && (finalEnded?.getTime() ?? null) !== (serie.endedAt?.getTime() ?? null);
  if (endedChanged) {
    if (receivedLock) return fail("La série est réceptionnée : le laboratoire seul peut changer l'heure de fin.");
    data.endedAt = finalEnded;
  }
  if (arrivalChanged) data.arrivedAt = finalArrived;

  let nextCooler = serie.coolerTemperature;
  if (input.coolerTemperature !== undefined) {
    if (input.coolerTemperature === null || input.coolerTemperature === "") nextCooler = null;
    else {
      const t = Number(String(input.coolerTemperature).replace(",", "."));
      if (!Number.isFinite(t) || t < -80 || t > 300) return fail("La température à l'arrivée doit être un nombre plausible.");
      nextCooler = Math.round(t * 10) / 10;
    }
  }
  const coolerChanged = nextCooler !== serie.coolerTemperature;
  if (coolerChanged) {
    if (receivedLock) {
      return fail("La série est réceptionnée : le laboratoire seul peut changer la température à l'arrivée.");
    }
    data.coolerTemperature = nextCooler;
  }

  // Lot 9: the interlocutor, the client's reference and the notes are
  // printed on the protocol too (document-html.ts) — the same rule once the
  // série is received. Sent unchanged, they are not written.
  for (const [key, label] of [
    ["interlocutor", "l'interlocuteur"],
    ["clientReference", "la référence client"],
  ] as const) {
    if (input[key] !== undefined) {
      const v = text(input[key]);
      if (v.length > 191) return fail("Texte trop long (191 caractères maximum).");
      if ((v || null) === serie[key]) continue;
      if (receivedLock) return fail(`La série est réceptionnée : le laboratoire seul peut changer ${label}.`);
      data[key] = v || null;
    }
  }
  if (input.notes !== undefined) {
    const notes = text(input.notes).slice(0, 2000) || null;
    if (notes !== serie.notes) {
      if (receivedLock) return fail("La série est réceptionnée : le laboratoire seul peut changer les notes de visite.");
      data.notes = notes;
    }
  }

  let photoAddedAfterReception = false;
  if (input.signedProtocolData !== undefined) {
    const v = input.signedProtocolData;
    let next: string | null;
    if (v === null || v === "") next = null;
    else if (typeof v !== "string" || v.length > MAX_IMAGE_CHARS || !IMAGE_DATA_URI.test(v)) {
      return fail("La photo du protocole doit être une image PNG, JPEG ou WebP de moins de 1,5 Mo.");
    } else next = v;
    // The signed sheet is the reception's evidence (C6): once the série is
    // received, the préleveur neither replaces nor removes it. A photo still
    // missing may be added (review of lot 9: nobody else can attach it) —
    // unless the reception has noted the paper sheet received (C6 answered).
    if (receivedLock) {
      const stored = await prisma.serie.findUnique({
        where: { id: serie.id },
        select: { signedProtocolData: true, signedProtocolReceived: true },
      });
      const storedPhoto = stored?.signedProtocolData ?? null;
      if (storedPhoto !== next) {
        const adding = storedPhoto === null && next !== null && stored?.signedProtocolReceived !== true;
        if (!adding) {
          return fail("La série est réceptionnée : le laboratoire seul peut changer la photo du protocole signé.");
        }
        data.signedProtocolData = next;
        photoAddedAfterReception = true;
      }
    } else data.signedProtocolData = next;
  }

  // Le cadre se corrige : par le préleveur tant que la série n'est pas
  // réceptionnée, par le laboratoire ensuite (retour du 19/09). Quatre
  // valeurs depuis le 07/10 ; la précision n'existe que pour « Autre ».
  let nextCadre = serie.cadre;
  if (input.cadre !== undefined) {
    if (typeof input.cadre !== "string" || !(CADRE_CHOICES as readonly string[]).includes(input.cadre)) {
      return fail("Cadre invalide.");
    }
    nextCadre = input.cadre as Cadre;
  }
  let nextNote = serie.cadreNote;
  if (input.cadreNote !== undefined) {
    if (input.cadreNote !== null && typeof input.cadreNote !== "string") return fail("Précision du cadre invalide.");
    const note = text(input.cadreNote);
    if (note.length > 191) return fail("La précision du cadre est trop longue (191 caractères maximum).");
    nextNote = note || null;
  }
  if (nextCadre !== "AUTRE") nextNote = null;
  const cadreChanged = nextCadre !== serie.cadre;
  const noteChanged = nextNote !== serie.cadreNote;
  if (cadreChanged || noteChanged) {
    if (restrictedAs(session.via, "PRELEVEUR") && serie.receivedAt) {
      return fail("La série est réceptionnée : le laboratoire seul peut changer le cadre.");
    }
    if (cadreChanged) data.cadre = nextCadre;
    if (noteChanged) data.cadreNote = nextNote;
  }

  // Lot 3E, N1 — the ONSSA report's fields, beside the cadre (same rule).
  const onssaBefore = {
    controleOfficiel: serie.controleOfficiel,
    organismePreleveur: serie.organismePreleveur,
    etablissement: serie.etablissement,
    origine: serie.origine,
  };
  const onssa = patchOnssaControl(onssaBefore, input);
  if (!onssa.ok) return fail(onssa.error);
  if (onssa.changed) {
    if (restrictedAs(session.via, "PRELEVEUR") && serie.receivedAt) {
      return fail("La série est réceptionnée : le laboratoire seul peut changer le contrôle officiel.");
    }
    for (const key of onssa.fields) data[key] = onssa.value[key];
  }

  if (Object.keys(data).length === 0) return fail("Rien à modifier.");

  const updated = await prisma.serie.update({
    where: { id: serie.id },
    data,
    select: serieSelectFor(session.via),
  });

  await logAudit({
    actorId: session.id,
    action: "SERIE_UPDATED",
    entity: "Serie",
    entityId: serie.id,
    metadata: {
      serialNumber: serie.serialNumber,
      fields: Object.keys(data).filter((k) => k !== "signedProtocolData"),
      // Le cadre (Autre, Devis validé, BC, Convention) dit à quel titre la
      // série est analysée : la valeur avant/après est écrite en clair.
      cadre:
        cadreChanged || noteChanged
          ? { avant: formatCadre(serie.cadre, serie.cadreNote), apres: formatCadre(nextCadre, nextNote) }
          : undefined,
      // The ONSSA report counts by it (N1): before / after in clear.
      onssa: onssa.ok && onssa.changed
        ? { avant: formatOnssaControl(onssaBefore), apres: formatOnssaControl(onssa.value) }
        : undefined,
      // The arrival is printed on the report (lot 1b): before / after too.
      arrivedAt: arrivalChanged
        ? { avant: serie.arrivedAt?.toISOString() ?? null, apres: finalArrived?.toISOString() ?? null }
        : undefined,
      // Printed on the protocol and the report (audit 06/12): before / after.
      endedAt: endedChanged
        ? { avant: serie.endedAt?.toISOString() ?? null, apres: finalEnded?.toISOString() ?? null }
        : undefined,
      coolerTemperature: coolerChanged ? { avant: serie.coolerTemperature, apres: nextCooler } : undefined,
      // Printed on the protocol too (lot 9): before / after (review of lot 9).
      interlocutor: "interlocutor" in data ? { avant: serie.interlocutor, apres: data.interlocutor } : undefined,
      clientReference:
        "clientReference" in data ? { avant: serie.clientReference, apres: data.clientReference } : undefined,
      notes: "notes" in data ? { avant: serie.notes, apres: data.notes } : undefined,
      photo:
        "signedProtocolData" in data
          ? photoAddedAfterReception
            ? "ajoutée après la réception"
            : data.signedProtocolData
              ? "ajoutée"
              : "retirée"
          : undefined,
    },
  });

  const photo =
    "signedProtocolData" in data ? Boolean(data.signedProtocolData) : await hasSignedProtocol(serie.id);
  return NextResponse.json({ ...serializeSerie(updated, serieStatus(updated.samples)), hasSignedProtocol: photo });
}
