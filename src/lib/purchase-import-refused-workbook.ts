import ExcelJS from "exceljs";
import { parseIsoDay } from "./date-only";
import type { PurchaseJournal, PurchaseJournalPlan, RefusalKind, RefusedNote } from "./purchase-import";

/**
 * Lot 8, C1 (LOT8-AVANCEMENT.md §3) — « Lignes non reprises »: the rows of
 * the laboratory's « Journal Achat » that the import does not write, one per
 * row, with the invoice as the file gives it (supplier, number, day, HT, TVA,
 * TTC, euros), its category, the reason and what the laboratory has to do;
 * then a « Synthèse » sheet (counts by category, the file's rows, the
 * template rows, the rows taken). Pure (no database): `POST
 * /api/purchase-invoices/import` with `mode=analyse&format=xlsx` hands it the
 * analysis it just made — nothing is stored, the file is the source.
 *
 * Every row of the file ends in exactly one place: template row (ignored),
 * taken (to create, or already in the application), repeated identically
 * (taken once), or not taken — `nonImportedSummary` checks the sum.
 */

export type NonImportedCategory = "devise" | "doublon" | "anomalie";

export const NON_IMPORTED_CATEGORY_LABELS: Record<NonImportedCategory, string> = {
  devise: "Devise sans montant DH",
  doublon: "Doublon à trancher",
  anomalie: "Anomalie",
};

/** In the report's order: what waits on a rate, on a choice, then on a correction. */
const CATEGORY_ORDER: NonImportedCategory[] = ["devise", "doublon", "anomalie"];

export function nonImportedCategory(kind: RefusalKind): NonImportedCategory {
  if (kind === "dh-manquant") return "devise";
  if (kind === "a-trancher") return "doublon";
  return "anomalie";
}

/** What the laboratory does so that the row is taken by the next import of the same file. */
export const NON_IMPORTED_ACTIONS: Record<RefusalKind, string> = {
  "dh-manquant": "Donner le taux EUR → DH (ou le montant en DH), puis réimporter",
  "a-trancher": "Choisir la ligne à garder (ou confirmer deux factures distinctes)",
  fournisseur: "Corriger le fichier : indiquer le fournisseur",
  date: "Corriger le fichier : indiquer la date de la facture",
  "date-futur": "Corriger le fichier : la date de la facture est postérieure à aujourd'hui",
  montant: "Corriger le fichier : indiquer le montant",
  "ht-tva-ttc": "Corriger le fichier : HT + TVA doit égaler le TTC",
  "sans-numero": "Corriger le fichier : indiquer le numéro de facture",
  statut: "Corriger le fichier : statut « Payée » ou « À payer »",
  retenue: "Compléter la fiche du fournisseur (retenue à la source) ou saisir la facture à la main",
  "fournisseur-invalide": "Corriger le fichier : nom du fournisseur",
  invalide: "Corriger le fichier",
};

export type NonImportedRow = {
  line: number;
  supplier: string | null;
  number: string | null;
  day: string | null;
  ht: number | null;
  vat: number | null;
  ttc: number | null;
  euro: number | null;
  category: NonImportedCategory;
  reason: string;
  action: string;
};

/** One row per refused line of the plan (the file's refusals and the plan's), in the file's order. */
export function nonImportedRows(refused: RefusedNote[]): NonImportedRow[] {
  return [...refused]
    .sort((a, b) => a.line - b.line)
    .map((note) => ({
      line: note.line,
      supplier: note.row.supplierName,
      number: note.row.number,
      day: note.row.day,
      ht: note.row.ht,
      vat: note.row.vat,
      ttc: note.row.ttc,
      euro: note.row.euro,
      category: nonImportedCategory(note.kind),
      reason: note.reason,
      action: NON_IMPORTED_ACTIONS[note.kind],
    }));
}

export type NonImportedSummary = {
  /** Non-empty rows under the header. */
  rows: number;
  templateRows: number;
  /** Taken: to create by the import, or already in the application. */
  taken: number;
  toCreate: number;
  existing: number;
  /** Repeated identically (same supplier, number, day and amounts): taken once. */
  repeated: number;
  notTaken: number;
  byCategory: Record<NonImportedCategory, number>;
  /** « À trancher »: groups (same supplier + number) and the distinct suppliers per category. */
  conflictGroups: number;
  suppliersByCategory: Record<NonImportedCategory, number>;
  /** rows = template + taken + repeated + not taken. */
  balanced: boolean;
};

export function nonImportedSummary(journal: PurchaseJournal, plan: PurchaseJournalPlan): NonImportedSummary {
  const byCategory: Record<NonImportedCategory, number> = { devise: 0, doublon: 0, anomalie: 0 };
  const suppliers: Record<NonImportedCategory, Set<string>> = { devise: new Set(), doublon: new Set(), anomalie: new Set() };
  for (const note of plan.refused) {
    const category = nonImportedCategory(note.kind);
    byCategory[category] += 1;
    if (note.row.supplierName) suppliers[category].add(note.row.supplierName.toLocaleLowerCase("fr"));
  }
  const repeated = journal.warnings.filter((note) => note.kind === "doublon-identique").length;
  const taken = plan.invoices.length + plan.existing.length;
  return {
    rows: journal.rows,
    templateRows: journal.templateRows,
    taken,
    toCreate: plan.invoices.length,
    existing: plan.existing.length,
    repeated,
    notTaken: plan.refused.length,
    byCategory,
    conflictGroups: journal.conflicts.length,
    suppliersByCategory: { devise: suppliers.devise.size, doublon: suppliers.doublon.size, anomalie: suppliers.anomalie.size },
    balanced: journal.rows === journal.templateRows + taken + repeated + plan.refused.length,
  };
}

