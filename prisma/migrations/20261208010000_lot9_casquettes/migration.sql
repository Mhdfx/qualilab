-- Lot 9 — casquettes multiples et privilèges (ROLES-MULTI-CASQUETTES.md §1).
-- Additive only: one new table, new nullable columns. `User.role` is never
-- rewritten, so the previous version still reads every row (DEPLOY.md
-- rollback rule). The data fill gives every existing account EXACTLY
-- today's accesses (§1.5): its role, plus ACHATS for today's magasiniers
-- (D3) and QUALITE for today's validateurs and Direction (pôle 3), and the
-- four privileges each role grants today.

-- AlterTable
ALTER TABLE `AuditLog` ADD COLUMN `actorRoles` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `homeRole` VARCHAR(32) NULL,
    ADD COLUMN `privClientRecords` BOOLEAN NULL,
    ADD COLUMN `privExports` BOOLEAN NULL,
    ADD COLUMN `privPrices` BOOLEAN NULL,
    ADD COLUMN `privReportSend` BOOLEAN NULL;

-- CreateTable
CREATE TABLE `UserRole` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(32) NOT NULL,
    `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `grantedById` VARCHAR(191) NULL,

    INDEX `UserRole_role_idx`(`role`),
    INDEX `UserRole_grantedById_idx`(`grantedById`),
    UNIQUE INDEX `UserRole_userId_role_key`(`userId`, `role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `UserRole` ADD CONSTRAINT `UserRole_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserRole` ADD CONSTRAINT `UserRole_grantedById_fkey` FOREIGN KEY (`grantedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Data (§1.5) — every account keeps its role as a casquette. A row holding a
-- value outside the 11 known roles gets no casquette (getSession already
-- refuses it today).
INSERT INTO `UserRole` (`id`, `userId`, `role`)
  SELECT UUID(), `id`, `role` FROM `User`
  WHERE `role` IN ('PRELEVEUR','RECEPTIONNISTE','PROGRAMMATEUR','TECHNICIEN','VALIDATEUR',
                   'DIRECTION','GESTIONNAIRE','COMPTABLE','ADMIN','CLIENT','MAGASINIER');
-- D3: today's magasinier also keeps the supplier side.
INSERT INTO `UserRole` (`id`, `userId`, `role`)
  SELECT UUID(), `id`, 'ACHATS' FROM `User` WHERE `role` = 'MAGASINIER';
-- Pôle 3: today's validateur and Direction also keep /qualite.
INSERT INTO `UserRole` (`id`, `userId`, `role`)
  SELECT UUID(), `id`, 'QUALITE' FROM `User` WHERE `role` IN ('VALIDATEUR','DIRECTION');
-- Privileges = what the role allows today (price-access.ts BILLING_ROLES,
-- quick-client.ts + clients/[id]/route.ts, report-actions.ts, the export
-- guards). ADMIN, COMPTABLE and GESTIONNAIRE also hold PRIX by force.
UPDATE `User` SET
  `privPrices`        = (`role` IN ('COMPTABLE','ADMIN','DIRECTION','GESTIONNAIRE')),
  `privClientRecords` = (`role` IN ('PRELEVEUR','RECEPTIONNISTE','GESTIONNAIRE','ADMIN')),
  `privReportSend`    = (`role` IN ('VALIDATEUR','DIRECTION','ADMIN','GESTIONNAIRE')),
  `privExports`       = (`role` IN ('RECEPTIONNISTE','PROGRAMMATEUR','VALIDATEUR','DIRECTION',
                                    'GESTIONNAIRE','COMPTABLE','MAGASINIER','ADMIN'));
