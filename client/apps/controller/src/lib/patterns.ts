import { collection, newId, useCollection } from "@hummingbird/core";
import { useLocale } from "@hummingbird/ui";
import { en } from "../i18n/en";
import { t } from "../i18n";

export interface PatternPoint { t: number; v: number }
export interface Pattern {
  id: string; name: string; builtin: boolean; duration: number; points: PatternPoint[];
  loop: boolean; interpolation: "linear" | "step"; createdAt: number; speedDefault?: number;
}
export const patterns = collection<Pattern>("patterns");
const make = (id: string, name: string, points: PatternPoint[], duration = 2000): Pattern =>
  ({ id, name, points, duration, builtin: true, loop: true, interpolation: "linear", createdAt: 0 });
let seed = 42;
let walk = 0.5;
export const builtins: Pattern[] = [
  make("wave", "Wave", Array.from({ length: 41 }, (_, i) => ({ t: i * 50, v: (1 - Math.cos(i * Math.PI / 20)) / 2 }))),
  make("pulse", "Pulse", [{ t: 0, v: 1 }, { t: 400, v: 1 }, { t: 401, v: 0 }, { t: 2000, v: 0 }]),
  make("ramp-up", "Ramp up", [{ t: 0, v: 0 }, { t: 2000, v: 1 }]),
  make("ramp-down", "Ramp down", [{ t: 0, v: 1 }, { t: 2000, v: 0 }]),
  make("heartbeat", "Heartbeat", [{ t: 0, v: 0 }, { t: 150, v: 1 }, { t: 300, v: 0 }, { t: 450, v: 0.7 }, { t: 650, v: 0 }, { t: 2000, v: 0 }]),
  { ...make("staircase", "Staircase", Array.from({ length: 6 }, (_, i) => ({ t: i * 400, v: i / 5 }))), interpolation: "step" },
  make("random-walk", "Random walk", Array.from({ length: 21 }, (_, i) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    walk = Math.max(0, Math.min(1, walk + (seed / 0xffffffff - 0.5) * 0.35));
    return { t: i * 100, v: walk };
  })),
];
export const savePattern = async (p: Omit<Pattern, "id" | "builtin" | "createdAt"> & { id?: string }): Promise<Pattern> => {
  const previous = p.id ? await patterns.get(p.id) : undefined;
  const value: Pattern = { ...p, id: p.id ?? newId(), builtin: false, createdAt: previous?.createdAt ?? Date.now() };
  await patterns.put(value.id, value);
  return value;
};
// Matches a default recording name in the current locale or in English, e.g. "Recording 3".
const recordingNumber = (name: string): number => {
  for (const template of [t("record.recordingName"), en["record.recordingName"]]) {
    const [before = "", after = ""] = template.split("{n}");
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`^${escape(before)}(\\d+)${escape(after)}$`).exec(name);
    if (match) return Number(match[1]);
  }
  return 0;
};
// The next default name, localized when the recording is created.
export const nextRecordingName = async (): Promise<string> => {
  const list = await patterns.list();
  const max = Math.max(0, ...list.map(({ value }) => recordingNumber(value.name)));
  return t("record.recordingName", { n: max + 1 });
};
// Built-in patterns with their names in the current locale. Saved patterns keep the name the user gave.
const localizedBuiltins = (): Pattern[] => {
  const name = (id: string, fallback: string) => {
    const key = `builtin.${id}`;
    return key in en ? t(key as keyof typeof en) : fallback;
  };
  return builtins.map((pattern) => ({ ...pattern, name: name(pattern.id, pattern.name) }));
};
export const sampleAt = (p: Pattern, tMs: number): number => {
  const points = p.points;
  if (!points.length) return 0;
  const t = Math.max(0, Math.min(p.duration, tMs));
  if (t <= points[0]!.t) return points[0]!.v;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    if (t < b.t) return p.interpolation === "step" || b.t === a.t ? a.v : a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t);
  }
  return points[points.length - 1]!.v;
};
export const usePatterns = (): Pattern[] | undefined => {
  const saved = useCollection(patterns);
  useLocale();
  return saved && [...localizedBuiltins(), ...saved.map(({ value }) => value)];
};
export const isPattern = (value: unknown): value is Pattern => {
  if (!value || typeof value !== "object") return false;
  const p = value as Pattern;
  return typeof p.name === "string" && p.name.trim().length > 0 && Number.isFinite(p.duration) && p.duration > 0 &&
    typeof p.loop === "boolean" && (p.interpolation === "step" || p.interpolation === "linear") &&
    (p.speedDefault === undefined || (Number.isFinite(p.speedDefault) && p.speedDefault >= 0.25 && p.speedDefault <= 4)) &&
    Array.isArray(p.points) && p.points.length > 0 && p.points.every((point, i) =>
      Number.isFinite(point.t) && point.t >= 0 && point.t <= p.duration && (i === 0 || point.t >= p.points[i - 1]!.t) &&
      Number.isFinite(point.v) && point.v >= 0 && point.v <= 1);
};
