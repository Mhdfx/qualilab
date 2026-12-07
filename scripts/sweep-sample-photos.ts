// « Photos du prélèvement » (lot 8, B4) — the orphan sweep: compares the photo
// folder (SAMPLE_PHOTO_DIR) with the SampleLinePhoto rows and reports
//   - files with no row (a client purge whose file removal failed, a crash
//     between the file and the row, a folder restored from another day);
//   - rows whose file is missing (the screens then show a broken thumbnail,
//     GET /api/sample-photos/[id] answers 404);
//   - leftover « *.tmp » files of an interrupted write.
// The decision itself is `photoSweepPlan` (src/lib/sample-photos.ts, tested).
//
// DRY RUN BY DEFAULT: it reads and prints, changes nothing.
//   --apply                    delete the orphan files and the « *.tmp » older than one hour
//   --delete-rows-without-file also delete the rows whose file is missing (journalled
//                              SAMPLE_PHOTO_DELETED, actor null, reason « sweep »), older than one hour
// Safe while the app is live: the folder is read BEFORE the rows (a row
// committed during the walk is always seen), and nothing younger than one
// hour is deleted (`oldEnoughToSweep`) — an upload writes its files first,
// then its row.
//
// Run locally:   npx tsx scripts/sweep-sample-photos.ts [--apply]
// Production (from the repository folder on the VPS — the `migrate` service
// carries the sources, tsx and the database URL; the photo folder is mounted):
//   docker compose run --rm -v /var/lib/qualilab/photos:/app/storage/photos \
//     -e SAMPLE_PHOTO_DIR=/app/storage/photos migrate npx tsx scripts/sweep-sample-photos.ts
import "dotenv/config";
import { readdir, rm, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";
import { getMariaDbConfig } from "../src/lib/database-url";
import { oldEnoughToSweep, photoSweepPlan } from "../src/lib/sample-photos";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const deleteRows = args.includes("--delete-rows-without-file");

const dir = resolve(process.env.SAMPLE_PHOTO_DIR?.trim() || join(process.cwd(), "storage", "photos"));

async function walk(folder: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const out: string[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else out.push(relative(dir, path).split(sep).join("/"));
  }
  return out;
}

async function main() {
  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(getMariaDbConfig()) });
  try {
    // The folder first, then the rows: an upload's row is written after its
    // files, so a row committed during the walk is in this read.
    const files = await walk(dir);
    const rows = await prisma.sampleLinePhoto.findMany({
      select: {
        id: true,
        storageKey: true,
        serieId: true,
        lineNumber: true,
        slot: true,
        sha256: true,
        takenById: true,
        createdAt: true,
        serie: { select: { serialNumber: true } },
      },
    });
    const plan = photoSweepPlan(files, rows);
    console.log(`Dossier des photos : ${dir}`);
    console.log(`${rows.length} photo(s) en base, ${files.length} fichier(s) sur le disque.`);
    console.log(`Fichiers sans ligne en base : ${plan.orphanFiles.length}`);
    for (const file of plan.orphanFiles) console.log(`  ${file}`);
    console.log(`Lignes dont le fichier manque : ${plan.rowsWithoutFile.length}`);
    for (const row of plan.rowsWithoutFile) console.log(`  ${row.id} (${row.storageKey})`);
    console.log(`Fichiers temporaires (*.tmp) : ${plan.temporaryFiles.length}`);

    if (!apply) {
      console.log("\nSimulation : rien n'a été modifié. Relancez avec --apply pour supprimer les fichiers orphelins.");
      return;
    }

    let removed = 0;
    let recent = 0;
    for (const file of [...plan.orphanFiles, ...plan.temporaryFiles]) {
      const info = await stat(join(dir, file)).catch(() => null);
      if (!info) continue;
      // An upload may be in progress (its files are written before its row): only the old ones.
      if (!oldEnoughToSweep(info.mtimeMs, Date.now())) {
        recent += 1;
        continue;
      }
      await rm(join(dir, file), { force: true });
      removed += 1;
    }
    console.log(`\n${removed} fichier(s) supprimé(s).`);
    if (recent > 0) console.log(`${recent} fichier(s) de moins d'une heure laissé(s) en place (envoi peut-être en cours).`);

    if (deleteRows && plan.rowsWithoutFile.length > 0) {
      const createdAt = new Map(rows.map((row) => [row.id, row.createdAt.getTime()]));
      const ids = new Set(
        plan.rowsWithoutFile.filter((row) => oldEnoughToSweep(createdAt.get(row.id) ?? Number.NaN, Date.now())).map((row) => row.id)
      );
      for (const row of rows.filter((r) => ids.has(r.id))) {
        await prisma.sampleLinePhoto.deleteMany({ where: { id: row.id } });
        await prisma.auditLog.create({
          data: {
            actorId: null,
            action: "SAMPLE_PHOTO_DELETED",
            entity: "Serie",
            entityId: row.serieId,
            metadata: JSON.stringify({
              serialNumber: row.serie.serialNumber,
              lineNumber: row.lineNumber,
              slot: row.slot,
              photoId: row.id,
              sha256: row.sha256,
              takenById: row.takenById,
              reason: "sweep: fichier introuvable",
            }),
          },
        });
      }
      console.log(`${ids.size} ligne(s) sans fichier supprimée(s) (journalisées).`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
