import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface OutputLimits {
  value: [number, number];
  duration?: [number, number];
}

export interface InputLimits {
  command: string[];
  value: [number, number][];
}

export interface Feature {
  index: number;
  description: string;
  output?: Record<string, OutputLimits>;
  input?: Record<string, InputLimits>;
}

interface ProtocolEntry {
  identifier?: string[];
  name?: string;
  features?: Feature[];
}

interface ProtocolDefinition {
  defaults?: ProtocolEntry;
  configurations?: ProtocolEntry[];
}

interface DeviceConfigFile {
  version: { major: number; minor: number };
  protocols: Record<string, ProtocolDefinition>;
}

// Git submodule server/vendor/buttplug (buttplugio/buttplug), pinned to a commit. Only this file is read.
const deviceConfigPath = resolve(
  import.meta.dir,
  "../../vendor/buttplug/crates/buttplug_server_device_config/build-config/buttplug-device-config-v5.json",
);
const deviceConfig = JSON.parse(readFileSync(deviceConfigPath, "utf8")) as DeviceConfigFile;

export const configVersion = `${deviceConfig.version.major}.${deviceConfig.version.minor}`;

export const resolveDevice = (protocol: string, identifier?: string, customFeatures?: Feature[], advertisedName?: string) => {
  const definition = Object.prototype.hasOwnProperty.call(deviceConfig.protocols, protocol)
    ? deviceConfig.protocols[protocol]
    : undefined;
  if (!definition && !customFeatures) return null;

  const entry =
    definition?.configurations?.find(candidate => identifier !== undefined && candidate.identifier?.includes(identifier)) ??
    definition?.defaults;
  const sourceFeatures = customFeatures ?? entry?.features ?? [];

  return {
    name: entry?.name ?? advertisedName ?? protocol,
    features: sourceFeatures.map(({ index, description, output, input }) => ({
      index,
      description: description ?? "",
      ...(output ? { output } : {}),
      ...(input ? { input } : {}),
    })),
  };
};
