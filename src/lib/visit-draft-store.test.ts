import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The préleveur's draft on the phone (lot 8, B2) when the browser closes its
 * IndexedDB connection — Safari on iOS, sent to the background while the
 * Camera app is open. A minimal in-memory IndexedDB stands in for the
 * browser's: enough for one store's put / get / delete; invented data only.
 */

type Fake = { closed: boolean; db: Record<string, unknown> };

function fakeIndexedDb() {
  const data = new Map<string, Map<unknown, unknown>>();
  const opened: Fake[] = [];
  const later = (fn: () => void) => setTimeout(fn, 0);
  const request = <T>(value: () => T) => {
    const req: { result?: T; error: unknown; onsuccess?: () => void; onerror?: () => void } = { error: null };
    queueMicrotask(() => {
      req.result = value();
      req.onsuccess?.();
    });
    return req;
  };
  const storeOf = (name: string) => {
    if (!data.has(name)) data.set(name, new Map());
    const rows = data.get(name) as Map<unknown, unknown>;
    const keyOf = (value: Record<string, unknown>) => (name === "drafts" ? value.owner : value.key);
    return {
      put: (value: Record<string, unknown>) => request(() => rows.set(keyOf(value), value) && undefined),
      get: (key: unknown) => request(() => rows.get(key)),
      getAll: () => request(() => [...rows.values()]),
      delete: (key: unknown) => request(() => rows.delete(key) && undefined),
    };
  };
  const factory = {
    open: vi.fn(() => {
      const fake: Fake = { closed: false, db: {} };
      fake.db = {
        objectStoreNames: { contains: () => true },
        close: vi.fn(() => {
          fake.closed = true;
        }),
        onversionchange: null,
        onclose: null,
        transaction: () => {
          if (fake.closed) throw new DOMException("The database connection is closing.", "InvalidStateError");
          const tx: Record<string, unknown> = { error: null, objectStore: storeOf };
          later(() => (tx.oncomplete as (() => void) | undefined)?.());
          return tx;
        },
      };
      opened.push(fake);
      const req: Record<string, unknown> = { result: fake.db };
      later(() => (req.onsuccess as () => void)());
      return req;
    }),
  };
  return { factory, opened, data };
}

let fake: ReturnType<typeof fakeIndexedDb>;

beforeEach(() => {
  vi.resetModules();
  fake = fakeIndexedDb();
  vi.stubGlobal("indexedDB", fake.factory);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const photo = (key: string) => ({
  key,
  owner: "u-pre-test",
  lineKey: "l1",
  full: new Blob(["x"]),
  thumb: new Blob(["y"]),
  width: 10,
  height: 10,
  takenAt: 0,
});

describe("visit-draft-store — a connection the browser closed", () => {
  it("opens a fresh connection when the cached one fails (no silent loss of a photo)", async () => {
    const store = await import("./visit-draft-store");
    expect(await store.putStoredPhoto(photo("p1"))).toBe(true);
    expect(fake.factory.open).toHaveBeenCalledTimes(1);
    // iOS drops the connection without telling the page (no close event here).
    fake.opened[0].closed = true;
    expect(await store.putStoredPhoto(photo("p2"))).toBe(true);
    expect(fake.factory.open).toHaveBeenCalledTimes(2);
    expect([...(fake.data.get("photos")?.keys() ?? [])]).toEqual(["p1", "p2"]);
    // The fresh connection is kept for the next writes.
    expect((await store.saveVisitDraft("u-pre-test", { client: null })).status).toBe("saved");
    expect(fake.factory.open).toHaveBeenCalledTimes(2);
  });

  it("forgets the connection when the browser reports it closed", async () => {
    const store = await import("./visit-draft-store");
    expect((await store.saveVisitDraft("u-pre-test", { client: null })).status).toBe("saved");
    const first = fake.opened[0];
    first.closed = true;
    (first.db.onclose as () => void)();
    expect((await store.saveVisitDraft("u-pre-test", { client: "A" })).status).toBe("saved");
    expect(fake.factory.open).toHaveBeenCalledTimes(2);
  });

  it("still answers « not stored » (false) when every connection fails, never throws", async () => {
    const store = await import("./visit-draft-store");
    fake.factory.open.mockImplementation(() => {
      const req: Record<string, unknown> = {};
      setTimeout(() => (req.onerror as () => void)(), 0);
      return req;
    });
    expect(await store.putStoredPhoto(photo("p3"))).toBe(false);
    expect(await store.loadVisitDraft("u-pre-test")).toBeNull();
  });
});

describe("visit-draft-store — two tabs open on « Nouvelle visite » (lot 9)", () => {
  it("never lets a stale tab put its old form back over the other tab's typing", async () => {
    const store = await import("./visit-draft-store");
    // Tab 1 types first: no draft existed when it opened.
    const one = { tab: "tab-1", seen: null as number | null };
    const first = await store.saveVisitDraft("u-pre-test", { produit: "Onglet1" }, one);
    expect(first.status).toBe("saved");
    if (first.status === "saved") one.seen = first.savedAt;
    // Tab 2 opens, reads that draft (« Brouillon restauré »), then types.
    const loaded = await store.loadVisitDraft<{ produit: string }>("u-pre-test");
    const two = { tab: "tab-2", seen: loaded?.draft.savedAt ?? null };
    await new Promise((r) => setTimeout(r, 2));
    expect((await store.saveVisitDraft("u-pre-test", { produit: "Onglet2" }, two)).status).toBe("saved");
    // Tab 1, still on its old form, edits a field: refused, tab 2's typing stays.
    expect((await store.saveVisitDraft("u-pre-test", { produit: "Onglet1", lieu: "x" }, one)).status).toBe("conflict");
    expect((await store.loadVisitDraft<{ produit: string }>("u-pre-test"))?.draft.form.produit).toBe("Onglet2");
    // « Garder la saisie de cet onglet »: written on purpose.
    expect((await store.saveVisitDraft("u-pre-test", { produit: "Onglet1" }, one, true)).status).toBe("saved");
    expect((await store.loadVisitDraft<{ produit: string }>("u-pre-test"))?.draft.form.produit).toBe("Onglet1");
  });

  it("reads the decision: own writes and the draft last seen are never a conflict", async () => {
    const { draftOverwritten } = await import("./visit-draft-store");
    const me = { tab: "a", seen: 100 };
    expect(draftOverwritten(undefined, me)).toBe(false);
    expect(draftOverwritten({ savedAt: 200, tab: "a" }, me)).toBe(false);
    expect(draftOverwritten({ savedAt: 100, tab: "b" }, me)).toBe(false);
    // A draft written before lot 9 (no tab), the one this tab read.
    expect(draftOverwritten({ savedAt: 100 }, me)).toBe(false);
    expect(draftOverwritten({ savedAt: 300, tab: "b" }, me)).toBe(true);
    expect(draftOverwritten({ savedAt: 300, tab: "b" }, { tab: "a", seen: null })).toBe(true);
  });
});
