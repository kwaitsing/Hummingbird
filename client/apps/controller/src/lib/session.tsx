import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { APP_VERSION, loadServerVersion, useBusyWhile, useWakeLock } from "@hummingbird/core";
import {
  batteryPercent,
  isBattery,
  CLOSE_CHANNEL_GONE,
  controlUrl,
  decodeFrame,
  httpOrigin,
  levelToValue,
  parseDevices,
  parseWelcome,
  PROTOCOL_VERSION,
  ReadTracker,
  type ControlDevice,
} from "./control";
import { createPlayer } from "./player";
import { applyServerName, findIndexRoom, servers, touchServer, type Server } from "./servers";
import type { Pattern } from "./patterns";
import { awaitingPong, heartbeatStep, newHeartbeat, TICK_MS, type HeartbeatState } from "./heartbeat";
import { serverClock } from "./clock";
import { masterSession, rotateMasterSession } from "./master-session";

const AGENT = `Hummingbird Master/${APP_VERSION}`;
const BATTERY_MS = 60_000;
// The server closed this socket because a newer one uses the same master session (a duplicated tab).
const CLOSE_REPLACED = 4000;
// Minimum gap between two output frames for the same device.
const OUTPUT_GAP_MS = 50;
// After a local change, levels from the server (other masters, or the echo of our own) are ignored this long, so a
// slider being dragged does not jump back.
const LOCAL_HOLD_MS = 600;

export interface OutputTarget { key: string; deviceIndex: number; featureIndex: number; output: string; label: string }
export interface SessionApi {
  status: "connecting" | "connected" | "disconnected";
  targets: OutputTarget[];
  selected: string[];
  setSelected: (keys: string[]) => void;
  setLevel: (key: string, level: number) => void;
  stopAll: () => Promise<void>;
}
interface TargetDetails extends OutputTarget { deviceName: string; min: number; max: number }
interface FullSession extends SessionApi {
  details: TargetDetails[]; batteries: Record<number, number>; server?: Server;
  unavailable: boolean; notFound: boolean; levels: Record<string, number>;
  play: (key: string, pattern: Pattern, speed: number) => void;
  stopPattern: (key: string) => void;
  /** Ends a pattern without sending a level. */
  cancelPattern: (key: string) => void; playing: Map<string, { pattern: Pattern; speed: number }>;
}

// The raw controller socket, shared with the hub layer (lib/hub.tsx) so a channel needs only one connection.
export type FrameListener = (frame: Record<string, unknown>) => void;
export interface ControlChannel {
  /** Channel kind from the last welcome; null before the first one. */
  kind: "direct" | "hub" | null;
  connected: boolean;
  /** http(s) origin of the server, for image paths. */
  origin: string;
  /** Sends a frame; false when the socket is not open. */
  send: (frame: Record<string, unknown>) => boolean;
  /** Receives every frame except device lists and input replies. Each welcome arrives as a `hub` or `direct` frame. */
  subscribe: (listener: FrameListener) => () => void;
}

const Context = createContext<FullSession | null>(null);
const ChannelContext = createContext<ControlChannel | null>(null);
export const useSession = (): SessionApi | null => useContext(Context);
export const useFullSession = (): FullSession | null => useContext(Context);
export const useControlChannel = (): ControlChannel | null => useContext(ChannelContext);

const targetsOf = (devices: ControlDevice[]): TargetDetails[] => {
  const next: TargetDetails[] = [];
  for (const device of devices) for (const feature of device.features) for (const [output, limits] of Object.entries(feature.output ?? {})) {
    next.push({
      key: `${device.index}:${feature.index}:${output}`, deviceIndex: device.index, featureIndex: feature.index, output,
      label: `${device.name} · ${output} ${feature.index + 1}`, deviceName: device.name, min: limits.value[0], max: limits.value[1],
    });
  }
  return next;
};

