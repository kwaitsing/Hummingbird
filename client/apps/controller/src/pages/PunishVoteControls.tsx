import { useState } from "react";
import { Button, candyTone, Chip, cx, Icon, NativeDialog, TextField } from "@hummingbird/ui";
import { useHub, useNow } from "../lib/hub";
import { usePunishVote } from "../lib/punish-vote";
import { MAX_PUNISH_VOTE_SECONDS, parsePunishSeconds, type PunishVote } from "../lib/punish-vote-state";
import type { HubBridge } from "../lib/hub-state";
import { BridgeAvatar } from "./HubControls";
import { formatClock } from "./TaskControls";
import { useT } from "../i18n";

// Punishment votes (server docs/HUB.md "Punishment vote"): any master starts one from the hub hero; every master
// picks one slave in the floating banner; the server punishes the slave with the most votes. On a single channel it is
// a yes/no vote on its one slave (started from her page): punished only if more than half of the masters vote yes.

const ACTIONS = "flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end";
const ACTION_BUTTON = "max-[599px]:h-14 max-[599px]:w-full";
const PRESETS = [10, 30, 60, 120, 300] as const;
const PRESET_BUTTON = "h-10 min-w-14 cursor-pointer rounded-full px-4 text-sm font-bold tabular-nums transition-colors duration-(--duration-fast) ease-effects";
const presetTone = (selected: boolean) =>
  selected ? "bg-primary text-on-primary shadow-elevation-1" : "bg-surface-container-highest text-on-surface-variant hover:bg-on-surface/8";

// Bottom sheet to start a vote: punishment length and the slaves on the ballot (none by default).
// Mounted only while open, so every open starts from the defaults.
export const PunishVoteSheet = ({ bridges, onClose }: { bridges: HubBridge[]; onClose: () => void }) => {
  const hub = useHub();
  const punishVote = usePunishVote();
  const t = useT();
  const [secondsText, setSecondsText] = useState("30");
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const seconds = parsePunishSeconds(secondsText);
  // A single channel votes on its one slave: nothing to pick.
  const single = hub?.single ?? false;
  const chosen = single ? bridges : bridges.filter((bridge) => picked.has(bridge.id));
  const valid = seconds !== null && chosen.length > 0 && punishVote !== null && punishVote.vote === null;

  const toggle = (id: string) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const send = () => {
    if (!punishVote || seconds === null || !valid) return;
    // Always the explicit list: nobody is a candidate unless picked. A single channel's server picks its slave.
    punishVote.start(seconds, single ? null : chosen.map((bridge) => bridge.id));
    onClose();
  };

  return (
    <NativeDialog open label={t("punishVote.start")} onDismiss={onClose}>
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <h2 className="text-2xl font-extrabold">{t("punishVote.start")}</h2>
        <div className="flex flex-col gap-3">
          <div role="group" aria-label={t("hub.punish")} className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <button key={preset} type="button" aria-pressed={secondsText === String(preset)}
                onClick={() => setSecondsText(String(preset))} className={cx(PRESET_BUTTON, presetTone(secondsText === String(preset)))}>
                {t("unit.seconds", { n: preset })}
              </button>
            ))}
          </div>
          <TextField
            label={t("hub.secondsField", { label: t("hub.punish") })}
            inputMode="numeric"
            autoComplete="off"
            value={secondsText}
            aria-invalid={seconds === null}
            onChange={(event) => setSecondsText(event.target.value.trim())}
          />
          {seconds === null && <span className="pl-2 text-sm text-error">{t("punishVote.secondsRange", { max: MAX_PUNISH_VOTE_SECONDS })}</span>}
        </div>
        {single ? (
          <p className="text-sm text-on-surface-variant">{t("punishVote.singleHint")}</p>
        ) : (
        <div role="group" aria-label={t("punishVote.candidates")} className="flex flex-col gap-3">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("punishVote.candidates")}</span>
          <div className="flex flex-wrap gap-2">
            {bridges.map((bridge, position) => {
              const selected = picked.has(bridge.id);
              return (
                <button key={bridge.id} type="button" aria-pressed={selected} onClick={() => toggle(bridge.id)}
                  className={cx(
                    "flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-shape-2xl py-1.5 pr-4 pl-1.5 text-left transition-colors",
                    selected ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-highest text-on-surface-variant opacity-60",
                  )}>
                  <BridgeAvatar key={bridge.cover} name={bridge.name} src={bridge.cover && hub ? hub.imageUrl(bridge.cover) : null} tone={candyTone(position)} />
                  <span className="truncate font-bold">{bridge.name}</span>
                  {selected && <Icon name="check" className="size-5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
        )}
        {chosen.length === 0 && <p className="text-sm text-on-surface-variant">{t("punishVote.selectHint")}</p>}
        <div className={ACTIONS}>
          <Button variant="text" onClick={onClose} className={ACTION_BUTTON}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid} className={ACTION_BUTTON}>
            <Icon name="sparkle" className="size-5" />
            {t("punishVote.startButton")}
          </Button>
        </div>
      </form>
    </NativeDialog>
  );
};

// A single channel's ballot: punish or spare its one slave, with the live tally. Voting again changes the ballot.
const SingleBallot = ({ vote, name, mine, onDecide }: {
  vote: PunishVote;
  name: string;
  mine: string | null;
  onDecide: (approve: boolean) => void;
}) => {
  const t = useT();
  const yes = vote.counts[vote.candidates[0] ?? ""] ?? 0;
  const punish = mine !== null && mine !== "";
  const spare = mine === "";
  return (
    <>
      <p className="text-sm font-bold">{t("punishVote.singleQuestion", { name, seconds: vote.seconds })}</p>
      <p className="text-sm text-on-surface-variant">{t("punishVote.singleHint")}</p>
      <div role="group" aria-label={t("hub.vote")} className="grid grid-cols-2 gap-2">
        <Button variant={punish ? "filled" : "tonal"} aria-pressed={punish} onClick={() => onDecide(true)}
          className={cx(punish && "bg-error text-on-error")}>
          {t("punishVote.yes")} · {yes}
        </Button>
        <Button variant={spare ? "filled" : "tonal"} aria-pressed={spare} onClick={() => onDecide(false)}>
          {t("punishVote.no")} · {vote.against}
        </Button>
      </div>
    </>
  );
};

// The hero action: opens the sheet, or, while a vote runs, shows its ballot again (it may have been hidden).
export const PunishVoteButton = ({ bridges }: { bridges: HubBridge[] }) => {
  const punishVote = usePunishVote();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!punishVote || bridges.length === 0) return null;
  const running = punishVote.vote !== null;
  return (
    <>
      <Button variant="tonal" className="self-start" onClick={() => (running ? punishVote.show() : setOpen(true))}>
        <Icon name="sparkle" className="size-5" />
        {running ? t("punishVote.running") : t("punishVote.start")}
      </Button>
      {open && <PunishVoteSheet bridges={bridges} onClose={() => setOpen(false)} />}
    </>
  );
};

