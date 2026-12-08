import type { ReactNode } from "react";
import { cx } from "../lib/cx";

export type IconName =
  | "plus"
  | "logout"
  | "more"
  | "eye"
  | "eyeOff"
  | "copy"
  | "stop"
  | "edit"
  | "rotate"
  | "trash"
  | "layers"
  | "back"
  | "qr"
  | "link"
  | "key"
  | "kick"
  | "sparkle"
  | "language"
  | "check"
  | "close";

// Inline 24x24 glyphs, stroked with currentColor.
const GLYPHS: Record<IconName, ReactNode> = {
  language: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  logout: (
    <>
      <path d="M14 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H14" />
      <path d="M10 12h10M16.5 8.5 20 12l-3.5 3.5" />
    </>
  ),
  more: (
    <>
      <circle cx="12" cy="5" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.9" fill="currentColor" stroke="none" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.7A9.9 9.9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.6 16.6 0 0 1-2.6 3.4" />
      <path d="M6.4 7.4A16.4 16.4 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.6 9.6 0 0 0 4.3-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="3" />
      <path d="M5 15.5V6A2.5 2.5 0 0 1 7.5 3.5H15" />
    </>
  ),
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="3" fill="currentColor" stroke="none" />,
  edit: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </>
  ),
  rotate: (
    <>
      <path d="M4.5 12a7.5 7.5 0 0 1 13.2-4.9" />
      <path d="M18.5 3.5v4h-4" />
      <path d="M19.5 12a7.5 7.5 0 0 1-13.2 4.9" />
      <path d="M5.5 20.5v-4h4" />
    </>
  ),
  trash: <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" />,
  layers: (
    <>
      <path d="M12 3.5 21 8l-9 4.5L3 8z" />
      <path d="M3 12.5l9 4.5 9-4.5M3 17l9 4.5 9-4.5" />
    </>
  ),
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  qr: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <path d="M13.5 13.5h3M20.5 13.5v3.5M13.5 20.5h3.5M17.5 17.5h3v3" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.2 1.2" />
      <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.2-1.2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4.5" />
      <path d="M11.2 11.8 20 3M16.5 6.5l2.5 2.5M14 9l2 2" />
    </>
  ),
  kick: (
    <>
      <circle cx="10" cy="8" r="4" />
      <path d="M3 20a7 7 0 0 1 11-5.8" />
      <path d="M16.5 15.5l5 5M21.5 15.5l-5 5" />
    </>
  ),
  sparkle: <path d="M12 3c.6 4.6 2.4 6.4 9 9-6.6 2.6-8.4 4.4-9 9-.6-4.6-2.4-6.4-9-9 6.6-2.6 8.4-4.4 9-9z" />,
};

export const Icon = ({ name, className }: { name: IconName; className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className={cx("shrink-0", className ?? "size-6")}
  >
    {GLYPHS[name]}
  </svg>
);
