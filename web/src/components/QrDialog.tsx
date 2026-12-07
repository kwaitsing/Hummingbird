import { Button } from "./Button";
import { ACTION_BUTTON, ACTIONS, NativeDialog } from "./Dialogs";
import { QrCode } from "./QrCode";
import { useT } from "../i18n";

// Title, QR code and a close button only. `value` null → closed.
export const QrDialog = ({
  title,
  value,
  onClose,
}: {
  title: string;
  value: string | null;
  onClose: () => void;
}) => {
  const t = useT();
  return (
  <NativeDialog open={value !== null} onDismiss={onClose}>
    {value !== null && (
      <div className="flex flex-col gap-6">
        <h2 className="text-2xl font-extrabold break-words">{title}</h2>
        <QrCode text={value} label={t("channel.qrLabel", { name: title })} />
        <div className={ACTIONS}>
          <Button variant="text" onClick={onClose} className={ACTION_BUTTON}>
            {t("common.close")}
          </Button>
        </div>
      </div>
    )}
  </NativeDialog>
  );
};
