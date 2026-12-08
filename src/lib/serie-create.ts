import "server-only";
import type { Family, Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { nextNumber } from "./counters";
import { logAudit } from "./audit";
import { sampleCodeFor, type SampleTwin } from "./sample-code";
import {
  normalizeLabel,
  planLineSamples,
  sampleQuantity,
  type CleanSerie,
  type NatureRow,
  type ParameterRef,
  type PlannedSample,
} from "./serie-input";
import type { ActorLike } from "./capacity";
import { casquettesFromRows } from "./casquettes";
import { qualilabSampler, SAMPLER_MESSAGES } from "./serie-sampler";

/**
 * Creating a série with all its lines — ONE transaction (WORKFLOW.md, rule 4).
 *
 * The N° de série is drawn inside the transaction, so a failed creation
 * never burns a number. A deposit (kind DEPOT) is received on the spot: its
 * samples are born RECU with their N° de contrôle and their conformity; a
 * visit's samples are born PRELEVE and get theirs at reception. Neither
 * names a technician (RETOUR-LABO-06-10.md §9.3): `Sample.technicianId` is
 * set at the bench only, by the technician who takes the sample (prise en
 * charge libre, PROGRAMME.md §10).
 *
 * A line becomes one sample per ticked family (RETOUR-LABO-06-10.md §5, V3):
 * the two samples of a two-family line share the line number and everything
 * the préleveur typed (désignation, lot, lieu, temperatures, remarks), and
 * differ by their code (« 1/26-1M » / « 1/26-1P »), their nature, their
 * analyses and — for a deposit — their N° de contrôle. Since 12/10 (one
 * container per family) they may differ by their quantity too: the « P »
 * sample is written with « Quantité 1P » when the form sent it
 * (`sampleQuantity`), the line's quantity otherwise. The série's two boxes
 * « Analyses à effectuer » are the union of the lines.
 *
 * A deposit line decided « En attente du client » (A9) is received like the
 * others, held (`analysisBlocked`) since its creation; a line analysed with
 * the client's agreement carries it (`clientConsulted*`). Both journalled.
 *
 * Places and products are memorised per client: the same label, however it
 * is capitalised or accented, always resolves to the same row, so the
 * history of « Poste froid » or « Salade composée » stays comparable.
 * A line is counted once in that memory, whatever its number of samples.
 */

/** One sample written, and the line it comes from. */
export type CreatedSample = {
  id: string;
  /** Index of the line in `CleanSerie.lines` (0-based). */
  lineIndex: number;
  lineNumber: number;
  family: Family;
  twin: SampleTwin | null;
};

export type CreateSerieResult = {
  id: string;
  serialNumber: string;
  kind: CleanSerie["kind"];
  /** Every sample written, in line order (microbiology first within a line). */
  sampleIds: string[];
  samples: CreatedSample[];
};

export class SerieCreationError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
    /** The line the message is about, when there is one. */
    readonly line?: number
  ) {
    super(message);
  }
}

/**
 * The memory row for a label — and the label the memory already knows: a
 * quasi-duplicate (« poste salades », « Poste  Salades ») resolves to the
 * existing row and takes its spelling, so the history stays comparable.
 */
type Resolved = { id: string; label: string } | null;

async function resolveProduct(tx: Prisma.TransactionClient, clientId: string, label: string): Promise<Resolved> {
  const normalizedLabel = normalizeLabel(label);
  if (!normalizedLabel) return null;
  const existing = await tx.clientProduct.findUnique({
    where: { clientId_normalizedLabel: { clientId, normalizedLabel } },
    select: { id: true, label: true },
  });
  if (existing) {
    await tx.clientProduct.update({
      where: { id: existing.id },
      data: { usageCount: { increment: 1 }, active: true },
    });
    return existing;
  }
  return tx.clientProduct.create({
    data: { clientId, label, normalizedLabel, usageCount: 1 },
    select: { id: true, label: true },
  });
}

async function resolvePlace(
  tx: Prisma.TransactionClient,
  clientId: string,
  siteId: string | null,
  label: string
): Promise<Resolved> {
  const normalizedLabel = normalizeLabel(label);
  if (!normalizedLabel) return null;
  // The site's own place first; a place recorded without a site (older
  // visits, deposits) belongs to the whole client and is reused as is.
  const existing = await tx.clientPlace.findFirst({
    where: { clientId, normalizedLabel, OR: [{ siteId }, { siteId: null }] },
    select: { id: true, label: true },
    orderBy: { siteId: "desc" },
  });
  if (existing) {
    await tx.clientPlace.update({
      where: { id: existing.id },
      data: { usageCount: { increment: 1 }, active: true },
    });
    return existing;
  }
  return tx.clientPlace.create({
    data: { clientId, siteId, label, normalizedLabel, usageCount: 1 },
    select: { id: true, label: true },
  });
}

