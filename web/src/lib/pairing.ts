import qrcode from "qrcode-generator";

export interface QrMatrix {
  size: number;
  isDark: (row: number, col: number) => boolean;
}

// Medium error correction is plenty for a short URL and keeps the code small.
export const qrMatrix = (text: string): QrMatrix => {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  return { size: qr.getModuleCount(), isDark: (row, col) => qr.isDark(row, col) };
};
