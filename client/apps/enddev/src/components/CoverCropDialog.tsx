import { useRef, useState } from "react";
import { Button, NativeDialog, Slider, TextField, useToast } from "@hummingbird/ui";
import { useObjectUrl } from "../lib/hooks";
import { clampPosition, coverCrop, coverDimensions } from "../lib/crop";
import { errorText } from "../lib/hub";
import { useT } from "../i18n";

export const CoverCropDialog = ({ source, onSave, onClose }: {
  source: Blob;
  onSave: (image: Blob) => Promise<void>;
  onClose: () => void;
}) => {
  const t = useT();
  const src = useObjectUrl(source);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [position, setPosition] = useState({ x: 0.5, y: 0.5 });
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState({ width: "1280", height: "720" });
  const toast = useToast();
  const dimensions = coverDimensions(output.width, output.height);
  const ratio = dimensions ? dimensions.width / dimensions.height : 16 / 9;
  const crop = coverCrop(size.width, size.height, zoom, position.x, position.y, ratio);
  const ready = size.width > 0 && size.height > 0;
  const originalSize = (width: number, height: number) => {
    const scale = Math.min(1, 1280 / Math.max(width, height));
    return { width: String(Math.max(1, Math.round(width * scale))), height: String(Math.max(1, Math.round(height * scale))) };
  };

  const save = async () => {
    if (!ready || !dimensions || !image.current || busy) return;
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = dimensions.width;
      canvas.height = dimensions.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(t("canvasUnavailable"));
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image.current, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error(t("encodingFailed"))), "image/jpeg", 0.92);
      });
      await onSave(blob);
      onClose();
    } catch (error) {
      toast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <NativeDialog open label={t("cropCover")} onDismiss={() => { if (!busy) onClose(); }}>
      <div className="flex max-h-[80dvh] min-w-0 flex-col gap-4 overflow-y-auto">
        <h2 className="text-2xl font-semibold">{t("cropCover")}</h2>
        <div role="group" aria-label={t("coverRatio")} className="flex flex-wrap gap-2">
          {[
            { key: "original", label: t("original"), value: originalSize(size.width, size.height) },
            { key: "1:1", label: "1:1", value: { width: "1280", height: "1280" } },
            { key: "4:3", label: "4:3", value: { width: "1280", height: "960" } },
            { key: "16:9", label: "16:9", value: { width: "1280", height: "720" } },
            { key: "3:4", label: "3:4", value: { width: "960", height: "1280" } },
          ].map(({ key, label, value }) => (
            <Button key={key} variant="tonal" disabled={!ready || busy}
              aria-pressed={output.width === value.width && output.height === value.height}
              onClick={() => { setOutput(value); setZoom(1); setPosition({ x: 0.5, y: 0.5 }); }}>{label}</Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label={t("widthPx")} type="number" min={1} max={2048} step={1} value={output.width}
            disabled={busy} aria-invalid={!dimensions}
            onChange={(event) => setOutput(old => ({ ...old, width: event.target.value }))} />
          <TextField label={t("heightPx")} type="number" min={1} max={2048} step={1} value={output.height}
            disabled={busy} aria-invalid={!dimensions}
            onChange={(event) => setOutput(old => ({ ...old, height: event.target.value }))} />
        </div>
        <div
          className="relative mx-auto shrink-0 touch-none overflow-hidden rounded-shape-xl bg-surface-container-highest"
          style={{ aspectRatio: ratio, width: `min(100%, ${42 * ratio}dvh)` }}
          onPointerDown={(event) => {
            if (!ready || busy || drag.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            const previous = drag.current;
            if (!previous || previous.id !== event.pointerId) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const dx = (event.clientX - previous.x) * crop.width / bounds.width;
            const dy = (event.clientY - previous.y) * crop.height / bounds.height;
            drag.current = { id: previous.id, x: event.clientX, y: event.clientY };
            setPosition((old) => ({
              x: clampPosition(old.x - dx / (size.width - crop.width || 1)),
              y: clampPosition(old.y - dy / (size.height - crop.height || 1)),
            }));
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        >
          {src && <img ref={image} src={src} alt={t("cropPreview")} draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            onLoad={(event) => {
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
              setSize({ width, height });
              setOutput(originalSize(width, height));
            }}
            onError={() => { setSize({ width: 0, height: 0 }); toast(t("unsupportedImage")); }}
            style={ready ? {
              width: `${size.width / crop.width * 100}%`,
              height: `${size.height / crop.height * 100}%`,
              left: `${-crop.x / crop.width * 100}%`,
              top: `${-crop.y / crop.height * 100}%`,
            } : { visibility: "hidden" }}
          />}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
            {Array.from({ length: 9 }, (_, index) => <div key={index} className="border border-white/30" />)}
          </div>
        </div>
        <span className="text-sm text-on-surface-variant">{t("dragToPosition")}</span>
        <Slider label={t("zoom")} min={1} max={4} step={0.01} value={zoom} disabled={!ready || busy} onChange={setZoom} />
        <Slider label={t("horizontal")} min={0} max={1} step={0.01} value={position.x} disabled={!ready || busy || size.width - crop.width < 1}
          onChange={(x) => setPosition((old) => ({ ...old, x }))} />
        <Slider label={t("vertical")} min={0} max={1} step={0.01} value={position.y} disabled={!ready || busy || size.height - crop.height < 1}
          onChange={(y) => setPosition((old) => ({ ...old, y }))} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="text" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={!ready || !dimensions || busy} onClick={() => void save()}>{busy ? t("saving") : t("useCover")}</Button>
        </div>
      </div>
    </NativeDialog>
  );
};
