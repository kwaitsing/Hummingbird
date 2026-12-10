import { serverNow } from "@hummingbird/core/clock";
import { t } from "../i18n";
import { COVER_EDGE, PHOTO_EDGE, processImage } from "./image";
import { LockClient } from "./lock";
import type { TaskStatus, Wire } from "./protocol";

// Profile mode: the welcome carried a private HTTP ID (`bridgeHttp`). Hubs and, on current servers, direct channels
// require a slave profile (name and cover) before toys are announced. Group features (photos, tasks, locks,
// punishment) need a hub: the welcome then also carried a bridge id. The profile is kept in IndexedDB and re-sent on
// every welcome, because the server gives each link a new ID and holds covers and photos in memory only.
export const NAME_MAX = 32;
export const parseName = (value: string): string | null => {
  const name = value.trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= NAME_MAX ? name : null;
};

// Optional profile description shown to the masters: trimmed, CRLF/CR become LF, at most 200 code points (0 clears it).
// Same rules as the server's parseBridgeDescription.
export const DESCRIPTION_MAX = 200;
export const parseDescription = (value: string): string | null => {
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (/[\u0000-\u0008\u000B-\u001F\u007F]/.test(text)) return null;
  return Array.from(text).length <= DESCRIPTION_MAX ? text : null;
};

/** Notification tags: one for the open photo request, one per task. */
export const PHOTO_ALERT = "photo";
export const taskAlertTag = (id: string) => `task-${id}`;

export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export interface StoredProfile {
  name: string | null;
  cover: Blob | null;
  /** Optional; profiles stored before descriptions existed have none. */
  description?: string;
}

// Where the profile is kept between sessions. The app supplies an IndexedDB-backed store; tests supply a memory one.
export interface ProfileStore {
  get: () => Promise<StoredProfile | undefined>;
  put: (profile: StoredProfile) => Promise<void>;
}

export interface PhotoRequest {
  id: string;
  deadline: number;
  /** An upload is in flight. */
  sending: boolean;
  /** The photo is uploaded and the controllers are voting. */
  sent: boolean;
}

export interface SlaveTask {
  id: string;
  text: string;
  status: TaskStatus;
  /** Delivery time (ms). */
  assignedAt: number | null;
  /** Due time (ms), or null without a time limit. */
  due: number | null;
  /** A proof photo is stored on the server (set from the upload on). Older servers omit it. */
  photo?: boolean;
  /** End of the masters' review of the proof photo (ms), or null/undefined before the upload. */
  reviewDeadline?: number | null;
}

// Known upload statuses of the server's bridge routes; anything else shows the status code.
const failureText = (status: number): string => {
  if (status === 409) return t("tooLate");
  if (status === 404) return t("slaveNotFound");
  if (status === 413) return t("imageTooLarge");
  if (status === 415) return t("unsupportedImage");
  return t("uploadFailed", { status });
};

const vibrate = (pattern: number[]) => {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try { navigator.vibrate(pattern); } catch { /* Vibration is a hint; some browsers refuse it. */ }
  }
};

