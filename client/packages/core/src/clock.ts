// Server clock estimate. Vote deadlines, punishments and lock times are server timestamps; a phone whose clock is off
// by a few seconds would otherwise close a 5 s photo vote early or never show a task ballot.
// The server sends its time in `welcome.now` and `pong.now`. Each sample gives offset = server - local midpoint of the
// round trip; the sample with the shortest round trip among the last few is the most accurate and is used.

const KEEP_SAMPLES = 8;

export interface ClockSample { offset: number; rtt: number }

export class ServerClock {
  private samples: ClockSample[] = [];
  private current = 0;

  /** `sentAt`/`receivedAt` are local times (ms) of the request and the reply; without a request use the reply for both. */
  note(serverNow: number, sentAt: number, receivedAt: number): void {
    if (!Number.isFinite(serverNow) || receivedAt < sentAt) return;
    const rtt = receivedAt - sentAt;
    this.samples = [...this.samples, { offset: serverNow - (sentAt + rtt / 2), rtt }].slice(-KEEP_SAMPLES);
    this.current = this.samples.reduce((best, sample) => (sample.rtt < best.rtt ? sample : best)).offset;
  }

  /** Server time minus local time (ms). */
  get offset(): number {
    return this.current;
  }

  /** Forgets the samples (another server). */
  reset(): void {
    this.samples = [];
    this.current = 0;
  }

  now(local = Date.now()): number {
    return local + this.current;
  }
}

// Each app talks to one server at a time (the Master's session route, the Slave's link), so one clock is enough.
export const serverClock = new ServerClock();

/** Current server time (ms), estimated. */
export const serverNow = (): number => serverClock.now();
