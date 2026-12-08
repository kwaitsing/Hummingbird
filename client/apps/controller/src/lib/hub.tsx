import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useToast } from "@hummingbird/ui";
import { useControlChannel } from "./session";
import { t } from "../i18n";
import {
  emptyModel,
  hubToast,
  imageUrlFor,
  parseHubMessage,
  pruneHub,
  reduceHub,
  VERDICT_MS,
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
}

const Context = createContext<HubApi | null>(null);

// Null outside a /s/:id route. `mode` is "direct" for a direct channel, where no hub UI is shown.
export const useHub = (): HubApi | null => useContext(Context);

// Current time in ms, refreshed every `intervalMs` while `active`. Countdowns use it so they only tick when needed.
export const useNow = (active: boolean, intervalMs = 250): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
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

  useEffect(() => {
    if (!subscribe) return;
    let current = emptyModel();
    let pruneTimer: ReturnType<typeof setTimeout> | undefined;
    setModel(current);

    const apply = (event: HubEvent) => {
      const shown = hubToast(event, current);
      current = reduceHub(current, event, Date.now());
      setModel(current);
      if (shown) toast(shown);
      if (event.type === "verdict") {
        // Verdicts leave the model once their window ends, even when no other frame arrives.
        clearTimeout(pruneTimer);
        pruneTimer = setTimeout(() => {
          current = pruneHub(current, Date.now());
          setModel(current);
        }, VERDICT_MS + 100);
      }
    };

    const unsubscribe = subscribe((frame) => {
      const event = parseHubMessage(frame);
      if (event && event.type !== "pong") apply(event);
    });
    return () => {
      unsubscribe();
      clearTimeout(pruneTimer);
    };
  }, [subscribe, toast]);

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
  const vote = useCallback((request: string, approve: boolean) => sendOrWarn({ type: "vote", request, approve }), [sendOrWarn]);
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
      imageUrl, requestPhoto, vote, tasks: model.tasks, proposeTask,
    }),
    [mode, single, connected, model, imageUrl, requestPhoto, vote, proposeTask],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
};
