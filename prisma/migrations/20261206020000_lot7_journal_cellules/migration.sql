-- Lot 7B (RETOUR-LABO-06-12.md §4.3, point 2 of 06/12) — the original cells
-- of an imported row of the « Journal Achat », so the « Journal des achats »
-- export can give the laboratory's file back as it was. Additive only: two
-- nullable columns, NULL for every existing invoice; no row is rewritten.
--   * `PurchaseInvoice.importedCells`: the 13 cells of the file's row as read
--     (type + value: text not trimmed, number not rounded, date « AAAA-MM-JJ »,
--     empty kept empty) and what the import wrote from them (to tell a later
--     payment or correction made in the application).
--   * `PurchaseInvoice.importedLine`: the row's number in the file.
-- Written by the import for a new invoice, and by « Rattacher les cellules
-- d'origine » (the same file given again) for an invoice imported before.

-- AlterTable
ALTER TABLE `PurchaseInvoice` ADD COLUMN `importedCells` JSON NULL,
    ADD COLUMN `importedLine` INTEGER NULL;
