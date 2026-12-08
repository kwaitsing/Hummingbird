import { useState } from "react";
import { IconButton, QrCode, useToast } from "@hummingbird/ui";
import { copyText } from "./clipboard";
import { useT } from "./messages";

/**
 * One shareable link: a label, the link as text, and QR/copy buttons. The displayed `url` is the only source:
 * the copy button and the QR code both use exactly the text shown.
 */
export const LinkRow = ({ label, url, defaultQr = false }: { label: string; url: string; defaultQr?: boolean }) => {
  const t = useT();
  const toast = useToast();
  const [qr, setQr] = useState(defaultQr);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-bold text-on-surface-variant">{label}</span>
        <IconButton icon="qr" label={t("indexShowQr", { name: label })} tonal onClick={() => setQr((open) => !open)} />
        <IconButton icon="copy" label={t("indexCopy", { name: label })} tonal
          onClick={() => void copyText(url).then((ok) => toast(t(ok ? "indexCopied" : "indexCopyFailed")))} />
      </div>
      <span className="truncate rounded-shape-xl bg-surface-container-lowest px-4 py-3 font-mono text-sm font-semibold">{url}</span>
      {qr && <QrCode text={url} label={label} className="anim-fade-in" />}
    </div>
  );
};
