import { useEffect, useRef, useState } from "react";
import { BLANK_POSTER, useCameraStream } from "@hummingbird/core";
import { CameraCover, cx, IconButton, useToast } from "@hummingbird/ui";
import { nextTimerDelay, PHOTO_CAMERA_KEY, readTimerDelay, writeTimerDelay, type TimerDelay } from "../lib/camera";
import { captureFrame } from "../lib/image";
import { errorText } from "../lib/hub";
import { useShutterKeys } from "../native/shutter-keys";
import { useT } from "../i18n";

// Live viewfinder with a shutter, a self-timer and, when the device has two cameras, a front/back switch.
// Stops the camera when unmounted. `onFailure` runs if the camera cannot start.
// The front camera's preview is mirrored; captured photos never are (frames are read from the unmirrored source).
// `blurred` hides the picture from the person holding the phone (the chastity lock code): only the on-screen preview is
// blurred; captured frames are read from the video source and stay sharp.
// Self-timer: the timer button cycles Off / 3 s / 10 s (remembered). With a delay set, the shutter starts a countdown;
// pressing it again cancels. The countdown is also cancelled when the camera stops showing frames (flip, failure).
// Bluetooth shutter remotes (volume, camera, Enter or Space keys) press the shutter while the viewfinder is shown.
export const CameraView = ({ onCapture, onFailure, square = false, blurred = false }: { onCapture: (photo: Blob) => void; onFailure: () => void; square?: boolean; blurred?: boolean }) => {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [delay, setDelay] = useState<TimerDelay>(readTimerDelay);
  // Seconds left on the running self-timer, or null when none runs.
  const [countdown, setCountdown] = useState<number | null>(null);
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const camera = useCameraStream(video, {
    storageKey: PHOTO_CAMERA_KEY,
    onError: () => failure.current(),
    onFlipError: (error) => toast(error.message),
  });

  const shoot = async () => {
    if (!video.current || busy || !camera.ready) return;
    setBusy(true);
    try {
      onCapture(await captureFrame(video.current));
    } catch (error) {
      toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const shootRef = useRef(shoot);
  shootRef.current = shoot;

  useEffect(() => {
    if (countdown === null) return;
    if (!camera.ready) {
      setCountdown(null);
      return;
    }
    if (countdown <= 0) {
      setCountdown(null);
      void shootRef.current();
      return;
    }
    const id = window.setTimeout(() => setCountdown((left) => (left === null ? null : left - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [countdown, camera.ready]);

  const counting = countdown !== null;

  const onShutter = () => {
    if (counting) setCountdown(null);
    else if (delay > 0) setCountdown(delay);
    else void shoot();
  };

  // A Bluetooth shutter remote acts as the on-screen shutter, and is ignored whenever that button is disabled.
  useShutterKeys(() => {
    if (!busy && camera.ready) onShutter();
  });

  const cycleDelay = () => {
    const next = nextTimerDelay(delay);
    setDelay(next);
    writeTimerDelay(next);
  };

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-shape-4xl bg-inverse-surface">
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        poster={BLANK_POSTER}
        aria-label={t("camera")}
        className={cx("size-full object-cover", square && "aspect-square", camera.mirrored && "-scale-x-100", blurred && "scale-125 blur-3xl")}
      />
      <CameraCover visible={!camera.ready} label={t("cameraStarting")} />
      {counting && (
        <div aria-live="assertive" className="pointer-events-none absolute inset-0 grid place-items-center">
          <span key={countdown} className="text-9xl font-extrabold text-white tabular-nums drop-shadow-lg">
            {countdown}
          </span>
        </div>
      )}
      <div className="absolute bottom-10 left-6">
        <IconButton
          icon="timer"
          label={delay > 0 ? t("selfTimerSeconds", { seconds: delay }) : t("selfTimerOff")}
          aria-pressed={delay > 0}
          tonal
          disabled={busy || counting}
          onClick={cycleDelay}
        />
        {delay > 0 && (
          <span className="pointer-events-none absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-bold text-on-primary tabular-nums">
            {delay}
          </span>
        )}
      </div>
      <button
        type="button"
        aria-label={counting ? t("cancelSelfTimer") : t("shutter")}
        disabled={busy || !camera.ready}
        onClick={onShutter}
        className="absolute bottom-6 left-1/2 grid size-20 -translate-x-1/2 cursor-pointer place-items-center rounded-full border-4 border-white bg-white/25 shadow-elevation-2 transition-colors duration-(--duration-fast) ease-effects hover:bg-white/40 disabled:opacity-50"
      >
        <span className={cx("bg-white transition-all duration-(--duration-fast) ease-effects", counting ? "size-7 rounded-md" : "size-14 rounded-full")} />
      </button>
      {camera.canFlip && (
        <IconButton
          icon="cameraSwitch"
          label={t("flipCamera")}
          tonal
          disabled={busy || counting}
          onClick={camera.flip}
          className="absolute right-6 bottom-10"
        />
      )}
    </div>
  );
};
