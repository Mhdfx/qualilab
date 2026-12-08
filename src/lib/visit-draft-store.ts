/**
 * The préleveur's visit kept on the phone (lot 8, B2 — browser only, no
 * library): the form as typed, and the photos taken, in IndexedDB.
 *
 * Why: « Appareil photo » hands the screen to the phone's own camera app.
 * On a phone short of memory, Android then often closes the browser tab and
 * reloads it when the préleveur comes back — the visit, held in memory
 * only, was lost with the photo. The form is now written here before the
 * camera opens and after every change, the photos as soon as they are
 * taken; the form reads it back on reload (« Brouillon restauré »).
 *
 * Two stores, both scoped to the signed-in préleveur (`owner`):
 *   - `drafts`, one record per owner: the form, its lines without their photos;
 *   - `photos`, one record per photo (`key`), tied to its line's `lineKey`;
 *     once the visit is saved, tied to the série and the line number instead
 *     (`serieId`, `lineNumber`): those wait to be sent, and the visit page
 *     offers them again (« Réessayer ») until the server has them.
 *
 * Every function degrades to « nothing stored » when IndexedDB is missing
 * (a private window on some browsers) or refuses: the form then works as
 * before, without the safety net. Never throws.
 */

const DB_NAME = "qualilab-preleveur";
const DB_VERSION = 1;
const DRAFTS = "drafts";
const PHOTOS = "photos";

/** A photo on the phone: still in a draft (`lineKey`), or waiting for its série (`serieId`, `lineNumber`). */
export type StoredPhoto = {
  key: string;
  owner: string;
  lineKey: string;
  full: Blob;
  thumb: Blob;
  width: number;
  height: number;
  takenAt: number;
  serieId?: string;
  lineNumber?: number;
  /** The visit's number, for the visit page's message once saved. */
  serialNumber?: string;
};

/**
 * The form as kept: any JSON-safe object the form writes and reads back
 * (`visit-draft.ts`). `tab`: the page that wrote it (absent before lot 9).
 */
export type StoredDraft<Form> = { owner: string; savedAt: number; form: Form; tab?: string };

/**
 * The page writing the draft: its own id, and the `savedAt` of the last
 * draft it read or wrote (null: none). One draft per préleveur — two tabs
 * open on « Nouvelle visite » share it.
 */
export type DraftWriter = { tab: string; seen: number | null };

export type DraftSave = { status: "saved"; savedAt: number } | { status: "conflict" } | { status: "failed" };

/**
 * Whether writing would erase what another tab wrote after this one last
 * saw the draft — the stale tab would put back its old form over the
 * other's typing, silently. A draft this tab wrote, or the one it read, is
 * never a conflict.
 */
export function draftOverwritten(
  current: Pick<StoredDraft<unknown>, "savedAt" | "tab"> | undefined,
  writer: DraftWriter
): boolean {
  return current !== undefined && current.tab !== writer.tab && current.savedAt !== writer.seen;
}

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  const current: Promise<IDBDatabase | null> = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS, { keyPath: "owner" });
        if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: "key" });
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab upgrading the base: let it, and open again next time.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        // The browser closed the connection (Safari on iOS, sent to the
        // background while the Camera app is open: « Connection to Indexed
        // Database server lost »): open a fresh one next time.
        db.onclose = () => {
          if (current === opening) opening = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    if (!db && opening === current) opening = null;
    return db;
  });
  opening = current;
  return current;
}

/** Forgets a connection that failed (closed by the browser): the next call opens a fresh one. */
async function dropConnection(failed: Promise<IDBDatabase | null>): Promise<void> {
  if (opening !== failed) return;
  opening = null;
  try {
    (await failed)?.close();
  } catch {
    // Already closed.
  }
}

/**
 * One transaction; resolves with `fallback` when IndexedDB is unavailable or
 * fails. A failure drops the connection and tries once more on a fresh one —
 * a connection the browser closed (iOS after the camera) fails every later
 * transaction, and every draft or photo would otherwise be lost silently.
 * Every `work` here is safe to run twice (puts, deletes, reads).
 */