export const NON_IMPORTED_COLUMNS = [
  { header: "N° de ligne du fichier", key: "line", width: 12 },
  { header: "Fournisseur", key: "supplier", width: 30 },
  { header: "N° Facture", key: "number", width: 18 },
  { header: "Date", key: "day", width: 12, format: "day" },
  { header: "Montant HT", key: "ht", width: 14, format: "money" },
  { header: "TVA", key: "vat", width: 12, format: "money" },
  { header: "Montant TTC", key: "ttc", width: 14, format: "money" },
  { header: "Montant €", key: "euro", width: 12, format: "money" },
  { header: "Catégorie", key: "category", width: 22 },
  { header: "Motif", key: "reason", width: 50 },
  { header: "Action attendue", key: "action", width: 50 },
] as const;

const MONEY = "#,##0.00";
const DAY = "dd/mm/yyyy";

export const NON_IMPORTED_SHEET = "Lignes non reprises";
export const NON_IMPORTED_SUMMARY_SHEET = "Synthèse";

/** « lignes-non-reprises-2026-12-07.xlsx ». */
export const nonImportedFileName = (day: string) => `lignes-non-reprises-${day}.xlsx`;

export type NonImportedWorkbookInput = {
  /** The file analysed (its name only). */
  file: string;
  /** The laboratory's day of the analysis « AAAA-MM-JJ ». */
  day: string;
  eurRate: number | null;
  journal: PurchaseJournal;
  plan: PurchaseJournalPlan;
};

export async function buildNonImportedWorkbook(input: NonImportedWorkbookInput): Promise<Buffer> {
  const rows = nonImportedRows(input.plan.refused);
  const summary = nonImportedSummary(input.journal, input.plan);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Qualilab";

  const sheet = workbook.addWorksheet(NON_IMPORTED_SHEET);
  sheet.columns = NON_IMPORTED_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: column.width,
    ...("format" in column ? { style: { numFmt: column.format === "day" ? DAY : MONEY } } : {}),
  }));
  for (const row of rows) {
    const added = sheet.addRow({
      line: row.line,
      supplier: row.supplier ?? "",
      number: row.number ?? "",
      day: row.day ? parseIsoDay(row.day) : null,
      ht: row.ht,
      vat: row.vat,
      ttc: row.ttc,
      euro: row.euro,
      category: NON_IMPORTED_CATEGORY_LABELS[row.category],
      reason: row.reason,
      action: row.action,
    });
    added.alignment = { vertical: "top", wrapText: true };
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: NON_IMPORTED_COLUMNS.length } };
  sheet.headerFooter = { oddHeader: `&L${headerText(input)}` };

  const synthese = workbook.addWorksheet(NON_IMPORTED_SUMMARY_SHEET);
  synthese.columns = [
    { header: "Rubrique", key: "label", width: 52 },
    { header: "Nombre", key: "count", width: 12 },
    { header: "Fournisseurs distincts", key: "suppliers", width: 22 },
  ];
  const line = (label: string, count: number | string, suppliers?: number) => synthese.addRow({ label, count, suppliers: suppliers ?? null });
  line("Fichier", input.file);
  line("Analysé le", input.day.split("-").reverse().join("/"));
  line("Taux EUR → DH de l'analyse", input.eurRate === null ? "aucun" : String(input.eurRate).replace(".", ","));
  line("Lignes lues (non vides)", summary.rows);
  line("Lignes de modèle vides (ignorées)", summary.templateRows);
  line("Lignes reprises", summary.taken);
  line("  dont déjà enregistrées dans l'application", summary.existing);
  line("  dont à créer par l'import", summary.toCreate);
  line("Lignes répétées à l'identique (reprises une fois)", summary.repeated);
  line("Lignes non reprises", summary.notTaken).font = { bold: true };
  for (const category of CATEGORY_ORDER) {
    line(`  ${NON_IMPORTED_CATEGORY_LABELS[category]}`, summary.byCategory[category], summary.suppliersByCategory[category]);
  }
  line("  Groupes à trancher (même fournisseur + numéro)", summary.conflictGroups);
  synthese.getRow(1).font = { bold: true };
  synthese.getColumn("count").alignment = { horizontal: "right" };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function headerText(input: NonImportedWorkbookInput): string {
  // `&` starts an Excel header code: a file name's own « & » is doubled.
  return `Lignes non reprises — ${input.file.replace(/&/g, "&&")} — analyse du ${input.day.split("-").reverse().join("/")}`;
}
