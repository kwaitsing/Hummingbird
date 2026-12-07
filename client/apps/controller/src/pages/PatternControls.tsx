import { useEffect, useRef } from "react";
import { CANDY_SWATCH, candyTone, cx, Icon, IconButton, type CandyTone } from "@hummingbird/ui";
import { sampleAt, type Pattern } from "../lib/patterns";
import { useT } from "../i18n";

// Ink colour for a candy tone's waveform. Dark enough to read on its container in both schemes.
export const INK: Record<CandyTone, string> = {
  primary: "text-on-primary-container",
  secondary: "text-on-secondary-container",
  tertiary: "text-on-tertiary-container",
  peach: "text-on-peach-container",
  sky: "text-on-sky-container",
};

export const PatternPreview = ({
  pattern,
  className = "h-10 w-full",
  tone = "primary",
}: {
  pattern: Pattern;
  className?: string;
  tone?: CandyTone;
}) => {
  const t = useT();
  return (
  <svg aria-label={t("patterns.waveform", { name: pattern.name })} viewBox="0 0 200 40" preserveAspectRatio="none" className={cx(className, INK[tone])}>
    <polyline
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      points={Array.from({ length: 81 }, (_, i) => `${i * 2.5},${38 - sampleAt(pattern, (i * pattern.duration) / 80) * 36}`).join(" ")}
    />
  </svg>
  );
};

// Round stepper for playback speed, 0.25× to 4×.
export const SpeedStepper = ({
  value,
  onChange,
  disabled = false,
  label: labelProp,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  label?: string;
}) => {
  const t = useT();
  const label = labelProp ?? t("patterns.speed");
  return (
  <div
    className="inline-flex h-12 items-center overflow-hidden rounded-full bg-surface-container-highest text-on-surface"
    role="group"
    aria-label={label}
  >
    <button
      type="button"
      aria-label={t("patterns.decrease", { label })}
      disabled={disabled || value <= 0.25}
      onClick={() => onChange(Math.max(0.25, Math.round((value - 0.25) * 100) / 100))}
      className="grid h-12 w-12 cursor-pointer place-items-center rounded-full text-2xl leading-none font-bold transition-colors duration-(--duration-fast) ease-effects hover:bg-primary-container disabled:cursor-default disabled:opacity-35"
    >
      −
    </button>
    <span className="min-w-14 text-center text-sm font-extrabold tabular-nums" aria-live="polite">
      {value}×
    </span>
    <button
      type="button"
      aria-label={t("patterns.increase", { label })}
      disabled={disabled || value >= 4}
      onClick={() => onChange(Math.min(4, Math.round((value + 0.25) * 100) / 100))}
      className="grid h-12 w-12 cursor-pointer place-items-center rounded-full text-2xl leading-none font-bold transition-colors duration-(--duration-fast) ease-effects hover:bg-primary-container disabled:cursor-default disabled:opacity-35"
    >
      +
    </button>
  </div>
  );
};

// Bottom sheet (phones) or centred card (wide) for choosing one pattern, or none.
export const PatternSheet = ({
  patterns,
  selected,
  title,
  onSelect,
  onClose,
}: {
  patterns: Pattern[];
  selected?: string;
  title: string;
  onSelect: (pattern: Pattern | null) => void;
  onClose: () => void;
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const t = useT();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      if (element?.open) element.close();
    };
  }, []);

  const choose = (pattern: Pattern | null) => {
    onSelect(pattern);
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="anim-dialog m-0 mt-auto max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-shape-4xl bg-surface-container-high p-0 text-on-surface shadow-elevation-3 backdrop:bg-scrim/55 sm:m-auto sm:max-w-lg sm:rounded-shape-4xl"
    >
      <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-outline-variant" />
      <div className="flex items-center px-6 pt-3 pb-2">
        <h2 className="flex-1 text-xl font-extrabold">{title}</h2>
        <IconButton icon="close" label={t("common.close")} onClick={onClose} />
      </div>
      <div className="max-h-[calc(85dvh-100px)] overflow-y-auto px-4 pb-6">
        <button
          type="button"
          onClick={() => choose(null)}
          className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-shape-xl px-4 text-left transition-colors duration-(--duration-fast) ease-effects hover:bg-surface-container-highest"
        >
          <span className="grid size-10 place-items-center rounded-full bg-surface-container-highest">
            <Icon name="wave" className="size-5 text-on-surface-variant" />
          </span>
          <span className="flex-1 font-bold">{t("common.none")}</span>
          {!selected && <Icon name="check" className="size-6 text-on-primary-container" />}
        </button>
        {patterns.map((pattern, index) => (
          <button
            type="button"
            key={pattern.id}
            onClick={() => choose(pattern)}
            className="flex min-h-16 w-full cursor-pointer items-center gap-4 rounded-shape-xl px-4 text-left transition-colors duration-(--duration-fast) ease-effects hover:bg-surface-container-highest"
          >
            <span className="min-w-0 flex-1 truncate font-bold">{pattern.name}</span>
            <span className={cx("grid h-11 w-28 shrink-0 place-items-center rounded-shape-xl px-3", CANDY_SWATCH[candyTone(index)])}>
              <PatternPreview pattern={pattern} tone={candyTone(index)} className="h-7 w-full" />
            </span>
            <span className="grid w-6 place-items-center">
              {selected === pattern.id && <Icon name="check" className="size-6 text-on-primary-container" />}
            </span>
          </button>
        ))}
      </div>
    </dialog>
  );
};
