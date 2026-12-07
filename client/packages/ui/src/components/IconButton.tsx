import type { ButtonHTMLAttributes } from "react";
import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  /** Used as the accessible name and tooltip. */
  label: string;
  tonal?: boolean;
}

// 48px touch target with a press-morph shape.
export const IconButton = ({ icon, label, tonal = false, className, type = "button", ...rest }: IconButtonProps) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    {...rest}
    className={cx(
      "grid size-12 shrink-0 cursor-pointer place-items-center rounded-full",
      "transition-[border-radius,transform,background-color] duration-(--duration-default) ease-spring",
      "disabled:cursor-default disabled:opacity-50",
      tonal ? "bg-secondary-container text-on-secondary-container" : "text-on-surface-variant hover:bg-on-surface/8",
      className,
    )}
  >
    <Icon name={icon} />
  </button>
);