const batteryOf = (device: ControlDevice) => {
  for (const feature of device.features) {
    const sensor = feature.input?.battery;
    if (sensor?.command.includes("Read") && sensor.value[0]) return { feature: feature.index, range: sensor.value[0] };
  }
  return null;
};

export const SessionProvider = ({ id, children }: { id: string; children: ReactNode }) => {
  const [server, setServer] = useState<Server>();
  const [status, setStatus] = useState<SessionApi["status"]>("connecting");
  const [details, setDetails] = useState<TargetDetails[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [batteries, setBatteries] = useState<Record<number, number>>({});
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [unavailable, setUnavailable] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [kind, setKind] = useState<ControlChannel["kind"]>(null);
  const [origin, setOrigin] = useState("");
  const [, updatePlaying] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);
  const devicesRef = useRef(new Map<number, ControlDevice>());
  const listeners = useRef(new Set<FrameListener>());
  // The welcome as a hub/direct frame, replayed to late subscribers until the socket closes.
  const lastWelcome = useRef<Record<string, unknown> | null>(null);
  const pending = useRef(new Map<string, { timer?: ReturnType<typeof setTimeout>; value: number; last?: number; sentAt: number }>());
  const deviceSentAt = useRef(new Map<number, number>());
  // When this master last changed each output locally (performance.now()).
  const localAt = useRef(new Map<string, number>());

  const send = useCallback((frame: Record<string, unknown>): boolean => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(frame));
    return true;
  }, []);
  const subscribe = useCallback((listener: FrameListener) => {
    listeners.current.add(listener);
    if (lastWelcome.current) listener(lastWelcome.current);
    return () => { listeners.current.delete(listener); };
  }, []);
  const clearPending = useCallback(() => {
    for (const item of pending.current.values()) if (item.timer) clearTimeout(item.timer);
    pending.current.clear();
    deviceSentAt.current.clear();
  }, []);
  const setLevel = useCallback((key: string, level: number) => {
    const [deviceIndex, featureIndex, output] = key.split(":");
    const device = devicesRef.current.get(Number(deviceIndex));
    const feature = device?.features.find(candidate => candidate.index === Number(featureIndex));
    const limits = output === undefined ? undefined : feature?.output?.[output];
    if (!device || !feature || !limits || output === undefined || !Number.isFinite(level)) return;
    localAt.current.set(key, performance.now());
    setLevels(old => old[key] === level ? old : { ...old, [key]: level });
    const value = levelToValue(limits.value, level);
    const item = pending.current.get(key) ?? { value, sentAt: -Infinity };
    item.value = value;
    pending.current.set(key, item);
    const flush = () => {
      item.timer = undefined;
      if (item.value === item.last) return;
      const delay = Math.max(0, OUTPUT_GAP_MS - (performance.now() - (deviceSentAt.current.get(device.index) ?? -Infinity)));
      if (delay > 0) { item.timer = setTimeout(flush, delay); return; }
      const frame: Record<string, unknown> = { type: "output", index: device.index, feature: feature.index, output, value: item.value };
      // Timed position moves need a duration; use the shortest the device allows, at least one output gap.
      if (output === "hw_position_with_duration") frame.duration = Math.max(limits.duration?.[0] ?? 0, Math.min(limits.duration?.[1] ?? OUTPUT_GAP_MS, OUTPUT_GAP_MS));
      // A failed send must not suppress the user's next attempt at the same level.
      if (!send(frame)) { item.last = undefined; return; }
      item.last = item.value; item.sentAt = performance.now();
      deviceSentAt.current.set(device.index, item.sentAt);
    };
    if (item.timer) return;
    const delay = Math.max(0, OUTPUT_GAP_MS - (performance.now() - item.sentAt));
    if (delay) item.timer = setTimeout(flush, delay); else flush();
  }, [send]);
  const player = useMemo(() => createPlayer(setLevel, () => updatePlaying(n => n + 1)), [setLevel]);
  const busy = player.active.size > 0;
  useBusyWhile(busy);
  useWakeLock(busy);
  const stopAll = useCallback(async () => {
    player.cancelAll(); clearPending(); setLevels({});
    send({ type: "stop" });
  }, [clearPending, player, send]);

  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let batteryTimer: ReturnType<typeof setInterval> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let beat: HeartbeatState = newHeartbeat(Date.now());
    let current: WebSocket | undefined;
    let attempt = 0;
    let terminal = false;
    let knownTargets = new Set<string>();
    const reads = new ReadTracker();
    const emit = (frame: Record<string, unknown>) => { for (const listener of listeners.current) listener(frame); };

    // Levels shared by the server (server docs/PROTOCOL.md "Levels"): every master's sliders show the toy's state.
    // Outputs this master is changing itself (dragging, or a pattern playing) keep their local value.
    const isLocal = (key: string) =>
      player.active.has(key) || performance.now() - (localAt.current.get(key) ?? -Infinity) < LOCAL_HOLD_MS;
    const remoteLevel = (entry: unknown): [string, number] | null => {
      if (typeof entry !== "object" || entry === null) return null;
      const { index, feature, output, value } = entry as Record<string, unknown>;
      if (typeof index !== "number" || typeof feature !== "number" || typeof output !== "string" || typeof value !== "number") return null;
      const limits = devicesRef.current.get(index)?.features.find(candidate => candidate.index === feature)?.output?.[output];
      if (!limits) return null;
      const [min, max] = limits.value;
      return [`${index}:${feature}:${output}`, max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0];
    };
    const applyLevel = (entry: unknown) => {
      const level = remoteLevel(entry);
      if (!level || isLocal(level[0])) return;
      setLevels(old => old[level[0]] === level[1] ? old : { ...old, [level[0]]: level[1] });
    };
    // The full set: outputs missing from it are off.
    const applyLevels = (entries: unknown) => {
      if (!Array.isArray(entries)) return;
      const remote = new Map(entries.map(remoteLevel).filter((level): level is [string, number] => level !== null));
      setLevels(old => {
        const next: Record<string, number> = {};
        for (const [key, value] of Object.entries(old)) if (isLocal(key)) next[key] = value;
        for (const [key, value] of remote) if (!isLocal(key)) next[key] = value;
        return next;
      });
    };

    const applyDevices = (devices: ControlDevice[]) => {
      devicesRef.current = new Map(devices.map(device => [device.index, device]));
      const next = targetsOf(devices);
      setDetails(next);
      const keys = new Set(next.map(target => target.key));
      for (const [key, item] of pending.current) {
        if (keys.has(key)) continue;
        if (item.timer) clearTimeout(item.timer);
        pending.current.delete(key);
        player.stop(key);
      }
      for (const index of deviceSentAt.current.keys()) if (!devicesRef.current.has(index)) deviceSentAt.current.delete(index);
      setLevels(old => Object.fromEntries(Object.entries(old).filter(([key]) => keys.has(key))));
      setBatteries(old => {
        const next: Record<number, number> = {};
        for (const device of devices) {
          const value = device.battery === undefined ? old[device.index] : device.battery;
          if (value != null) next[device.index] = value;
        }
        return next;
      });
      const added = next.filter(target => !knownTargets.has(target.key)).map(target => target.key);
      knownTargets = keys;
      setSelected(old => [...old.filter(key => keys.has(key)), ...added.filter(key => !old.includes(key))]);
    };
    const readBattery = (only?: Set<number>) => {
      for (const device of devicesRef.current.values()) {
        if (device.battery !== undefined) continue;
        if (only && !only.has(device.index)) continue;
        const battery = batteryOf(device);
        if (!battery) continue;
        void reads.start(req => { send({ type: "input.read", req, index: device.index, feature: battery.feature, input: "battery" }); })
          .then(([value]) => {
            const current = devicesRef.current.get(device.index);
            if (!disposed && current && current.battery === undefined && value !== undefined) {
              setBatteries(old => ({ ...old, [device.index]: batteryPercent(value, battery.range) }));
            }
          })
          .catch(() => {});
      }
    };
    const resetConnection = () => {
      clearInterval(heartbeat); heartbeat = undefined;
      clearInterval(batteryTimer); batteryTimer = undefined;
      reads.failAll("Disconnected");
      player.cancelAll(); clearPending(); devicesRef.current = new Map(); setDetails([]); setBatteries({});
    };
    const schedule = () => {
      if (disposed || retry || terminal) return;
      resetConnection(); setStatus("disconnected");
      // Exponential backoff with jitter, so masters cut off together (server restart, shared Wi-Fi) do not all
      // reconnect in the same instant.
      const base = Math.min(30000, 1000 * 2 ** attempt++);
      retry = setTimeout(() => { retry = undefined; void connect(); }, base / 2 + Math.random() * (base / 2));
    };
    // Browsers do not expose an upgrade response's HTTP status. A CORS-enabled
    // endpoint can still explicitly identify a revoked key via an HTTP probe.
    const probe = async (url: string) => {
      try {
        const target = new URL(url); target.protocol = target.protocol === "wss:" ? "https:" : "http:";
        const response = await fetch(target, { cache: "no-store", redirect: "manual" });
        if (response.status === 401) { terminal = true; if (!disposed) { setUnavailable(true); setStatus("disconnected"); } }
      } catch { /* network failure or no CORS; retain reconnect backoff */ }
    };

    const connect = async () => {
      const room = findIndexRoom(id);
      const saved = room ?? await servers.get(id);
      if (disposed) return;
      if (!saved) { setNotFound(true); setStatus("disconnected"); return; }
      const url = controlUrl(saved.url);
      if (!url) { terminal = true; setUnavailable(true); setStatus("disconnected"); return; }
      setServer(saved); setStatus("connecting"); setOrigin(httpOrigin(url));
      void loadServerVersion(`${httpOrigin(url)}/healthz`);
      const ws = new WebSocket(url);
      current = ws; socketRef.current = ws;
      let welcomed = false;
      let single = false;
      let helloAt = Date.now();
      beat = newHeartbeat(Date.now());
      // The socket is gone: closed by the server or the network, or given up on by the heartbeat (a half-open socket
      // whose close event may take minutes). Either way the next connection starts now (after the backoff).
      const lost = (code: number) => {
        if (current !== ws) return;
        socketRef.current = null; current = undefined; lastWelcome.current = null;
        emit({ type: "closed" });
        if (disposed) return;
        if (code === CLOSE_CHANNEL_GONE) {
          terminal = true; if (retry) clearTimeout(retry);
          resetConnection(); setLevels({}); setStatus("disconnected"); setUnavailable(true);
          return;
        }
        // Another tab uses this master session (a duplicated tab): continue as a new master.
        if (code === CLOSE_REPLACED) rotateMasterSession(id);
        if (!welcomed) void probe(url).then(schedule); else schedule();
      };
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        if (current !== ws) return;
        const now = Date.now();
        const step = heartbeatStep(beat, now);
        if (step === "ping" && ws.readyState === WebSocket.OPEN) {
          beat.lastPing = now;
          ws.send(JSON.stringify({ type: "ping" }));
        } else if (step === "timeout") {
          lost(1006);
          ws.close();
        }
      }, TICK_MS);
      ws.onopen = () => {
        helloAt = Date.now();
        ws.send(JSON.stringify({ type: "hello", v: PROTOCOL_VERSION, agent: AGENT, session: masterSession(id) }));
      };
      ws.onmessage = (event: MessageEvent) => {
        if (disposed || current !== ws) return;
        const receivedAt = Date.now();
        beat.lastSeen = receivedAt;
        const frame = decodeFrame(event.data);
        if (!frame) return;
        if (!welcomed) {
          const welcome = parseWelcome(frame);
          if (!welcome) return;
          welcomed = true; attempt = 0; beat.ready = true;
          if (typeof frame.now === "number") serverClock.note(frame.now, helloAt, receivedAt);
          setKind(welcome.kind); setStatus("connected");
          applyDevices(welcome.devices); applyLevels(frame.levels); readBattery();
          batteryTimer = setInterval(() => readBattery(), BATTERY_MS);
          // The channel name becomes the display name unless the user named the server (lib/server-name.ts).
          if (!room) void touchServer(id, url, welcome.name).catch(() => {});
          // Both kinds feed the hub model: a single channel is a hub limited to one slave, without a group name.
          single = welcome.kind === "direct";
          lastWelcome.current = {
            type: "hub", controller: welcome.controller, bridges: welcome.bridges ?? [],
            name: single ? null : welcome.name ?? null, description: single ? null : welcome.description ?? null,
          };
          emit(lastWelcome.current);
          return;
        }
        if (reads.answer(frame)) return;
        if (frame.type === "pong" && typeof frame.now === "number" && beat.lastPing !== null) {
          serverClock.note(frame.now, beat.lastPing, receivedAt);
        }
        if (frame.type === "device.battery") {
          const device = typeof frame.index === "number" && devicesRef.current.get(frame.index);
          const battery = frame.battery;
          if (device && isBattery(battery)) {
            device.battery = battery;
            setBatteries(old => {
              const next = { ...old };
              if (battery === null) delete next[device.index]; else next[device.index] = battery;
              return next;
            });
          }
          return;
        }
        if (frame.type === "level") { applyLevel(frame); return; }
        if (frame.type === "levels") { applyLevels(frame.levels); return; }
        if (frame.type === "devices") {
          const devices = parseDevices(frame.devices);
          if (!devices) return;
          const known = new Set(devicesRef.current.keys());
          applyDevices(devices);
          readBattery(new Set(devices.map(device => device.index).filter(index => !known.has(index))));
          return;
        }
        if (frame.type === "error") console.warn("Server error", frame);
        if (!room && frame.type === "hub.name") void applyServerName(id, frame.name).catch(() => {});
        // A single channel is named by its slave: follow her profile name (an unusable or empty one keeps the current).
        if (!room && single && frame.type === "bridge" && typeof frame.bridge === "object" && frame.bridge !== null) {
          void applyServerName(id, (frame.bridge as Record<string, unknown>).name).catch(() => {});
        }
        emit(frame);
      };
      ws.onclose = (event: CloseEvent) => lost(event.code);
    };
    // Back on the network, or back in the foreground (where a dead socket is likely after sleep): reconnect now instead
    // of waiting out the backoff, or check a seemingly open socket with an immediate ping.
    const wake = () => {
      if (disposed || terminal || document.visibilityState === "hidden") return;
      if (retry) {
        clearTimeout(retry); retry = undefined; attempt = 0;
        void connect();
        return;
      }
      if (current?.readyState === WebSocket.OPEN && beat.ready && !awaitingPong(beat)) {
        beat.lastPing = Date.now();
        current.send(JSON.stringify({ type: "ping" }));
      }
    };
    serverClock.reset();
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    void connect();
    return () => {
      disposed = true; if (retry) clearTimeout(retry);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      const ws = current; current = undefined; socketRef.current = null;
      resetConnection();
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "stop" }));
      ws?.close(1000);
    };
  }, [id, player, clearPending, send]);

  const channel = useMemo<ControlChannel>(() => ({ kind, connected: status === "connected", origin, send, subscribe }), [kind, status, origin, send, subscribe]);
  return (
    <Context.Provider value={{ server, status, targets: details, details, selected, setSelected, setLevel, stopAll, batteries, unavailable, notFound, levels, play: player.play, stopPattern: player.stop, cancelPattern: player.cancel, playing: player.active }}>
      <ChannelContext.Provider value={channel}>{children}</ChannelContext.Provider>
    </Context.Provider>
  );
};
