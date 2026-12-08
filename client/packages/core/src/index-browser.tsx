import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ExpandableText,
  Icon,
  IconButton,
  NativeDialog,
  SegmentedButtons,
  Switch,
  TextField,
  useToast,
  cx,
} from "@hummingbird/ui";
import { LinkRow } from "./link-row";
import {
  createIndexRoom,
  fetchIndex,
  fetchRoomInfo,
  IndexError,
  parseRoomDescription,
  parseRoomName,
  ROOM_DESCRIPTION_MAX,
  ROOM_NAME_MAX,
  roomImageUrl,
  roomTitle,
  withOwnRooms,
  type IndexListing,
  type IndexRoom,
  type NewRoom,
  type RoomKind,
  type RoomProfile,
} from "./index-rooms";
import { pairingOn, shareLink, type Pairing } from "./pairing";
import { useT } from "./messages";
import { matchesQuery } from "./search";

// The index list refreshes this often while the page is visible.
const POLL_MS = 5000;

/** Shareable http(s) links of a room. The server redirects them to the matching app. `slave` is null when the room
 * came without its device key (a single channel someone else created). */
export const roomLinks = (index: Pairing, room: IndexRoom) => ({
  master: shareLink(pairingOn(index, "control", room.controllerKey)),
  slave: room.deviceKey ? shareLink(pairingOn(index, "device", room.deviceKey)) : null,
});

// Links of one room, with a Join action for this app's side when it can join.
const ShareDialog = ({ index, room, joinable, onJoin, onClose }: {
  index: Pairing;
  room: IndexRoom;
  joinable: boolean;
  onJoin: () => void;
  onClose: () => void;
}) => {
  const t = useT();
  const links = roomLinks(index, room);
  return (
    <NativeDialog open label={roomTitle(room) ?? t("indexKindDirect")} onDismiss={onClose}>
      <div className="flex flex-col gap-5">
        <h2 className="text-2xl font-extrabold break-words">{roomTitle(room) ?? t("indexKindDirect")}</h2>
        <LinkRow label={t("indexMasterLink")} url={links.master} />
        {links.slave && <LinkRow label={t("indexSlaveLink")} url={links.slave} />}
        <div className="flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end">
          <Button variant="text" onClick={onClose}>{t("indexClose")}</Button>
          {joinable && <Button onClick={onJoin}>{t("indexJoin")}</Button>}
        </div>
      </div>
    </NativeDialog>
  );
};

const CreateDialog = ({ onCreate, onClose }: { onCreate: (room: NewRoom) => Promise<void>; onClose: () => void }) => {
  const t = useT();
  const toast = useToast();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<RoomKind>("hub");
  const [hidden, setHidden] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const descriptionLength = Array.from(description.trim()).length;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Group rooms are named; a single channel has none, its slave's profile stands in.
    const parsed = kind === "hub" ? parseRoomName(name) : "";
    if (parsed === null) {
      toast(t("indexNameLength", { max: ROOM_NAME_MAX }));
      return;
    }
    // Group rooms only: a single channel shows its slave's profile instead.
    const text = kind === "hub" ? parseRoomDescription(description) : "";
    if (text === null) {
      toast(t("indexDescriptionLength", { max: ROOM_DESCRIPTION_MAX }));
      return;
    }
    setBusy(true);
    void onCreate({ kind, private: hidden, ...(parsed ? { name: parsed } : {}), ...(text ? { description: text } : {}) }).finally(() => setBusy(false));
  };
  return (
    <NativeDialog open label={t("indexCreate")} onDismiss={onClose}>
      <form className="flex flex-col gap-5" onSubmit={submit}>
        <h2 className="text-2xl font-extrabold">{t("indexCreate")}</h2>
        <div className="flex flex-col gap-2">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("indexKind")}</span>
          <SegmentedButtons label={t("indexKind")} value={kind} onChange={setKind}
            options={[{ value: "hub", label: t("indexKindHub") }, { value: "direct", label: t("indexKindDirect") }]} />
        </div>
        {kind === "hub" && (
          <TextField label={t("indexRoomName")} value={name} maxLength={ROOM_NAME_MAX * 2} autoComplete="off" required
            onChange={(event) => setName(event.target.value)} />
        )}
        {kind === "hub" && (
          <label className="anim-fade-in block text-sm font-bold text-on-surface-variant">
            <span className="mb-2 block pl-2">{t("indexDescription")}</span>
            <textarea
              rows={3}
              value={description}
              maxLength={ROOM_DESCRIPTION_MAX * 2}
              aria-invalid={descriptionLength > ROOM_DESCRIPTION_MAX}
              onChange={(event) => setDescription(event.target.value)}
              className="block max-h-[50dvh] min-h-32 w-full resize-none appearance-none rounded-shape-xl border-2 [field-sizing:content] border-outline-variant bg-surface-container-highest px-5 py-4 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)]"
            />
            <span className={cx("mt-1 block pr-2 text-right font-semibold tabular-nums", descriptionLength > ROOM_DESCRIPTION_MAX && "text-error")}>
              {`${descriptionLength}/${ROOM_DESCRIPTION_MAX}`}
            </span>
          </label>
        )}
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 font-bold">{t("indexPrivate")}</p>
          <Switch checked={hidden} onChange={setHidden} label={t("indexPrivate")} />
        </div>
        <div className="flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end">
          <Button variant="text" onClick={onClose}>{t("indexClose")}</Button>
          <Button type="submit" disabled={busy || (kind === "hub" && descriptionLength > ROOM_DESCRIPTION_MAX)}>{t("indexCreate")}</Button>
        </div>
      </form>
    </NativeDialog>
  );
};

