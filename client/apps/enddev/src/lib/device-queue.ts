const timeoutDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Job = {
  run: () => Promise<void>;
  resolve: (sent: boolean) => void;
  reject: (error: unknown) => void;
};

// One outstanding operation per toy. Pending slider values replace older values
// for that feature, rather than building a FIFO of obsolete motor commands.
export class DeviceQueue {
  private pending = new Map<string, Job>();
  private busy = false;
  private closed = false;
  private nextAt = 0;
  // Token of the current pacing wait; clearing it makes that wait a no-op when it ends.
  private timer?: object;
  // `delay` waits between commands; the Android app passes a native timer (JS timers are throttled with the screen off).
  constructor(private gap: number, private delay: (ms: number) => Promise<void> = timeoutDelay) {}

  submit = (key: string, run: () => Promise<void>): Promise<boolean> => {
    if (this.closed) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      this.pending.get(key)?.resolve(false);
      this.pending.set(key, { run, resolve, reject });
      this.pump();
    });
  };

  stop = (run: () => Promise<void>) => {
    this.clear();
    return this.submit("stop", run);
  };

  dispose = () => {
    this.closed = true;
    this.clear();
  };

  private clear = () => {
    this.timer = undefined;
    for (const job of this.pending.values()) job.resolve(false);
    this.pending.clear();
  };

  private pump = () => {
    if (this.closed || this.busy || this.timer || !this.pending.size) return;
    const key = this.pending.has("stop") ? "stop" : this.pending.keys().next().value!;
    const wait = key === "stop" ? 0 : Math.max(0, this.nextAt - performance.now());
    if (wait > 0) {
      const timer = {};
      this.timer = timer;
      void this.delay(wait).then(() => {
        if (this.timer !== timer) return;
        this.timer = undefined;
        this.pump();
      });
      return;
    }
    const job = this.pending.get(key)!;
    this.pending.delete(key);
    this.busy = true;
    void (async () => {
      try {
        await job.run();
        job.resolve(!this.closed);
      } catch (error) {
        job.reject(error);
      } finally {
        this.busy = false;
        this.nextAt = performance.now() + this.gap;
        this.pump();
      }
    })();
  };
}

// DSJM is identified by the engine as Roselex/Ankni. Use a conservative
// 5 updates/sec ceiling there, 10 elsewhere, or a slower advertised interval.
export const commandGap = (name: string, advertised?: number): number =>
  Math.max(/dsjm|roselex|ankni/i.test(name) ? 200 : 100,
    Number.isFinite(advertised) ? Math.max(0, advertised!) : 0);
