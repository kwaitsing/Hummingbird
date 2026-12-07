import { NativeDialog, QrCode, Button, Icon, IconButton, useToast } from "@hummingbird/ui";
import { copyText } from "../lib/clipboard";
import { errorText } from "../lib/hub";
import { useT } from "../i18n";

// Shows the QR of a controller pairing link, with copy and share. `link` null → closed.
export const PairControllerDialog = ({ link, onDismiss }: { link: string | null; onDismiss: () => void }) => {
  const t = useT();
  return (
    <NativeDialog open={link !== null} onDismiss={onDismiss} label={t("pairMaster")}>
      {link !== null && <ControllerBody link={link} onClose={onDismiss} />}
    </NativeDialog>
  );
};

const ControllerBody = ({ link, onClose }: { link: string; onClose: () => void }) => {
  const t = useT();
  const toast = useToast();
  const canShare = typeof navigator.share === "function";

  const copy = async () => {
    try {
      toast((await copyText(link)) ? t("copied") : t("copyFailed"));
    } catch (error) {
      toast(errorText(error));
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: t("master"), url: link });
    } catch (error) {
      // Cancelling the share sheet rejects with AbortError; that is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast(errorText(error));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-2xl font-extrabold break-words">{t("pairMaster")}</h2>
        <IconButton icon="close" label={t("close")} onClick={onClose} />
      </div>
      <QrCode text={link} label={t("master")} />
      <div className="flex flex-col gap-3">
        <Button variant="tonal" block onClick={() => void copy()}>
          <Icon name="copy" className="size-5" /> {t("copy")}
        </Button>
        {canShare && (
          <Button variant="tonal" block onClick={() => void share()}>
            {t("share")}
          </Button>
        )}
      </div>
    </div>
  );
};