export class Hub {
  /** This slave's public id; null while unlinked and on older servers' direct channels. */
  bridgeId: string | null = null;
  /** The one slave of a single channel: a hub limited to one slave, with no group name or description to show. */
  single = false;
  /** Private per-connection HTTP capability; never shared with Masters. Null while unlinked and on older servers'
   * direct channels, which have no slave profile. */
  private bridgeHttp: string | null = null;
  /** Name of the hub channel (set on the server dashboard). Null on direct channels, while unlinked, or from older servers. */
  hubName: string | null = null;
  /** Description of the hub channel (set on the server dashboard). Null like `hubName`; "" when the hub has none. */
  hubDescription: string | null = null;
  /** The server requires a profile (name and cover) on this link before its toys are announced. */
  get profileRequired(): boolean {
    return this.bridgeHttp !== null;
  }
  name: string | null = null;
  /** This slave's profile description for the masters ("" when none). */
  description = "";
  cover: Blob | null = null;
  profileReady = false;
  onProfileReady: () => void = () => {};
  request: PhotoRequest | null = null;
  /** Punishment end time in ms, or null. */
  punishing: number | null = null;
  /** Tasks the masters voted to give this slave, oldest first. */
  tasks: SlaveTask[] = [];
  /**
   * What the last link had, kept across a dropped connection: the server keeps a slave's place for a grace period, and a
   * hello with `resume` (the last private HTTP id) gets the same link back. Then the welcome has the same bridge id,
   * the task list comes back without "new task" alerts, and the re-sent photo request does not buzz again.
   */
  private previous: { bridgeId: string | null; bridgeHttp: string | null; tasks: SlaveTask[]; requestId: string | null } | null = null;
  /** The private HTTP id to resume with (`hello.resume`), or null. */
  get resumeId(): string | null {
    return this.previous?.bridgeHttp ?? null;
  }
  change: () => void = () => {};
  notify: (message: string) => void = () => {};
  /** System notification for what needs the slave while the app is in the background (see native/alerts.ts). */
  alert: (alert: { tag: string; title: string; text: string }) => void = () => {};
  private send: (message: Wire) => void = () => {};
  // HTTP base for this hub's bridge routes, e.g. https://host/bridge/<joinKey>. Null when unpaired.
  private base: () => string | null = () => null;
  /** Chastity lock of this slave (hub only). */
  readonly lock = new LockClient({
    send: (message) => this.send(message),
    base: () => this.base(),
    bridgeId: () => this.bridgeHttp,
    change: () => this.change(),
    notify: (message) => this.notify(message),
  });

  constructor(private store: ProfileStore) {}

  attach = (send: (message: Wire) => void, base: () => string | null) => {
    this.send = send;
    this.base = base;
  };

  load = async () => {
    const stored = await this.store.get();
    this.name = stored?.name ?? null;
    this.cover = stored?.cover ?? null;
    this.description = stored?.description ?? "";
    this.change();
  };

  private persist = () => this.store.put({ name: this.name, cover: this.cover, description: this.description }).catch((error) => this.notify(errorText(error)));

  // The profile frame: the name, plus the description (sent even when empty, so clearing it reaches the server).
  private sendProfile = () => {
    if (this.name !== null) this.send({ type: "profile", name: this.name, description: this.description });
  };

  // Called on every welcome. `bridgeId` is null for a direct channel; `bridgeHttp` is null without a profile.
  welcome = (bridgeId: string | null, hubName: string | null = null, bridgeHttp: string | null = null, hubDescription: string | null = null, single = false) => {
    this.coverUploaded = false;
    // The same link again (resumed within the server's grace period): its tasks come back; the server re-sends them,
    // as updates. A new link (new bridge id) starts with none.
    const resumed = this.previous !== null && bridgeHttp !== null && this.previous.bridgeHttp === bridgeHttp && this.previous.bridgeId === bridgeId;
    this.bridgeId = bridgeId;
    this.single = single;
    this.bridgeHttp = bridgeHttp;
    this.hubName = bridgeId === null ? null : hubName;
    this.hubDescription = bridgeId === null ? null : hubDescription;
    this.request = null;
    this.resumedRequestId = resumed ? this.previous?.requestId ?? null : null;
    this.punishing = null;
    this.tasks = resumed ? this.previous?.tasks ?? [] : [];
    this.previous = null;
    // The server sends the lock state right after the welcome.
    this.lock.reset();
    this.profileReady = false;
    this.change();
    if (bridgeHttp === null) return;
    this.sendProfile();
    if (this.cover) void this.uploadCover(this.cover).then(() => this.completeProfile()).catch((error) => this.notify(errorText(error)));
  };

  // Called when the link closes. Stored profile data stays; the link's state is kept aside in case it resumes.
  reset = () => {
    if (this.bridgeHttp !== null) {
      this.previous = { bridgeId: this.bridgeId, bridgeHttp: this.bridgeHttp, tasks: this.tasks, requestId: this.request?.id ?? null };
    }
    this.coverUploaded = false;
    this.bridgeId = null;
    this.single = false;
    this.bridgeHttp = null;
    this.hubName = null;
    this.hubDescription = null;
    this.profileReady = false;
    this.request = null;
    this.punishing = null;
    // Tasks belong to the server link: a new link (new bridge id) starts with none.
    this.tasks = [];
    this.lock.reset();
    this.change();
  };

