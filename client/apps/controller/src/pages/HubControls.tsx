import { useState, type CSSProperties } from "react";
import { Button, CANDY_SOLID, Chip, cx, ExpandableText, Icon, NativeDialog, TextField, type CandyTone } from "@hummingbird/ui";
import { useHub, useNow, type HubApi } from "../lib/hub";
import { visiblePhotos, type HubBridge, type HubRequest } from "../lib/hub-state";
import { useT } from "../i18n";
import { LockMark, LockSection } from "./LockControls";

const REQUEST_PRESETS = [5, 10, 30, 60, 120] as const;
const TIMEOUT_PRESETS = [15, 30, 60, 120, 300] as const;
// Countdown length of the vote window on the server (5 s after upload).
const VOTE_SECONDS = 5;

const ACTIONS = "flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end";
const ACTION_BUTTON = "max-[599px]:h-14 max-[599px]:w-full";

// Whole seconds, at least 1. Anything else (empty, decimal, zero, negative) is null.
export const parseSeconds = (text: string): number | null => {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
};

export const coverMorph = (id: string): string => `hb-cover-${id}`;

export const BridgeAvatar = ({ name, src, tone }: { name: string; src: string | null; tone: CandyTone }) => {
  const [failed, setFailed] = useState(false);
  const showImage = src !== null && !failed;
  return (
    <span className={cx("grid size-13 shrink-0 place-items-center overflow-hidden rounded-full text-lg font-extrabold", showImage ? "bg-surface-container-highest" : CANDY_SOLID[tone])}>
      {showImage ? (
        <img src={src} alt="" className="size-full rounded-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</span>
      )}
    </span>
  );
};

// `morph` names the cover for the gallery ↔ slave page container transform.
export const BridgeCover = ({ name, src, morph }: { name: string; src: string | null; morph?: string }) => {
  const [failed, setFailed] = useState(false);
  const t = useT();
  return (
    <div className="w-full min-w-0 overflow-hidden rounded-shape-xl bg-secondary-container text-on-secondary-container"
      style={morph ? ({ viewTransitionName: morph } as CSSProperties) : undefined}>
      {src && !failed ? (
        <img src={src} alt={t("hub.cover", { name })} className="block h-auto w-full" onError={() => setFailed(true)} />
      ) : <div className="grid aspect-[16/9] place-items-center"><Icon name="sparkle" className="size-16" /></div>}
    </div>
  );
};

// The cover and name open the slave's page; the description below unfolds in place when it is long (a toggle cannot
// sit inside the open button).
export const BridgeCard = ({ bridge, src, onOpen }: { bridge: HubBridge; src: string | null; onOpen: () => void }) => {
  const t = useT();
  return (
  <div className="md-card md-morph flex min-w-0 flex-col rounded-shape-2xl bg-surface-container-low transition-colors hover:bg-surface-container-high">
    <button type="button" onClick={onOpen} aria-label={t("hub.control", { name: bridge.name })}
      className="flex min-w-0 cursor-pointer flex-col gap-4 rounded-shape-2xl p-3 pb-2 text-left">
      <BridgeCover key={src} name={bridge.name} src={src} morph={coverMorph(bridge.id)} />
      <div className="flex w-full items-center gap-3 px-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold">{bridge.name}</h2>
          <p className="text-sm text-on-surface-variant">
            {bridge.away != null ? t("hub.away") : t("hub.devices", { count: bridge.devices.length })}
          </p>
        </div>
        {bridge.lock && bridge.lock.state !== "unlocked" && <Icon name="lock" className="size-5 text-on-surface-variant" />}
        <LockMark bridge={bridge} />
        <Icon name="play" className="size-6 text-primary" />
      </div>
    </button>
    {bridge.description && <ExpandableText text={bridge.description} lines={2} label={t("hub.description")} className="px-5 pb-4 text-sm" />}
  </div>
  );
};

