import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@hummingbird/ui";
import { useControlChannel } from "./session";
import { t } from "../i18n";
import { serverNow } from "./clock";
import { nextBallotSeq } from "./ballot-seq";
import {
  emptyModel,
  hubToast,
  imageUrlFor,
  parseHubMessage,
  pruneHub,
  reduceHub,
  VERDICT_MS,
  type HubBallots,
  type HubBridge,
  type HubEvent,
  type HubMode,
  type HubModel,
  type HubRequest,
  type HubTask,
} from "./hub-state";

export interface HubApi {
  /** "hub" for hubs and single channels alike (a single channel is a hub limited to one slave). */
  mode: HubMode;
  /** A single (direct) channel: one slave, no gallery and no group name. */
  single: boolean;
  connected: boolean;
  controller: string | null;
  /** Hub name from the server dashboard; null until known. */
  name: string | null;
  /** Hub description from the server dashboard; null until known, "" when none. */
  description: string | null;
  bridges: HubBridge[];
  requests: Record<string, HubRequest>;
  imageUrl: (path: string) => string;
  requestPhoto: (bridge: string, seconds: number, timeout: number) => void;
  vote: (request: string, approve: boolean) => void;
  tasks: Record<string, HubTask>;
  /** Proposes a task for one slave; the masters vote on it like on a photo. `duration` is seconds or null. */
  /** `punish`: seconds of punishment if any master rejects the proof photo. */
  proposeTask: (bridge: string, text: string, duration: number | null, punish: number) => void;
  /** This master's ballots in open votes (server-confirmed, plus ones just sent). */
  ballots: HubBallots;
  /** Records a ballot this master just sent on another path (lock votes) with its `ballot` number, until the server
   * answers that frame. */
  recordBallot: (seq: number, kind: keyof HubBallots, id: string, value: boolean | number) => void;
}

const Context = createContext<HubApi | null>(null);

// Null outside a /s/:id route. `mode` is "direct" for a direct channel, where no hub UI is shown.
export const useHub = (): HubApi | null => useContext(Context);

// Current server time in ms (lib/clock.ts), refreshed every `intervalMs` while `active`. Countdowns use it so they only
// tick when needed, and every master's countdowns end together whatever its own clock says.
export const useNow = (active: boolean, intervalMs = 250): number => {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    if (!active) return;
    setNow(serverNow());
    const timer = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);
  return now;
};

// Hub state (bridges, photos, votes, punishments) from the session's controller socket. Must sit inside SessionProvider.
export const HubProvider = ({ children }: { children: ReactNode }) => {
  const toast = useToast();
  const channel = useControlChannel();
  const [model, setModel] = useState<HubModel>(emptyModel);
  const subscribe = channel?.subscribe;
  // The live reducer of the current subscription, for ballots this master records itself.
  const applyRef = useRef<((event: HubEvent) => void) | null>(null);

  useEffect(() => {
    if (!subscribe) return;
    let current = emptyModel();
    let pruneTimer: ReturnType<typeof setTimeout> | undefined;
    setModel(current);

    const apply = (event: HubEvent) => {
      const shown = hubToast(event, current);
      current = reduceHub(current, event, serverNow());
      setModel(current);
      if (shown) toast(shown);
      if (event.type === "verdict") {
        // Verdicts leave the model once their window ends, even when no other frame arrives.
        clearTimeout(pruneTimer);
        pruneTimer = setTimeout(() => {
          current = pruneHub(current, serverNow());
          setModel(current);
        }, VERDICT_MS + 100);
      }
    };
    applyRef.current = apply;

    const unsubscribe = subscribe((frame) => {
      const event = parseHubMessage(frame);
      if (event && event.type !== "pong") apply(event);
    });
    return () => {
      unsubscribe();
      clearTimeout(pruneTimer);
      applyRef.current = null;
    };
  }, [subscribe, toast]);

  const recordBallot = useCallback((seq: number, kind: keyof HubBallots, id: string, value: boolean | number) => {
    applyRef.current?.({ type: "ballot", seq, kind, id, value });
  }, []);

  const send = channel?.send;
  const sendOrWarn = useCallback(
    (frame: Record<string, unknown>) => {
      if (!send?.(frame)) toast(t("hub.offline"));
    },
    [send, toast],
  );
  const requestPhoto = useCallback(
    (bridge: string, seconds: number, timeout: number) => sendOrWarn({ type: "photo.request", bridge, seconds, timeout }),
    [sendOrWarn],
  );
  const modelRef = useRef(model);
  modelRef.current = model;
  const vote = useCallback((request: string, approve: boolean) => {
    const seq = nextBallotSeq();
    if (!send?.({ type: "vote", request, approve, ballot: seq })) {
      toast(t("hub.offline"));
      return;
    }
    // Shown at once; the server's `ballots` reply confirms it (or drops it, if the vote closed meanwhile).
    const status = modelRef.current.tasks[request]?.status;
    const kind = status === "voting" ? "tasks" : status === "review" ? "reviews" : "photos";
    recordBallot(seq, kind, request, approve);
  }, [send, toast, recordBallot]);
  const proposeTask = useCallback(
    (bridge: string, text: string, duration: number | null, punish: number) =>
      sendOrWarn({ type: "task.propose", bridge, text, punish, ...(duration === null ? {} : { duration }) }),
    [sendOrWarn],
  );

  const origin = channel?.origin ?? "";
  const imageUrl = useCallback((path: string) => imageUrlFor(origin, path), [origin]);
  const mode: HubMode = channel?.kind ? "hub" : "probing";
  const single = channel?.kind === "direct";
  const connected = mode === "hub" && (channel?.connected ?? false);

  const value = useMemo<HubApi>(
    () => ({
      mode, single, connected, controller: model.controller, name: model.name, description: model.description, bridges: model.bridges, requests: model.requests,
      imageUrl, requestPhoto, vote, tasks: model.tasks, proposeTask, ballots: model.ballots, recordBallot,
    }),
    [mode, single, connected, model, imageUrl, requestPhoto, vote, proposeTask, recordBallot],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
};
