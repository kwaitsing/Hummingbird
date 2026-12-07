import type { ReactNode } from "react";
import { cx } from "../cx";
import { CANDY_SWATCH, type CandyTone } from "../candy";

export type ChipTone = "neutral" | "ok" | "outline" | "error" | CandyTone;

const TONES: Record<Exclude<ChipTone, CandyTone>, string> = {
  neutral: "bg-surface-container-highest text-on-surface-variant",
  ok: "bg-tertiary-container text-on-tertiary-container",
  outline: "text-on-surface shadow-[inset_0_0_0_1.5px_var(--color-outline)]",
  error: "bg-error-container text-on-error-container",
};

const isCandy = (tone: ChipTone): tone is CandyTone => !(tone in TONES);

export interface ChipProps {
  /** Status colours (neutral, ok, outline, error) or a candy tone for categories. */
  tone?: ChipTone;
  small?: boolean;
  title?: string;
  /** Renders a button instead of a span when set. */
  onClick?: () => void;
  children: ReactNode;
}

export const Chip = ({ tone = "neutral", small = false, title, onClick, children }: ChipProps) => {
  const className = cx(
    "inline-flex items-center gap-1 rounded-full font-bold whitespace-nowrap",
    onClick && "cursor-pointer transition-colors duration-(--duration-fast) ease-effects",
    small ? "h-7 px-3 text-xs" : "h-9 px-4 text-[14px]",
    isCandy(tone) ? CANDY_SWATCH[tone] : TONES[tone],
  );
  if (onClick) {
    return (
      <button type="button" title={title} onClick={onClick} className={className}>
        {children}
      </button>
    );
  }
  return (
    <span title={title} className={className}>
      {children}
    </span>
  );
};
