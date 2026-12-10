import { useCallback, useRef, useState, type ChangeEvent } from "react";
import { Button, Icon } from "@hummingbird/ui";
import { cameraSupported } from "../lib/camera";
import type { Hub, SlaveTask } from "../lib/hub";
import { useObjectUrl } from "../lib/hooks";
import { CameraView } from "./CameraView";
import { useT } from "../i18n";

// Full-screen proof photo for finishing a task: a viewfinder (or the same file-capture fallback as photo requests
// when the camera is unavailable) or an existing photo picked from the gallery, then a preview with Retake / Send.
// Sending the photo is what marks the task done.
export const TaskProofSheet = ({ hub, task, onClose }: { hub: Hub; task: SlaveTask; onClose: () => void }) => {
  const t = useT();
  const [preview, setPreview] = useState<Blob | null>(null);
  const [camera, setCamera] = useState(cameraSupported);
  const captureInput = useRef<HTMLInputElement>(null);
  // Picks an existing photo (gallery or files) instead of taking one; same preview and upload as a capture.
  const pickInput = useRef<HTMLInputElement>(null);
  const previewUrl = useObjectUrl(preview);
  const cameraFailed = useCallback(() => setCamera(false), []);
  const sending = hub.finishing === task.id;

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) setPreview(file);
  };

  // Failures are reported by the hub as toasts; the sheet stays open so the photo can be sent again.
  const send = () => {
    if (!preview || sending) return;
    void hub.finishTask(task.id, preview).then((close) => { if (close) onClose(); });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t("taskProofTitle")} className="fixed inset-0 z-50 flex flex-col gap-4 bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-on-surface">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-extrabold">{t("taskProofTitle")}</h2>
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-base font-semibold">{task.text}</p>
        <p className="text-sm text-on-surface-variant">{t("taskProofHint")}</p>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {preview && previewUrl ? (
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

      <div className="flex flex-col gap-3">
        {preview ? (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="tonal" block className="h-14" disabled={sending} onClick={() => setPreview(null)}>
              {t("retake")}
            </Button>
            <Button block className="h-14" disabled={sending} onClick={send}>
              {sending ? t("sending") : t("send")}
            </Button>
          </div>
        ) : (
          <Button variant="tonal" block className="h-14" disabled={sending} onClick={() => pickInput.current?.click()}>
            <Icon name="upload" className="size-5" /> {t("pick")}
          </Button>
        )}
        <Button variant="text" block disabled={sending} onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
};
