// Secret per tab and saved server, sent as `hello.session`. The server derives this master's id from it, so the id (and
// with it the ballots already cast) survives reconnects and reloads of the tab. sessionStorage keeps it per tab: two
// tabs are two masters. A duplicated tab copies it; the server then closes the older socket with 4000 "replaced" and
// that tab picks a new session (rotateMasterSession).

const KEY_PREFIX = "hb.master-session.";
const memory = new Map<string, string>();

const randomSession = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const storage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

const store = (serverId: string, session: string) => {
  memory.set(serverId, session);
  try {
    storage()?.setItem(KEY_PREFIX + serverId, session);
  } catch {
    // Storage full or blocked: the in-memory copy still covers reconnects.
  }
};

export const masterSession = (serverId: string): string => {
  let saved: string | null = null;
  try {
    saved = storage()?.getItem(KEY_PREFIX + serverId) ?? null;
  } catch {
    saved = null;
  }
  const session = saved && /^[0-9a-f]{32}$/.test(saved) ? saved : memory.get(serverId) ?? randomSession();
  store(serverId, session);
  return session;
};

export const rotateMasterSession = (serverId: string): string => {
  const session = randomSession();
  store(serverId, session);
  return session;
};
