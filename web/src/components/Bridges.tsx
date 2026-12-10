import { useEffect, useState } from "react";
import { Chip } from "./Chip";
import { DeviceView } from "./Device";
import { IconButton } from "./IconButton";
import { cx } from "../lib/cx";
import { CANDY_SOLID, candyTone } from "../lib/candy";
import { getBlob } from "../lib/api";
import type { BridgeState, ChannelState } from "../lib/types";
import { useT } from "../i18n";

// Bridges of a hub channel, each with its devices grouped underneath.
export const BridgesSection = ({
  channel,
  onKick,
}: {
  channel: ChannelState;
  onKick: (bridge: BridgeState) => void;
}) => {
  const t = useT();
  return (
  <details className="group overflow-hidden rounded-shape-2xl bg-surface-container-lowest">
    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-shape-2xl px-4 font-semibold transition-[background-color,border-radius] duration-200 group-open:rounded-b-none hover:bg-on-surface/8 focus-visible:-outline-offset-4 [&::-webkit-details-marker]:hidden">
      <span className="flex-1">{t("slaves.title")}</span>
      <Chip small tone="neutral">{channel.bridges.length}</Chip>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 transition-transform duration-300 ease-spring group-open:rotate-180">
        <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </summary>
    <div className="md-disclosure-content flex flex-col gap-3 p-3">
    {channel.bridges.length === 0 ? (
      <p className="pl-2 text-sm font-semibold text-on-surface-variant">{t("slaves.empty")}</p>
    ) : (
      channel.bridges.map((bridge, index) => (
        <BridgeView key={bridge.id} channelId={channel.id} bridge={bridge} index={index} onKick={() => onKick(bridge)} />
      ))
    )}
    </div>
  </details>
  );
};

const BridgeView = ({
  channelId,
  bridge,
  index,
  onKick,
}: {
  channelId: string;
  bridge: BridgeState;
  index: number;
  onKick: () => void;
}) => {
  const t = useT();
  return (
  // Wide (container ≥ 42rem): large cover, name and kick in a left column; devices on the right.
  <div className="@container">
  <div className="md-card flex flex-col gap-3 rounded-shape-3xl bg-surface-container-low p-4 @2xl:grid @2xl:grid-cols-[14rem_minmax(0,1fr)] @2xl:items-start @2xl:gap-5">
    <div className="flex min-w-0 items-center gap-3 @2xl:flex-wrap">
      <CoverAvatar
        name={bridge.name}
        index={index}
        grow
        path={bridge.cover
          ? `/api/channels/${encodeURIComponent(channelId)}/bridges/${encodeURIComponent(bridge.id)}/cover?v=${bridge.coverVersion}`
          : null}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-base font-extrabold" title={bridge.agent}>
          {bridge.name}
        </span>
        <div className="flex flex-wrap gap-1.5">
          <Chip small tone="neutral" title={bridge.agent}>
            {t("slaves.devicesCount", { count: bridge.devices.length })}
          </Chip>
          <PunishChip until={bridge.punishing} />
          {bridge.away != null && <Chip small tone="outline">{t("slaves.away")}</Chip>}
        </div>
        {bridge.description && (
          <p className="text-sm break-words whitespace-pre-line text-on-surface-variant">{bridge.description}</p>
        )}
      </div>
      <IconButton icon="kick" label={t("slaves.kick", { name: bridge.name })} onClick={onKick} />
    </div>
    <div className="flex min-w-0 flex-col gap-3">
    {bridge.devices.map((device) => (
      <DeviceView
        key={device.index}
        channelId={channelId}
        device={{
          ...device,
          name: device.name.startsWith(`${bridge.name} · `)
            ? device.name.slice(bridge.name.length + 3)
            : device.name,
        }}
      />
    ))}
    </div>
  </div>
  </div>
  );
};

// The slave of a direct channel with its profile: cover, name and description. Hidden until it has a name.
export const DirectSlaveView = ({ channel }: { channel: ChannelState }) => {
  const link = channel.link;
  if (!link?.name) return null;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-shape-3xl bg-surface-container-lowest p-3 pr-4">
      <CoverAvatar
        name={link.name}
        index={0}
        path={link.cover ? `/api/channels/${encodeURIComponent(channel.id)}/slave/cover?v=${link.coverVersion ?? 0}` : null}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-base font-extrabold" title={link.agent}>{link.name}</span>
        {link.description && (
          <p className="text-sm break-words whitespace-pre-line text-on-surface-variant">{link.description}</p>
        )}
      </div>
    </div>
  );
};

// Cover fetched with the bearer token from `path` and shown through an object URL. The URL is
// revoked when the cover changes or the slave goes away. Falls back to a circular initial.
// `grow`: fills the left column of BridgeView's wide layout (its own @container ≥ 42rem). Off elsewhere, because the
// container query would otherwise match whatever card the avatar sits in (e.g. a wide room card inside an index) and
// blow the avatar up to the full row width.
const CoverAvatar = ({
  name,
  index,
  path,
  grow = false,
}: {
  name: string;
  index: number;
  path: string | null;
  grow?: boolean;
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const tone = candyTone(index);
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  useEffect(() => {
    setSrc(null);
    if (!path) return;

    const controller = new AbortController();
    let objectUrl: string | null = null;

    getBlob(path, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        // Missing or failed cover: keep the fallback.
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  return (
    <div
      className={cx(
        "grid size-12 shrink-0 place-items-center overflow-hidden rounded-full text-[15px] font-extrabold",
        grow && "@2xl:aspect-square @2xl:size-auto @2xl:basis-full @2xl:text-5xl",
        src === null && CANDY_SOLID[tone],
      )}
    >
      {src === null ? (
        <span aria-hidden="true">{initial}</span>
      ) : (
        <img src={src} alt="" className="size-full object-cover" />
      )}
    </div>
  );
};

// Shows the remaining punishment time. Hidden once `until` has passed.
const PunishChip = ({ until }: { until: number | null }) => {
  const t = useT();
  const [left, setLeft] = useState(() => (until === null ? 0 : until - Date.now()));

  useEffect(() => {
    if (until === null) {
      setLeft(0);
      return;
    }
    let timer = 0;
    const tick = () => {
      const remaining = until - Date.now();
      setLeft(remaining);
      if (remaining <= 0) window.clearInterval(timer);
    };
    tick();
    timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [until]);

  if (until === null || left <= 0) return null;
  return <Chip small tone="error">{t("slaves.punishing", { seconds: Math.ceil(left / 1000) })}</Chip>;
};
