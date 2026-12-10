export { openCamera, type CameraFacing } from "@hummingbird/core";

// getUserMedia exists only in secure contexts (https or localhost). Without it, callers fall back to
// <input type="file" accept="image/*" capture="environment">, which works on plain http too.
export const cameraSupported = (): boolean => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";

// Remembered front/back choice of the photo viewfinders (cover and photo requests). Default is the back camera.
export const PHOTO_CAMERA_KEY = "hummingbird.camera.photo";

// Self-timer delays (seconds) the viewfinder cycles through; 0 is off. The choice is remembered across viewfinders.
export const TIMER_DELAYS = [0, 3, 10] as const;
export type TimerDelay = (typeof TIMER_DELAYS)[number];
const TIMER_KEY = "hummingbird.camera.timer";

export const readTimerDelay = (): TimerDelay => {
  try {
    const stored = Number(localStorage.getItem(TIMER_KEY));
    return TIMER_DELAYS.find((delay) => delay === stored) ?? 0;
  } catch {
    return 0;
  }
};

export const writeTimerDelay = (delay: TimerDelay): void => {
  try {
    localStorage.setItem(TIMER_KEY, String(delay));
  } catch {
    // Storage unavailable: the choice lasts for this viewfinder only.
  }
};

export const nextTimerDelay = (delay: TimerDelay): TimerDelay => TIMER_DELAYS[(TIMER_DELAYS.indexOf(delay) + 1) % TIMER_DELAYS.length]!;
