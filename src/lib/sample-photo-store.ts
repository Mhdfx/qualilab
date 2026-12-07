import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { STORAGE_KEY, type SamplePhotoSize } from "./sample-photos";

/**
 * The files of the « Photos du prélèvement » (lot 8, B1) on disk — the only
 * code that touches them. The folder is `SAMPLE_PHOTO_DIR` (in production
 * `/app/storage/photos`, a host folder mounted by docker-compose.yml and
 * snapshotted daily by scripts/backup-db.sh); locally `./storage/photos`,
 * git-ignored. Each photo is two files, « <storageKey>.jpg » and
 * « <storageKey>.thumb.jpg »; the key is built from the server's own id and
 * the date (`photoStorageKey`), never from what a request sent.
 */

/** The photo folder (absolute). */
export function samplePhotoDir(): string {
  return resolve(process.env.SAMPLE_PHOTO_DIR?.trim() || join(process.cwd(), "storage", "photos"));
}

/** The file of one size of a photo; throws on a key that is not one `photoStorageKey` writes. */
export function samplePhotoPath(storageKey: string, size: SamplePhotoSize): string {
  if (!STORAGE_KEY.test(storageKey)) throw new Error("invalid storage key");
  return join(samplePhotoDir(), `${storageKey}${size === "thumb" ? ".thumb" : ""}.jpg`);
}

/** A new photo id: 24 lowercase hex characters (the `PHOTO_ID` shape). */
export function newPhotoId(): string {
  return `p${randomBytes(12).toString("hex")}`;
}

/** SHA-256 of the stored bytes, hex — journalled with every add and delete. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Written to a temporary file, flushed to the disk, then renamed: a reader never sees half a photo. */
async function writeAtomically(path: string, bytes: Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(temporary, "wx", 0o640);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Both files of a new photo; on a failure, nothing is left behind. */
export async function writeSamplePhotoFiles(storageKey: string, full: Uint8Array, thumb: Uint8Array): Promise<void> {
  try {
    await writeAtomically(samplePhotoPath(storageKey, "full"), full);
    await writeAtomically(samplePhotoPath(storageKey, "thumb"), thumb);
  } catch (error) {
    await deleteSamplePhotoFiles(storageKey);
    throw error;
  }
}

/** One size of a photo, or null when its file is missing. */
export async function readSamplePhotoFile(storageKey: string, size: SamplePhotoSize): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(samplePhotoPath(storageKey, size)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Both files of a photo; a file already gone is not an error. Never throws (the row is what counts). */
export async function deleteSamplePhotoFiles(storageKey: string): Promise<boolean> {
  try {
    await Promise.all([
      rm(samplePhotoPath(storageKey, "full"), { force: true }),
      rm(samplePhotoPath(storageKey, "thumb"), { force: true }),
    ]);
    return true;
  } catch (error) {
    console.error("[sample-photos] files not deleted", { storageKey, error });
    return false;
  }
}
