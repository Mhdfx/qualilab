import type {
  AirMethod,
  CancelReason,
  Family,
  LimitKind,
  LineKind,
  NonConformityReason,
  ProgrammePriority,
  QuantityUnit,
  SampleStatus,
  SampleType,
  SerieKind,
  StorageClass,
  TemperatureSource,
} from "@/generated/prisma/enums";
import type { ProgrammeReferentialWire } from "./programme-referential-wire";

/**
 * What the programme sheet receives (PROGRAMME.md §4–5): the line, its
 * current programme and the referential, exactly as `GET
 * /api/samples/[id]/programme` serialises them — dates as ISO strings,
 * decimals as numbers — so the server page and the API hand the client the
 * same shape.
 */

export type ProgrammeParameterData = {
  parameterId: string;
  name: string;
  unit: string | null;
  calcFactor: number;
  /**
   * A technician this analysis was handed to before 13/10 (« prise en
   * charge libre »): read-only, kept while the analysis stays programmed.
   */
  technicianId: string | null;
  technician: { id: string; name: string } | null;
  normVersionId: string | null;
  normVersion: { id: string; label: string; current: boolean } | null;
  dilutionFactor: number | null;
  note: string | null;
  /** The parameter's family (RETOUR-LABO-06-10.md §5, V3) and its category. */
  family: Family;
  category: SampleType;
};

export type ProgrammeSampleData = {
  id: string;
  code: string;
  controlCode: string | null;
  status: SampleStatus;
  lineNumber: number;
  lineKind: LineKind;
  type: SampleType;
  clientId: string;
  client: { id: string; name: string };
  serie: {
    id: string;
    serialNumber: string;
    kind: SerieKind;
    receivedAt: string | null;
    /** The série's times, for C1 in the entry check (optional on an older payload). */
    startedAt?: string;
    endedAt?: string | null;
    arrivedAt?: string | null;
    samplingTimeDeclared?: boolean | null;
  };
  natureId: string;
  /** `legacyType` is the category the nature files the line under; `active` false = archived. */
  nature: { id: string; code: string; label: string; family: Family; legacyType: SampleType; active: boolean };
  produit: string | null;
  numeroLot: string | null;
  lieu: string;
  quantity: number | null;
  quantityUnit: QuantityUnit | null;
  receivedAt: string | null;
  receptionTemperature: number | null;
  conformity: boolean | null;
  conformityReason: NonConformityReason | null;
  conformityNote: string | null;
  /** Rule (1) of the bon de réception as answered at reception; null = received before the checklist. */
  receptionExploitable?: boolean | null;
  /** C5, the contrôle complémentaire ticked at reception; null = received before it. */
  receptionIdentificationOk?: boolean | null;
  /** C2: the class chosen at reception (null = the kind's default) and where the temperature was read. */
  storageClass?: StorageClass | null;
  receptionTemperatureSource?: TemperatureSource | null;
  /** C7: the DLC (ISO string of the stored calendar day); optional on an older payload. */
  expiryDate?: string | null;
  analysisBlocked: boolean;
  /**
   * What was sampled, as the unit of a result reads it (lot 3B, J1 / J2): a
   * surface described in words, the air's sampling means and exposure.
   * Optional on an older payload (read as a plain line).
   */
  surfaceAreaNote?: string | null;
  airMethod?: AirMethod | null;
  airExposureMin?: number | null;
  unitCount: number;
  productTypeId: string | null;
  productType: { id: string; name: string } | null;
  /**
   * Who took the sample at the bench — « Prendre en charge », or a first
   * result typed — and when (`assignedAt`, null on a line assigned before
   * 13/10 without a stamp). Read-only: the programme assigns nobody.
   */
  technicianId: string | null;
  technician: { id: string; name: string } | null;
  assignedAt: string | null;
  priority: ProgrammePriority;
  dueAt: string | null;
  testPortion: string | null;
  programmeNote: string | null;
  programmedAt: string | null;
  programmedById: string | null;
  programmedBy: { id: string; name: string } | null;
  cancelReason: CancelReason | null;
  parameters: ProgrammeParameterData[];
};

/** The programme as stored, plus what the sheet may do with it — no technician (13/10). */
export type ProgrammeState = {
  /** The nature the programme was decided for — changeable within its family (Q49). */
  natureId: string;
  productTypeId: string | null;
  parameterIds: string[];
  unitCount: number;
  testPortion: string | null;
  priority: ProgrammePriority;
  dueAt: string | null;
  programmeNote: string | null;
  parameters: {
    parameterId: string;
    normVersionId: string | null;
    dilutionFactor: number | null;
    note: string | null;
  }[];
  programmedAt: string | null;
  programmedBy: { id: string; name: string } | null;
  /** False once the bench started, or while the line is held at reception. */
  editable: boolean;
  /** The stored programme's fingerprint (`programmeVersion`): sent back with the save (lot 9). */
  version?: string;
};

