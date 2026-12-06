-- Lot 7A (RETOUR-LABO-06-12.md §3.1, point 1 of 06/12) — the due date of a
-- supplier invoice, computed from the supplier's payment term. Additive
-- only: two nullable columns, NULL for every existing invoice (« before lot
-- 7, unknown »); no row is rewritten, an imported due date stays as read.
--   * `PurchaseInvoice.paymentTermDays`: the supplier's term used at the
--     recording, kept — a later change of the supplier's term rewrites no
--     due date.
--   * `PurchaseInvoice.dueDateManual`: false = computed (date + term), true =
--     an explicit exception typed by hand (« Modifier l'échéance »).

-- AlterTable
ALTER TABLE `PurchaseInvoice` ADD COLUMN `paymentTermDays` INTEGER NULL,
    ADD COLUMN `dueDateManual` BOOLEAN NULL;
