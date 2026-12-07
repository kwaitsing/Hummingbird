import type { HTMLAttributes } from "react";
import { cx } from "../cx";

export type CardVariant = "filled" | "outlined";

const VARIANTS: Record<CardVariant, string> = {
  filled: "bg-surface-container-high shadow-elevation-1",
  outlined: "border-2 border-outline-variant bg-surface",
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
}

// Large rounded surface container for grouping content. Padding is the caller's choice (className).
export const Card = ({ variant = "filled", className, ...rest }: CardProps) => (
  <div {...rest} className={cx("md-card rounded-shape-3xl", VARIANTS[variant], className)} />
);