export type CriterionRef = {
  parameterId: string;
  parameterName: string;
  n: number;
  c: number | null;
  mKind: LimitKind;
  m: number | null;
  bigM: number | null;
  unit: string | null;
  normVersionId: string | null;
  normVersion: { id: string; label: string; current: boolean; version: string } | null;
};

export type ProductTypeRef = {
  id: string;
  name: string;
  family: Family;
  /** The family's type d'analyse (RETOUR-LABO-16-10.md F1); null = « à préciser ». */
  natureId: string | null;
  clientId: string | null;
  /** How many germs carry an active criterion (one per germ, the version in force — never older rows), for the picker and the sheet. */
  criteriaCount: number;
  criteria: CriterionRef[];
};

export type ParameterRef = {
  id: string;
  name: string;
  unit: string | null;
  threshold: string | null;
  calcFactor: number;
  /** MICRO / CHIMIE / AUTRE, set on `/admin/parametres` — the sheet groups the analyses by it. */
  family: Family;
  category: SampleType;
  /** Other spellings, one per line — the entry check recognises histamine and Salmonella on them. */
  aliases?: string | null;
};

/**
 * A nature the sheet may give the line (RETOUR-LABO-06-10.md §5, V3 — Q49
 * by default): the current one (`current`, even archived) and the active
 * natures of the same family — or of « Autres analyses » and back (16/10,
 * Q129) — in the catalogue order.
 */
export type ProgrammeNatureData = {
  id: string;
  code: string;
  label: string;
  family: Family;
  legacyType: SampleType;
  active: boolean;
  current: boolean;
};

export type ProfileRef = {
  id: string;
  name: string;
  clientId: string | null;
  unitCount: number;
  parameterIds: string[];
};

export type NormVersionRef = {
  id: string;
  normId: string;
  normCode: string;
  version: string;
  label: string;
  current: boolean;
};

/**
 * A type d'analyse the « Choisir une famille de produits » filter offers
 * (RETOUR-LABO-16-10.md F5): one the families below are classified under,
 * or the nature on screen — whatever its family, unlike `natures`.
 */
export type FamilyNatureRef = {
  id: string;
  label: string;
  /** Its category: a food one also lists the families still « à préciser ». */
  category: SampleType;
};

export type ProgrammeReferentialData = {
  /** The nature this referential was computed for — the line's, or the one the sheet is trying. */
  natureId: string;
  /** That nature's category: the parameters, prices and services below are of it. */
  category: SampleType;
  /**
   * A single-sample line on « Autres analyses »: the domain it came from, the
   * only one it may go back to (`programmeNatureFamilies`); null or absent =
   * unknown or not needed.
   */
  natureHome?: Family | null;
  /** The natures the sheet may choose from: the same family, « Autres analyses » and back (Q129). */
  natures: ProgrammeNatureData[];
  /** The client's own types first, then the catalogue. */
  productTypes: ProductTypeRef[];
  /** The picker's « Type d'analyse » choices, in the catalogue order (F5). */
  familyNatures: FamilyNatureRef[];
  /** The parameters of the nature's category, each with its family. */
  parameters: ParameterRef[];
  profiles: ProfileRef[];
  /** The norm versions each parameter may be programmed with. */
  normVersions: Record<string, NormVersionRef[]>;
  /**
   * The price the invoice will propose for each parameter — the billed
   * client's own price (lot 4H, H5), else the catalogue's; null = « prix à
   * saisir ». Empty for a role that does not see the billing (`seesBilling`,
   * 25/10): the server never loads them for it.
   */
  prices: Record<string, number | null>;
  /** Lot 4H, H5: the parameters priced at the billed client's own price (absent or empty: none). */
  clientPriced?: string[];
};

/** What `PUT /api/samples/[id]/programme` answers. */
export type ProgrammeResponse = {
  sample: ProgrammeSampleData;
  programme: ProgrammeState;
};

/**
 * What `GET /api/samples/[id]/programme[?natureId=]` answers: the PUT's
 * answer plus the referential, compact (`hydrateReferential` rebuilds it).
 */
export type ProgrammeReadResponse = ProgrammeResponse & {
  referential: ProgrammeReferentialWire;
};
