import { useMemo } from "react";
import qrcode from "qrcode-generator";
import { cx } from "../cx";

// QR spec quiet zone: 4 modules of light border on every side.
const QUIET_ZONE = 4;

// Built from the module matrix as React-rendered SVG (no innerHTML). All dark modules are one <path>.
// Always black on white, so it scans in dark mode too. Sits on a white tile for the same reason.
export const QrCode = ({ text, label, className }: { text: string; label: string; className?: string }) => {
  const { total, d } = useMemo(() => {
    // Medium error correction is plenty for a short URL and keeps the code small.
    const qr = qrcode(0, "M");
    qr.addData(text, "Byte");
    qr.make();
    const size = qr.getModuleCount();
    let path = "";
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (qr.isDark(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
      }
    }
    return { total: size + QUIET_ZONE * 2, d: path };
  }, [text]);

  return (
    <div className={cx("mx-auto w-full max-w-80 rounded-shape-2xl bg-white p-3 shadow-elevation-1", className)}>
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${total} ${total}`}
        shapeRendering="crispEdges"
        className="block aspect-square w-full overflow-hidden"
      >
        <rect width={total} height={total} fill="#fff" />
        <path d={d} fill="#000" />
      </svg>
    </div>
  );
};
