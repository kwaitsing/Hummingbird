import { useCallback, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Button, Card, Icon, IconButton, TextField, useToast } from "@hummingbird/ui";
import { cameraSupported } from "../lib/camera";
import { errorText, NAME_MAX, type Hub } from "../lib/hub";
import { useObjectUrl } from "../lib/hooks";
import { CameraView } from "./CameraView";
import { CoverCropDialog } from "./CoverCropDialog";
import { useT } from "../i18n";

// Bridge profile (hub only): name and cover. Saved locally and sent to the server on every welcome.
// `collapsible` folds it into a summary row (closed by default); the join screen shows it expanded.
export const ProfileCard = ({ hub, collapsible = false }: { hub: Hub; collapsible?: boolean }) => {
  const t = useT();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cropSource, setCropSource] = useState<Blob | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const captureInput = useRef<HTMLInputElement>(null);
  const coverUrl = useObjectUrl(hub.cover);
  const cameraFailed = useCallback(() => {
    setCamera(false);
    toast(t("cameraUnavailable"));
  }, [toast, t]);

  const commitName = () => {
    if (draft === null) return;
    setDraft(null);
    if (!hub.setName(draft)) toast(t("nameLength"));
  };

  const onNameKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") event.currentTarget.blur();
  };

  const saveCover = async (source: Blob) => {
    setSaving(true);
    try {
      await hub.setCover(source);
    } catch (error) {
      toast(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) setCropSource(file);
  };

  const takePicture = () => {
    if (cameraSupported()) setCamera(true);
    else captureInput.current?.click();
  };

  // Narrow: stacked. Wide (container ≥ 36rem): cover on the left, actions and name on the right.
  const body = (
    <div className="@container">
    <div className="flex flex-col gap-5 @xl:grid @xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @xl:items-start @xl:gap-6">
        <div className="w-full min-w-0 overflow-hidden rounded-shape-xl bg-secondary-container text-on-secondary-container">
          {coverUrl ? <img src={coverUrl} alt={t("profileCover")} className="block h-auto w-full" /> : <span className="grid aspect-[16/9] place-items-center">{t("coverPhoto")}</span>}
        </div>
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex min-w-0 flex-1 flex-wrap gap-2 [&>button]:whitespace-nowrap">
          <Button variant="tonal" disabled={saving} onClick={takePicture}>
            <Icon name="eye" className="size-5" /> {t("takePhoto")}
          </Button>
          <Button variant="tonal" disabled={saving} onClick={() => fileInput.current?.click()}>
            <Icon name="upload" className="size-5" /> {t("pick")}
          </Button>
          {hub.cover && <Button variant="text" disabled={saving} onClick={() => setCropSource(hub.cover)}>{t("crop")}</Button>}
        </div>
      <TextField
        id="bridge-name"
        label={t("name")}
        required
        autoComplete="off"
        maxLength={NAME_MAX}
        placeholder={hub.bridgeId ? t("slaveNamed", { id: hub.bridgeId }) : t("appTitle")}
        value={draft ?? hub.name ?? ""}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitName}
        onKeyDown={onNameKey}
      />
      {!hub.profileReady && <Button disabled={saving || !hub.cover || !(draft ?? hub.name ?? "").trim()} onClick={() => {
        if (!hub.setName(draft ?? hub.name ?? "")) toast(t("nameLength"));
        setDraft(null);
        if (hub.cover) void saveCover(hub.cover);
      }}>{saving ? t("joining") : t("joinGroup")}</Button>}
      </div>
    </div>
    </div>
  );

  return (
    <Card className={collapsible ? "overflow-hidden p-0 shadow-elevation-1" : "flex flex-col gap-5 p-5 shadow-elevation-1"}>
      {collapsible ? (
        <details className="group">
          <summary className="flex min-h-18 cursor-pointer list-none items-center gap-3 px-5 py-3 transition-colors duration-200 hover:bg-on-surface/8 focus-visible:-outline-offset-4 [&::-webkit-details-marker]:hidden">
            <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary-container text-on-secondary-container">
              {coverUrl ? <img src={coverUrl} alt="" className="size-full object-cover" /> : <Icon name="eye" className="size-5" />}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-xl font-extrabold">{t("profile")}</span>
              <span className="truncate text-sm text-on-surface-variant">{hub.name || (hub.bridgeId ? t("slaveNamed", { id: hub.bridgeId }) : "")}</span>
            </span>
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 shrink-0 text-on-surface-variant transition-transform duration-300 ease-spring group-open:rotate-180">
              <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <div className="md-disclosure-content flex flex-col gap-5 px-5 pt-2 pb-5">{body}</div>
        </details>
      ) : (
        <>
          <h2 className="text-xl font-extrabold">{t("profile")}</h2>
          {body}
        </>
      )}
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={onFile} />
      <input ref={captureInput} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      {camera && (
        <div className="fixed inset-0 z-50 flex flex-col gap-4 bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label={t("takePhoto")}>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold">{t("picture")}</h2>
            <IconButton icon="close" label={t("close")} tonal onClick={() => setCamera(false)} />
          </div>
          <CameraView
            onFailure={cameraFailed}
            onCapture={(photo) => {
              setCamera(false);
              setCropSource(photo);
            }}
          />
        </div>
      )}
      {cropSource && <CoverCropDialog source={cropSource} onClose={() => setCropSource(null)}
        onSave={async (image) => {
          setSaving(true);
          try { await hub.setCover(image); } finally { setSaving(false); }
        }} />}
    </Card>
  );
};
