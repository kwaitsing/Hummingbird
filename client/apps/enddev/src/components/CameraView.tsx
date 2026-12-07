import { useRef, useState } from "react";
import { BLANK_POSTER, useCameraStream } from "@hummingbird/core";
import { CameraCover, cx, IconButton, useToast } from "@hummingbird/ui";
import { PHOTO_CAMERA_KEY } from "../lib/camera";
import { captureFrame } from "../lib/image";
import { errorText } from "../lib/hub";
import { useT } from "../i18n";

// Live viewfinder with a shutter and, when the device has two cameras, a front/back switch.
// Stops the camera when unmounted. `onFailure` runs if the camera cannot start.
// The front camera's preview is mirrored; captured photos never are (frames are read from the unmirrored source).
// `blurred` hides the picture from the person holding the phone (the chastity lock code): only the on-screen preview is
// blurred; captured frames are read from the video source and stay sharp.
export const CameraView = ({ onCapture, onFailure, square = false, blurred = false }: { onCapture: (photo: Blob) => void; onFailure: () => void; square?: boolean; blurred?: boolean }) => {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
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
      <button
        type="button"
        aria-label={t("shutter")}
        disabled={busy || !camera.ready}
        onClick={() => void shoot()}
        className="absolute bottom-6 left-1/2 grid size-20 -translate-x-1/2 cursor-pointer place-items-center rounded-full border-4 border-white bg-white/25 shadow-elevation-2 transition-colors duration-(--duration-fast) ease-effects hover:bg-white/40 disabled:opacity-50"
      >
        <span className="size-14 rounded-full bg-white" />
      </button>
      {camera.canFlip && (
        <IconButton
          icon="cameraSwitch"
          label={t("flipCamera")}
          tonal
          disabled={busy}
          onClick={camera.flip}
          className="absolute right-6 bottom-10"
        />
      )}
    </div>
  );
};
