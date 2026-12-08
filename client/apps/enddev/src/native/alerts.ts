import { isNative, KeepAlive } from "./platform";

// System notifications for what needs the slave's attention (a photo request, a new task) while the app is not in
// front. The Android app posts them natively (KeepAlive.showAlert, high-importance "alerts" channel; it skips them while
// the app is on screen). Browsers use the Notification API through the service worker, which Chrome on Android needs,
// and only while the page is hidden or unfocused. In front, the app's own sheet and toast are enough.

export interface Alert {
  /** Replaces an earlier alert with the same tag. */
  tag: string;
  title: string;
  text: string;
}

export type AlertPermission = "granted" | "denied" | "default" | "unsupported";

const webSupported = (): boolean => typeof window !== "undefined" && "Notification" in window;

export const alertPermission = (): AlertPermission => {
  if (isNative) return "granted";
  return webSupported() ? Notification.permission : "unsupported";
};

/** Asks the browser for permission (call from a click). The Android app asks when its service starts. */
export const requestAlertPermission = async (): Promise<AlertPermission> => {
  if (isNative) return "granted";
  if (!webSupported()) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
};

/** Whether a web alert should show now: hidden or unfocused page. Exported for tests. */
export const pageInBackground = (doc: Pick<Document, "visibilityState" | "hasFocus"> = document): boolean =>
  doc.visibilityState !== "visible" || !doc.hasFocus();

const registration = async (): Promise<ServiceWorkerRegistration | undefined> => {
  if (!("serviceWorker" in navigator)) return undefined;
  try {
    return await navigator.serviceWorker.getRegistration();
  } catch {
    return undefined;
  }
};

const showWeb = async (alert: Alert) => {
  if (!webSupported() || Notification.permission !== "granted" || !pageInBackground()) return;
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: alert.text,
    tag: alert.tag,
    renotify: true,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    vibrate: [300, 150, 300],
    requireInteraction: true,
  };
  const worker = await registration();
  if (worker?.active) {
    await worker.showNotification(alert.title, options);
    return;
  }
  // No service worker (dev server, plain http on the LAN): a page notification, focused on click.
  const notification = new Notification(alert.title, options);
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
};

const clearWeb = async (tag: string) => {
  const worker = await registration();
  for (const notification of (await worker?.getNotifications({ tag })) ?? []) notification.close();
};

export const showAlert = (alert: Alert): void => {
  const done = isNative ? KeepAlive.showAlert(alert).then(() => undefined) : showWeb(alert);
  void done.catch((error: unknown) => console.warn("[alerts]", error));
};

export const clearAlert = (tag: string): void => {
  const done = isNative ? KeepAlive.cancelAlert({ tag }) : clearWeb(tag);
  void done.catch((error: unknown) => console.warn("[alerts]", error));
};
