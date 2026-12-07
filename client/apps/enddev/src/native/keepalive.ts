// Foreground service of the Android app: runs while the Slave is paired with a server or holds toys, so
// Android keeps the process, Wi-Fi and Bluetooth alive with the screen off. Its ongoing notification shows the state.

export type LinkState = "unpaired" | "connecting" | "linked" | "disconnected" | "replaced";
export type KeepAliveInput = { paired: boolean; status: LinkState; host: string | null; toys: number };
export type Notice = { title: string; text: string };
export type NoticeText = {
  title: string;
  linked: (host: string) => string;
  reconnecting: string;
  replaced: string;
  toys: (count: number) => string;
};

// What the notification says, or null when the service should not run.
export const keepAliveNotice = (input: KeepAliveInput, text: NoticeText): Notice | null => {
  if (!input.paired && input.toys === 0) return null;
  const parts: string[] = [];
  if (input.paired) {
    if (input.status === "linked") parts.push(input.host ? text.linked(input.host) : text.linked(""));
    else if (input.status === "replaced") parts.push(text.replaced);
    else parts.push(text.reconnecting);
  }
  if (input.toys > 0 || !input.paired) parts.push(text.toys(input.toys));
  return { title: text.title, text: parts.join(" · ") };
};

export type KeepAliveService = {
  start: (options: Notice & { stopLabel?: string }) => Promise<void>;
  update: (options: Notice) => Promise<void>;
  stop: () => Promise<void>;
};

// Starts, updates and stops the service as the notice changes. Calls are serialised so they reach the plugin in order.
export class KeepAliveController {
  private running = false;
  private shown: Notice | null = null;
  private chain: Promise<void> = Promise.resolve();
  constructor(private service: KeepAliveService, private stopLabel: () => string) {}

  get active() { return this.running; }

  apply = (notice: Notice | null): Promise<void> => {
    const run = async () => {
      if (!notice) {
        if (!this.running) return;
        this.running = false;
        this.shown = null;
        await this.service.stop();
        return;
      }
      if (!this.running) {
        this.running = true;
        this.shown = notice;
        try {
          await this.service.start({ ...notice, stopLabel: this.stopLabel() });
        } catch (error) {
          // Not running after all: the next change tries again.
          this.running = false;
          this.shown = null;
          throw error;
        }
        return;
      }
      if (this.shown?.title === notice.title && this.shown.text === notice.text) return;
      this.shown = notice;
      await this.service.update(notice);
    };
    this.chain = this.chain.then(run).catch((error: unknown) => console.warn("[keepalive]", error));
    return this.chain;
  };
}
