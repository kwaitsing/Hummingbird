import { cx } from "../cx";

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

// Pill switch. The handle grows and sits on a candy track when on.
// The handle is centred explicitly (inset-y-0 + my-auto, left-0 + translate) rather than relying on a flex container's
// static position for an absolute child, which mobile WebKit lays out differently. Its centre sits half the track
// height (18px) from the nearer end in both states, so the gap around it is even: 8px off (20px handle), 4px on (28px).
export const Switch = ({ checked, onChange, label, disabled = false }: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={cx(
      "relative block h-9 w-16 shrink-0 cursor-pointer appearance-none rounded-full p-0 align-middle touch-manipulation transition-colors duration-(--duration-default) ease-spring",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-40",
      checked ? "bg-primary" : "bg-surface-container-highest shadow-[inset_0_0_0_2px_var(--color-outline)]",
    )}
  >
    <span
      aria-hidden="true"
      className={cx(
        "pointer-events-none absolute inset-y-0 left-0 my-auto rounded-full transition-[transform,width,height,background-color] duration-(--duration-default) ease-spring",
        checked ? "size-7 translate-x-8 bg-surface-container-lowest" : "size-5 translate-x-2 bg-outline",
      )}
    />
  </button>
);
