import { useState } from "react";
import { Button, Chip, cx, Icon, NativeDialog, TextField, type ChipTone } from "@hummingbird/ui";
import { useHub, useNow } from "../lib/hub";
import {
  DEFAULT_TASK_PUNISH_SECONDS,
  MAX_TASK_DURATION_SECONDS,
  MAX_TASK_TEXT_LENGTH,
  reviewTasks,
  tasksFor,
  votingTasks,
  type HubBridge,
  type HubTask,
  type TaskStatus,
} from "../lib/hub-state";
import { useT } from "../i18n";
import type { Key } from "../i18n/en";

// Task proposals for one slave (server docs/HUB.md "Tasks"): propose, vote, then follow the slave's progress.

const ACTIONS = "flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end";
const ACTION_BUTTON = "max-[599px]:h-14 max-[599px]:w-full";

// Time-limit presets in seconds. Null means no limit.
const LIMIT_PRESETS: readonly (number | null)[] = [null, 300, 900, 1800, 3600, 86400];
// Punishment presets in seconds if the proof photo is rejected (same as photo requests).
const PUNISH_PRESETS: readonly number[] = [5, 10, 30, 60, 120];

const STATUS_TONE: Record<TaskStatus, ChipTone> = {
  voting: "sky",
  rejected: "error",
  assigned: "secondary",
  acknowledged: "tertiary",
  review: "sky",
  done: "ok",
  failed: "error",
};

const STATUS_KEY = {
  voting: "task.status.voting",
  rejected: "task.status.rejected",
  assigned: "task.status.assigned",
  acknowledged: "task.status.acknowledged",
  review: "task.status.review",
  done: "task.status.done",
  failed: "task.status.failed",
} as const satisfies Record<TaskStatus, Key>;

const PRESET_BUTTON = "h-10 min-w-14 cursor-pointer rounded-full px-4 text-sm font-bold tabular-nums transition-colors duration-(--duration-fast) ease-effects";
const presetTone = (selected: boolean) =>
  selected ? "bg-primary text-on-primary shadow-elevation-1" : "bg-surface-container-highest text-on-surface-variant hover:bg-on-surface/8";

const codePoints = (text: string) => Array.from(text).length;

// Seconds as "1d 02:03:04", "02:03:04" or "03:04". Locale-neutral, so no catalog entry is needed.
export const formatClock = (totalSeconds: number): string => {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = hours > 0 || days > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(rest)}` : `${pad(minutes)}:${pad(rest)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
};

const useLimitLabel = () => {
  const t = useT();
  return (seconds: number | null): string => {
    if (seconds === null) return t("task.noLimit");
    if (seconds % 86400 === 0) return t("task.days", { n: seconds / 86400 });
    if (seconds % 3600 === 0) return t("task.hours", { n: seconds / 3600 });
    if (seconds % 60 === 0) return t("task.minutes", { n: seconds / 60 });
    return t("unit.seconds", { n: seconds });
  };
};