/**
 * The samples of every line, from the catalogue as it stands: natures still
 * active, analyses that exist, each one in its family and its domain. Throws
 * a SerieCreationError naming the line otherwise.
 */
export async function planSerieSamples(lines: CleanSerie["lines"]): Promise<PlannedSample[][]> {
  const natureIds = [...new Set(lines.flatMap((l) => l.natures.map((n) => n.natureId)))];
  const natureRows = await prisma.analysisNature.findMany({
    where: { id: { in: natureIds }, active: true },
    select: { id: true, legacyType: true, family: true },
  });
  const natures = new Map<string, NatureRow>(natureRows.map((n) => [n.id, n]));

  const parameterIds = [...new Set(lines.flatMap((l) => l.parameterIds))];
  const parameterRows =
    parameterIds.length === 0
      ? []
      : await prisma.analysisParameter.findMany({
          where: { id: { in: parameterIds } },
          select: { id: true, name: true, family: true, category: true },
        });
  if (parameterRows.length !== parameterIds.length) {
    throw new SerieCreationError("Une des analyses demandées n'existe pas.");
  }
  const parameters = new Map<string, ParameterRef>(parameterRows.map((p) => [p.id, p]));

  return lines.map((line, index) => {
    const plan = planLineSamples(line, index + 1, natures, parameters);
    if (!plan.ok) throw new SerieCreationError(plan.error, 400, plan.line);
    return plan.samples;
  });
}