// Bridge header inside a device section: cover, name, Photo action, and the pending / punishing chips.
export const BridgeHeader = ({
  bridge,
  src,
  now,
  pending,
  onPhoto,
}: {
  bridge: HubBridge;
  src: string | null;
  tone: CandyTone;
  now: number;
  pending: HubRequest | undefined;
  onPhoto: () => void;
}) => {
  const t = useT();
  const punishLeft = bridge.punishing === null ? 0 : Math.ceil((bridge.punishing - now) / 1000);
  const waitLeft = pending ? Math.max(0, Math.ceil((pending.deadline - now) / 1000)) : 0;
  // The slave's connection dropped; the server keeps its place while it reconnects. Its timers wait for it.
  const away = bridge.away != null;
  const paused = bridge.punishPaused ?? 0;
  return (
    // Narrow: cover above the details. Wide (container ≥ 42rem): cover on the left, details beside it.
    <div className="@container">
    <div className="flex flex-col gap-3 @2xl:grid @2xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] @2xl:items-center @2xl:gap-6">
      <BridgeCover key={src} name={bridge.name} src={src} morph={coverMorph(bridge.id)} />
      <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-extrabold @2xl:text-2xl">{bridge.name}</h2>
          <p className="text-sm font-semibold text-on-surface-variant tabular-nums">
            {t("hub.devices", { count: bridge.devices.length })}
          </p>
        </div>
        <Button variant="tonal" className="shrink-0 whitespace-nowrap" disabled={pending !== undefined || away} onClick={onPhoto}>
          <Icon name="eye" className="size-5" />
          {t("hub.requestPhoto")}
        </Button>
      </div>
      {bridge.description && (
        <p aria-label={t("hub.description")} className="break-words whitespace-pre-line text-on-surface">{bridge.description}</p>
      )}
      {(pending || punishLeft > 0 || away) && (
        <div className="flex flex-wrap items-center gap-2">
          {away && <Chip tone="outline" small>{t("hub.away")}</Chip>}
          {pending && (
            <Chip tone="sky" small>
              <Icon name="eye" className="size-4" />
              {pending.phase === "voting" ? t("hub.voting") : away ? t("hub.waitingPaused") : t("hub.waiting", { seconds: waitLeft })}
            </Chip>
          )}
          {away && paused > 0 && (
            <Chip tone="error" small>
              <Icon name="sparkle" className="size-4" />
              {t("hub.punishPaused", { seconds: paused })}
            </Chip>
          )}
          {punishLeft > 0 && (
            <Chip tone="error" small>
              <Icon name="sparkle" className="size-4" />
              {t("hub.punishingFor", { seconds: punishLeft })}
            </Chip>
          )}
        </div>
      )}
      <LockSection bridge={bridge} />
      </div>
    </div>
    </div>
  );
};

// Preset buttons plus a free integer field. Presets set the field; typing does not need a preset.
const SecondsField = ({
  label,
  presets,
  value,
  onChange,
}: {
  label: string;
  presets: readonly number[];
  value: string;
  onChange: (value: string) => void;
}) => {
  const t = useT();
  return (
  <div className="flex flex-col gap-3">
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {presets.map((preset) => {
        const selected = value === String(preset);
        return (
          <button
            key={preset}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(String(preset))}
            className={cx(
              "h-10 min-w-14 cursor-pointer rounded-full px-4 text-sm font-bold tabular-nums transition-colors duration-(--duration-fast) ease-effects",
              selected ? "bg-primary text-on-primary shadow-elevation-1" : "bg-surface-container-highest text-on-surface-variant hover:bg-on-surface/8",
            )}
          >
            {t("unit.seconds", { n: preset })}
          </button>
        );
      })}
    </div>
    <TextField
      label={t("hub.secondsField", { label })}
      inputMode="numeric"
      autoComplete="off"
      value={value}
      aria-invalid={parseSeconds(value) === null}
      onChange={(event) => onChange(event.target.value.trim())}
    />
  </div>
  );
};

// Bottom sheet to ask one bridge for a photo. Mounted only while open, so every open starts from the defaults.
export const PhotoRequestSheet = ({ bridge, onClose }: { bridge: HubBridge; onClose: () => void }) => {
  const hub = useHub();
  const t = useT();
  const [punish, setPunish] = useState("30");
  const [timeoutText, setTimeoutText] = useState("60");
  const punishSeconds = parseSeconds(punish);
  const timeoutSeconds = parseSeconds(timeoutText);
  const valid = punishSeconds !== null && timeoutSeconds !== null && hub !== null;

  const send = () => {
    if (!hub || punishSeconds === null || timeoutSeconds === null) return;
    hub.requestPhoto(bridge.id, punishSeconds, timeoutSeconds);
    onClose();
  };

  return (
    <NativeDialog open label={t("hub.photoFor", { name: bridge.name })} onDismiss={onClose}>
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <h2 className="text-2xl font-extrabold break-words">{bridge.name}</h2>
        <SecondsField label={t("hub.punish")} presets={REQUEST_PRESETS} value={punish} onChange={setPunish} />
        <SecondsField label={t("hub.timeout")} presets={TIMEOUT_PRESETS} value={timeoutText} onChange={setTimeoutText} />
        <div className={ACTIONS}>
          <Button variant="text" onClick={onClose} className={ACTION_BUTTON}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid} className={ACTION_BUTTON}>
            <Icon name="eye" className="size-5" />
            {t("hub.requestPhoto")}
          </Button>
        </div>
      </form>
    </NativeDialog>
  );
};

