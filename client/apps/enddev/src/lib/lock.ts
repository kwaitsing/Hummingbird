import { t } from "../i18n";
import { PHOTO_EDGE, processImage } from "./image";
import type { Wire } from "./protocol";

// Chastity lock (server docs/HUB.md "Chastity lock"). The lock lives on the server under this device's secret slave
// token, so it survives reconnects and restarts. The slave chooses the lock time (fixed once locked, but it can be
// extended). The masters decide whether it sees the countdown and may ask for an early opening. The password photo is
// uploaded once and is never shown here until the masters approve an opening request or the timer ends.

export type LockState = "setup" | "locked" | "open" | "unlocked";
export type OpenReason = "cleaning" | "temporary";

export interface SlaveLock {
  state: LockState;
  /** Unlock time (ms), or null in setup or while the countdown is hidden. */
  until: number | null;
  /** Chosen lock time in seconds (plus own extensions), or null until chosen. Required before locking. */
  duration: number | null;
  /** Whether the masters let this slave see the countdown. */
  visible: boolean;
  /** Whether the masters let this slave ask for an early opening. */
  earlyOpen: boolean;
  reason: OpenReason | null;
  /** The password photo can be fetched now (open or unlocked). */
  photo: boolean;
  photoVersion: number;
  /** This slave's open request while the masters vote on it. */
  request: { deadline: number; reason: OpenReason | null } | null;
}

const STATES = new Set<string>(["setup", "locked", "open", "unlocked"]);
const isReason = (value: unknown): value is OpenReason => value === "cleaning" || value === "temporary";
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

// Validates the `lock` field of a server `lock` frame. Undefined means malformed; null means no lock.
export const parseSlaveLock = (value: unknown): SlaveLock | null | undefined => {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.state !== "string" || !STATES.has(value.state)) return undefined;
  if (value.until !== null && !isTime(value.until)) return undefined;
  if (value.duration !== undefined && value.duration !== null && !isTime(value.duration)) return undefined;
  if (typeof value.visible !== "boolean" || typeof value.photo !== "boolean" || !isTime(value.photoVersion)) return undefined;
  if (value.reason !== null && !isReason(value.reason)) return undefined;
  // Optional for older servers, which always allowed open requests.
  if (value.earlyOpen !== undefined && typeof value.earlyOpen !== "boolean") return undefined;
  let request: SlaveLock["request"] = null;
  if (value.request !== null && value.request !== undefined) {
    if (!isRecord(value.request) || !isTime(value.request.deadline)) return undefined;
    request = { deadline: value.request.deadline, reason: isReason(value.request.reason) ? value.request.reason : null };
  }
  return {
    state: value.state as LockState,
    until: value.until as number | null,
    duration: typeof value.duration === "number" && value.duration > 0 ? value.duration : null,
    visible: value.visible,
    earlyOpen: value.earlyOpen !== false,
    reason: value.reason as OpenReason | null,
    photo: value.photo,
    photoVersion: value.photoVersion,
    request,
  };
};

export interface LockHost {
  send: (message: Wire) => void;
  /** HTTP base of this hub's bridge routes, or null when unpaired. */
  base: () => string | null;
  bridgeId: () => string | null;
  change: () => void;
  notify: (message: string) => void;
}

const uploadFailure = (status: number): string => {
  if (status === 409) return t("lockNotWaiting");
  if (status === 413) return t("imageTooLarge");
  if (status === 415) return t("unsupportedImage");
  return t("uploadFailed", { status });
};

export class LockClient {
  /** Sent in hello (see slave-token.ts). Null until loaded; without it the server offers no lock. */
  token: string | null = null;
  /** The server sent a `lock` frame on this link, so it supports locks for this slave. */
  supported = false;
  lock: SlaveLock | null = null;
  /** Temporary-open requests so far. Permanent: masters see this count on the slave's card. */
  openRequests = 0;
  uploading = false;

  constructor(private host: LockHost) {}

  /** A new link or no link: the server will send the state again after the next welcome. */
  reset = () => {
    this.supported = false;
    this.lock = null;
    this.uploading = false;
  };

  // Handles lock frames. Returns true when the frame was a lock frame.
  handle = (m: Wire): boolean => {
    if (m.type === "lock") {
      const lock = parseSlaveLock(m.lock);
      if (lock === undefined) return true;
      this.supported = true;
      this.lock = lock;
      this.openRequests = typeof m.openRequests === "number" ? m.openRequests : this.openRequests;
      this.host.change();
      return true;
    }
    if (m.type === "lock.verdict") {
      if (m.kind === "open") this.host.notify(t(m.result === "approved" ? "lockOpenApproved" : "lockOpenRejected"));
      // A master-proposed unlock: approval arrives as lock.unlocked; a rejection changes nothing for the slave.
      else if (m.kind === "extend" && m.result === "approved") {
        this.host.notify(typeof m.seconds === "number" ? t("lockExtendedBy", { minutes: Math.round(m.seconds / 60) }) : t("lockExtended"));
      }
      return true;
    }
    if (m.type === "lock.unlocked") {
      this.host.notify(t("lockUnlocked"));
      return true;
    }
    return false;
  };

  add = () => this.host.send({ type: "lock.add" });
  remove = () => this.host.send({ type: "lock.remove" });
  requestOpen = (reason: OpenReason) => this.host.send({ type: "lock.open", reason });
  /** Lock time in seconds. Only before the lock locks; the timer starts with the code photo. */
  setDuration = (seconds: number) => this.host.send({ type: "lock.settings", duration: seconds });
  /** Adds time to a locked or open lock. The server never lets the end time move earlier. */
  extend = (seconds: number) => this.host.send({ type: "lock.settings", extend: seconds });

  private url = (): string | null => {
    const base = this.host.base();
    const bridgeId = this.host.bridgeId();
    return base && bridgeId ? `${base}/${bridgeId}/lock` : null;
  };

  // Uploads the password photo. The server locks the lock on success. Returns true on success.
  upload = async (source: Blob): Promise<boolean> => {
    const url = this.url();
    if (!url || this.uploading) return false;
    this.uploading = true;
    this.host.change();
    try {
      const image = await processImage(source, { square: false, edge: PHOTO_EDGE });
      const response = await fetch(url, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: image });
      if (!response.ok) {
        this.host.notify(uploadFailure(response.status));
        return false;
      }
      return true;
    } catch (error) {
      this.host.notify(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      this.uploading = false;
      this.host.change();
    }
  };

  // The password photo, available only while the lock is open or unlocked.
  fetchPhoto = async (): Promise<Blob | null> => {
    const url = this.url();
    if (!url || !this.lock?.photo) return null;
    const response = await fetch(url, { cache: "no-store" });
    return response.ok ? response.blob() : null;
  };
}
