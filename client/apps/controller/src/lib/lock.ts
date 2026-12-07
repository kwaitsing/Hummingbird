import { useCallback, useEffect, useMemo } from "react";
import { useToast } from "@hummingbird/ui";
import { useControlChannel } from "./session";
import { t } from "../i18n";
import { formatDuration } from "./lock-state";

// Lock frames on the controller socket (server docs/HUB.md "Chastity lock"); the model is in lock-state.ts.
// The slave sets the lock time and asks for temporary openings; masters can propose a full unlock and set the
// countdown visibility and whether early opening requests are allowed (lock.config, any single master, no vote).

export interface LockConfig {
  visible?: boolean;
  earlyOpen?: boolean;
}

export interface LockActions {
  requestUnlock: (bridge: string) => void;
  voteOpen: (vote: string, approve: boolean) => void;
  voteExtend: (vote: string, seconds: number) => void;
  configure: (bridge: string, config: LockConfig) => void;
}

// Sends lock frames on the session's controller socket. Must sit inside SessionProvider.
export const useLockActions = (): LockActions => {
  const channel = useControlChannel();
  const toast = useToast();
  const send = channel?.send;
  const sendOrWarn = useCallback(
    (frame: Record<string, unknown>) => {
      if (!send?.(frame)) toast(t("hub.offline"));
    },
    [send, toast],
  );
  return useMemo(
    () => ({
      requestUnlock: (bridge) => sendOrWarn({ type: "lock.unlock", bridge }),
      voteOpen: (vote, approve) => sendOrWarn({ type: "lock.vote", vote, approve }),
      voteExtend: (vote, seconds) => sendOrWarn({ type: "lock.vote", vote, seconds }),
      configure: (bridge, config) => sendOrWarn({ type: "lock.config", bridge, ...config }),
    }),
    [sendOrWarn],
  );
};

// Toasts lock verdicts. `nameOf` turns a bridge id into a display name. Mount once per session route.
export const useLockVerdictToasts = (nameOf: (bridge: string) => string) => {
  const channel = useControlChannel();
  const toast = useToast();
  const subscribe = channel?.subscribe;
  useEffect(() => {
    if (!subscribe) return;
    return subscribe((frame) => {
      if (frame.type !== "lock.verdict" || typeof frame.bridge !== "string") return;
      const name = nameOf(frame.bridge);
      if (frame.kind === "open" || frame.kind === "unlock") {
        toast(t(frame.result === "approved" ? "lock.openApproved" : "lock.openRejected", { name }));
      } else if (frame.kind === "extend") {
        const seconds = typeof frame.seconds === "number" && Number.isFinite(frame.seconds) ? frame.seconds : 0;
        toast(seconds > 0 ? t("lock.extendedBy", { name, duration: formatDuration(seconds) }) : t("lock.notExtended", { name }));
      }
    });
  }, [subscribe, toast, nameOf]);
};