export interface IndexBrowserProps {
  index: Pairing;
  /** Joins a room on this app's side (Master: its control address; Slave: its device address). */
  onJoin: (room: IndexRoom) => void | Promise<void>;
  /** Whether this app's side can join a room. Default: always (the Master app joins by controller key, which every
   * room carries). The Slave app needs the device key, which a single channel only has for its creator. */
  canJoin?: (room: IndexRoom) => boolean;
  /** Called with the index name once it is known, e.g. to label a saved index. */
  onName?: (name: string) => void;
  /** Rooms this app created on this index, as created (with their keys). A listed one gets its slave key back, so its
   * creator can join it again at any time; a private one is shown while it exists. */
  ownRooms?: IndexRoom[];
  /** A room was created here: keep it for `ownRooms`. */
  onCreated?: (room: IndexRoom) => void;
  /** One of `ownRooms` no longer exists on the server: forget it. */
  onOwnRoomGone?: (room: IndexRoom) => void;
  /** Inside another card (the Slave app's Link card): a plain header and outlined room rows instead of a hero and
   * room cards, so no surface or shadow is stacked on another. */
  embedded?: boolean;
}

// A slave's cover as a round avatar, falling back to its initial.
const ProfileAvatar = ({ profile, src, className }: { profile: RoomProfile; src: string; className: string }) => {
  const [failed, setFailed] = useState(false);
  return (
    <span className={cx("grid shrink-0 place-items-center overflow-hidden rounded-full bg-secondary-container font-extrabold text-on-secondary-container", className)}>
      {failed ? <span aria-hidden="true">{Array.from(profile.name.trim())[0]?.toLocaleUpperCase() || "?"}</span>
        : <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(true)} />}
    </span>
  );
};

// Profiles shown per group room before the rest are summed up as "+n".
const PROFILES_SHOWN = 6;

// The slaves of a group room: avatar, name and (on cards) description of each, then "+n" for the rest.
const ProfileList = ({ room, index, detailed }: { room: IndexRoom; index: Pairing; detailed: boolean }) => {
  const t = useT();
  if (!room.profiles.length) return null;
  const shown = room.profiles.slice(0, PROFILES_SHOWN);
  const more = room.profiles.length - shown.length;
  return (
    <ul aria-label={t("indexSlaves")} className={detailed ? "flex flex-col gap-2" : "flex flex-wrap gap-1.5"}>
      {shown.map((profile, position) => (
        <li key={`${position}:${profile.name}`} title={profile.description || undefined}
          className={detailed ? "flex min-w-0 items-center gap-3" : "flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-surface-container-highest py-0.5 pr-3 pl-0.5"}>
          <ProfileAvatar profile={profile} src={roomImageUrl(index, profile.cover)} className={detailed ? "size-10 text-sm" : "size-6 text-xs"} />
          {detailed ? (
            <span className="flex min-w-0 flex-col">
              <strong className="truncate font-extrabold">{profile.name}</strong>
              {profile.description && <ExpandableText text={profile.description} lines={1} className="text-sm text-on-surface-variant" />}
            </span>
          ) : <span className="truncate text-sm font-bold">{profile.name}</span>}
        </li>
      ))}
      {more > 0 && (
        <li className={cx("self-center text-sm font-bold text-on-surface-variant tabular-nums", detailed && "pl-1")}>{t("indexMoreSlaves", { count: more })}</li>
      )}
    </ul>
  );
};

