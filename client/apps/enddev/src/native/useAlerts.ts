import { useEffect, useRef, useState } from "react";
import { PHOTO_ALERT, taskAlertTag, type Hub } from "../lib/hub";
import { alertPermission, clearAlert, requestAlertPermission, showAlert } from "./alerts";

// Routes the hub's alerts to system notifications, and takes them down once they are answered: the photo request
// when it closes, a task's once it is no longer new.
export const useAlerts = (hub: Hub): void => {
  useEffect(() => {
    hub.alert = showAlert;
    return () => { hub.alert = () => {}; };
  }, [hub]);

  const requestId = hub.request?.id ?? null;
  const shownRequest = useRef<string | null>(null);
  useEffect(() => {
    if (shownRequest.current !== null && shownRequest.current !== requestId) clearAlert(PHOTO_ALERT);
    shownRequest.current = requestId;
  }, [requestId]);

  const fresh = hub.tasks.filter((task) => task.status === "assigned").map((task) => task.id);
  const freshKey = fresh.join("\n");
  const shownTasks = useRef<string[]>([]);
  useEffect(() => {
    const now = freshKey ? freshKey.split("\n") : [];
    for (const id of shownTasks.current) if (!now.includes(id)) clearAlert(taskAlertTag(id));
    shownTasks.current = now;
  }, [freshKey]);
};

const PROMPT_KEY = "hummingbird.enddev.alertPromptDone";
const promptDone = (): boolean => { try { return localStorage.getItem(PROMPT_KEY) === "1"; } catch { return true; } };
const markPromptDone = () => { try { localStorage.setItem(PROMPT_KEY, "1"); } catch { /* best effort */ } };

// Browsers only: asks once (from a click, as browsers require) to allow notifications, after the first link that
// can get photo requests or tasks. The Android app asks for the permission when its service starts.
export const useAlertPrompt = (eligible: boolean) => {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(eligible && alertPermission() === "default" && !promptDone());
  }, [eligible]);
  return {
    show,
    allow: () => {
      markPromptDone();
      setShow(false);
      void requestAlertPermission();
    },
    dismiss: () => {
      markPromptDone();
      setShow(false);
    },
  };
};
