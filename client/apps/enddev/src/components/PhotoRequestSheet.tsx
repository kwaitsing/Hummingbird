import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { Button, Chip, Icon, WavyIndicator } from "@hummingbird/ui";
import { cameraSupported } from "../lib/camera";
import type { Hub, PhotoRequest } from "../lib/hub";
import { useNow, useObjectUrl } from "../lib/hooks";
import { CameraView } from "./CameraView";
import { useT } from "../i18n";

// Full-screen request for a photo from this bridge. Shows the countdown to the deadline, a viewfinder (or a
// file-capture fallback without camera access), a button to pick an existing photo instead, a preview with
// Send / Retake, and a prominent Refuse.
export const PhotoRequestSheet = ({ hub, request }: { hub: Hub; request: PhotoRequest }) => {
  const t = useT();
  const now = useNow(250);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [camera, setCamera] = useState(cameraSupported);
  const captureInput = useRef<HTMLInputElement>(null);
  // Picks an existing photo (gallery or files) instead of taking one; same preview and upload as a capture.
  const pickInput = useRef<HTMLInputElement>(null);
  const previewUrl = useObjectUrl(preview);
  const seconds = Math.max(0, Math.ceil((request.deadline - now) / 1000));
  const expired = seconds <= 0;
  const cameraFailed = useCallback(() => setCamera(false), []);

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) setPreview(file);
  };

  // Failures are reported by the hub as toasts; the sheet stays open so the photo can be sent again.
  const send = () => {
    if (preview && !expired) void hub.submit(preview);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t("photoRequest")} className="fixed inset-0 z-50 flex flex-col gap-4 bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-on-surface">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold">{t("photoRequest")}</h2>
        <Chip tone={expired ? "error" : "primary"}>
          <span className="text-lg font-extrabold tabular-nums">{seconds}</span> {t("secondsUnit")}
        </Chip>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {request.sent ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-6 rounded-shape-4xl bg-surface-container-high p-6">
            {previewUrl && <img src={previewUrl} alt="" className="max-h-[55dvh] w-full rounded-shape-3xl object-contain" />}
            <Chip tone="sky">{t("voting")}</Chip>
            <WavyIndicator className="size-12 text-primary" />
          </div>
        ) : preview && previewUrl ? (
          <img src={previewUrl} alt={t("preview")} className="min-h-0 flex-1 rounded-shape-4xl bg-inverse-surface object-contain" />
        ) : camera ? (
          <CameraView onFailure={cameraFailed} onCapture={setPreview} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-shape-4xl bg-surface-container-high p-6">
            <Button onClick={() => captureInput.current?.click()} className="h-16 px-10 text-lg">
              <Icon name="eye" className="size-6" /> {t("takePhoto")}
            </Button>
          </div>
        )}
        <input ref={captureInput} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
        <input ref={pickInput} type="file" accept="image/*" hidden onChange={onFile} />
      </div>

      {!request.sent && (
        <div className="flex flex-col gap-3">
          {preview ? (
            <div className="grid grid-cols-2 gap-3">
              <Button variant="tonal" block className="h-14" disabled={request.sending || expired} onClick={() => setPreview(null)}>
                {t("retake")}
              </Button>
              <Button block className="h-14" disabled={request.sending || expired} onClick={send}>
                {request.sending ? t("sending") : t("send")}
              </Button>
            </div>
          ) : (
            <Button variant="tonal" block className="h-14" disabled={request.sending || expired} onClick={() => pickInput.current?.click()}>
              <Icon name="upload" className="size-5" /> {t("pick")}
            </Button>
          )}
          <Button variant="errorTonal" block className="h-16 text-lg" disabled={request.sending} onClick={() => hub.refuse()}>
            <Icon name="close" className="size-6" /> {t("refuse")}
          </Button>
        </div>
      )}
    </div>
  );
};