// Kind chip and occupancy of a room.
// A private room is not in the listing, so its occupancy is not known: it shows a Private chip instead.
const RoomMeta = ({ room, own }: { room: IndexRoom; own: boolean }) => {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Chip small tone={room.kind === "hub" ? "sky" : "neutral"}>{t(room.kind === "hub" ? "indexKindHub" : "indexKindDirect")}</Chip>
      {own && <Chip small tone="ok">{t("indexYours")}</Chip>}
      {room.listed ? (
        <span className="text-sm font-semibold text-on-surface-variant tabular-nums">
          {t("indexOccupancy", { masters: room.masters, slaves: room.slaves })}
        </span>
      ) : <Chip small tone="outline">{t("indexPrivate")}</Chip>}
    </div>
  );
};

// One room in the embedded list (outlined row): the room (a single channel: its slave's profile in place of a name) on
// top, kind, occupancy and actions below, so names keep the full width on phones.
const RoomRow = ({ room, index, own, joinable, onShare, onJoin }: { room: IndexRoom; index: Pairing; own: boolean; joinable: boolean; onShare: () => void; onJoin: () => void }) => {
  const t = useT();
  const slave = room.kind === "direct" ? room.profiles[0] : undefined;
  return (
    <li className="md-card flex min-w-0 flex-col gap-2 rounded-shape-xl border border-outline-variant p-3">
      <div className="flex min-w-0 items-center gap-3">
        {room.kind === "direct" && (slave
          ? <ProfileAvatar profile={slave} src={roomImageUrl(index, slave.cover)} className="size-12 text-lg" />
          : <span className="grid size-12 shrink-0 place-items-center rounded-full bg-surface-container-highest text-on-surface-variant"><Icon name="sparkle" className="size-5" /></span>)}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {room.kind === "direct" ? (
            slave ? (
              <>
                <strong className="truncate font-extrabold">{slave.name}</strong>
                {slave.description && <ExpandableText text={slave.description} lines={2} className="text-sm" />}
              </>
            ) : room.name ? <strong className="truncate font-extrabold">{room.name}</strong>
              : <strong className="truncate font-extrabold text-on-surface-variant">{t("indexWaitingSlave")}</strong>
          ) : (
            <>
              <strong className="truncate font-extrabold">{room.name}</strong>
              {room.description && <ExpandableText text={room.description} lines={2} className="text-sm" />}
              <ProfileList room={room} index={index} detailed={false} />
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1"><RoomMeta room={room} own={own} /></div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton icon="link" label={t("indexShare")} onClick={onShare} />
          {joinable && <Button onClick={onJoin}>{t("indexJoin")}</Button>}
        </div>
      </div>
    </li>
  );
};

// One room as a card (Master app). A single channel leads with its slave's cover, name and description.
const RoomCard = ({ room, index, own, joinable, onShare, onJoin }: { room: IndexRoom; index: Pairing; own: boolean; joinable: boolean; onShare: () => void; onJoin: () => void }) => {
  const t = useT();
  const slave = room.kind === "direct" ? room.profiles[0] : undefined;
  return (
    <Card className="flex flex-col gap-3 p-4 shadow-elevation-1">
      {room.kind === "direct" ? (
        <>
          {/* The slave's whole cover, uncropped, at its own aspect ratio (a placeholder keeps 16:9). */}
          <div className="w-full overflow-hidden rounded-shape-xl bg-secondary-container text-on-secondary-container">
            {slave ? <img src={roomImageUrl(index, slave.cover)} alt="" className="block h-auto w-full" />
              : <div className="grid aspect-[16/9] w-full place-items-center"><Icon name="sparkle" className="size-12" /></div>}
          </div>
          <div className="min-w-0">
            <strong className={cx("block truncate text-lg font-extrabold", !slave && "text-on-surface-variant")}>{slave ? slave.name : room.name || t("indexWaitingSlave")}</strong>
            {slave?.description && <ExpandableText text={slave.description} lines={3} className="text-sm" />}
          </div>
        </>
      ) : (
        <>
          <div className="min-w-0">
            <strong className="block truncate text-lg font-extrabold">{room.name}</strong>
            {room.description && <ExpandableText text={room.description} lines={3} className="text-sm" />}
          </div>
          <ProfileList room={room} index={index} detailed />
        </>
      )}
      <RoomMeta room={room} own={own} />
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        <Button variant="text" onClick={onShare}>
          <Icon name="link" className="size-5" /> {t("indexShare")}
        </Button>
        {joinable && <Button onClick={onJoin}>{t("indexJoin")}</Button>}
      </div>
    </Card>
  );
};

// Folds the room list; shows the room count, or "n of m" while searching.
const RoomsHeading = ({ open, onToggle, listId, shown, total, filtering, large }: {
  open: boolean;
  onToggle: () => void;
  listId: string;
  shown: number;
  total: number;
  filtering: boolean;
  large: boolean;
}) => {
  const t = useT();
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={listId}
      onClick={onToggle}
      className="-ml-2 flex min-w-0 cursor-pointer items-center gap-2 self-start rounded-full py-1 pr-3 pl-2 text-left hover:bg-on-surface/8"
    >
      <span className={large ? "text-xl font-extrabold" : "font-extrabold"}>{t("indexRooms")}</span>
      <Chip small tone="neutral">{filtering ? t("indexMatches", { shown, total }) : total}</Chip>
      <svg viewBox="0 0 24 24" aria-hidden="true" className={cx("size-6 shrink-0 text-on-surface-variant transition-transform duration-300 ease-spring", open && "rotate-180")}>
        <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
};

// Room search (names and descriptions). Escape clears it.
const RoomSearch = ({ query, onChange }: { query: string; onChange: (query: string) => void }) => {
  const t = useT();
  return (
    <label className="flex h-12 items-center gap-2 rounded-full border-2 border-outline-variant bg-surface-container-highest pr-1 pl-4 transition-[border-color] focus-within:border-primary">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 shrink-0 text-on-surface-variant">
        <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="m16 16 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={query}
        aria-label={t("indexSearch")}
        placeholder={t("indexSearch")}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && query) {
            // Don't also close a surrounding dialog.
            event.preventDefault();
            event.stopPropagation();
            onChange("");
          }
        }}
        className="min-w-0 flex-1 appearance-none bg-transparent text-base font-semibold text-on-surface outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {query && <IconButton icon="close" label={t("indexClearSearch")} onClick={() => onChange("")} />}
    </label>
  );
};

