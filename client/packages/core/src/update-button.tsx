import { Button, Icon } from "@hummingbird/ui";
import { applyUpdate, useUpdateReady } from "./updater";
import { useT } from "./messages";

// Shown in the app bar when a new build is ready. Tapping reloads now; otherwise it applies when the app is hidden.
export const UpdateButton = () => {
  const ready = useUpdateReady();
  const t = useT();
  if (!ready) return null;
  return (
    <Button variant="tonal" className="anim-pop h-10 shrink-0 px-4 whitespace-nowrap" title={t("updateHint")} onClick={applyUpdate}>
      <Icon name="refresh" className="size-5" />
      {t("update")}
    </Button>
  );
};
