import { useEffect, useSyncExternalStore, type CSSProperties } from "react";
import { useToast } from "./Snackbar";
import { Chip } from "./Chip";
import { Shape } from "./Shape";
import { cx } from "../lib/cx";
import { CANDY_SWATCH, candyColor, candyTone, type CandyTone } from "../lib/candy";
import { isUnauthorized, messageOf } from "../lib/api";
import { currentGeneration, sendOutput } from "../lib/channelGate";
import { getOutput, registerRange, setOutput, subscribeOutputs } from "../lib/outputStore";
import { throttled } from "../lib/throttle";
import type { DeviceState, Feature, OutputBody, OutputType } from "../lib/types";
import { useT, type MessageKey } from "../i18n";

const HW_DURATION_MS = 500;

const OUTPUT_LABELS: Record<OutputType, MessageKey> = {
  vibrate: "output.vibrate",
  rotate: "output.rotate",
  oscillate: "output.oscillate",
  constrict: "output.constrict",
  spray: "output.spray",
  temperature: "output.temperature",
  led: "output.led",
  position: "output.position",
  hw_position_with_duration: "output.hwPositionWithDuration",
};

// Input sensor names as reported by the device; unknown ones are shown as they are.
const INPUT_LABELS: Record<string, MessageKey> = {
  battery: "input.battery",
  rssi: "input.rssi",
  button: "input.button",
  pressure: "input.pressure",
  position: "input.position",
};

// One device tile. Its index picks the candy tone for the badge and sliders.
export const DeviceView = ({ channelId, device }: { channelId: string; device: DeviceState }) => {
  const t = useT();
  const tone = candyTone(device.index);
  return (
    <section className="flex flex-col gap-4 rounded-shape-3xl bg-surface-container-lowest p-4">
      <div className="flex min-w-0 items-center gap-3">
        <Shape kind="cookie" className={cx("size-11 text-xl font-extrabold", CANDY_SWATCH[tone])}>
          <span aria-hidden="true">{Array.from((device.name || t("device.fallbackName")).trim())[0]?.toLocaleUpperCase() || "?"}</span>
        </Shape>
        <span className="min-w-0 flex-1 truncate text-base font-extrabold">{device.name || t("device.fallbackName")}</span>
      </div>
      {device.features.map((feature) => (
        <FeatureView key={feature.index} channelId={channelId} device={device} feature={feature} tone={tone} />
      ))}
    </section>
  );
};

const FeatureView = ({
  channelId,
  device,
  feature,
  tone,
}: {
  channelId: string;
  device: DeviceState;
  feature: Feature;
  tone: CandyTone;
}) => {
  const t = useT();
  const outputs = Object.entries(feature.output ?? {}) as [OutputType, { value: [number, number] }][];
  const inputs = Object.keys(feature.input ?? {});

  return (
    <>
      {outputs.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="pl-1 text-[13px] font-bold text-on-surface-variant">
            {feature.description || `#${feature.index}`}
          </span>
          {outputs.map(([type, spec]) =>
            spec?.value ? (
              <OutputSlider
                key={type}
                channelId={channelId}
                device={device}
                featureIndex={feature.index}
                type={type}
                range={spec.value}
                tone={tone}
              />
            ) : null,
          )}
        </div>
      )}
      {inputs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {inputs.map((name) => (
            <Chip key={name}>{INPUT_LABELS[name.toLowerCase()] ? t(INPUT_LABELS[name.toLowerCase()]!) : name}</Chip>
          ))}
        </div>
      )}
    </>
  );
};

const OutputSlider = ({
  channelId,
  device,
  featureIndex,
  type,
  range,
  tone,
}: {
  channelId: string;
  device: DeviceState;
  featureIndex: number;
  type: OutputType;
  range: [number, number];
  tone: CandyTone;
}) => {
  const t = useT();
  const toast = useToast();
  const lo = Math.round(Math.min(range[0], range[1]));
  const hi = Math.round(Math.max(range[0], range[1]));
  const key = `${channelId}|${device.index}|${featureIndex}|${type}`;
  const labelKey = OUTPUT_LABELS[type];
  const label = labelKey ? t(labelKey) : type.replace(/_/g, " ");

  const value = useSyncExternalStore(subscribeOutputs, () => getOutput(key, lo, hi));

  useEffect(() => {
    registerRange(key, lo, hi);
  }, [key, lo, hi]);

  const onChange = (raw: number) => {
    const next = setOutput(key, raw, lo, hi);
    const body: OutputBody = { feature: featureIndex, output: type, value: next };
    if (type === "hw_position_with_duration") body.duration = HW_DURATION_MS;
    const generation = currentGeneration(channelId);
    const path = `/api/channels/${encodeURIComponent(channelId)}/devices/${device.index}/output`;
    throttled(
      key,
      () => sendOutput(channelId, generation, path, body),
      (err) => {
        if (!isUnauthorized(err)) toast(messageOf(err));
      },
    );
  };

  const pct = hi > lo ? ((value - lo) / (hi - lo)) * 100 : 0;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 pl-1 text-sm font-bold">
        <span>{label}</span>
        <span className={cx("min-w-[4ch] rounded-full px-2.5 py-0.5 text-right text-sm font-extrabold tabular-nums", CANDY_SWATCH[tone])}>
          {value}
        </span>
      </div>
      <input
        type="range"
        className="md-slider"
        min={lo}
        max={hi}
        step={1}
        value={value}
        aria-label={t("device.sliderLabel", { device: device.name || t("device.fallbackName"), output: label })}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        style={{ "--fill": `${pct}%`, "--slider": candyColor(tone) } as CSSProperties}
      />
    </div>
  );
};
