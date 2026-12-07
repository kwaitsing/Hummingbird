// Retries a silent scan while a toy that dropped out is still missing. Delays double from 2 s up to 30 s.
// Android app only: the browser's Web Bluetooth chooser cannot be opened without a user gesture.

export const FIRST_DELAY_MS = 2_000;
export const MAX_DELAY_MS = 30_000;

export type ReconnectDeps = {
  /** One silent scan; resolves when that scan is over. Errors are ignored. */
  attempt: () => Promise<void>;
  /** A lost toy is still missing. */
  missing: () => boolean;
  /** Reconnecting is allowed now (e.g. the app is paired with a server). */
  active: () => boolean;
  sleep: (ms: number) => Promise<void>;
};

export class ToyReconnector {
  private running = false;
  constructor(private deps: ReconnectDeps) {}

  get busy() { return this.running; }

  // Starts the retry loop unless it is already running. Call when a toy is lost or reconnecting becomes allowed.
  kick = () => {
    if (this.running || !this.wanted()) return;
    this.running = true;
    void this.loop().finally(() => { this.running = false; });
  };

  private wanted = () => this.deps.missing() && this.deps.active();

  private loop = async () => {
    let delay = FIRST_DELAY_MS;
    while (this.wanted()) {
      await this.deps.sleep(delay);
      if (!this.wanted()) return;
      try { await this.deps.attempt(); } catch { /* next round */ }
      delay = Math.min(MAX_DELAY_MS, delay * 2);
    }
  };
}
