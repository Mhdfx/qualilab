-- Lot 8, B1 (LOT8-AVANCEMENT.md §3) — « Photos du prélèvement »: up to six
-- photos per sample line of a visit, taken by the préleveur on his phone.
-- Additive only: one new table, no existing row read or rewritten.
--   * Attached to the LINE (`serieId` + `lineNumber`), not to a Sample: the
--     M / P twins of one line share the item photographed.
--   * The unique (serieId, lineNumber, slot), slot 1..6, caps a line at six
--     photos even when two uploads race; its leading columns serve the
--     lookups of a série's and a line's photos.
--   * The image is NOT stored here: the files live under SAMPLE_PHOTO_DIR at
--     `storageKey` (« AAAA/MM/<id> ») + « .jpg » / « .thumb.jpg ».
--   * ON DELETE CASCADE from Serie: a purged série takes its rows with it
--     (the purge route removes the files; scripts/sweep-sample-photos.ts
--     finds any file left without a row).

-- CreateTable
CREATE TABLE `SampleLinePhoto` (
    `id` VARCHAR(191) NOT NULL,
    `serieId` VARCHAR(191) NOT NULL,
    `lineNumber` INTEGER NOT NULL,
    `slot` INTEGER NOT NULL,
    `contentType` VARCHAR(32) NOT NULL,
    `bytes` INTEGER NOT NULL,
    `thumbBytes` INTEGER NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `storageKey` VARCHAR(191) NOT NULL,
    `takenById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SampleLinePhoto_takenById_idx`(`takenById`),
    UNIQUE INDEX `SampleLinePhoto_serieId_lineNumber_slot_key`(`serieId`, `lineNumber`, `slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `SampleLinePhoto` ADD CONSTRAINT `SampleLinePhoto_serieId_fkey` FOREIGN KEY (`serieId`) REFERENCES `Serie`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SampleLinePhoto` ADD CONSTRAINT `SampleLinePhoto_takenById_fkey` FOREIGN KEY (`takenById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

