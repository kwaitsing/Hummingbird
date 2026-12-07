export const COVER_RATIO = 16 / 9;
export const clampPosition = (value: number) => Math.max(0, Math.min(1, value));

// Source-pixel rectangle shared by the responsive preview and exported JPEG.
export const coverCrop = (width: number, height: number, zoom: number, x: number, y: number, ratio = COVER_RATIO) => {
  const cropWidth = Math.min(width, height * ratio) / Math.max(1, zoom);
  const cropHeight = cropWidth / ratio;
  return {
    x: (width - cropWidth) * clampPosition(x),
    y: (height - cropHeight) * clampPosition(y),
    width: cropWidth,
    height: cropHeight,
  };
};

export const coverDimensions = (width: string, height: string) => {
  if (!/^\d+$/.test(width) || !/^\d+$/.test(height)) return null;
  const w = Number(width), h = Number(height);
  return w >= 1 && h >= 1 && w <= 2048 && h <= 2048 ? { width: w, height: h } : null;
};
