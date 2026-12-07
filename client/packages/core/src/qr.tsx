import { useEffect, useRef, type CSSProperties } from "react";
import jsQR from "jsqr";
import { CameraCover, IconButton, useToast } from "@hummingbird/ui";
import { BLANK_POSTER, useCameraStream } from "./camera";
import { useT } from "./messages";

// Camera QR scanning. Uses BarcodeDetector when the browser has it, otherwise jsQR on downscaled frames.

const SCAN_INTERVAL_MS = 150;
const MAX_FRAME_WIDTH = 640;

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
}

type BarcodeDetectorConstructor = new (options: { formats: string[] }) => BarcodeDetectorLike;

let detector: BarcodeDetectorLike | null | undefined;

const nativeDetector = (): BarcodeDetectorLike | null => {
  if (detector !== undefined) return detector;
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  detector = Ctor ? new Ctor({ formats: ["qr_code"] }) : null;
  return detector;
};

// Draws the current video frame into `canvas` (scaled down) and returns its pixels.
const drawFrame = (video: HTMLVideoElement, canvas: HTMLCanvasElement): ImageData | null => {
  const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
};

// Returns the decoded QR text in this frame, or null.
const decodeFrame = async (video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string | null> => {
  const native = nativeDetector();
  if (native) {
    try {
      const [first] = await native.detect(video);
      if (first) return first.rawValue;
    } catch {
      // Fall through to jsQR.
    }
  }
  const pixels = drawFrame(video, canvas);
  if (!pixels) return null;
  return jsQR(pixels.data, pixels.width, pixels.height)?.data ?? null;
};

export interface QrScannerProps {
  /** Called once with the first QR text seen. Scanning stops afterwards. */
  onResult: (text: string) => void;
  /** Called when the camera cannot start (permission denied, no camera, insecure origin). Messages are translated. */
  onError?: (error: Error) => void;
  /** Applied to the <video> element. The video fills its parent by default. */
  className?: string;
}

// Inline styles: @hummingbird/core is not scanned by Tailwind.
const FILL: CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };
const MIRROR: CSSProperties = { transform: "scaleX(-1)" };

// Full-size live camera view with a front/back switch (shown when the device has two cameras).
// Stops every track on unmount. Other overlay controls (close, etc.) belong to the caller.
export const QrScanner = ({ onResult, onError, className }: QrScannerProps) => {
  const t = useT();
  const toast = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const resultRef = useRef(onResult);
  const errorRef = useRef(onError);
  resultRef.current = onResult;
  errorRef.current = onError;
  const camera = useCameraStream(videoRef, {
    storageKey: "hummingbird.camera.scanner",
    onError: (error) => errorRef.current?.(error),
    onFlipError: (error) => toast(error.message),
  });
  const stopCamera = useRef(camera.stop);
  stopCamera.current = camera.stop;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    let scanning = false;
    let done = false;

    // Frames are read from the video source, which is never mirrored: CSS transforms only affect the preview.
    const scan = async (): Promise<void> => {
      if (scanning || done || video.readyState < 2 || video.videoWidth === 0) return;
      scanning = true;
      try {
        const text = await decodeFrame(video, canvas);
        if (text !== null && !done) {
          done = true;
          window.clearInterval(timer);
          stopCamera.current();
          resultRef.current(text);
        }
      } finally {
        scanning = false;
      }
    };

    const timer = window.setInterval(() => void scan(), SCAN_INTERVAL_MS);
    return () => {
      done = true;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <video
        ref={videoRef}
        muted
        playsInline
        autoPlay
        poster={BLANK_POSTER}
        className={className}
        style={{ ...(className ? undefined : FILL), ...(camera.mirrored ? MIRROR : undefined) }}
      />
      <CameraCover visible={!camera.ready} label={t("cameraStarting")} />
      {camera.canFlip && (
        <div style={{ position: "absolute", right: 16, bottom: 16 }}>
          <IconButton icon="cameraSwitch" label={t("flipCamera")} tonal onClick={camera.flip} />
        </div>
      )}
    </div>
  );
};
