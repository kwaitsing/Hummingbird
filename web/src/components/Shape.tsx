import type { CSSProperties, ReactNode } from "react";
import { cx } from "../lib/cx";

export type ShapeKind = "cookie" | "flower" | "squircle";

const KIND: Record<ShapeKind, string> = {
  cookie: "shape-cookie",
  flower: "shape-flower",
  squircle: "shape-squircle",
};

// Shallow, rounded scallops instead of the old pointed starburst.
const scallops = (petals: number) => `polygon(${Array.from({ length: 144 }, (_, i) => {
  const angle = i * Math.PI * 2 / 144;
  const radius = 45 + 3 * Math.cos(petals * angle);
  return `${50 + radius * Math.cos(angle)}% ${50 + radius * Math.sin(angle)}%`;
}).join(",")})`;
const OUTLINE = { cookie: scallops(8), flower: scallops(6), squircle: undefined };

// Clip-path outline with a colour set by the caller. `morph` turns the cookie into a flower on hover.
export const Shape = ({
  kind = "cookie",
  morph = false,
  className,
  children,
}: {
  kind?: ShapeKind;
  morph?: boolean;
  className?: string;
  children?: ReactNode;
}) => (
  <div
    style={{ "--shape-outline": OUTLINE[kind], "--shape-hover": morph ? OUTLINE.flower : OUTLINE[kind] } as CSSProperties}
    className={cx(
      "grid shrink-0 place-items-center shape-morph",
      KIND[kind],
      kind !== "squircle" && "soft-shape",
      morph && "hover:shape-flower",
      className,
    )}
  >
    {children}
  </div>
);