// Circular countdown over the vote window. The number is whole seconds left.
const Countdown = ({ seconds }: { seconds: number }) => {
  const t = useT();
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const fraction = Math.max(0, Math.min(1, seconds / VOTE_SECONDS));
  return (
    <div className="relative grid size-24 place-items-center">
      <svg viewBox="0 0 100 100" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
        <circle cx="50" cy="50" r={radius} fill="none" strokeWidth="10" className="stroke-surface-container-highest" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          className="stroke-primary"
          strokeDasharray={circumference}
          strokeDashoffset={(1 - fraction) * circumference}
        />
      </svg>
      <span className="text-2xl font-extrabold tabular-nums" aria-label={t("hub.secondsLeft", { count: Math.ceil(seconds) })}>
        {Math.ceil(seconds)}
      </span>
    </div>
  );
};

const PhotoVote = ({ photo, hub, now }: { photo: HubRequest; hub: HubApi; now: number }) => {
  // This master's ballot as the server counted it, so it survives a reconnect and a lost vote does not show as cast.
  const mine = hub.ballots.photos[photo.id] ?? null;
  const t = useT();
  const name = hub.bridges.find((bridge) => bridge.id === photo.bridge)?.name ?? t("hub.slave");
  const voting = photo.phase === "voting";
  const approved = photo.result === "approved";
  const vote = (approve: boolean) => hub.vote(photo.id, approve);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("hub.photoFrom", { name })}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 overflow-y-auto bg-surface p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-on-surface anim-pop"
    >
      <div className="flex items-center gap-3">
        <Chip tone="secondary">{name}</Chip>
        {voting && <Countdown seconds={(photo.deadline - now) / 1000} />}
      </div>

      {photo.url && (
        <img
          src={hub.imageUrl(photo.url)}
          alt={t("hub.requestedPhoto")}
          className="max-h-[55dvh] w-full max-w-md rounded-shape-4xl bg-surface-container-highest object-contain shadow-elevation-3"
        />
      )}

      <div className="flex flex-wrap items-center justify-center gap-3">
        <Chip tone="ok">{t("hub.approveCount", { count: photo.approve })}</Chip>
        <Chip tone="error">{t("hub.rejectCount", { count: photo.reject })}</Chip>
      </div>

      {voting ? (
        <div role="group" aria-label={t("hub.vote")} className="flex w-full max-w-md overflow-hidden rounded-shape-3xl">
          <button
            type="button"
            aria-pressed={mine === false}
            onClick={() => vote(false)}
            className={cx(
              "flex h-20 flex-1 cursor-pointer items-center justify-center gap-2 text-lg font-extrabold transition-colors duration-(--duration-fast) ease-effects",
              mine === false ? "bg-error text-on-error" : "bg-error-container text-on-error-container",
            )}
          >
            <Icon name="close" className="size-7" />
            {t("hub.reject")}
          </button>
          <button
            type="button"
            aria-pressed={mine === true}
            onClick={() => vote(true)}
            className={cx(
              "flex h-20 flex-1 cursor-pointer items-center justify-center gap-2 text-lg font-extrabold transition-colors duration-(--duration-fast) ease-effects",
              mine === true ? "bg-tertiary text-on-tertiary" : "bg-tertiary-container text-on-tertiary-container",
            )}
          >
            <Icon name="check" className="size-7" />
            {t("hub.approve")}
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 text-center" aria-live="polite">
          <span className="text-4xl font-extrabold">{approved ? t("hub.approved") : t("hub.rejected")}</span>
          {!approved && (
            <span className="text-lg font-bold">{photo.seconds === null ? t("hub.punishing") : t("hub.punishingFor", { seconds: photo.seconds })}</span>
          )}
        </div>
      )}
    </div>
  );
};

// Full-screen vote for the oldest open photo, then its verdict for a short while. Mount once per session route.
export const PhotoVoteOverlay = () => {
  const hub = useHub();
  const active = hub !== null && Object.values(hub.requests).some((request) => request.phase !== "asking");
  const now = useNow(active, 100);
  if (!hub || hub.mode !== "hub") return null;
  const photo = visiblePhotos(hub.requests, now)[0];
  if (!photo) return null;
  return <PhotoVote key={photo.id} photo={photo} hub={hub} now={now} />;
};
