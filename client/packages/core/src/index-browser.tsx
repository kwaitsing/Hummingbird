import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Icon,
  IconButton,
  NativeDialog,
  QrCode,
  SegmentedButtons,
  Switch,
  TextField,
  useToast,
  cx,
} from "@hummingbird/ui";
import { copyText } from "./clipboard";
import {
  createIndexRoom,
  fetchIndex,
  IndexError,
  parseRoomDescription,
  parseRoomName,
  ROOM_DESCRIPTION_MAX,
  ROOM_NAME_MAX,
  type IndexListing,
  type IndexRoom,
  type NewRoom,
  type RoomKind,
} from "./index-rooms";
import { pairingOn, shareLink, type Pairing } from "./pairing";
import { useT } from "./messages";
import { matchesQuery } from "./search";

// The index list refreshes this often while the page is visible.
const POLL_MS = 5000;

/** Shareable http(s) links of a room, for both sides. The server redirects them to the matching app. */
export const roomLinks = (index: Pairing, room: IndexRoom) => ({
  master: shareLink(pairingOn(index, "control", room.controllerKey)),
  slave: shareLink(pairingOn(index, "device", room.deviceKey)),
});

const LinkRow = ({ label, url }: { label: string; url: string }) => {
  const t = useT();
  const toast = useToast();
  const [qr, setQr] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-bold text-on-surface-variant">{label}</span>
        <IconButton icon="qr" label={t("indexShowQr", { name: label })} tonal onClick={() => setQr((open) => !open)} />
        <IconButton icon="copy" label={t("indexCopy", { name: label })} tonal
          onClick={() => void copyText(url).then((ok) => toast(t(ok ? "indexCopied" : "indexCopyFailed")))} />
      </div>
      <span className="truncate rounded-shape-xl bg-surface-container-lowest px-4 py-3 font-mono text-sm font-semibold">{url}</span>
      {qr && <QrCode text={url} label={label} className="anim-fade-in" />}
    </div>
  );
};

