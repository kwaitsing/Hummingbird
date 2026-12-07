// Service worker registration and update plumbing. The worker is built by @hummingbird/pwa into /sw.js.
// A new worker waits until the app asks it to take over (SKIP_WAITING), which the updater does only when idle.

let registration: ServiceWorkerRegistration | null = null;
// Set only when we asked the waiting worker to activate, so unrelated controller changes never reload the page.
let activationRequested = false;
const controllerListeners = new Set<() => void>();

// Registers /sw.js once per page load. Does nothing where service workers are unavailable.
export const registerServiceWorker = async (url = "/sw.js"): Promise<void> => {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!activationRequested) return;
    activationRequested = false;
    for (const listener of controllerListeners) listener();
  });
  try {
    registration = await navigator.serviceWorker.register(url);
  } catch (err) {
    console.warn("[sw] registration failed", err);
  }
};

// True when a new worker is installed and waiting for permission to activate.
export const hasWaitingWorker = (): boolean => registration?.waiting != null;

// Asks the waiting worker to activate. Returns false when nothing is waiting.
export const activateWaitingWorker = (): boolean => {
  const worker = registration?.waiting;
  if (!worker) return false;
  activationRequested = true;
  worker.postMessage({ type: "SKIP_WAITING" });
  return true;
};

// Looks for a newer /sw.js on the server. Errors are ignored.
export const checkServiceWorker = async (): Promise<void> => {
  try {
    await registration?.update();
  } catch {
    // Offline or transient failure: the next check retries.
  }
};

// Runs after a worker activated because activateWaitingWorker() asked it to. Returns an unsubscribe function.
export const onControllerChange = (listener: () => void): (() => void) => {
  controllerListeners.add(listener);
  return () => {
    controllerListeners.delete(listener);
  };
};
