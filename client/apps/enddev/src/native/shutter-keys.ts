import { useEffect, useRef } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { isNative, ShutterKeys } from "./platform";

// Bluetooth camera-shutter remotes pair as HID keyboards. Most send Volume Up; others Volume Down, Enter or the
// camera key. In the Android app the volume and camera keys are taken natively (ShutterKeysPlugin) since the system
// keeps them from the page; every other key, and all keys in browsers, arrive as keydown events.

const SHUTTER_KEYS = new Set(["AudioVolumeUp", "AudioVolumeDown", "Camera", "Enter", " "]);

// Elements where Enter/Space already mean something (a focused button activates itself, a field takes text).
const INTERACTIVE = new Set(["BUTTON", "INPUT", "TEXTAREA", "SELECT", "A"]);

export interface KeyLike {
  key: string;
  repeat: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
}

// True when a keydown should fire the shutter.
export const isShutterKey = (event: KeyLike): boolean => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (!SHUTTER_KEYS.has(event.key)) return false;
  if (event.key === "Enter" || event.key === " ") {
    const target = event.target;
    if (target && (target.isContentEditable || (target.tagName && INTERACTIVE.has(target.tagName)))) return false;
  }
  return true;
};

// Calls `onPress` for each shutter-remote press while mounted and `enabled`.
export const useShutterKeys = (onPress: () => void, enabled = true): void => {
  const press = useRef(onPress);
  press.current = onPress;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isShutterKey(event as unknown as KeyLike)) return;
      event.preventDefault();
      press.current();
    };
    window.addEventListener("keydown", onKey);

    let handle: Promise<PluginListenerHandle> | null = null;
    if (isNative) {
      handle = ShutterKeys.addListener("press", () => press.current());
      void ShutterKeys.enable().catch((error) => console.error("Shutter keys unavailable", error));
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      if (handle) {
        void ShutterKeys.disable().catch(() => undefined);
        void handle.then((h) => h.remove()).catch(() => undefined);
      }
    };
  }, [enabled]);
};
