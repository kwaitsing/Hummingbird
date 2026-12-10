import { useCallback, useState } from "react";
import { Button, Chip, cx, Icon, NativeDialog, Switch } from "@hummingbird/ui";
import { useHub, useNow } from "../lib/hub";
import type { HubBridge } from "../lib/hub-state";
import { useLockActions, useLockVerdictToasts } from "../lib/lock";
import { formatDuration, formatRemaining, type HubLock, type HubLockVote } from "../lib/lock-state";
import { useInlineVotes, useShowVoteInline } from "../lib/vote-presence";
import { useT } from "../i18n";

// Chastity lock status for masters (server docs/HUB.md "Chastity lock"). The slave sets the lock time and asks for
// openings; masters vote on those and on extensions after punishments, and any master may toggle the countdown
// visibility and whether early opening requests are allowed.

const EXTEND_PRESETS = [0, 900, 3600, 6 * 3600, 86400, 3 * 86400] as const;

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

// Permanent mark: how many times this slave asked for a temporary opening.
export const LockMark = ({ bridge }: { bridge: HubBridge }) => {
  const t = useT();
  const count = bridge.openRequests ?? 0;
  if (count <= 0) return null;
  return (
    <Chip tone="error" small title={t("lock.openRequests", { count })}>
      <Icon name="unlock" className="size-4" />
      {count}
    </Chip>
  );
};

// State chip: locked with the time left, open, unlocked, or waiting for the code photo.
export const LockChip = ({ lock, now }: { lock: HubLock; now: number }) => {
  const t = useT();
  const time = lock.until !== null && (lock.state === "locked" || lock.state === "open") ? ` · ${formatRemaining(lock.until - now)}` : "";
  return (
    <Chip tone={lock.state === "locked" ? "primary" : lock.state === "open" ? "error" : "neutral"} small>
      <Icon name={lock.state === "locked" || lock.state === "setup" ? "lock" : "unlock"} className="size-4" />
      {t(`lock.state.${lock.state}`)}{time}
    </Chip>
  );
};

const Detail = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-sm text-on-surface-variant">{label}</dt>
    <dd className="text-right text-sm font-bold tabular-nums">{value}</dd>
  </div>
);

// A master-only lock setting. The switch follows the live bridge view, so a change by any master shows up here.
const ConfigSwitch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <label className="flex items-center justify-between gap-3 text-sm font-bold">
    {label}
    <Switch checked={checked} onChange={onChange} label={label} />
  </label>
);

// Lock details. The slave sets the lock time; masters choose whether it sees the remaining time and may ask to open
// early (lock.config, applied at once), and vote on opening requests and extensions after a punishment.
// The props come from the live bridge view, so the sheet follows every change while it is open.
const LockSheet = ({ bridge, lock, onClose }: { bridge: HubBridge; lock: HubLock; onClose: () => void }) => {
  const t = useT();
  const now = useNow(true, 500);
  const actions = useLockActions();
  const running = lock.state === "locked" || lock.state === "open";
  const vote = lock.vote && lock.vote.deadline > now ? lock.vote : null;
  // The vote is shown here, so the floating overlay must not show it again.
  useShowVoteInline(vote?.id ?? null);

  return (
    <NativeDialog open label={t("lock.title", { name: bridge.name })} onDismiss={onClose}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="min-w-0 flex-1 text-2xl font-extrabold break-words">{t("lock.title", { name: bridge.name })}</h2>
          <LockChip lock={lock} now={now} />
        </div>
        <dl className="flex flex-col gap-2 rounded-shape-2xl bg-surface-container-highest p-4">
          {running && lock.until !== null && (
            <>
              <Detail label={t("lock.timeLeft")} value={formatRemaining(lock.until - now)} />
              <Detail label={t("lock.endsAt")} value={new Date(lock.until).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} />
            </>
          )}
          <Detail label={t("lock.duration")} value={lock.duration !== null ? formatDuration(lock.duration) : t("lock.durationUnset")} />
          {lock.state === "open" && lock.reason && <Detail label={t("lock.state.open")} value={t(`lock.reason.${lock.reason}`)} />}
          <Detail label={t("lock.openRequestsLabel")} value={String(bridge.openRequests ?? 0)} />
        </dl>
        <div className="flex flex-col gap-3 rounded-shape-2xl bg-surface-container-highest p-4">
          <ConfigSwitch label={t("lock.visible")} checked={lock.visible} onChange={(visible) => actions.configure(bridge.id, { visible })} />
          <ConfigSwitch label={t("lock.earlyOpen")} checked={lock.earlyOpen} onChange={(earlyOpen) => actions.configure(bridge.id, { earlyOpen })} />
        </div>
        {vote && <LockVoteCard key={vote.id} bridge={bridge} vote={vote} now={now} />}
        <div className="flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end">
          <Button variant="text" onClick={onClose}>{t("common.close")}</Button>
          {running && (
            <Button variant="tonal" disabled={vote !== null} onClick={() => actions.requestUnlock(bridge.id)}>
              <Icon name="unlock" className="size-5" /> {t("lock.voteUnlock")}
            </Button>
          )}
        </div>
      </div>
    </NativeDialog>
  );
};

