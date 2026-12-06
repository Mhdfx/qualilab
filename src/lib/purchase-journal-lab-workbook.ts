import ExcelJS from "exceljs";
import { parseIsoDay } from "./date-only";
import { LAB_JOURNAL_HEADERS, LAB_JOURNAL_SHEET, type LabCell } from "./purchase-journal-lab";

/**
 * Lot 7B, point 2 of 06/12 — the « Journal des achats » workbook in the
 * laboratory's layout (RETOUR-LABO-06-12.md §2.1, §2.2): one sheet
 * « Journal  », the 13 headers on row 1, the rows under it, and nothing
 * else — no totals row, no other sheet, no column of ours. The file's
 * presentation: Aptos Narrow 10, centred, thin borders; headers in white on
 * bordeaux / navy, height 50,25 pt (« Délai de paiement » in 8, wrapped);
 * the body in pink / light blue under them; the file's widths and number
 * formats; an automatic filter on A1:M; a split pane under the header, zoom
 * 120 %, landscape A4. Pure (no database).
 *
 * Differences that are no data (§4.4): the formulas of the file (TVA, TTC,
 * Échéance) are written as their values (D3); nothing outside A:M (D4); the
 * filter is set, nothing hidden (D5); an .xlsx (D6).
 */

const BORDEAUX = "FF800000";
const NAVY = "FF000080";
const PINK = "FFFF8080";
const LIGHT_BLUE = "FF99CCFF";

const DAY = "[$-40C]d\\-mmm;@";
const PAID_DAY = "[$-40C]d\\-mmm\\-yy;@";
const MONEY = "#,##0.00\\ _€";
const TEXT = "@";
const GENERAL = "General";

/** Per column A → M: width (characters), number format, bordeaux (true) or navy header. */
export const LAB_JOURNAL_LAYOUT: { width: number; numFmt: string; bordeaux: boolean }[] = [
  { width: 29.57, numFmt: GENERAL, bordeaux: true },
  { width: 7.71, numFmt: GENERAL, bordeaux: true },
  { width: 24.71, numFmt: TEXT, bordeaux: false },
  { width: 10.43, numFmt: GENERAL, bordeaux: true },
  { width: 16, numFmt: DAY, bordeaux: false },
  { width: 14.71, numFmt: DAY, bordeaux: true },
  { width: 16.14, numFmt: MONEY, bordeaux: false },
  { width: 13.14, numFmt: MONEY, bordeaux: false },
  { width: 16.86, numFmt: MONEY, bordeaux: true },
  { width: 10, numFmt: MONEY, bordeaux: false },
  { width: 11.71, numFmt: TEXT, bordeaux: false },
  { width: 17.29, numFmt: PAID_DAY, bordeaux: false },
  { width: 25.71, numFmt: TEXT, bordeaux: true },
];

const THIN: Partial<ExcelJS.Borders> = {
  top: { style: "thin" },
  left: { style: "thin" },
  bottom: { style: "thin" },
  right: { style: "thin" },
};

const solid = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

/** A cell's value for exceljs: a date is the UTC midnight of its day (Excel's whole day). */
function valueOf(cell: LabCell): ExcelJS.CellValue {
  switch (cell.t) {
    case "e":
      return null;
    case "s":
      return cell.v;
    case "n":
      return cell.v;
    case "d":
      return parseIsoDay(cell.v);
  }
}

export function labJournalWorkbook(rows: LabCell[][]): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Qualilab";
  const sheet = workbook.addWorksheet(LAB_JOURNAL_SHEET, {
    pageSetup: { orientation: "landscape", paperSize: 9 },
    views: [{ state: "split", xSplit: 0, ySplit: 1500, topLeftCell: "A2", activePane: "bottomLeft", zoomScale: 120 }],
  });
  LAB_JOURNAL_LAYOUT.forEach((layout, index) => {
    sheet.getColumn(index + 1).width = layout.width;
  });

  const header = sheet.getRow(1);
  header.values = [...LAB_JOURNAL_HEADERS];
  header.height = 50.25;
  LAB_JOURNAL_LAYOUT.forEach((layout, index) => {
    const cell = header.getCell(index + 1);
    const term = index === 1;
    cell.font = { name: "Aptos Narrow", size: term ? 8 : 10, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", ...(term ? { wrapText: true } : {}) };
    cell.border = THIN;
    cell.fill = solid(layout.bordeaux ? BORDEAUX : NAVY);
    cell.numFmt = layout.numFmt;
  });

  rows.forEach((cells, at) => {
    const row = sheet.getRow(at + 2);
    row.height = 18;
    LAB_JOURNAL_LAYOUT.forEach((layout, index) => {
      const cell = row.getCell(index + 1);
      cell.value = valueOf(cells[index] ?? { t: "e" });
      cell.font = { name: "Aptos Narrow", size: 10 };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = THIN;
      cell.fill = solid(layout.bordeaux ? PINK : LIGHT_BLUE);
      cell.numFmt = layout.numFmt;
    });
  });

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: LAB_JOURNAL_HEADERS.length } };
  return workbook;
}