// Bottom sheet to propose a task for one slave. Mounted only while open, so every open starts empty.
export const TaskProposeSheet = ({ bridge, onClose }: { bridge: HubBridge; onClose: () => void }) => {
  const hub = useHub();
  const t = useT();
  const limitLabel = useLimitLabel();
  const [text, setText] = useState("");
  const [limitText, setLimitText] = useState("");
  const [punishText, setPunishText] = useState(String(DEFAULT_TASK_PUNISH_SECONDS));
  const limit = limitText === "" ? null : Number(limitText);
  const punish = Number(punishText);
  const limitValid = limit === null || (Number.isSafeInteger(limit) && limit >= 1 && limit <= MAX_TASK_DURATION_SECONDS);
  const punishValid = Number.isSafeInteger(punish) && punish >= 1;
  const length = codePoints(text.trim());
  const valid = hub !== null && length >= 1 && length <= MAX_TASK_TEXT_LENGTH &&
    limitValid && punishValid;

  const send = () => {
    if (!hub || !valid) return;
    hub.proposeTask(bridge.id, text.trim(), limit, punish);
    onClose();
  };

  return (
    <NativeDialog open label={t("task.proposeFor", { name: bridge.name })} onDismiss={onClose}>
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <h2 className="text-2xl font-extrabold break-words">{t("task.proposeFor", { name: bridge.name })}</h2>
        <label className="block text-sm font-bold text-on-surface-variant">
          <span className="mb-2 block pl-2">{t("task.text")}</span>
          <textarea
            value={text}
            rows={4}
            maxLength={MAX_TASK_TEXT_LENGTH * 2}
            aria-invalid={length > MAX_TASK_TEXT_LENGTH}
            onChange={(event) => setText(event.target.value)}
            className="block max-h-[50dvh] min-h-32 w-full resize-none appearance-none rounded-shape-xl border-2 [field-sizing:content] border-outline-variant bg-surface-container-highest px-5 py-4 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary"
          />
          <span className={cx("mt-1 block pr-2 text-right tabular-nums", length > MAX_TASK_TEXT_LENGTH && "text-error")}>
            {`${length}/${MAX_TASK_TEXT_LENGTH}`}
          </span>
        </label>
        <div role="group" aria-label={t("task.limit")} className="flex flex-col gap-3">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("task.limit")}</span>
          <div className="flex flex-wrap gap-2">
            {LIMIT_PRESETS.map((preset) => {
              const selected = limit === preset;
              return (
                <button
                  key={preset ?? "none"}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setLimitText(preset === null ? "" : String(preset))}
                  className={cx(PRESET_BUTTON, presetTone(selected))}
                >
                  {limitLabel(preset)}
                </button>
              );
            })}
          </div>
          <TextField
            label={t("hub.secondsField", { label: t("task.limit") })}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_TASK_DURATION_SECONDS}
            step={1}
            placeholder={t("task.noLimit")}
            value={limitText}
            aria-invalid={!limitValid}
            onChange={(event) => setLimitText(event.target.value)}
          />
        </div>
        <div role="group" aria-label={t("task.punish")} className="flex flex-col gap-3">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("task.punish")}</span>
          <div className="flex flex-wrap gap-2">
            {PUNISH_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={punish === preset}
                onClick={() => setPunishText(String(preset))}
                className={cx(PRESET_BUTTON, presetTone(punish === preset))}
              >
                {t("unit.seconds", { n: preset })}
              </button>
            ))}
          </div>
          <TextField
            label={t("hub.secondsField", { label: t("task.punish") })}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            required
            value={punishText}
            aria-invalid={!punishValid}
            onChange={(event) => setPunishText(event.target.value)}
          />
        </div>
        <div className={ACTIONS}>
          <Button variant="text" onClick={onClose} className={ACTION_BUTTON}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid} className={ACTION_BUTTON}>
            <Icon name="add" className="size-5" />
            {t("task.propose")}
          </Button>
        </div>
      </form>
    </NativeDialog>
  );
};

// The slave's proof photo for a done task: a thumbnail that opens full size.
const ProofPhoto = ({ path, name }: { path: string; name: string }) => {
  const hub = useHub();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!hub) return null;
  const src = hub.imageUrl(path);
  return (
    <>
      <button
        type="button"
        aria-label={t("task.proofFrom", { name })}
        onClick={() => setOpen(true)}
        className="size-20 cursor-pointer overflow-hidden rounded-shape-lg bg-surface-container-highest shadow-elevation-1"
      >
        <img src={src} alt="" loading="lazy" className="size-full object-cover" />
      </button>
      <NativeDialog open={open} label={t("task.proofFrom", { name })} onDismiss={() => setOpen(false)}>
        <div className="flex flex-col gap-4">
          <h2 className="text-xl font-extrabold break-words">{t("task.proofFrom", { name })}</h2>
          <img src={src} alt={t("task.proofPhoto")} className="max-h-[70dvh] w-full rounded-shape-2xl bg-surface-container-highest object-contain" />
          <div className={ACTIONS}>
            <Button variant="text" onClick={() => setOpen(false)} className={ACTION_BUTTON}>
              {t("common.close")}
            </Button>
          </div>
        </div>
      </NativeDialog>
    </>
  );
};

