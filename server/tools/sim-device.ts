#!/usr/bin/env bun
// Hummingbird reference end-device simulator (Hummingbird device protocol v1, see docs/PROTOCOL.md).
//
// Usage: bun run tools/sim-device.ts <ws-url> [protocol] [identifier]
// Example: bun run tools/sim-device.ts ws://localhost:3000/device/<deviceKey> lovense P
//
// Uses only Bun's built-in WebSocket. Simulates one device with id "sim-1".

const DEVICE_ID = "sim-1";
const AGENT = "Hummingbird-sim/1.0 (bun)";
const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;
const SCAN_FINISH_DELAY_MS = 1000;
const CLOSE_CHANNEL_GONE = 4002;

// Fields the simulator reads from server frames. Only the ones it uses are listed.
interface ServerMessage {
  type: string;
  v?: number;
  config?: string;
  index?: number;
  name?: string;
  features?: unknown[];
  id?: string;
  feature?: number;
  output?: string;
  value?: number;
  duration?: number;
  input?: string;
  req?: number;
  message?: string;
  code?: string;
  ref?: string;
  bridgeHttp?: string;
}

// Masters only see a slave with a name and a cover, so the simulator sets both before announcing its device.
const PROFILE_NAME = "Simulator";
// A 1×1 PNG.
const COVER = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="),
  c => c.charCodeAt(0),
);

// PUT /bridge/<deviceKey>/<bridgeHttp>/cover on the server of the device URL.
const uploadCover = async (bridgeHttp: string) => {
  const device = new URL(url!);
  const deviceKey = device.pathname.split("/").filter(Boolean).at(-1);
  const http = `${device.protocol === "wss:" ? "https:" : "http:"}//${device.host}`;
  const response = await fetch(`${http}/bridge/${deviceKey}/${bridgeHttp}/cover`, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: COVER,
  });
  if (!response.ok) throw new Error(`cover upload failed: HTTP ${response.status}`);
};

const [, , url, protocol = "lovense", identifier = "P"] = process.argv;

if (!url || url === "-h" || url === "--help") {
  console.error("usage: bun run tools/sim-device.ts <ws-url> [protocol] [identifier]");
  process.exit(url ? 0 : 1);
}

let backoffMs = INITIAL_BACKOFF_MS;
let stopping = false;
let socket: WebSocket | null = null;
let scanTimer: ReturnType<typeof setTimeout> | undefined;

const log = (tag: string, message: string) => {
  const time = new Date().toISOString().slice(11, 23);
  console.log(`${time} ${tag.padEnd(8)} ${message}`);
};

const sendFrame = (frame: Record<string, unknown>) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
};

const handleMessage = (message: ServerMessage) => {
  switch (message.type) {
    case "welcome":
      backoffMs = INITIAL_BACKOFF_MS;
      log("welcome", `protocol v${message.v}, device config ${message.config}`);
      sendFrame({ type: "profile", name: PROFILE_NAME });
      if (!message.bridgeHttp) {
        // Older servers have no slave profile on direct channels.
        sendFrame({ type: "device.add", id: DEVICE_ID, protocol, identifier, name: `Sim ${protocol} ${identifier}` });
        break;
      }
      uploadCover(message.bridgeHttp).then(
        () => {
          log("profile", `"${PROFILE_NAME}" with cover`);
          sendFrame({ type: "device.add", id: DEVICE_ID, protocol, identifier, name: `Sim ${protocol} ${identifier}` });
        },
        (error: unknown) => log("error", error instanceof Error ? error.message : String(error)),
      );
      break;
    case "device.added":
      log("added", `index=${message.index} name="${message.name}" features=${message.features?.length ?? 0}`);
      break;
    case "output": {
      const duration = message.duration != null ? ` duration=${message.duration}ms` : "";
      log("output", `feature=${message.feature} ${message.output}=${message.value}${duration}`);
      break;
    }
    case "stop":
      log("stop", message.id ? `device ${message.id}` : "all devices");
      break;
    case "input.read":
      if (message.input === "battery") {
        const batteryLevel = 50 + Math.floor(Math.random() * 51);
        log("read", `feature=${message.feature} battery -> ${batteryLevel}`);
        sendFrame({
          type: "input.reading",
          req: message.req,
          id: DEVICE_ID,
          feature: message.feature,
          input: "battery",
          value: [batteryLevel],
        });
      } else {
        log("read", `feature=${message.feature} ${message.input} unsupported`);
        sendFrame({
          type: "input.error",
          req: message.req,
          id: DEVICE_ID,
          message: `unsupported input: ${message.input}`,
        });
      }
      break;
    case "input.subscribe":
    case "input.unsubscribe":
      log(message.type === "input.subscribe" ? "sub" : "unsub", `feature=${message.feature} ${message.input}`);
      break;
    case "scan.start":
      log("scan", "started, finishing in 1s");
      clearTimeout(scanTimer);
      scanTimer = setTimeout(() => {
        log("scan", "finished");
        sendFrame({ type: "scan.finished" });
      }, SCAN_FINISH_DELAY_MS);
      break;
    case "scan.stop":
      log("scan", "stopped");
      clearTimeout(scanTimer);
      break;
    case "ping":
      sendFrame({ type: "pong" });
      break;
    case "pong":
      break;
    case "error":
      log("error", `${message.code}: ${message.message}${message.ref ? ` (ref ${message.ref})` : ""}`);
      break;
    default:
      log("unknown", JSON.stringify(message));
  }
};

const connect = () => {
  log("connect", url);
  const ws = new WebSocket(url);
  socket = ws;

  ws.onopen = () => {
    log("open", "sending hello");
    sendFrame({ type: "hello", v: 1, agent: AGENT });
  };

  ws.onmessage = event => {
    const text = String(event.data);
    let message: ServerMessage;
    try {
      message = JSON.parse(text) as ServerMessage;
    } catch {
      log("error", `invalid JSON from server: ${text}`);
      sendFrame({ type: "error", code: "bad_message", message: "invalid JSON", ref: "unknown" });
      return;
    }
    handleMessage(message);
  };

  ws.onclose = event => {
    if (socket === ws) socket = null;
    clearTimeout(scanTimer);
    log("closed", `code=${event.code} reason=${event.reason || "-"}`);
    if (stopping) return;
    if (event.code === CLOSE_CHANNEL_GONE) {
      log("exit", "channel deleted or key rotated (4002), not reconnecting");
      process.exit(0);
    }
    log("retry", `reconnecting in ${backoffMs / 1000}s`);
    setTimeout(connect, backoffMs);
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  };
};

process.on("SIGINT", () => {
  stopping = true;
  sendFrame({ type: "device.remove", id: DEVICE_ID });
  socket?.close(1000, "simulator stopped");
  setTimeout(() => process.exit(0), 100);
});

connect();
