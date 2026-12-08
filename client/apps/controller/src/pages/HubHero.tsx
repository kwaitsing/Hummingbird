import { candyTone, Card, Chip, Icon } from "@hummingbird/ui";
import type { HubBridge } from "../lib/hub-state";
import { BridgeAvatar } from "./HubControls";
import { PunishVoteButton } from "./PunishVoteControls";
import { useT } from "../i18n";

// Hero of the hub gallery: the hub name and description from the server dashboard, the slaves currently under punishment, and the
// "Vote to punish" action.
// `now` must tick while any bridge is punishing (SessionPage's useNow does) so the countdowns stay live.
export const HubHero = ({
  name,
  description,
  bridges,
  now,
  imageUrl,
  onOpen,
}: {
  name: string | null;
  description: string | null;
  bridges: HubBridge[];
  now: number;
  imageUrl: (path: string) => string;
  onOpen: (bridge: string) => void;
}) => {
  const t = useT();
  const punished = bridges
    .map((bridge, position) => ({ bridge, position }))
    .filter(({ bridge }) => bridge.punishing !== null && bridge.punishing > now)
    .sort((a, b) => (a.bridge.punishing ?? 0) - (b.bridge.punishing ?? 0));
  if (!name && !description && !punished.length && !bridges.length) return null;
  return (
    <Card className="flex flex-col gap-4 bg-primary-container p-5 text-on-primary-container shadow-elevation-1">
      {name && (
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
            <Icon name="layers" className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold opacity-80">{t("session.group")}</p>
            <h1 className="truncate text-2xl font-extrabold">{name}</h1>
          </div>
        </div>
      )}
      {description && (
        <p aria-label={t("session.groupDescription")} className="whitespace-pre-line break-words opacity-90">{description}</p>
      )}
      {punished.length > 0 && (
        <section aria-label={t("session.punishedNow")} className="flex flex-col gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Icon name="sparkle" className="size-4" />
            {t("session.punishedNow")}
            <Chip small tone="error">{punished.length}</Chip>
          </h2>
          <div className="flex flex-wrap gap-2">
            {punished.map(({ bridge, position }) => (
              <button key={bridge.id} type="button" onClick={() => onOpen(bridge.id)}
                aria-label={t("hub.control", { name: bridge.name })}
                className="flex min-w-0 max-w-full cursor-pointer items-center gap-3 rounded-shape-2xl bg-surface-container-low py-2 pr-4 pl-2 text-left text-on-surface transition-colors hover:bg-surface-container-high">
                <BridgeAvatar key={bridge.cover} name={bridge.name} src={bridge.cover ? imageUrl(bridge.cover) : null} tone={candyTone(position)} />
                <span className="flex min-w-0 flex-col">
                  <strong className="truncate font-extrabold">{bridge.name}</strong>
                  <span className="text-sm font-semibold text-error tabular-nums">
                    {t("hub.punishingFor", { seconds: Math.max(0, Math.ceil(((bridge.punishing ?? now) - now) / 1000)) })}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <PunishVoteButton bridges={bridges} />
    </Card>
  );
};
