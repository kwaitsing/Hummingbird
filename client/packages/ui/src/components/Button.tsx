import type { ButtonHTMLAttributes } from "react";
import { cx } from "../cx";

export type ButtonVariant = "filled" | "tonal" | "errorTonal" | "error" | "text";

const VARIANTS: Record<ButtonVariant, string> = {
  filled: "bg-primary px-7 text-on-primary shadow-elevation-1 hover:shadow-elevation-2",
  tonal: "bg-secondary-container px-6 text-on-secondary-container",
  errorTonal: "bg-error-container px-6 text-on-error-container",
  error: "bg-error px-6 text-on-error",
  text: "bg-transparent px-4 text-on-primary-container",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  block?: boolean;
}

// Pill that squares off to --radius-press while pressed (shape morph), squishes and lifts on hover.
export const Button = ({ variant = "filled", block = false, className, type = "button", ...rest }: ButtonProps) => (
  <button
    type={type}
    {...rest}
    className={cx(
      "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full text-[15px] font-bold tracking-wide",
      "transition-[border-radius,transform,background-color,box-shadow] duration-(--duration-default) ease-spring",
      "disabled:cursor-default disabled:opacity-50",
      VARIANTS[variant],
      block ? "h-14 w-full" : "h-12",
      className,
    )}
  />
);
