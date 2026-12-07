import type { ButtonHTMLAttributes } from "react";
import { cx } from "../lib/cx";
import { Icon, type IconName } from "./Icon";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName;
  label: string;
  tonal?: boolean;
}

// Shared by <IconButton> and link variants (<a>) so both look the same. 48px touch target.
export const iconButtonClass = (tonal = false, className?: string) =>
  cx(
    "grid size-12 shrink-0 cursor-pointer place-items-center rounded-full",
    "transition-[border-radius,transform,background-color] duration-(--duration-default) ease-spring",
    tonal ? "bg-secondary-container text-on-secondary-container" : "text-on-surface-variant hover:bg-on-surface/8",
    className,
  );

export const IconButton = ({ icon, label, tonal = false, className, type = "button", ...rest }: IconButtonProps) => (
  <button type={type} aria-label={label} title={label} {...rest} className={iconButtonClass(tonal, className)}>
    <Icon name={icon} />
  </button>
);
