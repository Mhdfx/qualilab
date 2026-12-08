-- Lot 9 — the stamp of the casquettes (ROLES-MULTI-CASQUETTES.md §1.6).
-- Additive only: one nullable column. `writeHabilitations` writes it with
-- the `UserRole` rows (= the `role` it wrote). The rows are in force only
-- while the stamp still equals `User.role`: should the previous version
-- (a rollback) or a script change `role`, the account reads exactly what
-- that version meant — the legacy casquettes of its new role and their
-- standard privileges — never the rights of its former role.

-- AlterTable
ALTER TABLE `User` ADD COLUMN `habilitationsRole` VARCHAR(32) NULL;

-- Data — every account whose rows are those of its current role (all of
-- them right after 20261208010000_lot9_casquettes). An account whose role
-- is not among its rows was changed by the previous version since: it is
-- left without a stamp, so it reads its role's legacy casquettes.
UPDATE `User` u SET u.`habilitationsRole` = u.`role`
  WHERE EXISTS (SELECT 1 FROM `UserRole` ur WHERE ur.`userId` = u.`id` AND ur.`role` = u.`role`);
