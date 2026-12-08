import { useCallback } from "react";
import { useDialogs } from "../components/Dialogs";
import { useToast } from "../components/Snackbar";
import { api, isUnauthorized, messageOf } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { cancelPending } from "../lib/throttle";
import { invalidateOutputs } from "../lib/channelGate";
import { resetChannelOutputs } from "../lib/outputStore";
import { useStateCtx } from "../lib/state";
import type { BridgeState, ChannelState } from "../lib/types";
import { channelTitle } from "../lib/channelTitle";
import { t } from "../i18n";

// Mutations for channels. Each one shows a snackbar and refreshes state afterwards.
// Texts use `t` at call time, so they follow the locale current when the action runs.
export function useChannelActions() {
  const { refresh } = useStateCtx();
  const toast = useToast();
  const dialogs = useDialogs();

  const run = useCallback(
    async (job: () => Promise<unknown>, done?: string) => {
      try {
        await job();
        if (done) toast(done);
      } catch (err) {
        // 401 already sends the user to the login view.
        if (!isUnauthorized(err)) toast(messageOf(err));
        return;
      }
      refresh();
    },
    [refresh, toast],
  );

  const create = useCallback(async () => {
    const choice = await dialogs.askChannel(t("dialog.newChannel"), t("common.create"));
    if (choice) await run(() => api.post("/api/channels", choice), t("toast.channelCreated"));
  }, [dialogs, run]);

  const kick = useCallback(
    async (channel: ChannelState, bridge: BridgeState) => {
      const ok = await dialogs.confirm(t("dialog.kickConfirm", { name: bridge.name }), t("dialog.kick"), true);
      if (!ok) return;
      const path = `/api/channels/${encodeURIComponent(channel.id)}/bridges/${encodeURIComponent(bridge.id)}`;
      await run(() => api.del(path), t("toast.kicked"));
    },
    [dialogs, run],
  );

  const rename = useCallback(
    async (channel: ChannelState) => {
      const name = await dialogs.askName(t("dialog.renameChannel"), channel.name, t("common.save"));
      if (!name || name === channel.name) return;
      await run(() => api.patch(`/api/channels/${encodeURIComponent(channel.id)}`, { name }), t("toast.renamed"));
    },
    [dialogs, run],
  );

  // Hub only: free text shown to every master and slave. An empty text clears it.
  const describe = useCallback(
    async (channel: ChannelState) => {
      const current = channel.description ?? "";
      const description = await dialogs.askText(t("dialog.describeChannel"), current, t("common.save"));
      if (description === null || description === current) return;
      await run(
        () => api.patch(`/api/channels/${encodeURIComponent(channel.id)}`, { description }),
        t("toast.descriptionSaved"),
      );
    },
    [dialogs, run],
  );

  const rotate = useCallback(
    async (channel: ChannelState, which: "controller" | "device") => {
      const title =
        which === "controller"
          ? t("dialog.rotateMasterConfirm")
          : channel.kind === "hub"
            ? t("dialog.rotateJoinConfirm")
            : channel.kind === "index"
              ? t("dialog.rotateIndexConfirm")
              : t("dialog.rotateSlaveConfirm");
      const ok = await dialogs.confirm(title, t("dialog.rotate"));
      if (!ok) return;
      await run(
        () => api.post(`/api/channels/${encodeURIComponent(channel.id)}/rotate`, { which }),
        t("toast.keyRotated"),
      );
    },
    [dialogs, run],
  );

  const remove = useCallback(
    async (channel: ChannelState) => {
      const ok = await dialogs.confirm(t("dialog.deleteConfirm", { name: channelTitle(channel) }), t("common.delete"), true);
      if (!ok) return;
      await run(() => api.del(`/api/channels/${encodeURIComponent(channel.id)}`), t("toast.deleted"));
    },
    [dialogs, run],
  );

  // Order matters: invalidate and abort outputs first, reset sliders, then send stop.
  const stop = useCallback(
    async (channel: ChannelState) => {
      invalidateOutputs(channel.id);
      cancelPending(`${channel.id}|`);
      resetChannelOutputs(channel.id);
      await run(() => api.post(`/api/channels/${encodeURIComponent(channel.id)}/stop`), t("toast.stopped"));
    },
    [run],
  );

  const copy = useCallback(
    async (text: string) => {
      const ok = await copyText(text);
      toast(ok ? t("toast.copied") : t("toast.copyFailed"));
    },
    [toast],
  );

  return { create, rename, describe, rotate, remove, kick, stop, copy };
}
