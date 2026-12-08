import { holdsOnly, restrictedAs, type RoleSet } from "./capacity";
import type { Role } from "./roles";

/**
 * What each audience is allowed to see of a sample.
 *
 * The blind-analysis rule means the préleveur must never be able to link a
 * sample to the number the laboratory works with. Enforcing that by hiding
 * fields in the UI would be worthless — the values would still travel in the
 * API response. So the restriction lives here, in the query itself: the
 * préleveur's payload simply has no `controlCode`.
 *
 * Use `sampleSelectFor(session.via)` wherever samples are read.
 */

/** Fields every audience may see — the line as it was written on site. */
const COMMON = {
  id: true,
  code: true,
  lineNumber: true,
  lineKind: true,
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
  remarks: true,
  unitCount: true,
  type: true,
  status: true,
  notes: true,
  sampledAt: true,
  createdAt: true,
  cancelledAt: true,
  cancelReason: true,
  client: { select: { id: true, name: true } },
  user: { select: { id: true, name: true } },
  nature: { select: { id: true, code: true, label: true, family: true } },
  productType: { select: { id: true, name: true } },
  serie: {
    select: {
      id: true,
      kind: true,
      serialNumber: true,
      site: { select: { id: true, name: true } },
      startedAt: true,
      // False on a deposit whose « Prélevé le » was left empty (before 16/10)
      // or ticked « Heure de prélèvement inconnue du client »: `sampledAt` is
      // then the save instant / the arrival, which the lists print as
      // « Non déclarée » (`declaredSampledAt`, R6 / C5).
      samplingTimeDeclared: true,
    },
  },
  parameters: {
    select: { parameter: { select: { id: true, name: true, unit: true } } },
  },
} as const;

/** Préleveur view — field data only, no laboratory numbering. */
export const SAMPLE_FIELD_SELECT = COMMON;

/** Laboratory view — the full workflow, numbering included. */
export const SAMPLE_LAB_SELECT = {
  ...COMMON,
  controlCode: true,
  /** Legacy blind serial of rows created before Phase 9; null since. */
  serialNumber: true,
  receivedAt: true,
  receivedBy: { select: { id: true, name: true } },
  receptionTemperature: true,
  conformity: true,
  conformityReason: true,
  conformityNote: true,
  /** Who took it at the bench and when — « Prendre en charge », or the
   * first result typed on a free sample (PROGRAMME.md §10); null =
   * nobody took it (a line programmed before 13/10 may still be held by
   * its parameters' technicians). Cleared together by « Libérer ». */
  assignedAt: true,
  technician: { select: { id: true, name: true } },
  validatedAt: true,
  rejectionReason: true,
} as const;

/**
 * The technician's blind bench (re-ask 2.15, `benchHidesClient`): the
 * laboratory view without the client, the site, nor the client's place
 * (`lieu`) — what their screens never show is never in their payload.
 */
export const SAMPLE_BENCH_SELECT = {
  ...SAMPLE_LAB_SELECT,
  client: false,
  lieu: false,
  serie: { select: { ...SAMPLE_LAB_SELECT.serie.select, site: false } },
} as const;

/**
 * The office's view — the comptable (audit lot 9) and the gestionnaire
 * commercial (review of lot 9): the laboratory view without the bench and
 * validation internals — who took the sample and when, when it was
 * validated, and the validator's rejection reason. Their screens
 * (/recherche, the invoices, the client sheets) never show them, so their
 * payload does not carry them.
 */
export const SAMPLE_OFFICE_SELECT = {
  ...SAMPLE_LAB_SELECT,
  assignedAt: false,
  technician: false,
  validatedAt: false,
  rejectionReason: false,
} as const;

/**
 * The casquettes whose screens never show the bench and validation
 * internals: the office (COMPTABLE, GESTIONNAIRE) and the préleveur (whose
 * field view is a subset of the office's). Multi-casquettes (lot 9): the
 * office view applies while EVERY admitting casquette is one of them — a
 * casquette of the laboratory (réception, validation, admin…) lifts it.
 */
export const OFFICE_VIEW_ROLES: readonly Role[] = ["COMPTABLE", "GESTIONNAIRE", "PRELEVEUR"];

export function sampleSelectFor(role: RoleSet) {
  // Lot 9: a Restriction — the reduced select only when the préleveur's
  // rules apply to the request (every admitting casquette restricted).
  if (restrictedAs(role, "PRELEVEUR")) return SAMPLE_FIELD_SELECT;
  if (holdsOnly(role, OFFICE_VIEW_ROLES)) return SAMPLE_OFFICE_SELECT;
  return SAMPLE_LAB_SELECT;
}

/**
 * The laboratory's identifier of a sample, for lists and documents: the
 * N° de contrôle once received, the série line before that. Old rows keep
 * whatever they carry.
 */
export function labReference(sample: {
  controlCode?: string | null;
  code: string;
}) {
  return sample.controlCode ?? sample.code;
}
