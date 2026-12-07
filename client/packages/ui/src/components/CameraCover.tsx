import { cx } from "../cx";
import { Icon } from "./Icon";
import { Shape } from "./Shape";
import { WavyIndicator } from "./Wavy";

export interface CameraCoverProps {
  /** Shown while true; fades out once the camera shows real frames. */
  visible: boolean;
  /** Announced while the camera starts, e.g. "Starting camera". */
  label: string;
  className?: string;
}

// Material 3 placeholder laid over a camera <video> until its first frame, so the browser's own loading
// placeholder (Android WebView's grey play glyph, black boxes) never shows. Place it inside a relative parent,
// after the video and before any controls. It never takes pointer events, so controls above stay usable.
export const CameraCover = ({ visible, label, className }: CameraCoverProps) => (
  <div
    role="status"
    aria-live="polite"
    aria-hidden={!visible}
    className={cx(
      "pointer-events-none absolute inset-0 grid place-items-center bg-surface-container-highest text-on-surface-variant",
      "transition-opacity duration-(--duration-default) ease-effects",
      visible ? "opacity-100" : "opacity-0",
      className,
    )}
  >
    <div className="flex flex-col items-center gap-4">
      <Shape kind="cookie" className="anim-bob size-20 bg-primary-container text-on-primary-container">
        <Icon name="camera" className="size-9" />
      </Shape>
      <span className="text-primary">
        <WavyIndicator className="size-12" />
      </span>
      <span className="sr-only">{visible ? label : ""}</span>
    </div>
  </div>
);
