import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";

export interface FabProps {
  icon: IconName;
  /** Accessible name. Shown as text only when `extended` is set. */
  label: string;
  onClick: () => void;
  /** Wide pill with the label visible. */
  extended?: boolean;
  /** 40px instead of 56px (ignored when extended). */
  small?: boolean;
  /** "fixed" pins it to the bottom-right corner; "static" leaves placement to the parent. */
  placement?: "fixed" | "static";
  /** Pulse ring to draw attention, e.g. when the user must act to continue. */
  pulse?: boolean;
  disabled?: boolean;
  /** "accent" uses the app's hero colour (default). "error" is for destructive actions such as stop. */
  tone?: "accent" | "error";
}

// Stable hit area. Fixed placement sits 16px from the edges below 600px, 24px above.
export const Fab = ({
  icon,
  label,
  onClick,
  extended = false,
  small = false,
  placement = "fixed",
  pulse = false,
  disabled = false,
  tone = "accent",
}: FabProps) => {
  const size = extended ? "h-16 gap-2.5 rounded-[24px] pr-6 pl-5 text-base font-extrabold" : small ? "size-11 rounded-[16px]" : "size-16 rounded-[22px]";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex cursor-pointer items-center justify-center shadow-elevation-3",
        tone === "accent" ? "bg-accent text-on-accent" : "bg-error text-on-error",
        "transition-shadow duration-(--duration-fast) ease-effects hover:shadow-elevation-2",
        "disabled:cursor-default disabled:opacity-50",
        size,
        placement === "fixed" && "fixed right-6 bottom-6 z-30 max-sm:right-4 max-sm:bottom-4",
        pulse && "anim-pulse",
      )}
    >
      <Icon name={icon} className={small ? "size-5" : "size-6"} />
      {extended && <span>{label}</span>}
    </button>
  );
};
