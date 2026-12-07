export { openCamera, type CameraFacing } from "@hummingbird/core";

// getUserMedia exists only in secure contexts (https or localhost). Without it, callers fall back to
// <input type="file" accept="image/*" capture="environment">, which works on plain http too.
export const cameraSupported = (): boolean => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";

// Remembered front/back choice of the photo viewfinders (cover and photo requests). Default is the back camera.
export const PHOTO_CAMERA_KEY = "hummingbird.camera.photo";
