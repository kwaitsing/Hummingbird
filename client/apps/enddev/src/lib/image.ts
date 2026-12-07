import { t } from "../i18n";

// Client-side image preparation for covers and photos. Output is always JPEG and stays well under the server's
// 1 MiB limit, so an upload never fails on size.
export const UPLOAD_BUDGET_BYTES = 400 * 1024;
export const COVER_EDGE = 2048;
export const PHOTO_EDGE = 1280;
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5];
const SHRINK = 0.75;
const SHRINK_ATTEMPTS = 6;

export interface ProcessOptions {
  /** Crop to the centred square before scaling (covers). */
  square: boolean;
  /** Longest output edge in pixels, before any further shrinking needed for the budget. */
  edge: number;
  /** Keep the chosen pixel dimensions instead of shrinking to meet the byte budget. */
  preserveSize?: boolean;
}

const decode = (source: Blob): Promise<ImageBitmap> => createImageBitmap(source).catch(() => {
  throw new Error(t("notImage"));
});

const encode = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(t("encodingFailed")))), "image/jpeg", quality);
  });

// Crops (optionally), scales and re-encodes an image as JPEG within UPLOAD_BUDGET_BYTES.
// Transparent areas are flattened onto white. Throws if the image cannot be made small enough.
export const processImage = async (source: Blob, { square, edge, preserveSize = false }: ProcessOptions): Promise<Blob> => {
  const bitmap = await decode(source);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = square ? (bitmap.width - side) / 2 : 0;
    const sy = square ? (bitmap.height - side) / 2 : 0;
    const sw = square ? side : bitmap.width;
    const sh = square ? side : bitmap.height;
    let scale = Math.min(1, edge / Math.max(sw, sh));
    for (let attempt = 0; attempt < (preserveSize ? 1 : SHRINK_ATTEMPTS); attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(sw * scale));
      canvas.height = Math.max(1, Math.round(sh * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error(t("canvasUnavailable"));
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const blob = await encode(canvas, quality);
        if (blob.size <= UPLOAD_BUDGET_BYTES) return blob;
      }
      scale *= SHRINK;
    }
    throw new Error(t(preserveSize ? "coverTooLarge" : "photoTooLarge"));
  } finally {
    bitmap.close();
  }
};

// One still frame of a live video element, as JPEG. Not yet budgeted: pass it through processImage before upload.
export const captureFrame = async (video: HTMLVideoElement): Promise<Blob> => {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error(t("cameraNotReady"));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(t("canvasUnavailable"));
  context.drawImage(video, 0, 0, width, height);
  return encode(canvas, 0.92);
};