  /** Paired with another server, or unpaired: there is no link to resume. */
  forgetResume = () => {
    this.previous = null;
    this.resumedRequestId = null;
  };

  // The photo request this slave had open before its link resumed; the server sends it again (with a new deadline).
  private resumedRequestId: string | null = null;

  handle = (m: Wire) => {
    if (this.lock.handle(m)) return;
    if (m.type === "photo.request") {
      const id = String(m.request);
      this.request = { id, deadline: Number(m.deadline), sending: false, sent: false };
      // A request re-sent after a resume was already announced.
      if (id !== this.resumedRequestId) {
        vibrate([300, 150, 300]);
        this.alert({ tag: PHOTO_ALERT, title: t("photoRequest"), text: t("alertPhotoRequest") });
      }
      this.resumedRequestId = null;
      this.change();
    } else if (m.type === "photo.timeout") {
      if (this.request?.id === m.request) {
        this.request = null;
        this.notify(t("timedOut"));
        this.change();
      }
    } else if (m.type === "verdict") {
      if (this.request?.id === m.request) this.request = null;
      this.notify(t(m.result === "approved" ? "approved" : "rejected"));
      this.change();
    } else if (m.type === "punish") {
      this.punishing = Number(m.until);
      this.change();
    } else if (m.type === "punish.end") {
      this.punishing = null;
      this.change();
    } else if (m.type === "task") {
      // Validated by parseLinkMessage.
      const task = m.task as SlaveTask;
      const previous = this.tasks.find((existing) => existing.id === task.id);
      this.tasks = previous ? this.tasks.map((existing) => (existing.id === task.id ? task : existing)) : [...this.tasks, task];
      if (!previous) {
        vibrate([200, 100, 200]);
        this.notify(t("newTask"));
        this.alert({ tag: taskAlertTag(task.id), title: t("newTask"), text: task.text });
      } else if (previous.status !== task.status && task.status === "done") {
        this.notify(t("taskApprovedNotice"));
      } else if (previous.status !== task.status && task.status === "failed") {
        // The punishment frame follows from the server.
        this.notify(t("taskFailedNotice"));
      }
      this.change();
    } else if (m.type === "hub.name") {
      // Also carries the hub description (validated by parseLinkMessage); older servers send only the name.
      if (this.bridgeId !== null) {
        this.hubName = String(m.name);
        if (typeof m.description === "string") this.hubDescription = m.description;
      }
      this.change();
    }
  };

  // Returns false when the name is not 1–32 characters. Re-sent to the server on every welcome.
  setName = (value: string): boolean => {
    const name = parseName(value);
    if (name === null) return false;
    this.name = name;
    void this.persist();
    if (this.bridgeHttp) this.sendProfile();
    this.change();
    this.completeProfile();
    return true;
  };

  // Returns false when the description is too long or has control characters. Saved locally, and sent with the name
  // (the server's profile frame needs one; without a name it goes out with the name later).
  setDescription = (value: string): boolean => {
    const description = parseDescription(value);
    if (description === null) return false;
    if (description === this.description) return true;
    this.description = description;
    void this.persist();
    if (this.bridgeHttp) this.sendProfile();
    this.change();
    return true;
  };

  private coverUploaded = false;
  private completeProfile = () => {
    if (!this.bridgeHttp || !this.name || !this.cover || !this.coverUploaded || this.profileReady) return;
    this.profileReady = true;
    this.onProfileReady();
    this.change();
  };

  // Preserve the full image; cover cards crop only for display.
  setCover = async (source: Blob) => {
    const image = await processImage(source, { square: false, edge: COVER_EDGE, preserveSize: true });
    this.cover = image;
    await this.persist();
    this.change();
    if (this.bridgeHttp) {
      await this.uploadCover(image);
      this.completeProfile();
    }
  };

  removeCover = async () => {
    this.profileReady = false;
    this.coverUploaded = false;
    this.cover = null;
    await this.persist();
    this.change();
    const base = this.base();
    if (!this.bridgeHttp || !base) return;
    const response = await fetch(`${base}/${this.bridgeHttp}/cover`, { method: "DELETE" });
    if (!response.ok) throw new Error(failureText(response.status));
  };

