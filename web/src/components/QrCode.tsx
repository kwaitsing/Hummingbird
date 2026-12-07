import { useMemo } from "react";
import { qrMatrix } from "../lib/pairing";

// QR spec quiet zone: 4 modules of light border on every side.
const QUIET_ZONE = 4;

// Built from the module matrix as React-rendered SVG (no innerHTML). All dark modules are one <path>.
// Always black on white, so it scans in dark mode too. Sits on a white tile for the same reason.
export const QrCode = ({ text, label }: { text: string; label: string }) => {
  const { total, d } = useMemo(() => {
    const matrix = qrMatrix(text);
    let path = "";
    for (let row = 0; row < matrix.size; row++) {
      for (let col = 0; col < matrix.size; col++) {
        if (matrix.isDark(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
      }
    }
    return { total: matrix.size + QUIET_ZONE * 2, d: path };
  }, [text]);

  return (
    <div className="mx-auto w-full max-w-80 rounded-shape-2xl bg-white p-3 shadow-elevation-1">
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
