import { APP_VERSION, collection, loadServerVersion, parsePairingUrl, setServerVersion, shareLink } from "@hummingbird/core";
import { serverClock } from "@hummingbird/core/clock";
import { t } from "../i18n";
import { Bridge } from "./bridge";
import { Hub } from "./hub";
import { MAX_MESSAGE_BYTES, parseLinkMessage, type Wire } from "./protocol";
import { awaitingPong, heartbeatStep, newHeartbeat, TICK_MS, type HeartbeatState } from "./heartbeat";
import { sleep as platformSleep, type Sleep } from "../native/platform";

export const links = collection<string>("link");
export type LinkStatus = "unpaired" | "connecting" | "linked" | "disconnected" | "replaced";
export type ControllerLink = { wsUrl: string; link: string };
type ControllerReply = { key: string; app: string | null; origin: string | null };
// Settles one pending controller.request with the next controller reply, or with an error.
type ControllerWaiter = (outcome: ControllerReply | Error) => void;
const CONTROLLER_TIMEOUT_MS = 5000;
export class Link {
  status: LinkStatus = "unpaired";
  url?: string;
  private ws?: WebSocket;
  private heartbeat?: HeartbeatState;
  // Pending reconnect: its token, and the function that reopens the socket. Bumping the token cancels the wait.
  private retryToken = 0;
  private retry?: () => void;
  private attempt = 0;
  private generation = 0;
  private controllerWaiters = new Set<ControllerWaiter>();
  change: () => void = () => {};
  constructor(private bridge: Bridge, private hub: Hub, private sleep: Sleep = platformSleep) {
    bridge.reconnectAllowed = () => this.url !== undefined;
    bridge.send = (message) => {
      if (hub.profileRequired && !hub.profileReady && message.type === "device.add") return;
      this.send(message);
    };
    hub.attach(this.send, this.bridgeBase);
    hub.onProfileReady = () => bridge.announceAll();
  }
  // Bridge routes live under the device key of this link (a hub's join key).
  private bridgeBase = (): string | null => {
    if (!this.url) return null;
    const result = parsePairingUrl(this.url, "device");
    if (!result.ok) return null;
    const device = new URL(result.pairing.url);
    return `${device.protocol === "wss:" ? "https:" : "http:"}//${device.host}/bridge/${result.pairing.key}`;
  };
  refreshVersion = async () => {
    if (!this.url) return;
    const url = new URL(this.url); url.protocol = url.protocol === "wss:" ? "https:" : "http:"; url.pathname = "/healthz"; url.search = "";
    await loadServerVersion(url.toString());
  };
  pair = async (input: string) => {
    const result = parsePairingUrl(input, "device");
    if (!result.ok) throw new Error(result.reason);
    await links.put("server", result.pairing.url); this.connect(result.pairing.url);
  };
  restore = async () => { const generation = this.generation; const url = await links.get("server"); if (url && generation === this.generation) this.connect(url); };
  unpair = async () => { this.stopLocal(); this.generation++; this.cancelRetry(); this.ws?.close(); this.ws = undefined; this.heartbeat = undefined; this.url = undefined; this.status = "unpaired"; setServerVersion(null); this.failControllerWaiters(t("notLinked")); this.hub.reset(); this.hub.forgetResume(); this.bridge.forgetLostToys(); await links.delete("server"); this.change(); };
  // Asks the bridge's channel for its controller key and returns a pairing address and a shareable link.
  requestController = () => new Promise<ControllerLink>((resolve, reject) => {
    const url = this.url;
    if (this.status !== "linked" || !url) { reject(new Error(t("notLinked"))); return; }
    const waiter: ControllerWaiter = (outcome) => {
      clearTimeout(timer);
      this.controllerWaiters.delete(waiter);
      if (outcome instanceof Error) { reject(outcome); return; }
      try { resolve(this.controllerLink(url, outcome)); } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); }
    };
    const timer = setTimeout(() => waiter(new Error(t("masterTimeout"))), CONTROLLER_TIMEOUT_MS);
    this.controllerWaiters.add(waiter);
    this.send({ type: "controller.request" });
  });
  private controllerLink = (deviceUrl: string, reply: ControllerReply): ControllerLink => {
    // The server's PUBLIC_URL when it has one, otherwise the host this slave is connected to.
    const device = new URL(deviceUrl);
    const base = reply.origin ?? `${device.protocol}//${device.host}`;
    const parsed = parsePairingUrl(`${base}/control/${reply.key}`, "control");
    if (!parsed.ok) throw new Error(parsed.reason);
    const wsUrl = parsed.pairing.url;
    // A plain http(s) link: scanned with a phone camera, the server redirects it into the Master app.
    return { wsUrl, link: shareLink(parsed.pairing) };
  };
  private answerController = (m: Wire) => {
    const reply: ControllerReply = {
      key: String(m.key),
      app: typeof m.app === "string" ? m.app : null,
      origin: typeof m.origin === "string" ? new URL(m.origin).origin : null,
    };
    for (const waiter of [...this.controllerWaiters]) waiter(reply);
  };
  private failControllerWaiters = (reason: string) => {
    for (const waiter of [...this.controllerWaiters]) waiter(new Error(reason));
  };
  stopLocal = () => { void this.bridge.stop().catch((error) => console.error("Local stop failed", error)); };
  resume = () => { if (this.status === "replaced" && this.url) this.connect(this.url); };
  private cancelRetry = () => { this.retryToken++; this.retry = undefined; };
  // Reconnects now instead of waiting out the backoff (network back, app in front again).
  reconnectNow = () => {
    const retry = this.retry;
    if (this.status !== "disconnected" || !retry) return;
    this.cancelRetry();
    this.attempt = 0;
    retry();
  };
  // The network changed or the app came back: a linked socket may be half-open, so ping it now;
  // a disconnected one retries at once.
  probe = () => {
    if (this.status === "disconnected") { this.reconnectNow(); return; }
    const heartbeat = this.heartbeat;
    if (this.status !== "linked" || !heartbeat || awaitingPong(heartbeat)) return;
    heartbeat.lastPing = Date.now();
    this.send({ type: "ping" });
  };
  networkChanged = (connected: boolean) => { if (connected) this.probe(); };
  connect = (url: string) => {
    const result = parsePairingUrl(url, "device"); if (!result.ok) return;
    if (this.ws) this.stopLocal();
    this.hub.reset();
    // Another server or pairing: nothing to resume there.
    this.hub.forgetResume();
    serverClock.reset();
    const generation = ++this.generation; this.cancelRetry(); this.ws?.close(); this.url = result.pairing.url; this.attempt = 0;
    void this.refreshVersion();
    const open = () => {
      if (generation !== this.generation || !this.url) return;
      this.status = "connecting"; this.change();
      const ws = new WebSocket(this.url); this.ws = ws;
      const heartbeat = newHeartbeat(Date.now()); this.heartbeat = heartbeat;
      let helloAt = Date.now();
      void this.beat(ws, heartbeat, () => { ws.onclose = null; ws.onmessage = null; ws.close(); lost(ws, 1006); });
      ws.onopen = () => { helloAt = Date.now(); if (generation === this.generation && this.ws === ws) this.send({ type: "hello", v: 1, agent: `Hummingbird-enddev/${APP_VERSION} ${navigator.userAgent.slice(0, 75)}`.slice(0, 128), ...(this.hub.lock.token ? { slave: this.hub.lock.token } : {}), ...(this.hub.resumeId ? { resume: this.hub.resumeId } : {}) }); };
      ws.onmessage = (event) => {
        if (generation !== this.generation || this.ws !== ws) return;
        const receivedAt = Date.now();
        heartbeat.lastSeen = receivedAt;
        const m = parseLinkMessage(event.data);
        if (!m) { ws.close(4003, "bad message"); return; }
        // Server time in welcome and pong: deadlines and countdowns follow the server's clock, like the masters'.
        if (typeof m.now === "number" && m.type === "welcome") serverClock.note(m.now, helloAt, receivedAt);
        else if (typeof m.now === "number" && m.type === "pong" && heartbeat.lastPing !== null) serverClock.note(m.now, heartbeat.lastPing, receivedAt);
          if (m.type === "welcome" && m.v === 1) { heartbeat.ready = true; this.status = "linked"; this.attempt = 0; this.change(); this.hub.welcome(typeof m.bridge === "string" ? m.bridge : null, typeof m.name === "string" ? m.name : null, typeof m.bridgeHttp === "string" ? m.bridgeHttp : null, typeof m.description === "string" ? m.description : null, m.single === true); if (!this.hub.profileRequired) this.bridge.announceAll(); this.bridge.reconnectLostToys(); }
          else if (m.type === "ping") this.send({ type: "pong" });
          else if (m.type === "error") console.error("Server error", m.code, m.message);
          else if (m.type === "controller") this.answerController(m);
          else if (this.status === "linked") { this.hub.handle(m); void this.bridge.handle(m).catch(console.error); }
      };
      ws.onclose = (event) => lost(ws, event.code);
    };
    // The socket closed, or the heartbeat gave up on it.
    const lost = (ws: WebSocket, code: number) => {
      if (generation !== this.generation || this.ws !== ws) return;
      this.ws = undefined; this.heartbeat = undefined;
      this.stopLocal();
      this.hub.reset();
      this.failControllerWaiters(t("linkClosed"));
      if (code === 4002) { void this.unpair(); return; }
      this.status = code === 4000 ? "replaced" : "disconnected"; this.change();
      if (code === 4000) return;
      const delay = Math.min(30000, 1000 * 2 ** Math.min(this.attempt++, 5));
      const token = ++this.retryToken;
      this.retry = open;
      void this.sleep(delay).then(() => { if (token === this.retryToken) { this.retry = undefined; open(); } });
    };
    open();
  };
  // Liveness loop of one socket; ends when that socket is replaced or closed.
  private beat = async (ws: WebSocket, heartbeat: HeartbeatState, dead: () => void) => {
    while (this.ws === ws) {
      await this.sleep(TICK_MS);
      if (this.ws !== ws) return;
      const step = heartbeatStep(heartbeat, Date.now());
      if (step === "ping") { heartbeat.lastPing = Date.now(); this.send({ type: "ping" }); }
      else if (step === "timeout") { console.warn("[link] no reply from the server; reconnecting"); dead(); return; }
    }
  };
  send = (message: Record<string, unknown>) => { const text = JSON.stringify(message); if (this.ws?.readyState === WebSocket.OPEN && new TextEncoder().encode(text).length <= MAX_MESSAGE_BYTES) this.ws.send(text); };
  dispose = () => { this.generation++; this.cancelRetry(); this.ws?.close(); this.ws = undefined; this.heartbeat = undefined; this.hub.reset(); this.failControllerWaiters(t("linkClosed")); };
}
