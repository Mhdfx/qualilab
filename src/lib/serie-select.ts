import { holdsOnly, restrictedAs, type RoleSet } from "./capacity";
import { OFFICE_VIEW_ROLES } from "./sample-select";
import type { SerieProgress, SerieStatus } from "./series";
import { serieProgress } from "./series";

/**
 * What each audience sees of a série and its lines.
 *
 * Same principle as `sample-select.ts`: the préleveur's payload carries no
 * N° de contrôle — the restriction is in the query, not in the screen.
 */

const LINE_COMMON = {
  id: true,
  code: true,
  lineNumber: true,
  lineKind: true,
  status: true,
  lieu: true,
  produit: true,
  numeroLot: true,
  productionDate: true,
  expiryDate: true,
  quantity: true,
  quantityUnit: true,
  productTemperature: true,
  ambientTemperature: true,
  surfaceLabel: true,
  surfaceAreaCm2: true,
  // « Autre » of the area (16/10): printed in its place.
  surfaceAreaNote: true,
  personName: true,
  personRole: true,
  handsState: true,
  surfaceState: true,
  airMethod: true,
  // The exposed plate's duration (16/10): « Boîte exposée 45 min ».
  airExposureMin: true,
  remarks: true,
  unitCount: true,
  cancelReason: true,
  nature: { select: { id: true, code: true, label: true, family: true } },
  productType: { select: { id: true, name: true } },
  parameters: {
    select: { parameter: { select: { id: true, name: true, unit: true } } },
  },
} as const;

/** Line order, then code: the twins of one line come out « …M » before « …P ». */
const LINE_ORDER = [{ lineNumber: "asc" as const }, { code: "asc" as const }];

const SERIE_COMMON = {
  id: true,
  kind: true,
  serialNumber: true,
  year: true,
  client: { select: { id: true, name: true } },
  site: { select: { id: true, name: true } },
  interlocutor: true,
  samplerKind: true,
  samplerUser: { select: { id: true, name: true } },
  samplerName: true,
  cadre: true,
  cadreNote: true,
  clientReference: true,
  // Lot 3E, N1: the ONSSA report's fields (`onssa-control.ts`).
  controleOfficiel: true,
  organismePreleveur: true,
  etablissement: true,
  origine: true,
  startedAt: true,
  // false: « Prélevé le » left empty — `startedAt` is a stand-in, printed
  // « Non déclarée » (28/10, I3).
  samplingTimeDeclared: true,
  endedAt: true,
  arrivedAt: true,
  coolerTemperature: true,
  analysesMicro: true,
  analysesChimie: true,
  notes: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  receivedAt: true,
} as const;

export const SERIE_FIELD_SELECT = {
  ...SERIE_COMMON,
  samples: { select: LINE_COMMON, orderBy: LINE_ORDER },
} as const;

export const SERIE_LAB_SELECT = {
  ...SERIE_COMMON,
  receivedBy: { select: { id: true, name: true } },
  // C6: the reception's answer — the photo itself is never selected here.
  signedProtocolReceived: true,
  samples: {
    select: {
      ...LINE_COMMON,
      // MICRO / CHIMIE: « Corriger la fiche » loads its analyses and product
      // families by it (audit 06/12 — it was undefined: 400 on both lists).
      type: true,
      // The aliases too: the reception's checklist recognises histamine and
      // Salmonella on them (rules 4 and 7 of the bon de réception).
      parameters: {
        select: { parameter: { select: { id: true, name: true, unit: true, aliases: true } } },
      },
      controlCode: true,
      receptionTemperature: true,
      conformity: true,
      conformityReason: true,
      conformityNote: true,
      // A7: the reception's observation — lab side only.
      receptionNote: true,
      // A9: held at reception, and since when it waits for the client.
      analysisBlocked: true,
      awaitingClientSince: true,
      // Who took it at the bench, and when — « Prendre en charge » or a
      // first result (prise en charge libre, PROGRAMME.md §10).
      technician: { select: { id: true, name: true } },
      assignedAt: true,
    },
    orderBy: LINE_ORDER,
  },
} as const;

/**
 * The office's view — the comptable (audit lot 9) and the gestionnaire
 * commercial (review of lot 9): the laboratory view without who took each
 * line at the bench and when — as `SAMPLE_OFFICE_SELECT`.
 */
export const SERIE_OFFICE_SELECT = {
  ...SERIE_LAB_SELECT,
  samples: {
    ...SERIE_LAB_SELECT.samples,
    select: { ...SERIE_LAB_SELECT.samples.select, technician: false, assignedAt: false },
  },
} as const;

export function serieSelectFor(role: RoleSet) {
  // Lot 9: a Restriction, then the office view (see `sampleSelectFor`).
  if (restrictedAs(role, "PRELEVEUR")) return SERIE_FIELD_SELECT;
  if (holdsOnly(role, OFFICE_VIEW_ROLES)) return SERIE_OFFICE_SELECT;
  return SERIE_LAB_SELECT;
}

type Numeric = { toString(): string } | number | null | undefined;
const num = (v: Numeric) => (v === null || v === undefined ? null : Number(v));

/**
 * JSON-ready shape: Decimal quantities become numbers, and the derived
 * status and progress travel with the série so screens never recompute them.
 */
export function serializeSerie<T extends { samples: { status: string; quantity?: Numeric }[] }>(
  serie: T,
  status: SerieStatus
) {
  const { samples, ...rest } = serie;
  return {
    ...rest,
    status,
    progress: serieProgress(samples as unknown as { status: never }[]),
    samples: samples.map((s) => ({ ...s, quantity: num(s.quantity) })),
  } as Omit<T, "samples"> & {
    status: SerieStatus;
    progress: SerieProgress;
    samples: (Omit<T["samples"][number], "quantity"> & { quantity: number | null })[];
  };
}