const TaskRow = ({ task, now, name }: { task: HubTask; now: number; name: string }) => {
  const t = useT();
  const limitLabel = useLimitLabel();
  const open = task.status === "assigned" || task.status === "acknowledged";
  const left = task.due === null ? null : (task.due - now) / 1000;
  return (
    <li className={cx("flex flex-col gap-2 rounded-shape-xl bg-surface-container-high p-4", task.status === "done" && !task.photo && "opacity-70")}>
      <p className="whitespace-pre-wrap break-words text-base font-semibold">{task.text}</p>
      {task.photo && <ProofPhoto path={task.photo} name={name} />}
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={STATUS_TONE[task.status]} small>{t(STATUS_KEY[task.status])}</Chip>
        {task.status === "voting" && (
          <>
            <Chip tone="ok" small>{t("hub.approveCount", { count: task.approve })}</Chip>
            <Chip tone="error" small>{t("hub.rejectCount", { count: task.reject })}</Chip>
            <span className="text-sm tabular-nums text-on-surface-variant">{formatClock((task.voteDeadline - now) / 1000)}</span>
          </>
        )}
        {task.status === "voting" && task.duration !== null && (
          <Chip tone="outline" small>{limitLabel(task.duration)}</Chip>
        )}
        {(task.status === "voting" || open) && task.punish !== null && (
          <Chip tone="outline" small>{t("hub.punishingFor", { seconds: task.punish })}</Chip>
        )}
        {open && left !== null && (
          <Chip tone={left > 0 ? "outline" : "error"} small>
            {left > 0 ? t("task.dueIn", { time: formatClock(left) }) : t("task.overdue")}
          </Chip>
        )}
        {task.review && (task.status === "review" || task.status === "done" || task.status === "failed") && (
          <>
            <Chip tone="ok" small>{t("hub.approveCount", { count: task.review.approve })}</Chip>
            <Chip tone="error" small>{t("hub.rejectCount", { count: task.review.reject })}</Chip>
            {task.status === "review" && (
              <span className="text-sm tabular-nums text-on-surface-variant">{formatClock((task.review.deadline - now) / 1000)}</span>
            )}
          </>
        )}
      </div>
    </li>
  );
};