// Floating ballot while a vote runs: one avatar per candidate with its vote count. Every master (the starter too)
// picks one; picking again changes the pick. Can be hidden until the next vote. Mount once per session route.
export const PunishVoteBanner = () => {
  const hub = useHub();
  const punishVote = usePunishVote();
  const t = useT();
  const vote = punishVote?.vote ?? null;
  const now = useNow(vote !== null, 1000);
  if (!hub || hub.mode !== "hub" || !punishVote || !vote || punishVote.hidden || vote.deadline <= now) return null;
  const candidates = vote.candidates.map((id) => ({
    id,
    bridge: hub.bridges.find((bridge) => bridge.id === id),
    position: hub.bridges.findIndex((bridge) => bridge.id === id),
  }));

  return (
    <div
      role="dialog"
      aria-label={t(vote.single ? "punishVote.start" : "punishVote.title")}
      className="pointer-events-auto mb-4 flex max-h-[60dvh] w-[min(100%-2rem,32rem)] flex-col gap-3 overflow-y-auto rounded-shape-2xl bg-surface-container-highest p-4 text-on-surface shadow-elevation-3 anim-pop"
    >
      <div className="flex items-center gap-2">
        <Icon name="sparkle" className="size-5 text-error" />
        <span className="flex-1 text-sm font-bold">{t(vote.single ? "punishVote.start" : "punishVote.title")}</span>
        <span className="text-sm tabular-nums text-on-surface-variant">{formatClock((vote.deadline - now) / 1000)}</span>
        <button type="button" aria-label={t("punishVote.hide")} onClick={punishVote.hide}
          className="grid size-8 cursor-pointer place-items-center rounded-full text-on-surface-variant hover:bg-on-surface/8">
          <Icon name="close" className="size-5" />
        </button>
      </div>
      {vote.single ? (
        <SingleBallot vote={vote} name={candidates[0]?.bridge?.name ?? t("hub.slave")} mine={punishVote.mine} onDecide={punishVote.decide} />
      ) : (
      <>
      <p className="text-sm text-on-surface-variant">{t("punishVote.pick", { seconds: vote.seconds })}</p>
      <div role="group" aria-label={t("hub.vote")} className="flex flex-wrap gap-2">
        {candidates.map(({ id, bridge, position }) => {
          const name = bridge?.name ?? t("hub.slave");
          const selected = punishVote.mine === id;
          const count = vote.counts[id] ?? 0;
          return (
            <button key={id} type="button" aria-pressed={selected} onClick={() => punishVote.pick(id)}
              aria-label={t("punishVote.pickName", { name })}
              className={cx(
                "flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-shape-2xl py-1.5 pr-3 pl-1.5 text-left transition-colors",
                selected ? "bg-error text-on-error shadow-elevation-1" : "bg-surface-container-low text-on-surface hover:bg-surface-container-high",
              )}>
              <BridgeAvatar key={bridge?.cover} name={name} src={bridge?.cover ? hub.imageUrl(bridge.cover) : null} tone={candyTone(Math.max(0, position))} />
              <span className="truncate font-bold">{name}</span>
              <Chip tone={selected ? "outline" : "neutral"} small>{t("punishVote.votes", { count })}</Chip>
            </button>
          );
        })}
      </div>
      </>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant">
        <span>{t("punishVote.votedCount", { count: vote.voted.length })}</span>
        {punishVote.mine === null && <Chip tone="sky" small>{t("punishVote.yourTurn")}</Chip>}
      </div>
    </div>
  );
};
