import { collection, type Collection } from "@hummingbird/core";

// The slave token: 32 random hex characters, created once per install and kept in IndexedDB. The bridge sends it in
// hello; the server keys the chastity lock by it (hashed), so the lock survives reconnects. It is a secret: whoever
// holds it owns this slave's lock state on the server.
let identity: Collection<string> | undefined;
const identityStore = () => (identity ??= collection<string>("identity"));

export const newSlaveToken = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

export const loadSlaveToken = async (): Promise<string> => {
  const store = identityStore();
  const existing = await store.get("slave");
  if (existing && /^[0-9a-f]{32}$/.test(existing)) return existing;
  const created = newSlaveToken();
  await store.put("slave", created);
  return created;
};
