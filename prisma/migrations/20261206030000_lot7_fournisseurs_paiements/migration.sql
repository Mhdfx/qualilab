-- Lot 7C (RETOUR-LABO-06-12.md §5, point 4 + NB of 06/12) — national /
-- international suppliers, the answer « attestation fournie avec cette
-- facture » and the payments in a foreign currency. Additive only: new
-- nullable columns (or a default), no row rewritten.
--   * `Supplier.kind`: NATIONAL for every existing supplier (the screen
--     proposes « Marquer international », never silently); `Supplier.currency`.
--   * `PurchaseInvoice.taxCertificateAnswer` (+ its instant): NULL = not
--     answered — the old `taxCertificateProvided` is not reinterpreted.
--   * `PurchasePayment.currency / amountForeign / exchangeRate`: NULL = a
--     payment in DH (every existing payment).

-- AlterTable
ALTER TABLE `Supplier` ADD COLUMN `kind` ENUM('NATIONAL', 'INTERNATIONAL') NOT NULL DEFAULT 'NATIONAL',
    ADD COLUMN `currency` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `PurchaseInvoice` ADD COLUMN `taxCertificateAnswer` ENUM('OUI', 'NON') NULL,
    ADD COLUMN `taxCertificateAnsweredAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `PurchasePayment` ADD COLUMN `currency` VARCHAR(191) NULL,
    ADD COLUMN `amountForeign` DECIMAL(12, 2) NULL,
    ADD COLUMN `exchangeRate` DECIMAL(12, 6) NULL;
