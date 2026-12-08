import { Button, Icon, Shape } from "@hummingbird/ui";
import { useT } from "../i18n";

// Browsers: asks once to allow notifications, so photo requests and tasks reach the slave with the app in the background.
export const AlertsCard = ({ onAllow, onDismiss }: { onAllow: () => void; onDismiss: () => void }) => {
  const t = useT();
  return (
    <div role="note" className="flex flex-col gap-4 rounded-shape-3xl bg-tertiary-container p-5 text-on-tertiary-container shadow-elevation-1">
      <div className="flex items-start gap-4">
        <Shape kind="flower" className="size-12 shrink-0 bg-tertiary text-on-tertiary">
          <Icon name="bell" className="size-5" />
        </Shape>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-lg font-extrabold">{t("alertsTitle")}</h2>
          <p className="text-sm font-semibold">{t("alertsText")}</p>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="text" onClick={onDismiss}>{t("notNow")}</Button>
        <Button onClick={onAllow}>{t("alertsAllow")}</Button>
      </div>
    </div>
  );
};
