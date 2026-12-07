import { cx } from "../cx";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedButtonsProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}

// Connected segmented buttons: one pill split into options. Each option reports aria-pressed.
export const SegmentedButtons = <T extends string>({ label, options, value, onChange, disabled = false }: SegmentedButtonsProps<T>) => (
  <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-full bg-surface-container-highest p-1">
    {options.map((option) => {
      const selected = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          disabled={disabled}
          aria-pressed={selected}
          onClick={() => onChange(option.value)}
          className={cx(
            "h-10 min-w-20 cursor-pointer rounded-full px-4 text-sm font-bold transition-[border-radius,background-color,color] duration-(--duration-default) ease-spring",
            "disabled:cursor-default disabled:opacity-60",
            selected ? "bg-primary text-on-primary shadow-elevation-1" : "bg-transparent text-on-surface-variant hover:bg-on-surface/8",
          )}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);
