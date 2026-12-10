import { useEffect, useState } from "react";
import { serverNow } from "@hummingbird/core/clock";

// Current server time in ms (estimated from the link's welcome and pongs), refreshed every `interval` ms. Drives
// countdowns, so they end when the server's deadlines do whatever the phone's clock says.
export const useNow = (interval: number): number => {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), interval);
    return () => window.clearInterval(id);
  }, [interval]);
  return now;
};

// Object URL for a blob, revoked when the blob changes or the component unmounts.
export const useObjectUrl = (blob: Blob | null): string | null => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
};
