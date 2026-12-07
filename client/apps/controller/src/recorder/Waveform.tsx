import { useEffect, useRef } from "react";
import type { Point } from "./rdp";
import { WAVEFORM_WINDOW_MS, type WaveformFrame } from "./sampling";
import { useT } from "../i18n";

// Mirrored envelope around the mid-line: the top edge runs forward, the bottom edge runs back.
const drawLiveWaveform = (context: CanvasRenderingContext2D, width: number, height: number, frame: WaveformFrame, color: string): void => {
  context.clearRect(0, 0, width, height);
  const mid = height / 2;
  const windowStart = frame.elapsedMs - WAVEFORM_WINDOW_MS;
  const xOf = (t: number): number => ((t - windowStart) / WAVEFORM_WINDOW_MS) * width;
  const visible = frame.points.filter((point) => point.t >= windowStart);

  context.strokeStyle = color;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, mid);
  context.lineTo(width, mid);
  context.globalAlpha = 0.25;
  context.stroke();
  context.globalAlpha = 1;

  if (visible.length > 0) {
    context.beginPath();
    visible.forEach((point, index) => {
      const x = xOf(point.t);
      const y = mid - point.v * mid;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    for (let index = visible.length - 1; index >= 0; index--) {
      const point = visible[index]!;
      context.lineTo(xOf(point.t), mid + point.v * mid);
    }
    context.closePath();
    context.globalAlpha = 0.6;
    context.fillStyle = color;
    context.fill();
    context.globalAlpha = 1;
  }

  // Playhead: the right edge is "now".
  context.fillRect(width - 2, 0, 2, height);
};

// Scrolling live waveform. Redraws every frame from `read`, and resizes for devicePixelRatio.
export const LiveWaveform = ({ read }: { read: () => WaveformFrame }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const color = getComputedStyle(canvas).color;
    let frame = 0;
    let width = 0;
    let height = 0;

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const draw = (): void => {
      drawLiveWaveform(context, width, height, read(), color);
      frame = requestAnimationFrame(draw);
    };

    resize();
    window.addEventListener("resize", resize);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [read]);

  return <canvas ref={canvasRef} aria-hidden="true" className="block size-full text-primary" />;
};

// Review waveform as SVG, with an optional playhead. The fill follows currentColor.
export const StaticWaveform = ({
  points,
  durationMs,
  playheadMs,
}: {
  points: readonly Point[];
  durationMs: number;
  playheadMs: number;
}) => {
  const t = useT();
  const span = Math.max(1, durationMs);
  const xOf = (t: number): number => (t / span) * 1000;
  const top = points.map((point) => `${xOf(point.t).toFixed(1)},${(500 - point.v * 500).toFixed(1)}`);
  const bottom = [...points].reverse().map((point) => `${xOf(point.t).toFixed(1)},${(500 + point.v * 500).toFixed(1)}`);

  return (
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="block size-full" role="img" aria-label={t("record.waveform")}>
      <line x1={0} y1={500} x2={1000} y2={500} stroke="var(--color-outline-variant)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <polygon
        points={[...top, ...bottom].join(" ")}
        fill="currentColor"
        fillOpacity={0.35}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {playheadMs > 0 && (
        <line x1={xOf(playheadMs)} y1={0} x2={xOf(playheadMs)} y2={1000} stroke="var(--color-on-surface)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
};
