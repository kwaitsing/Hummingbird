import { useEffect, useRef, useState, type RefObject } from "react";
import { t } from "./messages";

// Live camera streams with a front/back switch. Shared by the QR scanner and app viewfinders.

export type CameraFacing = "environment" | "user";

const otherFacing = (facing: CameraFacing): CameraFacing => (facing === "user" ? "environment" : "user");

const readFacing = (key: string | undefined): CameraFacing => {
  if (!key) return "environment";
  try {
    return localStorage.getItem(key) === "user" ? "user" : "environment";
  } catch {
    return "environment";
  }
};

const writeFacing = (key: string | undefined, facing: CameraFacing): void => {
  if (!key) return;
  try {
    localStorage.setItem(key, facing);
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
};

// A 1×1 transparent GIF for <video poster>. Without a poster, Android WebView paints a grey play glyph
// before the first frame (and before CameraCover renders).
export const BLANK_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const stopTracks = (stream: MediaStream): void => stream.getTracks().forEach((track) => track.stop());

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (callback: () => void) => number };

// Calls `onFrame` once the video shows its first real frame. Until then browsers (Android WebView above all)
// paint their own placeholder, which callers cover. requestVideoFrameCallback fires on the first painted frame;
// elsewhere "playing" with decoded dimensions is the closest signal. Returns a canceller.
const whenFirstFrame = (video: FrameVideo, onFrame: () => void): (() => void) => {
  let done = false;
  const finish = (): void => {
    if (done || video.videoWidth === 0) return;
    done = true;
    cleanup();
    onFrame();
  };
  const events = ["playing", "loadeddata", "resize"] as const;
  const cleanup = (): void => events.forEach((name) => video.removeEventListener(name, onEvent));
  const onEvent = (): void => {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(finish);
    else if (!video.paused && video.readyState >= 2) finish();
  };
  events.forEach((name) => video.addEventListener(name, onEvent));
  onEvent();
  return () => {
    done = true;
    cleanup();
  };
};

// Maps getUserMedia failures to translated messages. Keeps the original error name.
export const cameraError = (error: unknown): Error => {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  const key =
    name === "NotAllowedError" || name === "SecurityError" ? "cameraDenied"
    : name === "NotFoundError" || name === "OverconstrainedError" ? "cameraNotFound"
    : name === "NotReadableError" || name === "AbortError" ? "cameraBusy"
    : null;
  if (key === null) return error instanceof Error ? error : new Error(String(error));
  const translated = new Error(t(key));
  translated.name = name;
  return translated;
};

// Opens one camera without audio. `facing` is a preference: the browser falls back to any camera.
// navigator.mediaDevices is undefined outside secure contexts (plain http on a LAN address).
export const openCamera = (facing: CameraFacing = "environment"): Promise<MediaStream> => {
  if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new Error(t("cameraNeedsHttps")));
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false });
};

// Device labels need a granted permission, but the count of video inputs is enough here.
const countCameras = async (): Promise<number> => {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === "videoinput").length;
  } catch {
    return 0;
  }
};

export interface CameraStreamOptions {
  /** localStorage key remembering the last facing for this use. Without it, every mount starts on the back camera. */
  storageKey?: string;
  /** The camera could not start at all (permission denied, no camera, insecure origin). The stream is stopped. */
  onError?: (error: Error) => void;
  /** A flip failed; the previous camera is being restored. */
  onFlipError?: (error: Error) => void;
}

export interface CameraStream {
  /** Facing of the running (or starting) camera. */
  facing: CameraFacing;
  /** True for a front camera: mirror the preview only, never the captured frames. */
  mirrored: boolean;
  /** True once a stream runs and the device reports at least two cameras. */
  canFlip: boolean;
  /** True while the video shows real camera frames. False while starting, flipping, after stop and after an error:
   *  cover the video then (see CameraCover), since browsers paint their own placeholder. */
  ready: boolean;
  /** Switches between front and back. Safe to call rapidly: only the latest request wins. */
  flip: () => void;
  /** Stops the camera for good (unmounting does this too). */
  stop: () => void;
}

// Runs a camera stream into `videoRef` from mount to unmount. Only one stream is held at a time:
// the old tracks are stopped before the next camera is requested, since iOS cannot hold two.
export const useCameraStream = (
  videoRef: RefObject<HTMLVideoElement | null>,
  { storageKey, onError, onFlipError }: CameraStreamOptions = {},
): CameraStream => {
  const [facing, setFacing] = useState<CameraFacing>(() => readFacing(storageKey));
  const [mirrored, setMirrored] = useState(false);
  const [canFlip, setCanFlip] = useState(false);
  const [ready, setReady] = useState(false);
  const initial = useRef(facing);
  const keyRef = useRef(storageKey);
  const errorRef = useRef(onError);
  const flipErrorRef = useRef(onFlipError);
  const flipRef = useRef<() => void>(() => {});
  const stopRef = useRef<() => void>(() => {});
  keyRef.current = storageKey;
  errorRef.current = onError;
  flipErrorRef.current = onFlipError;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let alive = true;
    let request = 0;
    let stream: MediaStream | null = null;
    // Last facing that worked, and the last one asked for (they differ while a flip is pending).
    let active = initial.current;
    let wanted = active;
    let cancelFrame = (): void => {};

    const release = (): void => {
      cancelFrame();
      cancelFrame = () => {};
      setReady(false);
      if (stream) stopTracks(stream);
      stream = null;
      video.srcObject = null;
    };

    const start = async (next: CameraFacing, fallback: CameraFacing | null): Promise<void> => {
      const id = ++request;
      wanted = next;
      release();
      setFacing(next);
      setCanFlip(false);
      try {
        const media = await openCamera(next);
        if (!alive || id !== request) {
          stopTracks(media);
          return;
        }
        stream = media;
        video.srcObject = media;
        // Watched only after srcObject is set, so a frame of the previous stream never counts.
        cancelFrame = whenFirstFrame(video, () => {
          if (alive && id === request) setReady(true);
        });
        active = next;
        if (fallback !== null) writeFacing(keyRef.current, next);
        // The browser may pick another camera than asked for; trust the track when it says which.
        const reported = media.getVideoTracks()[0]?.getSettings().facingMode;
        setMirrored(reported ? reported === "user" : next === "user");
        // autoPlay covers most browsers; a rejected play() (e.g. interrupted by the next flip) is not fatal.
        await video.play().catch(() => undefined);
        const cameras = await countCameras();
        if (alive && id === request) setCanFlip(cameras >= 2);
      } catch (error) {
        if (!alive || id !== request) return;
        release();
        if (fallback !== null) {
          flipErrorRef.current?.(cameraError(error));
          void start(fallback, null);
          return;
        }
        alive = false;
        errorRef.current?.(cameraError(error));
      }
    };

    const stop = (): void => {
      alive = false;
      request++;
      release();
      setCanFlip(false);
    };

    flipRef.current = () => {
      if (alive) void start(otherFacing(wanted), active);
    };
    stopRef.current = stop;
    void start(active, null);
    return () => {
      flipRef.current = () => {};
      stopRef.current = () => {};
      stop();
    };
    // The stream lives for the component's lifetime; the ref target is fixed at mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    facing,
    mirrored,
    canFlip,
    ready,
    flip: () => flipRef.current(),
    stop: () => stopRef.current(),
  };
};
