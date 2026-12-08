import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { ChannelCard, MenuItem, UrlRow, useOverflowMenu, type QrTarget } from "./ChannelCard";
import { Chip } from "./Chip";
import { IconButton } from "./IconButton";
import { QrDialog } from "./QrDialog";
import { useChannelActions } from "../hooks/useChannelActions";
import { appLink, buildUrl } from "../lib/urls";
import { useStateCtx } from "../lib/state";
import { matchesQuery } from "../lib/search";
import type { ChannelState } from "../lib/types";
import { useT } from "../i18n";

// The index's rooms: folded by default, searchable by name and description.
const RoomsSection = ({ rooms }: { rooms: ChannelState[] }) => {
  const t = useT();
  const [query, setQuery] = useState("");
  // Room names and descriptions, and for single rooms (no name) their slave's name and description.
  const shown = rooms.filter((room) => matchesQuery(query, room.name, room.description, room.link?.name, room.link?.description));
  const filtering = query.trim() !== "";
  // No overflow clipping on the disclosure: a nested room's overflow menu must be able to extend past it. The summary
  // rounds its own hover background.
  return (
    <details className="group rounded-shape-2xl bg-surface-container">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-shape-2xl px-4 font-semibold transition-[background-color,border-radius] duration-200 group-open:rounded-b-none hover:bg-on-surface/8 focus-visible:-outline-offset-4 [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{t("index.rooms")}</span>
        <Chip small tone="neutral">{filtering ? t("index.matches", { shown: shown.length, total: rooms.length }) : rooms.length}</Chip>
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 transition-transform duration-300 ease-spring group-open:rotate-180">
          <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <div className="md-disclosure-content flex flex-col gap-3 p-3">
        {rooms.length === 0 ? (
          <p className="pl-2 text-sm font-semibold text-on-surface-variant">{t("index.noRooms")}</p>
        ) : (
          <>
            <label className="flex h-12 items-center gap-2 rounded-full border-2 border-outline-variant bg-surface-container-highest pr-1 pl-4 transition-[border-color] focus-within:border-primary">
              <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 shrink-0 text-on-surface-variant">
                <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="m16 16 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={query}
                aria-label={t("index.search")}
                placeholder={t("index.search")}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.preventDefault();
                    setQuery("");
                  }
                }}
                className="min-w-0 flex-1 appearance-none bg-transparent text-base font-semibold text-on-surface outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {query && <IconButton icon="close" label={t("index.clearSearch")} onClick={() => setQuery("")} />}
            </label>
            {shown.length === 0 ? (
              <p role="status" className="anim-fade-in pl-2 text-sm font-semibold text-on-surface-variant">{t("index.noMatches", { query: query.trim() })}</p>
            ) : (
              <div className="flex flex-col gap-3">
                {shown.map((room) => <ChannelCard key={room.id} channel={room} nested />)}
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
};

// An index channel and its temporary rooms (private ones included).
export const IndexCard = ({ channel, rooms, detail = false }: { channel: ChannelState; rooms: ChannelState[]; detail?: boolean }) => {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  const { menuOpen, setMenuOpen, menuRef } = useOverflowMenu();
  const [qr, setQr] = useState<QrTarget | null>(null);
  const actions = useChannelActions();
  const { state } = useStateCtx();
  const controllerApp = state?.apps?.controller ?? null;
  const deviceApp = state?.apps?.enddev ?? null;
  const url = buildUrl("index", channel.deviceKey);
  const label = t("index.url");

  const pick = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  return (
    <article style={{ viewTransitionName: `hb-channel-${channel.id}` } as CSSProperties} className="md-card md-morph @container flex flex-col gap-5 rounded-shape-4xl bg-surface-container-high p-6 shadow-elevation-1 max-sm:p-5">
      <header className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate pl-2 text-2xl leading-tight font-extrabold">
          {detail ? (
            channel.name
          ) : (
            <Link viewTransition to={`/channels/${encodeURIComponent(channel.id)}`} className="rounded-shape-xs hover:underline">
              {channel.name}
            </Link>
          )}
        </h2>
        <IconButton
          icon={revealed ? "eyeOff" : "eye"}
          label={revealed ? t("channel.hideKeys") : t("channel.showKeys")}
          onClick={() => setRevealed((value) => !value)}
        />
        <div ref={menuRef} className="relative">
          <IconButton icon="more" label={t("channel.moreActions")} aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)} />
          {menuOpen && (
            <div role="menu" className="anim-pop absolute top-full right-0 z-30 mt-1 flex min-w-64 flex-col gap-1 rounded-shape-2xl bg-surface-container-highest p-2 shadow-elevation-3">
              <MenuItem icon="edit" onClick={pick(() => void actions.rename(channel))}>{t("channel.rename")}</MenuItem>
              <MenuItem icon="edit" onClick={pick(() => void actions.describe(channel))}>{t("channel.editDescription")}</MenuItem>
              <MenuItem icon="rotate" onClick={pick(() => void actions.rotate(channel, "device"))}>{t("index.rotateKey")}</MenuItem>
              <MenuItem icon="trash" danger onClick={pick(() => void actions.remove(channel))}>{t("common.delete")}</MenuItem>
            </div>
          )}
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        <Chip tone="sky">{t("channel.kindIndex")}</Chip>
        <Chip tone={rooms.length > 0 ? "ok" : "outline"}>{t("index.roomsCount", { count: rooms.length })}</Chip>
      </div>

      {channel.description && (
        <p aria-label={t("channel.description")} className="pl-2 text-sm font-semibold break-words whitespace-pre-line text-on-surface-variant">
          {channel.description}
        </p>
      )}

      {/* One index link serves both sides, so the server can't redirect it to an app: each side gets a row whose QR,
          copy and open go through its app's deep link. Without app URLs there is only the plain link. */}
      {controllerApp || deviceApp ? (
        <div className="flex flex-col gap-2.5">
          {([
            [t("channel.masterUrl"), t("channel.openMasterApp"), controllerApp],
            [t("channel.slaveUrl"), t("channel.openSlaveApp"), deviceApp],
          ] as const).map(([rowLabel, openLabel, app]) => {
            const target = app ? appLink(app, url) : url;
            return (
              <UrlRow
                key={rowLabel}
                label={rowLabel}
                openLabel={openLabel}
                url={url}
                secret={channel.deviceKey}
                revealed={revealed}
                openHref={app ? target : null}
                onQr={() => setQr({ title: rowLabel, value: target })}
                onCopy={() => void actions.copy(target)}
              />
            );
          })}
        </div>
      ) : (
        <UrlRow
          label={label}
          openLabel={label}
          url={url}
          secret={channel.deviceKey}
          revealed={revealed}
          openHref={null}
          onQr={() => setQr({ title: label, value: url })}
          onCopy={() => void actions.copy(url)}
        />
      )}

      <QrDialog title={qr?.title ?? ""} value={qr?.value ?? null} onClose={() => setQr(null)} />

      <RoomsSection rooms={rooms} />
    </article>
  );
};