async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T> | T,
  fallback: T,
  retried = false
): Promise<T> {
  const connection = openDb();
  const db = await connection;
  if (!db) return fallback;
  try {
    const tx = db.transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    // Awaited below; a failure before that point must not surface as unhandled.
    done.catch(() => {});
    const result = await work(tx);
    await done;
    return result;
  } catch {
    await dropConnection(connection);
    return retried ? fallback : run(stores, mode, work, fallback, true);
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Whether this browser keeps drafts at all (tested once, on demand). */
export async function draftStorageAvailable(): Promise<boolean> {
  return (await openDb()) !== null;
}

/** The kept draft and its photos, or null. */
export async function loadVisitDraft<Form>(owner: string): Promise<{ draft: StoredDraft<Form>; photos: StoredPhoto[] } | null> {
  return run(
    [DRAFTS, PHOTOS],
    "readonly",
    async (tx) => {
      const draft = (await request(tx.objectStore(DRAFTS).get(owner))) as StoredDraft<Form> | undefined;
      if (!draft) return null;
      const all = (await request(tx.objectStore(PHOTOS).getAll())) as StoredPhoto[];
      return { draft, photos: all.filter((photo) => photo.owner === owner && !photo.serieId) };
    },
    null
  );
}

/**
 * Writes the form (its lines without their photos). With a `writer`, a
 * draft another tab wrote since (`draftOverwritten`) is left as it is —
 * « conflict » — unless `force` (« Garder la saisie de cet onglet »).
 */
export async function saveVisitDraft<Form>(
  owner: string,
  form: Form,
  writer?: DraftWriter,
  force = false
): Promise<DraftSave> {
  return run<DraftSave>(
    [DRAFTS],
    "readwrite",
    async (tx) => {
      const drafts = tx.objectStore(DRAFTS);
      if (writer && !force) {
        const current = (await request(drafts.get(owner))) as StoredDraft<Form> | undefined;
        if (draftOverwritten(current, writer)) return { status: "conflict" };
      }
      const savedAt = Date.now();
      drafts.put({ owner, savedAt, form, ...(writer ? { tab: writer.tab } : {}) } satisfies StoredDraft<Form>);
      return { status: "saved", savedAt };
    },
    { status: "failed" }
  );
}

/** Keeps one photo (a new one in a draft, or a pending one updated). */
export async function putStoredPhoto(photo: StoredPhoto): Promise<boolean> {
  return run(
    [PHOTOS],
    "readwrite",
    (tx) => {
      tx.objectStore(PHOTOS).put(photo);
      return true;
    },
    false
  );
}

/** Forgets photos (removed from the form, or sent). */
export async function deleteStoredPhotos(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  await run(
    [PHOTOS],
    "readwrite",
    (tx) => {
      for (const key of keys) tx.objectStore(PHOTOS).delete(key);
    },
    undefined
  );
}

/** « Abandonner le brouillon »: the form and its photos not yet tied to a visit. */
export async function discardVisitDraft(owner: string): Promise<void> {
  await run(
    [DRAFTS, PHOTOS],
    "readwrite",
    async (tx) => {
      tx.objectStore(DRAFTS).delete(owner);
      const all = (await request(tx.objectStore(PHOTOS).getAll())) as StoredPhoto[];
      for (const photo of all) if (photo.owner === owner && !photo.serieId) tx.objectStore(PHOTOS).delete(photo.key);
    },
    undefined
  );
}

/**
 * The visit is saved: its draft goes, and each photo still to send is tied
 * to the série and to its line's number (`lineNumbers` by line key) — in
 * one transaction, so a reload never sees both the draft and the visit.
 * A photo of a line no longer in the form is forgotten.
 */
export async function attachDraftPhotos(
  owner: string,
  serie: { id: string; serialNumber: string },
  lineNumbers: Readonly<Record<string, number>>
): Promise<void> {
  await run(
    [DRAFTS, PHOTOS],
    "readwrite",
    async (tx) => {
      tx.objectStore(DRAFTS).delete(owner);
      const all = (await request(tx.objectStore(PHOTOS).getAll())) as StoredPhoto[];
      for (const photo of all) {
        if (photo.owner !== owner || photo.serieId) continue;
        const lineNumber = lineNumbers[photo.lineKey];
        if (lineNumber === undefined) tx.objectStore(PHOTOS).delete(photo.key);
        else tx.objectStore(PHOTOS).put({ ...photo, serieId: serie.id, serialNumber: serie.serialNumber, lineNumber });
      }
    },
    undefined
  );
}

/** The photos of a saved visit that the server does not have yet. */
export async function pendingSeriePhotos(owner: string, serieId: string): Promise<StoredPhoto[]> {
  return run(
    [PHOTOS],
    "readonly",
    async (tx) => {
      const all = (await request(tx.objectStore(PHOTOS).getAll())) as StoredPhoto[];
      return all
        .filter((photo) => photo.owner === owner && photo.serieId === serieId)
        .sort((a, b) => (a.lineNumber ?? 0) - (b.lineNumber ?? 0) || a.takenAt - b.takenAt);
    },
    []
  );
}
