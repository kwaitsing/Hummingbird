import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button, Card, Chip, cx, Icon, Shape, TextField, WavyIndicator } from "@hummingbird/ui";
import { cameraSupported } from "../lib/camera";
import { useNow, useObjectUrl } from "../lib/hooks";
import type { LockClient, OpenReason } from "../lib/lock";
import { CameraView } from "./CameraView";
import { useT } from "../i18n";

// Remaining time as "2d 03:04:05" (days only when needed). Language-neutral on purpose.
export const formatRemaining = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86400);
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
};

// Compact duration such as "1d 2h", "45m" or "30s". Language-neutral on purpose.
export const formatDuration = (seconds: number): string => {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`, rest && `${rest}s`].filter(Boolean);
  return parts.length ? parts.slice(0, 2).join(" ") : "0s";
};

const DURATION_PRESETS = [900, 3600, 6 * 3600, 86400, 3 * 86400, 7 * 86400] as const;
const EXTEND_PRESETS = [900, 3600, 6 * 3600, 86400, 3 * 86400] as const;
// Same cap as the server (10 years).
const MAX_MINUTES = 10 * 365 * 24 * 60;

// Whole minutes from 1 to the server's cap. Anything else is null.
const parseMinutes = (text: string): number | null => {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_MINUTES ? value : null;
};

const PresetRow = ({ label, presets, value, onPick }: { label: string; presets: readonly number[]; value: number | null; onPick: (seconds: number) => void }) => (
  <div role="group" aria-label={label} className="flex flex-wrap gap-2">
    {presets.map((preset) => (
      <button
        key={preset}
        type="button"
        aria-pressed={value === preset}
        onClick={() => onPick(preset)}
        className={cx(
          "h-10 min-w-14 cursor-pointer rounded-full px-4 text-sm font-bold tabular-nums transition-colors duration-(--duration-fast) ease-effects",
          value === preset ? "bg-primary text-on-primary shadow-elevation-1" : "bg-surface-container-highest text-on-surface-variant hover:bg-on-surface/8",
        )}
      >
        {formatDuration(preset)}
      </button>
    ))}
  </div>
);

// Lock time picker for setup. Every pick is sent at once, so the masters see it live. The timer only starts when the
// code photo locks the lock.
const DurationPicker = ({ lock, duration }: { lock: LockClient; duration: number | null }) => {
  const t = useT();
  const [minutesText, setMinutesText] = useState(duration !== null ? String(Math.round(duration / 60)) : "");
  const minutes = parseMinutes(minutesText);
  const pick = (seconds: number) => {
    setMinutesText(String(Math.round(seconds / 60)));
    lock.setDuration(seconds);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-bold">{t("lockDuration")}</span>
        <span className="text-sm font-bold tabular-nums">{duration !== null ? formatDuration(duration) : t("lockDurationUnset")}</span>
      </div>
      <PresetRow label={t("lockDuration")} presets={DURATION_PRESETS} value={duration} onPick={pick} />
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (minutes !== null) lock.setDuration(minutes * 60); }}>
        <div className="min-w-0 flex-1">
          <TextField
            label={t("lockDurationMinutes")}
            inputMode="numeric"
            autoComplete="off"
            value={minutesText}
            aria-invalid={minutesText !== "" && minutes === null}
            onChange={(event) => setMinutesText(event.target.value.trim())}
          />
        </div>
        <Button type="submit" variant="tonal" disabled={minutes === null || minutes * 60 === duration}>{t("lockDurationSet")}</Button>
      </form>
    </div>
  );
};

// Extending a running lock: pick an amount, then confirm. There is no way back, so it takes two taps.
const ExtendPicker = ({ lock }: { lock: LockClient }) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [seconds, setSeconds] = useState<number | null>(null);
  const close = () => { setOpen(false); setSeconds(null); };
  if (!open) {
    return (
      <Button variant="tonal" onClick={() => setOpen(true)}>
        <Icon name="lock" className="size-5" /> {t("lockExtend")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-on-surface-variant">{t("lockExtendHint")}</p>
      <PresetRow label={t("lockExtend")} presets={EXTEND_PRESETS} value={seconds} onPick={setSeconds} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={seconds === null} onClick={() => { if (seconds !== null) lock.extend(seconds); close(); }}>
          {seconds !== null ? t("lockExtendConfirm", { duration: formatDuration(seconds) }) : t("lockExtend")}
        </Button>
        <Button variant="text" onClick={close}>{t("cancel")}</Button>
      </div>
    </div>
  );
};

// Full-screen, deliberately blurred viewfinder for photographing the lock's code. The slave cannot read what the
// camera sees; the sharp photo goes straight to the server and only comes back when the masters open the lock.
export const LockCameraSheet = ({ lock, onClose }: { lock: LockClient; onClose: () => void }) => {
  const t = useT();
  const [preview, setPreview] = useState<Blob | null>(null);
  const [camera, setCamera] = useState(cameraSupported);
  const captureInput = useRef<HTMLInputElement>(null);
  const previewUrl = useObjectUrl(preview);
  const cameraFailed = useCallback(() => setCamera(false), []);

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) setPreview(file);
  };

  const send = async () => {
    if (preview && (await lock.upload(preview))) onClose();
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={t("lockPhotoTitle")} className="fixed inset-0 z-50 flex flex-col gap-4 bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-on-surface">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-extrabold">{t("lockPhotoTitle")}</h2>
        <p className="text-sm text-on-surface-variant">{t("lockPhotoHint")}</p>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {preview && previewUrl ? (
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-shape-4xl bg-inverse-surface">
            <img src={previewUrl} alt={t("lockPhotoBlurred")} className="size-full scale-125 object-cover blur-3xl" />
          </div>
        ) : camera ? (
          <CameraView blurred onFailure={cameraFailed} onCapture={setPreview} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-shape-4xl bg-surface-container-high p-6">
            <Button onClick={() => captureInput.current?.click()} className="h-16 px-10 text-lg">
              <Icon name="camera" className="size-6" /> {t("takePhoto")}
            </Button>
          </div>
        )}
        <input ref={captureInput} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      </div>
      <div className="flex flex-col gap-3">
        {preview && (
          <div className="grid grid-cols-2 gap-3">
            <Button variant="tonal" block className="h-14" disabled={lock.uploading} onClick={() => setPreview(null)}>
              {t("retake")}
            </Button>
            <Button block className="h-14" disabled={lock.uploading} onClick={() => void send()}>
              {lock.uploading ? t("sending") : t("lockPhotoSend")}
            </Button>
          </div>
        )}
        <Button variant="text" block disabled={lock.uploading} onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
};

// The password photo, fetched while the lock is open or unlocked.
const LockPhoto = ({ lock, version }: { lock: LockClient; version: number }) => {
  const t = useT();
  const [photo, setPhoto] = useState<Blob | null>(null);
  const url = useObjectUrl(photo);
  useEffect(() => {
    let active = true;
    void lock.fetchPhoto().then((blob) => { if (active) setPhoto(blob); }).catch(() => {});
    return () => { active = false; };
  }, [lock, version]);
  if (!url) return <WavyIndicator />;
  return <img src={url} alt={t("lockCode")} className="max-h-[50dvh] w-full rounded-shape-2xl bg-surface-container-highest object-contain" />;
};

// The slave's lock: state, its lock time, the countdown when the masters show it, the code when open, and the
// actions. Countdown visibility and early opening requests are the masters' choice and shown read-only here.
export const LockCard = ({ lock, onPhotograph }: { lock: LockClient; onPhotograph: () => void }) => {
  const t = useT();
  const now = useNow(1000);
  const [asking, setAsking] = useState(false);
  const state = lock.lock;
  if (!state) return null;
  const request = state.request;
  const ask = (reason: OpenReason) => {
    lock.requestOpen(reason);
    setAsking(false);
  };

  return (
    <Card className="flex flex-col gap-4 p-5 shadow-elevation-1">
      <div className="flex items-center gap-3">
        <Shape kind="cookie" className={state.state === "locked" ? "size-12 bg-primary text-on-primary" : "size-12 bg-tertiary-container text-on-tertiary-container"}>
          <Icon name={state.state === "locked" || state.state === "setup" ? "lock" : "unlock"} className="size-6" />
        </Shape>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-extrabold">{t("chastityLock")}</h2>
          <p className="text-sm text-on-surface-variant">{t(`lockState.${state.state}`)}</p>
        </div>
        {lock.openRequests > 0 && (
          <Chip tone="error" small title={t("lockOpenRequests", { count: lock.openRequests })}>
            {t("lockOpenRequests", { count: lock.openRequests })}
          </Chip>
        )}
      </div>

      {(state.state === "locked" || state.state === "open") && (
        <div className="flex items-center justify-between gap-3 rounded-shape-2xl bg-surface-container-lowest p-4">
          <span className="text-sm font-bold">{t("lockRemaining")}</span>
          <span className="text-2xl font-extrabold tabular-nums">
            {state.until !== null ? formatRemaining(state.until - now) : state.visible ? "—" : t("lockHidden")}
          </span>
        </div>
      )}

      {state.state === "setup" && (
        <>
          <DurationPicker lock={lock} duration={state.duration} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={onPhotograph} disabled={state.duration === null}><Icon name="camera" className="size-5" /> {t("lockPhotograph")}</Button>
            <Button variant="text" onClick={lock.remove}>{t("lockRemove")}</Button>
          </div>
        </>
      )}

      {state.state === "locked" && (
        request ? (
          <Chip tone="sky">{t("lockWaitingVote", { seconds: Math.max(0, Math.ceil((request.deadline - now) / 1000)) })}</Chip>
        ) : !state.earlyOpen ? (
          <div className="flex flex-col gap-2">
            <Button variant="tonal" disabled>
              <Icon name="unlock" className="size-5" /> {t("lockRequestOpen")}
            </Button>
            <p className="text-sm text-on-surface-variant">{t("lockEarlyOpenDisabled")}</p>
          </div>
        ) : asking ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button variant="tonal" onClick={() => ask("cleaning")}>{t("lockReason.cleaning")}</Button>
              <Button variant="tonal" onClick={() => ask("temporary")}>{t("lockReason.temporary")}</Button>
              <Button variant="text" onClick={() => setAsking(false)}>{t("cancel")}</Button>
            </div>
          </div>
        ) : (
          <Button variant="tonal" onClick={() => setAsking(true)}>
            <Icon name="unlock" className="size-5" /> {t("lockRequestOpen")}
          </Button>
        )
      )}

      {(state.state === "open" || state.state === "unlocked") && state.photo && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-bold">{t(state.state === "open" ? (state.reason === "cleaning" ? "lockOpenCleaning" : "lockOpenTemporary") : "lockUnlockedHint")}</p>
          <LockPhoto lock={lock} version={state.photoVersion} />
        </div>
      )}

      {state.state === "open" && (
        <Button onClick={onPhotograph}><Icon name="lock" className="size-5" /> {t("lockRelock")}</Button>
      )}

      {(state.state === "locked" || state.state === "open") && <ExtendPicker lock={lock} />}

      {state.state === "unlocked" && (
        <Button variant="tonal" onClick={lock.remove}><Icon name="delete" className="size-5" /> {t("lockRemove")}</Button>
      )}
    </Card>
  );
};
