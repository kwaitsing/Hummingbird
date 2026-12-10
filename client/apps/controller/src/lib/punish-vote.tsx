import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@hummingbird/ui";
import { useControlChannel } from "./session";
import { nextBallotSeq } from "./ballot-seq";
import { useHub } from "./hub";
import { t } from "../i18n";
import {
  emptyPunishVote,
  parsePunishVoteFrame,
  pickPunishCandidate,
  decidePunish,
  reducePunishVote,
  type PunishVerdict,
  type PunishVoteModel,
} from "./punish-vote-state";

// Punishment votes on the session's controller socket (server docs/HUB.md "Punishment vote"). Must sit inside
// HubProvider, which provides the slave names for the result toast.

export interface PunishVoteApi extends PunishVoteModel {
  /** Starts a vote. `candidates` null means every slave in the gallery. */
  start: (seconds: number, candidates: string[] | null) => void;
  /** Picks one slave in the running vote; re-picking replaces the pick. */
  pick: (bridge: string) => void;
  /** A single channel's yes/no vote: true punishes, false spares; voting again replaces the ballot. */
  decide: (approve: boolean) => void;
  /** True while this master has hidden the running vote's ballot. */
  hidden: boolean;
  /** Hides the running vote's ballot (until the next vote or `show`). */
  hide: () => void;
  /** Shows the running vote's ballot again. */
  show: () => void;
}

const Context = createContext<PunishVoteApi | null>(null);

export const usePunishVote = (): PunishVoteApi | null => useContext(Context);

export const verdictText = (verdict: PunishVerdict, nameOf: (bridge: string) => string, spared?: string): string => {
  if (verdict.bridge === null) return verdict.single ? t("punishVote.spared", { name: spared ?? t("hub.slave") }) : t("punishVote.nobody");
  const params = { name: nameOf(verdict.bridge), seconds: verdict.seconds };
  return verdict.tie ? t("punishVote.resultTie", params) : t("punishVote.result", params);
};

export const PunishVoteProvider = ({ children }: { children: ReactNode }) => {
  const channel = useControlChannel();
  const hub = useHub();
  const toast = useToast();
  const [model, setModel] = useState<PunishVoteModel>(emptyPunishVote);
  const current = useRef(model);
  // Id of the vote whose ballot this master hid; a new vote shows its ballot again.
  const [hiddenId, setHiddenId] = useState<string | null>(null);
  // Names as last seen, so a verdict for a slave that just left still names it.
  const names = useRef(new Map<string, string>());
  for (const bridge of hub?.bridges ?? []) names.current.set(bridge.id, bridge.name);
  // A single channel's slave, named in the "spared" result (the verdict carries no bridge then).
  const singleName = useRef<string | undefined>(undefined);
  if (hub?.single && hub.bridges[0]) singleName.current = hub.bridges[0].name;
  const subscribe = channel?.subscribe;
  const send = channel?.send;

  const update = useCallback((next: PunishVoteModel) => {
    current.current = next;
    setModel(next);
  }, []);

  useEffect(() => {
    if (!subscribe) return;
    update(emptyPunishVote());
    return subscribe((frame) => {
      const event = parsePunishVoteFrame(frame);
      if (!event) return;
      update(reducePunishVote(current.current, event));
      if (event.type === "verdict") {
        toast(verdictText(event.verdict, (bridge) => names.current.get(bridge) ?? t("hub.slave"), singleName.current));
      }
    });
  }, [subscribe, toast, update]);

  const sendOrWarn = useCallback(
    (frame: Record<string, unknown>) => {
      const sent = send?.(frame) ?? false;
      if (!sent) toast(t("hub.offline"));
      return sent;
    },
    [send, toast],
  );
  const start = useCallback(
    (seconds: number, candidates: string[] | null) => {
      sendOrWarn({ type: "punish.vote.start", seconds, ...(candidates === null ? {} : { candidates }) });
    },
    [sendOrWarn],
  );
  const pick = useCallback(
    (bridge: string) => {
      const vote = current.current.vote;
      const seq = nextBallotSeq();
      if (!vote || !sendOrWarn({ type: "punish.vote", vote: vote.id, bridge, ballot: seq })) return;
      update(pickPunishCandidate(current.current, bridge, seq));
    },
    [sendOrWarn, update],
  );

  const decide = useCallback(
    (approve: boolean) => {
      const vote = current.current.vote;
      const seq = nextBallotSeq();
      if (!vote?.single || !sendOrWarn({ type: "punish.vote", vote: vote.id, approve, ballot: seq })) return;
      update(decidePunish(current.current, approve, seq));
    },
    [sendOrWarn, update],
  );

  const hide = useCallback(() => setHiddenId(current.current.vote?.id ?? null), []);
  const show = useCallback(() => setHiddenId(null), []);
  const hidden = model.vote !== null && hiddenId === model.vote.id;

  const value = useMemo<PunishVoteApi>(
    () => ({ ...model, start, pick, decide, hidden, hide, show }),
    [model, start, pick, decide, hidden, hide, show],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
};