  private uploadCover = async (image: Blob) => {
    const base = this.base();
    if (!this.bridgeHttp || !base) return;
    const bridgeId = this.bridgeHttp;
    const response = await fetch(`${base}/${bridgeId}/cover`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: image });
    if (!response.ok) throw new Error(failureText(response.status));
    if (this.bridgeHttp === bridgeId) this.coverUploaded = true;
  };

  // Acknowledges a task. Updated locally at once; the server echoes the task.
  acknowledgeTask = (id: string) => {
    const task = this.tasks.find((candidate) => candidate.id === id);
    if (!task || task.status !== "assigned" || !this.bridgeId) return;
    this.send({ type: "task.ack", task: id });
    this.tasks = this.tasks.map((candidate) => (candidate.id === id ? { ...candidate, status: "acknowledged" } : candidate));
    this.change();
  };

  /** Id of the task whose proof photo is being uploaded, or null. */
  finishing: string | null = null;

  // Finishes a task by uploading its proof photo; the server starts the masters' review (any reject fails the task
  // and punishes) and echoes the task. Resolves true when the sheet can close (sent, or the task is gone or its proof
  // was already sent) and false on a retryable failure.
  finishTask = async (id: string, source: Blob): Promise<boolean> => {
    const base = this.base();
    const bridgeId = this.bridgeHttp;
    const task = this.tasks.find((candidate) => candidate.id === id);
    if (!task || (task.status !== "assigned" && task.status !== "acknowledged") || !bridgeId || !base) return true;
    if (this.finishing !== null) return false;
    this.finishing = id;
    this.change();
    try {
      const image = await processImage(source, { square: false, edge: PHOTO_EDGE });
      const response = await fetch(`${base}/${bridgeId}/task/${id}`, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: image });
      if (response.ok) {
        // The server's `task` frame (status "review", then the verdict) carries the state; nothing to guess here.
        return true;
      }
      if (response.status === 409 || response.status === 404) {
        this.notify(t("taskClosed"));
        return true;
      }
      this.notify(failureText(response.status));
      return false;
    } catch (error) {
      this.notify(errorText(error));
      return false;
    } finally {
      this.finishing = null;
      this.change();
    }
  };

  // The proof photo this slave sent for a task, or null.
  fetchTaskPhoto = async (id: string): Promise<Blob | null> => {
    const base = this.base();
    if (!this.bridgeHttp || !base) return null;
    const response = await fetch(`${base}/${this.bridgeHttp}/task/${id}`, { cache: "no-store" });
    return response.ok ? response.blob() : null;
  };

  // Rejects the open request. The server starts the punishment in reply.
  refuse = () => {
    const current = this.request;
    if (!current || current.sending) return;
    this.send({ type: "photo.reject", request: current.id });
    this.request = null;
    this.change();
  };

  // Processes and uploads the photo for the open request. The sheet stays open on a retryable failure.
  submit = async (source: Blob) => {
    const current = this.request;
    const base = this.base();
    const bridgeHttp = this.bridgeHttp;
    if (!current || current.sending || current.sent || !bridgeHttp || !base) return;
    if (serverNow() >= current.deadline) {
      this.request = null;
      this.notify(t("tooLate"));
      this.change();
      return;
    }
    current.sending = true;
    this.change();
    try {
      const image = await processImage(source, { square: false, edge: PHOTO_EDGE });
      const response = await fetch(`${base}/${bridgeHttp}/photo/${current.id}`, {
        method: "PUT",
        headers: { "content-type": "image/jpeg" },
        body: image,
      });
      if (this.request !== current) return;
      if (response.ok) {
        current.sending = false;
        current.sent = true;
      } else if (response.status === 409 || response.status === 404) {
        this.request = null;
        this.notify(t(response.status === 409 ? "tooLate" : "requestClosed"));
      } else {
        current.sending = false;
        this.notify(failureText(response.status));
      }
    } catch (error) {
      if (this.request === current) current.sending = false;
      this.notify(errorText(error));
    } finally {
      this.change();
    }
  };
}
