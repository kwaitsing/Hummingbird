import { collection, newId, parsePairingUrl, type Pairing } from "@hummingbird/core";

// Saved index channels (server docs/INDEX.md). An index lists and creates temporary rooms; joining one saves the room
// as an ordinary server (lib/servers.ts), so the session pages work unchanged.
export interface SavedIndex {
  id: string;
  /** The index name from the server, or its host until the first listing. */
  name: string;
  /** Canonical ws(s)://host/index/<key>. */
  url: string;
  createdAt: number;
  lastUsed: number;
}
export const indexes = collection<SavedIndex>("indexes");

export const indexPairing = (saved: SavedIndex): Pairing | null => {
  const result = parsePairingUrl(saved.url, "index");
  return result.ok ? result.pairing : null;
};

/** Saves an index link, or returns the saved entry for the same index. Throws with a readable reason. */
export const addIndex = async (url: string): Promise<SavedIndex> => {
  const result = parsePairingUrl(url, "index");
  if (!result.ok) throw new Error(result.reason);
  const existing = (await indexes.list()).find(({ value }) => value.url === result.pairing.url);
  if (existing) return existing.value;
  const saved: SavedIndex = {
    id: newId(),
    name: result.pairing.host,
    url: result.pairing.url,
    createdAt: Date.now(),
    lastUsed: Date.now(),
  };
  await indexes.put(saved.id, saved);
  return saved;
};

/** Stores the server's index name and marks the index as used. Re-reads the entry, so concurrent edits are kept. */
export const touchIndex = async (id: string, name: string): Promise<void> => {
  const current = await indexes.get(id);
  if (!current || (current.name === name && Date.now() - current.lastUsed < 60_000)) return;
  await indexes.put(id, { ...current, name, lastUsed: Date.now() });
};
