import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { BridgesSection, DirectSlaveView } from "./Bridges";
import { Button } from "./Button";
import { Chip } from "./Chip";
import { DeviceView } from "./Device";
import { Icon, type IconName } from "./Icon";
import { IconButton, iconButtonClass } from "./IconButton";
import { QrDialog } from "./QrDialog";
import { useChannelActions } from "../hooks/useChannelActions";
import { buildUrl, maskSecret } from "../lib/urls";
import { channelTitle } from "../lib/channelTitle";
import { cx } from "../lib/cx";
import { useStateCtx } from "../lib/state";
import type { ChannelState } from "../lib/types";
import { useT } from "../i18n";

// Open state of a card's overflow menu. It closes on an outside press or Escape.
export const useOverflowMenu = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  return { menuOpen, setMenuOpen, menuRef };
};

// What the QR dialog shows: the deep link when the app URL is configured, otherwise the raw ws URL.
export interface QrTarget {
  title: string;
  value: string;
}

// `nested`: a room inside its index card. Outlined, and foldable (folded by default).
export const ChannelCard = ({ channel, detail = false, nested = false }: { channel: ChannelState; detail?: boolean; nested?: boolean }) => {
  const t = useT();
  const [unfolded, setUnfolded] = useState(false);
  const showBody = !nested || unfolded;
  const bodyId = `channel-body-${channel.id}`;
  const [revealed, setRevealed] = useState(false);
  const { menuOpen, setMenuOpen, menuRef } = useOverflowMenu();
  const [qr, setQr] = useState<QrTarget | null>(null);
  const actions = useChannelActions();
  const { state } = useStateCtx();
  const controllerApp = state?.apps?.controller ?? null;
  const deviceApp = state?.apps?.enddev ?? null;


  const hub = channel.kind === "hub";
  const online = channel.link !== null;
  const controllerUrl = buildUrl("controller", channel.controllerKey);
  const deviceUrl = buildUrl("device", channel.deviceKey);
  // The links themselves open the apps (the server redirects), so the QR codes carry them as they are.
  const controllerTarget = controllerUrl;
  const deviceTarget = deviceUrl;
  // A hub's second URL is the join key that every bridge connects with.
  const controllerLabel = t("channel.masterUrl");
  const deviceLabel = hub ? t("channel.joinUrl") : t("channel.slaveUrl");

  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  return (
    // Top-level cards morph into their detail page; nested rooms get the list entrance instead.
    <article
      style={nested ? undefined : ({ viewTransitionName: `hb-channel-${channel.id}` } as CSSProperties)}
      className={cx(
        "md-card @container flex flex-col gap-5",
        nested
          ? "rounded-shape-3xl border border-outline-variant p-5 max-sm:p-4"
          : "md-morph rounded-shape-4xl bg-surface-container-high p-6 shadow-elevation-1 max-sm:p-5",
      )}
    >
      <header className="flex items-center gap-2">
        {nested && (
          <button
            type="button"
            aria-expanded={unfolded}
            aria-controls={bodyId}
            aria-label={t(unfolded ? "index.foldRoom" : "index.unfoldRoom", { name: channelTitle(channel) })}
            onClick={() => setUnfolded((open) => !open)}
            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-on-surface-variant hover:bg-on-surface/8"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className={cx("size-6 transition-transform duration-300 ease-spring", unfolded && "rotate-180")}>
              <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <h2 className={cx("min-w-0 flex-1 truncate leading-tight font-extrabold", nested ? "text-xl" : "pl-2 text-2xl")}>
          {detail ? (
            channelTitle(channel)
          ) : (
            <Link viewTransition to={`/channels/${encodeURIComponent(channel.id)}`} className="rounded-shape-xs hover:underline">
              {channelTitle(channel)}
            </Link>
          )}
        </h2>
        <IconButton
          icon={revealed ? "eyeOff" : "eye"}
          label={revealed ? t("channel.hideKeys") : t("channel.showKeys")}
          onClick={() => setRevealed((value) => !value)}
        />
        <div ref={menuRef} className="relative">
          <IconButton
            icon="more"
            label={t("channel.moreActions")}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          />
          {menuOpen && (
            <div
              role="menu"
              className="anim-pop absolute top-full right-0 z-30 mt-1 flex min-w-64 flex-col gap-1 rounded-shape-2xl bg-surface-container-highest p-2 shadow-elevation-3"
            >
              {/* A single room of an index has no name to edit: the index shows its slave's profile. */}
              {!(channel.index !== undefined && !hub) && (
                <MenuItem icon="edit" onClick={pick(() => void actions.rename(channel))}>
                  {t("channel.rename")}
                </MenuItem>
              )}
              {hub && (
                <MenuItem icon="edit" onClick={pick(() => void actions.describe(channel))}>
                  {t("channel.editDescription")}
                </MenuItem>
              )}
              <MenuItem icon="rotate" onClick={pick(() => void actions.rotate(channel, "controller"))}>
                {t("channel.rotateMasterKey")}
              </MenuItem>
              <MenuItem icon="rotate" onClick={pick(() => void actions.rotate(channel, "device"))}>
                {hub ? t("channel.rotateJoinKey") : t("channel.rotateSlaveKey")}
              </MenuItem>
              <MenuItem icon="trash" danger onClick={pick(() => void actions.remove(channel))}>
                {t("common.delete")}
              </MenuItem>
            </div>
          )}
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {hub ? (
          <>
            <Chip tone="sky">{t("channel.kindHub")}</Chip>
            <Chip tone={channel.bridges.length > 0 ? "ok" : "outline"}>{t("channel.slavesCount", { count: channel.bridges.length })}</Chip>
          </>
        ) : (
          <Chip tone={online ? "ok" : "outline"} title={channel.link?.agent}>
            {online ? t("channel.online") : t("channel.offline")}
          </Chip>
        )}
        <Chip tone="secondary">{t("channel.mastersCount", { count: channel.controllers.length })}</Chip>
        {channel.index !== undefined && (
          <>
            <Chip tone="outline">{t("index.temporary")}</Chip>
            {channel.listed === false && <Chip tone="outline">{t("index.private")}</Chip>}
            {channel.emptySince != null && <Chip tone="outline">{t("index.empty")}</Chip>}
          </>
        )}
      </div>

      {hub && channel.description && (
        <p aria-label={t("channel.description")} className="pl-2 text-sm font-semibold break-words whitespace-pre-line text-on-surface-variant">
          {channel.description}
        </p>
      )}

      {!showBody && (
        <div className="anim-fade-in flex flex-wrap gap-2">
          <LinkPill
            label={controllerLabel}
            copyLabel={t("channel.copyUrl", { name: controllerLabel })}
            openLabel={t("channel.openMasterApp")}
            openHref={controllerApp ? controllerTarget : null}
            onCopy={() => void actions.copy(controllerUrl)}
          />
          <LinkPill
            label={deviceLabel}
            copyLabel={t("channel.copyUrl", { name: deviceLabel })}
            openLabel={t("channel.openSlaveApp")}
            openHref={deviceApp ? deviceTarget : null}
            onCopy={() => void actions.copy(deviceUrl)}
          />
        </div>
      )}

      {showBody && (
        <div id={bodyId} className={cx("flex flex-col gap-5", nested && "anim-fade-in")}>
        <div className="flex flex-col gap-2.5">
          <UrlRow
            label={controllerLabel}
            openLabel={t("channel.openMasterApp")}
            url={controllerUrl}
            secret={channel.controllerKey}
            revealed={revealed}
            openHref={controllerApp ? controllerTarget : null}
            onQr={() => setQr({ title: controllerLabel, value: controllerTarget })}
            onCopy={() => void actions.copy(controllerUrl)}
          />
          <UrlRow
            label={deviceLabel}
            openLabel={t("channel.openSlaveApp")}
            url={deviceUrl}
            secret={channel.deviceKey}
            revealed={revealed}
            openHref={deviceApp ? deviceTarget : null}
            onQr={() => setQr({ title: deviceLabel, value: deviceTarget })}
            onCopy={() => void actions.copy(deviceUrl)}
          />
        </div>

        <QrDialog title={qr?.title ?? ""} value={qr?.value ?? null} onClose={() => setQr(null)} />

        {channel.controllers.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {channel.controllers.map((controller) => (
              <li
                key={controller.id}
                className="flex items-center gap-3 pl-2 text-sm font-semibold text-on-surface-variant before:size-2.5 before:shrink-0 before:rounded-full before:bg-secondary before:content-['']"
              >
                {controller.agent || controller.id}
              </li>
            ))}
          </ul>
        )}

        {!hub && <DirectSlaveView channel={channel} />}

        {hub ? (
          <BridgesSection channel={channel} onKick={(bridge) => void actions.kick(channel, bridge)} />
        ) : channel.devices.length > 0 ? (
          <div className="flex flex-col gap-3 @3xl:grid @3xl:grid-cols-2 @3xl:items-start">
            {channel.devices.map((device) => (
              <DeviceView key={device.index} channelId={channel.id} device={device} />
            ))}
          </div>
        ) : (
          <p className="pl-2 text-sm font-semibold text-on-surface-variant">{t("channel.noDevices")}</p>
        )}

        <div className="flex justify-end">
          <Button variant="errorTonal" onClick={() => void actions.stop(channel)}>
            <Icon name="stop" className="size-5" />
            <span>{t("channel.stop")}</span>
          </Button>
        </div>
        </div>
      )}
    </article>
  );
};

// Copy/open for one link of a folded room, without showing the URL.
const LinkPill = ({ label, copyLabel, openLabel, openHref, onCopy }: {
  label: string;
  copyLabel: string;
  openLabel: string;
  openHref: string | null;
  onCopy: () => void;
}) => (
  <div className="flex items-center gap-0.5 rounded-full bg-surface-container-lowest py-1 pr-1 pl-4">
    <span className="mr-1 text-sm font-bold text-on-surface-variant">{label}</span>
    <IconButton icon="copy" label={copyLabel} onClick={onCopy} />
    {openHref && (
      <a href={openHref} target="_blank" rel="noopener noreferrer" aria-label={openLabel} title={openLabel} className={iconButtonClass()}>
        <Icon name="link" />
      </a>
    )}
  </div>
);

export const UrlRow = ({
  label,
  openLabel,
  url,
  secret,
  revealed,
  openHref,
  onQr,
  onCopy,
}: {
  label: string;
  openLabel: string;
  url: string;
  secret: string;
  revealed: boolean;
  openHref: string | null;
  onQr: () => void;
  onCopy: () => void;
}) => {
  const t = useT();
  return (
  <div className="flex min-w-0 items-center gap-1 rounded-shape-2xl bg-surface-container-lowest py-1.5 pr-1.5 pl-5">
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="text-xs font-bold text-on-surface-variant">{label}</span>
      <code className="block truncate font-mono text-[13px] font-semibold">{revealed ? url : maskSecret(url, secret)}</code>
    </div>
    <IconButton icon="qr" label={t("channel.showQr", { name: label })} onClick={onQr} />
    {openHref && (
      <a
        href={openHref}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={openLabel}
        title={openLabel}
        className={iconButtonClass()}
      >
        <Icon name="link" />
      </a>
    )}
    <IconButton icon="copy" label={t("channel.copyUrl", { name: label })} onClick={onCopy} />
  </div>
  );
};

export const MenuItem = ({
  icon,
  danger = false,
  onClick,
  children,
}: {
  icon: IconName;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className={cx(
      "flex h-13 w-full cursor-pointer items-center gap-3 rounded-shape-lg px-4 text-left text-[15px] font-bold",
      "transition-colors duration-(--duration-fast) ease-effects hover:bg-on-surface/8",
      danger ? "text-error" : "text-on-surface",
    )}
  >
    <Icon name={icon} />
    <span>{children}</span>
  </button>
);
