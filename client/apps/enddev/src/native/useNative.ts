import { useEffect, useMemo, useRef, useState } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { useT } from "../i18n";
import type { Bridge } from "../lib/bridge";
import type { Link } from "../lib/link";
import { KeepAliveController, keepAliveNotice } from "./keepalive";
import { isNative, KeepAlive } from "./platform";

// Foreground service, network and resume handling. In browsers only the online/visibility hooks apply.
export const useKeepAlive = (link: Link, bridge: Bridge): void => {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const controller = useMemo(() => (isNative ? new KeepAliveController(KeepAlive, () => tRef.current("stop")) : null), []);

  const host = link.url ? new URL(link.url).host : null;
  const notice = controller
    ? keepAliveNotice(
        { paired: link.url !== undefined, status: link.status, host, toys: bridge.toys.length },
        {
          title: t("appTitle"),
          linked: (value) => t("notifyLinked", { host: value }),
          reconnecting: t("notifyReconnecting"),
          replaced: t("notifyReplaced"),
          toys: (count) => t("notifyToys", { count }),
        },
      )
    : null;
  const key = notice ? `${notice.title}\n${notice.text}` : "";
  const noticeRef = useRef(notice);
  noticeRef.current = notice;
  useEffect(() => { void controller?.apply(noticeRef.current); }, [controller, key]);

  useEffect(() => {
    // Browsers: reconnect at once when the network returns; probe a possibly half-open socket when shown again.
    const online = () => link.networkChanged(true);
    const visible = () => { if (document.visibilityState === "visible") link.probe(); };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", visible);
    const handles: Array<Promise<PluginListenerHandle>> = [];
    if (isNative) {
      handles.push(
        KeepAlive.addListener("network", (event) => link.networkChanged(event.connected)),
        // Back in front: re-probe the link, and start the service if Android refused it while in the background.
        KeepAlive.addListener("resume", () => { link.probe(); void controller?.apply(noticeRef.current); }),
        // The notification's Stop action: stop every toy here, whatever the Master sends next.
        KeepAlive.addListener("stopRequested", () => { void bridge.stop().catch((error) => console.error("Stop failed", error)); }),
      );
    }
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visible);
      for (const handle of handles) void handle.then((h) => h.remove()).catch(() => undefined);
      void controller?.apply(null);
    };
  }, [link, bridge, controller]);
};

const BATTERY_PROMPT_KEY = "hummingbird.enddev.batteryPromptDone";
const promptDone = (): boolean => { try { return localStorage.getItem(BATTERY_PROMPT_KEY) === "1"; } catch { return true; } };
const markPromptDone = () => { try { localStorage.setItem(BATTERY_PROMPT_KEY, "1"); } catch { /* best effort */ } };

// One-time hint to exempt the app from battery optimisation, shown after the first link (Android app only).
export const useBatteryPrompt = (linked: boolean) => {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!isNative || !linked || promptDone()) return;
    let active = true;
    const check = () => {
      KeepAlive.batteryOptimization()
        .then(({ ignoring }) => {
          if (!active) return;
          if (ignoring) markPromptDone();
          setShow(!ignoring && !promptDone());
        })
        .catch(() => undefined);
    };
    check();
    // Back from the system dialog: hide the card once the exemption is granted.
    const handle = KeepAlive.addListener("resume", check);
    return () => {
      active = false;
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }, [linked]);
  return {
    show,
    allow: () => {
      markPromptDone();
      setShow(false);
      void KeepAlive.requestIgnoreBatteryOptimization().catch((error) => console.warn("[battery]", error));
    },
    dismiss: () => {
      markPromptDone();
      setShow(false);
    },
  };
};
