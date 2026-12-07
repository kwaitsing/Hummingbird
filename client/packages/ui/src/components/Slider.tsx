import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { cx } from "../cx";
import { candyColor, CANDY_SWATCH, type CandyTone } from "../candy";

export interface SliderProps {
  /** Visible label above the track; also the accessible name. */
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Formats the readout next to the label. Defaults to the raw number. */
  format?: (value: number) => string;
  disabled?: boolean;
  /** Candy colour of the filled track and handle. Defaults to primary. */
  tone?: CandyTone;
  /** Fires on every change while dragging or stepping. */
  onChange: (value: number) => void;
  /** Fires once when the user lets go (pointer up or key up), with the final value. */
  onCommit?: (value: number) => void;
}

// Expressive slider: thick track, chunky pill handle. Styles live in theme.css (.md-slider).
export const Slider = ({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  disabled = false,
  tone = "primary",
  onChange,
  onCommit,
}: SliderProps) => {
  const span = max - min;
  const pct = span > 0 ? ((value - min) / span) * 100 : 0;
  const commit = (event: PointerEvent<HTMLInputElement> | KeyboardEvent<HTMLInputElement>) => {
    onCommit?.(event.currentTarget.valueAsNumber);
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 pl-1 text-sm font-bold">
        <span>{label}</span>
        <span className={cx("min-w-[4ch] rounded-full px-2.5 py-0.5 text-right font-extrabold tabular-nums", CANDY_SWATCH[tone])}>
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        className="md-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        onPointerUp={commit}
        onKeyUp={commit}
        style={{ "--fill": `${pct}%`, "--slider": candyColor(tone) } as CSSProperties}
      />
    </div>
  );
};
