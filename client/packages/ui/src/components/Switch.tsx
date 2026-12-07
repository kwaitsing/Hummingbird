import { cx } from "../cx";

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

// Pill switch. The handle grows and sits on a candy track when on.
export const Switch = ({ checked, onChange, label, disabled = false }: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={cx(
      "relative inline-flex h-9 w-16 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-(--duration-default) ease-spring",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-40",
      checked ? "bg-primary" : "bg-surface-container-highest shadow-[inset_0_0_0_2px_var(--color-outline)]",
    )}
  >
    <span
      className={cx(
        "absolute left-1 rounded-full transition-[transform,width,height,background-color] duration-(--duration-default) ease-spring",
        checked ? "size-7 translate-x-7 bg-surface-container-lowest" : "size-5 bg-outline",
      )}
    />
  </button>
);
