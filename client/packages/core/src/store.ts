import { useEffect, useState } from "react";

// Tiny IndexedDB key/value wrapper. One database ("hummingbird"), one object store per collection, created on first use.
// Keys are strings; values are structured-cloneable. Changes notify listeners in this tab and in other tabs.

const DB_NAME = "hummingbird";
const CHANNEL_NAME = "hummingbird.store";

export interface Entry<T> {
  key: string;
  value: T;
}

export interface Collection<T> {
  readonly name: string;
  get: (key: string) => Promise<T | undefined>;
  put: (key: string, value: T) => Promise<void>;
  delete: (key: string) => Promise<void>;
  /** All entries, ordered by key. */
  list: () => Promise<Entry<T>[]>;
  /** Calls `listener` after any put or delete on this collection, here or in another tab. Returns unsubscribe. */
  subscribe: (listener: () => void) => () => void;
}

let connection: IDBDatabase | null = null;
// Serializes store creation so concurrent first uses cannot race on the database version.
let chain: Promise<unknown> = Promise.resolve();

const openConnection = (version?: number, store?: string): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, version);
    request.onupgradeneeded = () => {
      if (store && !request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab is upgrading the schema: release our connection so it can proceed.
      db.onversionchange = () => {
        db.close();
        if (connection === db) connection = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });

const ensureStore = (store: string): Promise<IDBDatabase> => {
  const task = chain.then(async () => {
    if (connection === null) connection = await openConnection();
    if (!connection.objectStoreNames.contains(store)) {
      const next = connection.version + 1;
      connection.close();
      connection = null;
      connection = await openConnection(next, store);
    }
    return connection;
  });
  chain = task.catch(() => undefined);
  return task;
};

const runRequest = async <R>(
  store: string,
  mode: IDBTransactionMode,
  build: (objectStore: IDBObjectStore) => IDBRequest<R>,
): Promise<R> => {
  const db = await ensureStore(store);
  return new Promise<R>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = build(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

const listEntries = async <T>(store: string): Promise<Entry<T>[]> => {
  const db = await ensureStore(store);
  return new Promise<Entry<T>[]>((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const objectStore = tx.objectStore(store);
    const keys = objectStore.getAllKeys();
    const values = objectStore.getAll();
    tx.oncomplete = () => {
      const entries = keys.result.map((key, index) => ({
        key: String(key),
        value: values.result[index] as T,
      }));
      resolve(entries);
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
};

// Listeners keyed by collection name. Shared by every Collection object for the same name.
const listeners = new Map<string, Set<() => void>>();
let channel: BroadcastChannel | null = null;

const notify = (name: string): void => {
  for (const listener of listeners.get(name) ?? []) listener();
  channel?.postMessage(name);
};

// Lazily connects the cross-tab channel the first time a collection is used. Messages from other tabs
// re-notify local listeners only; they never re-post, so there is no echo loop.
const ensureChannel = (): void => {
  if (channel !== null || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<string>) => {
    for (const listener of listeners.get(event.data) ?? []) listener();
  };
};

// Returns a handle to one collection. Call at module scope so the React hook sees a stable object.
export const collection = <T>(name: string): Collection<T> => {
  ensureChannel();
  return {
    name,
    get: (key) => runRequest<T | undefined>(name, "readonly", (store) => store.get(key)),
    put: async (key, value) => {
      await runRequest(name, "readwrite", (store) => store.put(value, key));
      notify(name);
    },
    delete: async (key) => {
      await runRequest(name, "readwrite", (store) => store.delete(key));
      notify(name);
    },
    list: () => listEntries<T>(name),
    subscribe: (listener) => {
      const set = listeners.get(name) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(name, set);
      return () => {
        set.delete(listener);
      };
    },
  };
};

// Live list of a collection's entries. `undefined` until the first load (or if IndexedDB is unavailable).
export const useCollection = <T>(store: Collection<T>): Entry<T>[] | undefined => {
  const [entries, setEntries] = useState<Entry<T>[]>();

  useEffect(() => {
    let alive = true;
    const load = (): void => {
      store
        .list()
        .then((next) => {
          if (alive) setEntries(next);
        })
        .catch((err: unknown) => console.warn(`[store] ${store.name} load failed`, err));
    };
    load();
    const unsubscribe = store.subscribe(load);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [store]);

  return entries;
};