// The selected slave's tasks and the Propose button. Ticks only while something counts down.
export const TaskList = ({ bridge }: { bridge: HubBridge }) => {
  const hub = useHub();
  const t = useT();
  const [proposing, setProposing] = useState(false);
  const tasks = hub ? tasksFor(hub.tasks, bridge.id) : [];
  const ticking = tasks.some((task) =>
    task.status === "voting" || task.status === "review" ||
    (task.due !== null && (task.status === "assigned" || task.status === "acknowledged")));
  const now = useNow(ticking, 1000);
  if (!hub || hub.mode !== "hub") return null;

  return (
    <section aria-label={t("task.title")} className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h3 className="flex-1 text-lg font-extrabold">{t("task.title")}</h3>
        <Button variant="tonal" className="shrink-0 whitespace-nowrap" onClick={() => setProposing(true)}>
          <Icon name="add" className="size-5" />
          {t("task.propose")}
        </Button>
      </div>
      {tasks.length === 0 ? (
        <p className="text-sm text-on-surface-variant">{t("task.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tasks.map((task) => <TaskRow key={task.id} task={task} now={now} name={bridge.name} />)}
        </ul>
      )}
      {proposing && <TaskProposeSheet bridge={bridge} onClose={() => setProposing(false)} />}
    </section>
  );
};

// Floating ballot for the earliest open task vote this master has not answered: a proposal (the proposer's vote is
// implicit) or a proof photo review (every master votes; one reject fails the task and punishes the slave).
// Mount once per session route, next to the photo vote overlay.
export const TaskVoteBanner = () => {
  const hub = useHub();
  const t = useT();
  // Answered ballots stay up (showing the choice, changeable) until the vote resolves or the master dismisses them.
  // Dismissals are keyed by task id and phase, so a task's review is asked even after its proposal was dismissed.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  // No ballot while offline: it could not be sent, and the tasks may be stale until the next welcome.
  const ballots = hub && hub.mode === "hub" && hub.connected
    ? [
      ...votingTasks(hub.tasks)
        .filter((task) => task.by !== hub.controller)
        .map((task) => ({ task, key: `${task.id}:voting`, deadline: task.voteDeadline, review: false })),
      ...reviewTasks(hub.tasks)
        .map((task) => ({ task, key: `${task.id}:review`, deadline: task.review?.deadline ?? 0, review: true })),
    ].filter((ballot) => !dismissed.has(ballot.key)).sort((a, b) => a.deadline - b.deadline)
    : [];
  const now = useNow(ballots.length > 0, 1000);
  const ballot = ballots.find((candidate) => candidate.deadline > now);
  if (!hub || !ballot) return null;
  const { task, review } = ballot;
  const name = hub.bridges.find((bridge) => bridge.id === task.bridge)?.name ?? t("hub.slave");
  const approveCount = review ? task.review?.approve ?? 0 : task.approve;
  const rejectCount = review ? task.review?.reject ?? 0 : task.reject;
  const title = review ? t("task.reviewFor", { name }) : t("task.voteFor", { name });

  const vote = (approve: boolean) => hub.vote(task.id, approve);
  // This master's ballot as the server counted it (kept across reconnects; a lost vote does not show as cast).
  const mine = (review ? hub.ballots.reviews : hub.ballots.tasks)[task.id];
  const dismiss = () => setDismissed((previous) => new Set(previous).add(ballot.key));

  return (
    <div
      role="dialog"
      aria-label={title}
      className="fixed inset-x-0 top-16 z-40 mx-auto flex max-h-[calc(100dvh-5rem)] w-[min(100%-2rem,32rem)] flex-col gap-3 overflow-y-auto rounded-shape-2xl bg-surface-container-highest p-4 text-on-surface shadow-elevation-3 anim-pop"
    >
      <div className="flex items-center gap-2">
        <Chip tone="secondary" small>{name}</Chip>
        <span className="flex-1 text-sm font-bold">{title}</span>
        <span className="text-sm tabular-nums text-on-surface-variant">{formatClock((ballot.deadline - now) / 1000)}</span>
        <button type="button" aria-label={t("common.close")} onClick={dismiss}
          className="grid size-8 cursor-pointer place-items-center rounded-full text-on-surface-variant hover:bg-on-surface/8">
          <Icon name="close" className="size-5" />
        </button>
      </div>
      <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-base font-semibold">{task.text}</p>
      {review && task.photo && (
        <img
          src={hub.imageUrl(task.photo)}
          alt={t("task.proofPhoto")}
          className="max-h-[40dvh] w-full rounded-shape-xl bg-surface-container-high object-contain"
        />
      )}
      {review && (
        <p className="text-sm text-on-surface-variant">
          {t("task.reviewHint", { name, seconds: task.punish ?? DEFAULT_TASK_PUNISH_SECONDS })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="ok" small>{t("hub.approveCount", { count: approveCount })}</Chip>
        <Chip tone="error" small>{t("hub.rejectCount", { count: rejectCount })}</Chip>
      </div>
      <div role="group" aria-label={t("hub.vote")} className="flex gap-2">
        <Button variant={mine === false ? "filled" : "tonal"} aria-pressed={mine === false} className="flex-1" onClick={() => vote(false)}>
          <Icon name="close" className="size-5" />
          {t("hub.reject")}
        </Button>
        <Button variant={mine === true ? "filled" : "tonal"} aria-pressed={mine === true} className="flex-1" onClick={() => vote(true)}>
          <Icon name="check" className="size-5" />
          {t("hub.approve")}
        </Button>
      </div>
    </div>
  );
};
