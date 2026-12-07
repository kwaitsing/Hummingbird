// Legacy tone API retained for callers; device controls use the primary role consistently.
export const CANDY_TONES = ["primary", "secondary", "tertiary", "peach", "sky"] as const;

export type CandyTone = (typeof CANDY_TONES)[number];

export const candyTone = (_index: number): CandyTone => "primary";

// Soft container swatch with its on-container text.
export const CANDY_SWATCH: Record<CandyTone, string> = {
  primary: "bg-primary-container text-on-primary-container",
  secondary: "bg-secondary-container text-on-secondary-container",
  tertiary: "bg-tertiary-container text-on-tertiary-container",
  peach: "bg-peach-container text-on-peach-container",
  sky: "bg-sky-container text-on-sky-container",
};

// Solid fill with its on-color text.
export const CANDY_SOLID: Record<CandyTone, string> = {
  primary: "bg-primary text-on-primary",
  secondary: "bg-secondary text-on-secondary",
  tertiary: "bg-tertiary text-on-tertiary",
  peach: "bg-peach text-on-peach",
  sky: "bg-sky text-on-sky",
};

// Colour for a CSS custom property read by the slider track and thumb.
export const candyColor = (tone: CandyTone): string => `var(--md-${tone})`;
