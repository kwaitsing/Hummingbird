// Mirrors docs/API.md.

export type OutputType =
  | "vibrate"
  | "rotate"
  | "oscillate"
  | "constrict"
  | "spray"
  | "temperature"
  | "led"
  | "position"
  | "hw_position_with_duration";

export interface Feature {
  index: number;
  description: string;
  output?: Partial<Record<OutputType, { value: [number, number] }>>;
  input?: Record<string, { command: string[]; value: [number, number][] }>;
}

// "index": a lobby with one key (deviceKey, /index/<key>) that lists and creates temporary rooms. Its controllerKey is unused.
export type ChannelKind = "direct" | "hub" | "index";

export interface Channel {
  id: string;
  name: string;
  // Shown to masters and slaves of a hub ("" when none). Older servers omit it.
  description?: string;
  kind: ChannelKind;
  controllerKey: string;
  // For a hub this is the join key shared by every bridge.
  deviceKey: string;
  createdAt: number;
  // Temporary rooms only: the id of their index, and whether the index lists them.
  index?: string;
  listed?: boolean;
}

export interface ControllerInfo {
  id: string;
  agent: string;
  connectedAt: number;
}

export interface DeviceState {
  index: number;
  id: string;
  name: string;
  protocol: string;
  identifier: string | null;
  features: Feature[];
}

export interface BridgeState {
  id: string;
  name: string;
  // The slave's profile description ("" when none). Older servers omit it.
  description?: string;
  agent: string;
  connectedAt: number;
  cover: boolean;
  coverVersion: number;
  // Punishment end, ms epoch. null when not punishing.
  punishing: number | null;
  // Since when (ms epoch) the connection is gone while the slave may resume; null when connected. Older servers omit it.
  away?: number | null;
  devices: DeviceState[];
}

// The slave link of a direct channel and its profile. Older servers send only agent and connectedAt.
export interface DirectLink {
  agent: string;
  connectedAt: number;
  // "" until the slave has set its profile.
  name?: string;
  description?: string;
  cover?: boolean;
  coverVersion?: number;
  // Since when (ms epoch) the connection is gone while the slave may resume; null when connected. Older servers omit it.
  away?: number | null;
}

export interface ChannelState extends Channel {
  link: null | DirectLink;
  controllers: ControllerInfo[];
  devices: DeviceState[];
  // Hubs only. Direct channels always have an empty list.
  bridges: BridgeState[];
  // Temporary rooms only: since when nobody has been connected (ms epoch), or null while someone is.
  emptySince?: number | null;
}

export interface State {
  config: string;
  version: string;
  channels: ChannelState[];
  // PUBLIC_URL: origin pairing links are built on. null when unset (the dashboard's own host is used).
  publicUrl?: string | null;
  // Companion app URLs (CONTROLLER_APP_URL / ENDDEV_APP_URL). null when unset on the server.
  apps: { controller: string | null; enddev: string | null };
}

export interface OutputBody {
  feature: number;
  output: OutputType;
  value: number;
  duration?: number;
}
