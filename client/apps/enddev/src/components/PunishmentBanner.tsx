import { Icon, Shape } from "@hummingbird/ui";
import { useNow } from "../lib/hooks";
import { useT } from "../i18n";

// Full-width state shown while a punishment runs. Stop buttons are disabled under it.
export const PunishmentBanner = ({ until }: { until: number }) => {
  const t = useT();
  const now = useNow(250);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <div role="alert" className="anim-pulse flex w-full items-center gap-4 rounded-shape-3xl bg-error-container p-5 text-on-error-container shadow-elevation-2">
      <Shape kind="flower" className="size-14 shrink-0 bg-error text-on-error">
        <Icon name="wave" className="size-6" />
      </Shape>
      <span className="min-w-0 flex-1 text-lg font-extrabold">{t("punished")}</span>
      <span className="text-4xl font-extrabold tabular-nums">{t("secondsLeft", { count: seconds })}</span>
    </div>
  );
};