export async function createSerie(
  input: CleanSerie,
  actor: ActorLike
): Promise<CreateSerieResult> {
  const client = await prisma.client.findUnique({
    where: { id: input.clientId },
    select: { id: true, archived: true, sites: { select: { id: true }, where: { active: true } } },
  });
  if (!client || client.archived) throw new SerieCreationError("Client introuvable ou archivé.", 404);

  // « Siège » (no site) is always a valid answer on the paper, whatever the
  // client's other sites (WORKFLOW.md §13, point 2).
  const siteId = input.siteId;
  if (siteId && !client.sites.some((s) => s.id === siteId)) {
    throw new SerieCreationError("Ce site n'appartient pas à ce client.");
  }

  const plans = await planSerieSamples(input.lines);

  // A product type is the catalogue's or the client's own — never another client's.
  const productTypeIds = [...new Set(input.lines.map((l) => l.productTypeId).filter((v): v is string => v !== null))];
  if (productTypeIds.length > 0) {
    const types = await prisma.productType.findMany({
      where: { id: { in: productTypeIds }, active: true, OR: [{ clientId: null }, { clientId: input.clientId }] },
      select: { id: true },
    });
    if (types.length !== productTypeIds.length) throw new SerieCreationError("Une des familles de produits n'existe pas.");
  }

  const isDeposit = input.kind === "DEPOT";

  // « Prélèvement effectué par »: a sampler always enters his own visits —
  // one account per person, no shared tablet (29/09, point 13). The
  // réception keying in a paper protocol names the sampler who signed it,
  // never itself by default (D-05, `qualilabSampler`).
  let samplerUserId: string | null = null;
  if (input.samplerKind === "QUALILAB") {
    const sampler = qualilabSampler(input.samplerUserId, actor);
    if (!sampler.ok) throw new SerieCreationError(sampler.error);
    samplerUserId = sampler.samplerUserId;
    if (sampler.checkAccount) {
      const preleveur = await prisma.user.findUnique({
        where: { id: samplerUserId },
        select: { id: true, role: true, banned: true, roleGrants: { select: { role: true } } },
      });
      // Lot 9: any account holding the PRELEVEUR casquette is a sampler.
      if (
        !preleveur ||
        preleveur.banned ||
        !casquettesFromRows(preleveur.role, preleveur.roleGrants).includes("PRELEVEUR")
      ) {
        throw new SerieCreationError(SAMPLER_MESSAGES.invalid);
      }
    }
  }

  // The two boxes of the paper are a summary of the samples' families (V3).
  const families = new Set(plans.flat().map((s) => s.family));
  const analysesMicro = families.has("MICRO");
  const analysesChimie = families.has("CHIMIE");

  const now = new Date();
  const year = now.getFullYear();

  const result = await prisma.$transaction(
    async (tx) => {
      const serial = await nextNumber(tx, "SERIE", year);

      const serie = await tx.serie.create({
        data: {
          kind: input.kind,
          serialNumber: serial.formatted,
          year,
          clientId: client.id,
          siteId,
          interlocutor: input.interlocutor,
          samplerKind: input.samplerKind,
          samplerUserId,
          samplerName: input.samplerKind === "QUALILAB" ? null : input.samplerName,
          cadre: input.cadre,
          cadreNote: input.cadre === "AUTRE" ? input.cadreNote : null,
          clientReference: input.clientReference,
          // Lot 3E, N1: the ONSSA report's fields, printed nowhere.
          ...input.onssa,
          startedAt: input.startedAt,
          endedAt: input.endedAt,
          // C1: whether the sampling time was given — false when « Prélevé
          // le » was left empty (client or third party, 28/10 — I3), true on
          // a deposit that typed it, null on a visit that typed it.
          samplingTimeDeclared: input.samplingTimeDeclared,
          // The deposit's « Arrivé le » (16/10, Q118); a page opened before
          // the field sends none: the deposit arrives at its save, as before.
          arrivedAt: isDeposit ? (input.arrivedAt ?? now) : input.arrivedAt,
          coolerTemperature: input.coolerTemperature,
          advanceAmount: isDeposit ? input.advanceAmount : null,
          advanceMode: isDeposit ? input.advanceMode : null,
          analysesMicro,
          analysesChimie,
          notes: input.notes,
          createdById: actor.id,
          receivedById: isDeposit ? actor.id : null,
          receivedAt: isDeposit ? now : null,
        },
        select: { id: true, serialNumber: true },
      });

      const samples: CreatedSample[] = [];
      for (const [index, line] of input.lines.entries()) {
        const lineNumber = index + 1;
        // Once per line: the memory counts what the préleveur typed, not
        // the number of samples it becomes.
        const product = line.produit ? await resolveProduct(tx, client.id, line.produit) : null;
        const place = await resolvePlace(tx, client.id, siteId, line.lieu);
        const produit = product?.label ?? line.produit;
        // A destroyed or rejected line (I9) is received, numbered and cancelled at once. The
        // others wait in the programmation queue (RECU), without a
        // technician, for the programme of the responsable des
        // paramètres, then in « À prendre » for a technician to take them
        // (PROGRAMME.md §1, §10 — the deposit follows the same path as a
        // visit).
        const cancelReason = isDeposit ? line.cancelReason : null;

        for (const planned of plans[index]) {
          const controlCode = isDeposit ? (await nextNumber(tx, "CONTROLE", year)).formatted : null;
          // One container per family (12/10): the « P » sample its own weight.
          const weighed = sampleQuantity(line, planned.twin);
          const sample = await tx.sample.create({
            data: {
              code: sampleCodeFor(serie.serialNumber, lineNumber, planned.twin ?? undefined),
              serieId: serie.id,
              lineNumber,
              clientId: client.id,
              userId: actor.id,
              natureId: planned.natureId,
              lineKind: line.lineKind,
              type: planned.type,
              lieu: place?.label ?? line.lieu,
              placeId: place?.id ?? null,
              productId: product?.id ?? null,
              // La désignation suit le type de ligne : la surface pour une
              // ligne Surface, la personne pour une ligne Mains.
              produit:
                produit ??
                (line.lineKind === "SURFACE"
                  ? line.surfaceLabel
                  : line.lineKind === "MAINS"
                    ? line.personName
                    : null),
              numeroLot: line.numeroLot,
              productionDate: line.productionDate,
              expiryDate: line.expiryDate,
              quantity: weighed.quantity,
              quantityUnit: weighed.quantityUnit,
              productTemperature: line.productTemperature,
              ambientTemperature: line.ambientTemperature,
              receptionTemperature: isDeposit ? line.receptionTemperature : null,
              // C2, measured at the counter: where the temperature was read and the class.
              receptionTemperatureSource: isDeposit ? line.receptionTemperatureSource : null,
              storageClass: isDeposit ? line.storageClass : null,
              surfaceLabel: line.surfaceLabel,
              surfaceAreaCm2: line.surfaceAreaCm2,
              surfaceAreaNote: line.surfaceAreaNote,
              surfaceState: line.surfaceState,
              personName: line.personName,
              personRole: line.personRole,
              handsState: line.handsState,
              airMethod: line.airMethod,
              airExposureMin: line.airExposureMin,
              remarks: line.remarks,
              unitCount: line.unitCount,
              productTypeId: line.productTypeId,
              sampledAt: input.startedAt,
              status: cancelReason ? "ANNULE" : isDeposit ? "RECU" : "PRELEVE",
              ...(cancelReason ? { cancelledAt: now, cancelledById: actor.id, cancelReason } : {}),
              controlCode,
              receivedById: isDeposit ? actor.id : null,
              receivedAt: isDeposit ? now : null,
              // Rule (1) of the bon, answered at the counter for the line —
              // both samples of a two-family line share it.
              receptionExploitable: isDeposit ? line.exploitable : null,
              // C5, ticked at the counter for the line — shared like rule (1).
              // C3 is no longer asked (16/10, Q70): the column stays, empty.
              receptionPackagingOk: null,
              receptionIdentificationOk: isDeposit ? line.identificationOk : null,
              conformity: isDeposit ? line.conformity : null,
              conformityReason: isDeposit ? line.conformityReason : null,
              conformityNote: isDeposit ? line.conformityNote : null,
              // A7: the counter's observation, shared by the line's samples.
              receptionNote: isDeposit ? line.receptionNote : null,
              // A9: « En attente du client » holds the sample from its reception.
              analysisBlocked: isDeposit && line.awaitClient,
              awaitingClientSince: isDeposit && line.awaitClient ? now : null,
              // A9: the client's agreement to analyse a non-conform line.
              ...(isDeposit && line.consultation
                ? {
                    clientConsultedAt: line.consultation.at,
                    clientConsultedName: line.consultation.name,
                    clientConsultationChannel: line.consultation.channel,
                    clientConsultationNote: line.consultation.note,
                  }
                : {}),
              parameters: { create: planned.parameterIds.map((parameterId) => ({ parameterId })) },
            },
            select: { id: true },
          });
          samples.push({ id: sample.id, lineIndex: index, lineNumber, family: planned.family, twin: planned.twin });
        }
      }

      return { id: serie.id, serialNumber: serie.serialNumber, samples };
    },
    { timeout: 20_000 }
  );

  await logAudit({
    actorId: actor.id,
    action: isDeposit ? "DEPOT_CREATED" : "SERIE_CREATED",
    entity: "Serie",
    entityId: result.id,
    metadata: {
      serialNumber: result.serialNumber,
      clientId: client.id,
      siteId,
      lines: input.lines.length,
      samples: result.samples.length,
      samplerKind: input.samplerKind,
      samplerUserId,
      cadre: input.cadre,
      cadreNote: input.cadre === "AUTRE" ? input.cadreNote : null,
      ...(input.onssa.controleOfficiel || input.onssa.origine ? { onssa: input.onssa } : {}),
      analysesMicro,
      analysesChimie,
      ...(isDeposit
        ? {
            nonConform: input.lines.filter((l) => !l.conformity).length,
            destroyed: input.lines.flatMap((l, i) => (l.destroy ? [i + 1] : [])),
            rejected: input.lines.flatMap((l, i) => (l.reject ? [i + 1] : [])),
            awaitingClient: input.lines.flatMap((l, i) => (l.awaitClient ? [i + 1] : [])),
            advanceAmount: input.advanceAmount,
            advanceMode: input.advanceMode,
          }
        : {}),
    },
  });

  // A sample destroyed or rejected at the counter is a cancellation like any other; a
  // sample held for the client, or analysed with the client's agreement,
  // has its own entry too (A9).
  await Promise.all(
    result.samples.flatMap((sample) => {
      if (!isDeposit) return [];
      const line = input.lines[sample.lineIndex];
      const entries = [];
      if (line.cancelReason) {
        entries.push(
          logAudit({
            actorId: actor.id,
            action: "SAMPLE_CANCELLED",
            entity: "Sample",
            entityId: sample.id,
            metadata: {
              from: "RECU",
              to: "ANNULE",
              serialNumber: result.serialNumber,
              lineNumber: sample.lineNumber,
              twin: sample.twin,
              reason: line.cancelReason,
              note: line.conformityNote,
            },
          })
        );
      }
      if (line.awaitClient) {
        entries.push(
          logAudit({
            actorId: actor.id,
            action: "SAMPLE_AWAITING_CLIENT",
            entity: "Sample",
            entityId: sample.id,
            metadata: {
              serialNumber: result.serialNumber,
              lineNumber: sample.lineNumber,
              twin: sample.twin,
              conformityReason: line.conformityReason,
              since: now,
            },
          })
        );
      }
      if (line.consultation) {
        entries.push(
          logAudit({
            actorId: actor.id,
            action: "CLIENT_CONSULTED",
            entity: "Sample",
            entityId: sample.id,
            metadata: {
              serialNumber: result.serialNumber,
              lineNumber: sample.lineNumber,
              twin: sample.twin,
              decision: "ANALYSER",
              name: line.consultation.name,
              channel: line.consultation.channel,
              at: line.consultation.at,
              note: line.consultation.note,
            },
          })
        );
      }
      return entries;
    })
  );

  return {
    id: result.id,
    serialNumber: result.serialNumber,
    kind: input.kind,
    sampleIds: result.samples.map((s) => s.id),
    samples: result.samples,
  };
}