// Links of one room for both sides, with a Join action for this app's side.
const ShareDialog = ({ index, room, onJoin, onClose }: {
  index: Pairing;
  room: IndexRoom;
  onJoin: () => void;
  onClose: () => void;
}) => {
  const t = useT();
  const links = roomLinks(index, room);
  return (
    <NativeDialog open label={room.name} onDismiss={onClose}>
      <div className="flex flex-col gap-5">
        <h2 className="text-2xl font-extrabold break-words">{room.name}</h2>
        <LinkRow label={t("indexMasterLink")} url={links.master} />
        <LinkRow label={t("indexSlaveLink")} url={links.slave} />
        <div className="flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end">
          <Button variant="text" onClick={onClose}>{t("indexClose")}</Button>
          <Button onClick={onJoin}>{t("indexJoin")}</Button>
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
    const parsed = parseRoomName(name);
    if (parsed === null) {
      toast(t("indexNameLength", { max: ROOM_NAME_MAX }));
      return;
    }
    const text = kind === "hub" ? parseRoomDescription(description) : "";
    if (text === null) {
      toast(t("indexDescriptionLength", { max: ROOM_DESCRIPTION_MAX }));
      return;
    }
    setBusy(true);
    void onCreate({ name: parsed, kind, private: hidden, ...(text ? { description: text } : {}) }).finally(() => setBusy(false));
  };
  return (
    <NativeDialog open label={t("indexCreate")} onDismiss={onClose}>
      <form className="flex flex-col gap-5" onSubmit={submit}>
        <h2 className="text-2xl font-extrabold">{t("indexCreate")}</h2>
        <TextField label={t("indexRoomName")} value={name} maxLength={ROOM_NAME_MAX * 2} autoComplete="off" required autoFocus
          onChange={(event) => setName(event.target.value)} />
        <div className="flex flex-col gap-2">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("indexKind")}</span>
          <SegmentedButtons label={t("indexKind")} value={kind} onChange={setKind}
            options={[{ value: "hub", label: t("indexKindHub") }, { value: "direct", label: t("indexKindDirect") }]} />
        </div>
        {kind === "hub" && (
          <label className="anim-fade-in block text-sm font-bold text-on-surface-variant">
            <span className="mb-2 block pl-2">{t("indexDescription")}</span>
            <textarea
              rows={3}
              value={description}
              maxLength={ROOM_DESCRIPTION_MAX * 2}
              aria-invalid={descriptionLength > ROOM_DESCRIPTION_MAX}
              onChange={(event) => setDescription(event.target.value)}
              className="block w-full resize-y rounded-shape-xl border-2 border-outline-variant bg-surface-container-highest px-5 py-4 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)]"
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
  /** Called with the index name once it is known, e.g. to label a saved index. */
  onName?: (name: string) => void;
  /** Inside another card (the Slave app's Link card): a plain header and outlined room rows instead of a hero and
   * room cards, so no surface or shadow is stacked on another. */
  embedded?: boolean;
}

// One room in the embedded list (outlined row).
const RoomRow = ({ room, onShare, onJoin }: { room: IndexRoom; onShare: () => void; onJoin: () => void }) => {
  const t = useT();
  return (
    <li className="md-card flex min-w-0 items-center gap-2 rounded-shape-xl border border-outline-variant py-2 pr-2 pl-4">
      {/* The name gets the whole first line; the type and occupancy share the second. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <strong className="truncate font-extrabold">{room.name}</strong>
        {room.description && <p className="line-clamp-2 text-sm break-words whitespace-pre-line">{room.description}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Chip small tone={room.kind === "hub" ? "sky" : "neutral"}>{t(room.kind === "hub" ? "indexKindHub" : "indexKindDirect")}</Chip>
          <span className="text-sm font-semibold text-on-surface-variant tabular-nums">
            {t("indexOccupancy", { masters: room.masters, slaves: room.slaves })}
          </span>
        </div>
      </div>
      <IconButton icon="link" label={t("indexShare")} onClick={onShare} />
      <Button onClick={onJoin}>{t("indexJoin")}</Button>
    </li>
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
        className="min-w-0 flex-1 bg-transparent text-base font-semibold text-on-surface outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {query && <IconButton icon="close" label={t("indexClearSearch")} onClick={() => onChange("")} />}
    </label>
  );
};

// An index channel: its listed rooms (refreshed every few seconds), a Create action, and share links for each room.
// Rooms are temporary: the server deletes one once nobody has been connected to it for a while.
export const IndexBrowser = ({ index, onJoin, onName, embedded = false }: IndexBrowserProps) => {
  const t = useT();
  const toast = useToast();
  const [listing, setListing] = useState<IndexListing | null>(null);
  const [error, setError] = useState<IndexError | null>(null);
  const [creating, setCreating] = useState(false);
  const [sharing, setSharing] = useState<IndexRoom | null>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState("");
  const listId = useId();

  const load = useCallback(async () => {
    try {
      const next = await fetchIndex(index);
      setListing(next);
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
        <ShareDialog index={index} room={sharing} onJoin={() => join(sharing)} onClose={() => setSharing(null)} />
      )}
    </>
  );
  const rooms = listing?.rooms ?? [];
  const shown = rooms.filter((room) => matchesQuery(query, room.name, room.description));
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
                    <RoomRow key={room.id} room={room} onShare={() => setSharing(room)} onJoin={() => join(room)} />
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

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {shown.map((room) => (
          <Card key={room.id} className="flex flex-col gap-3 p-4 shadow-elevation-1">
            <div className="flex min-w-0 items-start gap-3">
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-lg font-extrabold">{room.name}</strong>
                {room.description && <p className="line-clamp-3 text-sm break-words whitespace-pre-line">{room.description}</p>}
                <span className="text-sm font-semibold text-on-surface-variant tabular-nums">
                  {t("indexOccupancy", { masters: room.masters, slaves: room.slaves })}
                </span>
              </div>
              <Chip small tone={room.kind === "hub" ? "sky" : "neutral"}>{t(room.kind === "hub" ? "indexKindHub" : "indexKindDirect")}</Chip>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="text" onClick={() => setSharing(room)}>
                <Icon name="link" className="size-5" /> {t("indexShare")}
              </Button>
              <Button onClick={() => join(room)}>{t("indexJoin")}</Button>
            </div>
          </Card>
        ))}
      </div>
      </div>
      )}

      {dialogs}
    </div>
  );
};