// Lock row inside a slave's header: state chip, open-request mark and the details button. Renders nothing without a lock.
export const LockSection = ({ bridge }: { bridge: HubBridge }) => {
  const t = useT();
  const hub = useHub();
  const [open, setOpen] = useState(false);
  const lock = bridge.lock;
  const now = useNow(lock?.until != null, 1000);
  if (!lock || !hub) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LockChip lock={lock} now={now} />
      <LockMark bridge={bridge} />
      {lock.vote && <Chip tone="sky" small>{t("lock.voting")}</Chip>}
      <Button variant="tonal" className="ml-auto whitespace-nowrap" onClick={() => setOpen(true)}>
        <Icon name="lock" className="size-5" /> {t("lock.manage")}
      </Button>
      {open && <LockSheet bridge={bridge} lock={lock} onClose={() => setOpen(false)} />}
    </div>
  );
};

// One running lock vote, as a card. Opening: approve / reject. Extension: pick how long to add (the median wins).
const LockVoteCard = ({ bridge, vote, now }: { bridge: HubBridge; vote: HubLockVote; now: number }) => {
  const t = useT();
  const actions = useLockActions();
  // This master's ballot as the server counted it (shared by the sheet and the overlay, kept across reconnects).
  const mine = useHub()?.ballots.locks[vote.id];
  const approve = typeof mine === "boolean" ? mine : null;
  const extend = typeof mine === "number" ? mine : null;
  const seconds = Math.max(0, Math.ceil((vote.deadline - now) / 1000));
  const title = vote.kind === "unlock" ? `${t("lock.voteUnlock")} · ${bridge.name}` : vote.kind === "extend"
    ? t("lock.extendTitle", { name: bridge.name })
    : t(vote.reason === "cleaning" ? "lock.openCleaningTitle" : "lock.openTemporaryTitle", { name: bridge.name });

  return (
    <div role="dialog" aria-label={title} className="flex flex-col gap-3 rounded-shape-3xl bg-surface-container-high p-4 shadow-elevation-3 anim-pop">
      <div className="flex items-center gap-2">
        <Icon name="lock" className="size-5 text-primary" />
        <h2 className="min-w-0 flex-1 text-base font-extrabold">{title}</h2>
        <Chip tone="sky" small>{t("hub.secondsLeft", { count: seconds })}</Chip>
      </div>
      {vote.kind === "open" && vote.by === "slave" && <p className="text-sm text-on-surface-variant">{t("lock.askedBySlave")}</p>}
      {vote.kind === "extend" && <p className="text-sm text-on-surface-variant">{t("lock.extendHint")}</p>}
      {vote.kind !== "extend" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Chip tone="ok" small>{t("hub.approveCount", { count: vote.approve })}</Chip>
            <Chip tone="error" small>{t("hub.rejectCount", { count: vote.reject })}</Chip>
          </div>
          <div role="group" aria-label={t("hub.vote")} className="grid grid-cols-2 gap-2">
            <Button variant={approve === false ? "error" : "errorTonal"} aria-pressed={approve === false} onClick={() => actions.voteOpen(vote.id, false)}>
              <Icon name="close" className="size-5" /> {t("lock.keepLocked")}
            </Button>
            <Button variant={approve === true ? "filled" : "tonal"} aria-pressed={approve === true} onClick={() => actions.voteOpen(vote.id, true)}>
              <Icon name="unlock" className="size-5" /> {t(vote.kind === "unlock" ? "lock.voteUnlock" : "lock.allowOpen")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <PresetRow label={t("lock.extendBy")} presets={EXTEND_PRESETS} value={extend} onPick={(value) => actions.voteExtend(vote.id, value)} />
          <span className="text-xs font-semibold text-on-surface-variant">{t("lock.proposals", { count: vote.votes })}</span>
        </>
      )}
    </div>
  );
};

// Running lock votes of every slave, stacked at the bottom of the screen, plus verdict toasts. Mount once per session.
export const LockVoteOverlay = () => {
  const hub = useHub();
  const bridges = hub?.bridges ?? [];
  const votes = bridges.flatMap((bridge) => (bridge.lock?.vote ? [{ bridge, vote: bridge.lock.vote }] : []));
  const now = useNow(votes.length > 0, 500);
  const nameOf = useCallback((id: string) => bridges.find((bridge) => bridge.id === id)?.name ?? id, [bridges]);
  const inline = useInlineVotes();
  useLockVerdictToasts(nameOf);
  // Offline, a ballot could not be sent and the votes may be stale until the next welcome.
  if (!hub || hub.mode !== "hub" || !hub.connected) return null;
  const open = votes.filter(({ vote }) => vote.deadline > now && !inline.has(vote.id));
  if (!open.length) return null;
  return (
    <div className="pointer-events-auto mx-auto flex w-full max-w-md flex-col gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {open.map(({ bridge, vote }) => <LockVoteCard key={vote.id} bridge={bridge} vote={vote} now={now} />)}
    </div>
  );
};