// An index channel: its listed rooms (refreshed every few seconds), a Create action, and share links for each room.
// Rooms are temporary: the server deletes one once nobody has been connected to it for a while.
export const IndexBrowser = ({
  index, onJoin, canJoin = () => true, onName, ownRooms, onCreated, onOwnRoomGone, embedded = false,
}: IndexBrowserProps) => {
  const t = useT();
  const toast = useToast();
  const [listing, setListing] = useState<IndexListing | null>(null);
  const [error, setError] = useState<IndexError | null>(null);
  const [creating, setCreating] = useState(false);
  const [sharing, setSharing] = useState<IndexRoom | null>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const listId = useId();
  // Own rooms that exist but are not listed (private ones), refreshed with each load.
  const [extra, setExtra] = useState<IndexRoom[]>([]);
  // Rooms created here before `ownRooms` catches up (it is saved asynchronously by the app).
  const [created, setCreated] = useState<IndexRoom[]>([]);
  const own = [...(ownRooms ?? []), ...created.filter((room) => !ownRooms?.some((kept) => kept.id === room.id))];
  const ownRef = useRef(own);
  ownRef.current = own;
  const goneRef = useRef(onOwnRoomGone);
  goneRef.current = onOwnRoomGone;

  const load = useCallback(async () => {
    try {
      const next = await fetchIndex(index);
      // Own rooms missing from the listing: private, or gone. Each is looked up by its Master address.
      const missing = ownRef.current.filter((room) => !next.rooms.some((listed) => listed.id === room.id));
      const found = await Promise.all(missing.map(async (room) => {
        try {
          const info = await fetchRoomInfo(index, room);
          if (!info) {
            goneRef.current?.(room);
            setCreated((old) => old.filter((kept) => kept.id !== room.id));
            return null;
          }
          return { ...room, name: room.kind === "direct" ? info.name : info.name || room.name };
        } catch {
          // Not reached: keep showing it.
          return room;
        }
      }));
      setListing(next);
      setExtra(found.filter((room): room is IndexRoom => room !== null));
      setError(null);
      onName?.(next.name);
    } catch (caught) {
      setError(caught instanceof IndexError ? caught : new IndexError(String(caught), 0));
    }
  }, [index, onName]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const join = (room: IndexRoom) => {
    setSharing(null);
    void Promise.resolve(onJoin(room)).catch((caught: unknown) => toast(caught instanceof Error ? caught.message : String(caught)));
  };

  const create = async (next: NewRoom) => {
    try {
      const room = await createIndexRoom(index, next);
      setCreated((old) => [...old, room]);
      // The load below already looks the new room up (a private one is not listed).
      ownRef.current = [...ownRef.current, room];
      onCreated?.(room);
      setCreating(false);
      setSharing(room);
      void load();
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : String(caught));
    }
  };

  if (error?.status === 401) return <EmptyState icon="link" label={t("indexGone")} />;

  const dialogs = (
    <>
      {creating && <CreateDialog onCreate={create} onClose={() => setCreating(false)} />}
      {sharing && (
        <ShareDialog index={index} room={sharing} joinable={canJoin(sharing)} onJoin={() => join(sharing)} onClose={() => setSharing(null)} />
      )}
    </>
  );
  const { rooms, ownIds } = withOwnRooms(listing?.rooms ?? [], own, extra);
  // Searches room names and descriptions and the names and descriptions of their slaves.
  const shown = rooms.filter((room) =>
    matchesQuery(query, room.name, room.description, ...room.profiles.flatMap((profile) => [profile.name, profile.description])));
  const filtering = query.trim() !== "";
  const heading = (large: boolean) => (
    <RoomsHeading open={open} onToggle={() => setOpen((value) => !value)} listId={listId}
      shown={shown.length} total={rooms.length} filtering={filtering} large={large} />
  );
  const noMatches = filtering && shown.length === 0 && (
    <p role="status" className="anim-fade-in text-sm font-semibold text-on-surface-variant">{t("indexNoMatches", { query: query.trim() })}</p>
  );
  const failure = error && <p role="alert" className="anim-fade-in text-sm font-semibold text-error">{t("indexLoadFailed", { message: error.message })}</p>;

  if (embedded) {
    return (
      <div className="anim-fade-in flex flex-col gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-on-surface-variant">{t("indexTitle")}</p>
            <h3 className="truncate text-lg font-extrabold">{listing?.name ?? index.host}</h3>
            {listing?.description && <p className="mt-1 text-sm break-words whitespace-pre-line">{listing.description}</p>}
          </div>
          <IconButton icon="refresh" label={t("indexRefresh")} onClick={() => void load()} />
        </div>
        {failure}
        {heading(false)}
        {open && (
          <div id={listId} className="anim-fade-in flex flex-col gap-3">
            {listing && rooms.length === 0 ? (
              <p className="rounded-shape-xl border border-dashed border-outline-variant px-4 py-5 text-center text-sm font-semibold text-on-surface-variant">
                {t("indexNoRooms")}
              </p>
            ) : (
              <>
                {rooms.length > 0 && <RoomSearch query={query} onChange={setQuery} />}
                {noMatches}
                <ul aria-label={t("indexRooms")} className="flex flex-col gap-2">
                  {shown.map((room) => (
                    <RoomRow key={room.id} room={room} index={index} own={ownIds.has(room.id)} joinable={canJoin(room)} onShare={() => setSharing(room)} onJoin={() => join(room)} />
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <Button variant="tonal" onClick={() => setCreating(true)}>
          <Icon name="add" className="size-5" /> {t("indexCreate")}
        </Button>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-2 bg-primary-container p-5 text-on-primary-container shadow-elevation-1">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
            <Icon name="layers" className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold opacity-80">{t("indexTitle")}</p>
            <h1 className="truncate text-2xl font-extrabold">{listing?.name ?? index.host}</h1>
          </div>
          <IconButton icon="refresh" label={t("indexRefresh")} onClick={() => void load()} />
        </div>
        {listing?.description && <p className="break-words whitespace-pre-line opacity-90">{listing.description}</p>}
      </Card>

      {failure}

      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0">{heading(true)}</h2>
        <Button variant="tonal" onClick={() => setCreating(true)}>
          <Icon name="add" className="size-5" /> {t("indexCreate")}
        </Button>
      </div>

      {open && (
      <div id={listId} className="anim-fade-in flex flex-col gap-3">
      {listing && rooms.length === 0 && <EmptyState icon="layers" label={t("indexNoRooms")} />}
      {rooms.length > 0 && <RoomSearch query={query} onChange={setQuery} />}
      {noMatches}

      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
        {shown.map((room) => (
          <RoomCard key={room.id} room={room} index={index} own={ownIds.has(room.id)} joinable={canJoin(room)} onShare={() => setSharing(room)} onJoin={() => join(room)} />
        ))}
      </div>
      </div>
      )}

      {dialogs}
    </div>
  );
};
