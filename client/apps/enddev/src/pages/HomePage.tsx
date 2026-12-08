import { useEffect, useMemo, useState } from "react";
import {
  APP_VERSION,
  collection,
  IndexBrowser,
  pairingOn,
  parsePairingUrl,
  QrScanner,
  readDeepLink,
  shareLink,
  UpdateButton,
  useBusyWhile,
  useServerVersion,
  useVersionUpdater,
  useWakeLock,
  type IndexRoom,
  type Pairing,
} from "@hummingbird/core";
import {
  Button,
  candyColor,
  candyTone,
  Card,
  Chip,
  cx,
  EmptyState,
  Fab,
  Icon,
  IconButton,
  Shape,
  NativeDialog,
  TextField,
  TopAppBar,
  useToast,
} from "@hummingbird/ui";
import { Bridge, bridgeErrorText, outputLabel, supported } from "../lib/bridge";
import { Hub, errorText } from "../lib/hub";
import { profileStore } from "../lib/profile-store";
import { Link, links } from "../lib/link";

// Key of the saved index link (server docs/INDEX.md) in the `link` store, next to the room link itself.
const INDEX_KEY = "index";
// Rooms this slave created on an index, as the server returned them (with both keys), keyed "<index url> <room id>".
// A single channel's slave key comes only in the create reply, so without this its creator could not get back in.
// Rooms the server no longer has are dropped when the index looks them up.
const ownRooms = collection<IndexRoom>("index-own-rooms");
const ownRoomKey = (index: Pairing, room: IndexRoom) => `${index.url} ${room.id}`;
import { PhotoRequestSheet } from "../components/PhotoRequestSheet";
import { ProfileCard } from "../components/ProfileCard";
import { PunishmentBanner } from "../components/PunishmentBanner";
import { TaskList } from "../components/TaskList";
import { LockCameraSheet, LockCard } from "../components/LockCard";
import { loadSlaveToken } from "../lib/slave-token";
import { PairControllerDialog } from "./PairControllerDialog";
import { useT } from "../i18n";
import { BatteryCard } from "../components/BatteryCard";
import { DevicePicker } from "../native/DevicePicker";
import { isNative } from "../native/platform";
import { useBatteryPrompt, useKeepAlive } from "../native/useNative";
import { useAlertPrompt, useAlerts } from "../native/useAlerts";
import { AlertsCard } from "../components/AlertsCard";

// The Android app bundles its assets: no web updates to pick up, and a reload would drop the toys.
const useUpdater: typeof useVersionUpdater = isNative ? () => {} : useVersionUpdater;

// The hub (group) this slave has joined, as named and described on the server dashboard. Updates live on change.
// A single channel has no such row: only the slave's own profile is shown.
const HubNameRow = ({ name, description }: { name: string; description: string | null }) => {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-shape-2xl bg-surface-container-low px-5 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Icon name="layers" className="size-5 shrink-0 text-on-surface-variant" />
        <span className="shrink-0 text-sm font-semibold text-on-surface-variant">{t("group")}</span>
        <strong className="min-w-0 flex-1 truncate text-right font-extrabold">{name}</strong>
      </div>
      {description && (
        <p aria-label={t("groupDescription")} className="text-sm whitespace-pre-line break-words text-on-surface-variant">{description}</p>
      )}
    </div>
  );
};

export const HomePage = () => {
  const bridge = useMemo(() => new Bridge(), []);
  const hub = useMemo(() => new Hub(profileStore), []);
  const link = useMemo(() => new Link(bridge, hub), [bridge, hub]);
  const [, update] = useState(0);
  const [input, setInput] = useState(() => readDeepLink() ?? "");
  const [pairing, setPairing] = useState(() => readDeepLink() !== null);
  const [scanning, setScanning] = useState(false);
  const [controllerLink, setControllerLink] = useState<string | null>(null);
  const [requestingController, setRequestingController] = useState(false);
  const [lockCamera, setLockCamera] = useState(false);
  // The saved index (if any) and whether its rooms are shown while linked.
  const [indexPairing, setIndexPairing] = useState<Pairing | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const indexMode = indexPairing !== null && !link.url;
  const [ownIndexRooms, setOwnIndexRooms] = useState<IndexRoom[]>([]);
  const t = useT();

  // This slave's own rooms on the saved index.
  useEffect(() => {
    if (!indexPairing) { setOwnIndexRooms([]); return; }
    let active = true;
    const prefix = `${indexPairing.url} `;
    const load = () => {
      void ownRooms.list().then((entries) => {
        if (active) setOwnIndexRooms(entries.filter((entry) => entry.key.startsWith(prefix)).map((entry) => entry.value));
      }, () => {});
    };
    load();
    const unsubscribe = ownRooms.subscribe(load);
    return () => { active = false; unsubscribe(); };
  }, [indexPairing]);

  useEffect(() => {
    let active = true;
    void links.get(INDEX_KEY).then((url) => {
      const parsed = url ? parsePairingUrl(url, "index") : null;
      if (active && parsed?.ok) setIndexPairing(parsed.pairing);
    }, () => {});
    return () => { active = false; };
  }, []);
  const toast = useToast();
  const server = useServerVersion();
  useBusyWhile(link.status === "linked" || bridge.toys.length > 0);
  // The Android app keeps running with the screen off (foreground service), so it does not hold the screen on.
  useWakeLock(link.status === "linked" && !isNative);
  useUpdater({ refreshServer: link.refreshVersion });
  useKeepAlive(link, bridge);
  const battery = useBatteryPrompt(link.status === "linked");
  useAlerts(hub);
  // Browsers: notifications for photo requests and tasks need a permission, asked once a link can get them.
  const alertPrompt = useAlertPrompt(link.status === "linked" && hub.bridgeId !== null && !isNative);
  const title = t("appTitle");
  useEffect(() => { document.title = title; }, [title]);

  useEffect(() => {
    const onDeepLink = () => {
      const value = readDeepLink();
      if (value === null) return;
      setInput(value);
      setPairing(true);
      setScanning(false);
      history.replaceState(history.state, "", location.pathname + location.search);
    };
    onDeepLink();
    window.addEventListener("hashchange", onDeepLink);
    return () => window.removeEventListener("hashchange", onDeepLink);
  }, []);

  useEffect(() => {
    if (!supported) return;
    let active = true;
    const changed = () => {
      if (active) update((n) => n + 1);
    };
    bridge.change = changed;
    link.change = changed;
    bridge.error = toast;
    hub.change = changed;
    hub.notify = toast;
    // The slave token goes into hello, so it is loaded before the link opens. Without it there is no chastity lock.
    void hub.load().catch((e) => toast(errorText(e)))
      .then(() => loadSlaveToken().then((token) => { hub.lock.token = token; }, (e) => toast(errorText(e))))
      .then(() => { if (active) return link.restore(); });
    void bridge.initialize().catch((e) => toast(bridgeErrorText(e)));
    const batteryTimer = setInterval(bridge.refreshBatteries, 60_000);
    const onPageHide = () => link.stopLocal();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      active = false;
      clearInterval(batteryTimer);
      window.removeEventListener("pagehide", onPageHide);
      link.dispose();
      bridge.change = () => {};
      hub.change = () => {};
    };
  }, [bridge, hub, link, toast]);

  const pair = async (value: string) => {
    setScanning(false);
    try {
      // An index link opens the index: its rooms are joined from there.
      const parsed = parsePairingUrl(value);
      if (parsed.ok && parsed.pairing.kind === "index") {
        await links.put(INDEX_KEY, parsed.pairing.url);
        setIndexPairing(parsed.pairing);
      } else {
        await link.pair(value);
        setBrowsing(false);
      }
      setInput("");
      setPairing(false);
    } catch (e) {
      toast(errorText(e));
    }
  };

  // Joins a room of the index as this slave: its device address, like any pairing link. A single channel only has
  // one for whoever created it (kept in ownRooms, so its creator can come back at any time); the index hides Join for
  // the others (canJoinRoom).
  const joinRoom = async (room: IndexRoom) => {
    if (!indexPairing || !room.deviceKey) return;
    await link.pair(shareLink(pairingOn(indexPairing, "device", room.deviceKey)));
    setBrowsing(false);
  };
  const canJoinRoom = (room: IndexRoom) => room.deviceKey !== undefined;
  const keepOwnRoom = (room: IndexRoom) => {
    if (indexPairing) void ownRooms.put(ownRoomKey(indexPairing, room), room).catch((e) => toast(errorText(e)));
  };
  const forgetOwnRoom = (room: IndexRoom) => {
    if (indexPairing) void ownRooms.delete(ownRoomKey(indexPairing, room)).catch(() => {});
  };

  const forgetIndex = async () => {
    // Own rooms stay saved: opening the same index again brings them back (gone ones are dropped then).
    await links.delete(INDEX_KEY);
    setIndexPairing(null);
    setBrowsing(false);
  };

  const pairController = async () => {
    setRequestingController(true);
    try {
      setControllerLink((await link.requestController()).link);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setRequestingController(false);
    }
  };

  if (!supported) {
    return (
      <>
        <TopAppBar title={t("appTitle")} client={APP_VERSION} server={server} trailing={<UpdateButton />} />
        <EmptyState icon="bluetooth" label={t("unsupported")} />
      </>
    );
  }

  // Hubs and direct channels alike: the masters see this slave only once it has a name and a cover.
  // A single channel is a hub limited to one slave: hub features, but no group to name or leave.
  const group = hub.bridgeId !== null && !hub.single;
  if (hub.profileRequired && !hub.profileReady) {
    return (
      <>
        <TopAppBar title={t(group ? "joinGroup" : "joinChannel")} client={APP_VERSION} server={server} trailing={<UpdateButton />} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-5 md:max-w-4xl">
          <p className="text-sm text-on-surface-variant">{t("profileRequired")}</p>
          <ProfileCard hub={hub} />
          {group && hub.hubName && <HubNameRow name={hub.hubName} description={hub.hubDescription} />}
          <Button variant="text" onClick={() => void link.unpair()}>{t(group ? "leaveGroup" : "leaveChannel")}</Button>
        </main>
      </>
    );
  }

  return (
    <>
      <TopAppBar title={t("appTitle")} client={APP_VERSION} server={server} trailing={<UpdateButton />} />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-5 pt-5 pb-32 lg:max-w-5xl">
        <Card className="flex flex-col gap-4 p-5 shadow-elevation-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-extrabold">{t("link")}</h2>
            {indexMode
              ? <Chip tone="sky">{t("indexChooseRoom")}</Chip>
              : <Chip tone={link.status === "linked" ? "ok" : "neutral"}>{t(`status.${link.status}`)}</Chip>}
          </div>
          {/* The card switches between linked, room picker and URL field; each mode fades in where the last one was. */}
          {link.url && (
            <div className="anim-fade-in flex flex-col gap-3">
              <span className="truncate rounded-shape-xl bg-surface-container-lowest px-4 py-3 font-mono text-sm font-semibold">
                {new URL(link.url).host}
              </span>
              <div className="flex flex-wrap gap-2 [&>button]:whitespace-nowrap">
                {link.status === "replaced" && (
                  <Button variant="tonal" onClick={link.resume}>
                    <Icon name="refresh" className="size-5" /> {t("resume")}
                  </Button>
                )}
                {link.status === "linked" && (
                  <Button variant="tonal" disabled={requestingController} onClick={() => void pairController()}>
                    <Icon name="qr" className="size-5" /> {t("pairMaster")}
                  </Button>
                )}
                {indexPairing && (
                  <Button variant="tonal" onClick={() => setBrowsing(true)}>
                    <Icon name="layers" className="size-5" /> {t("indexSwitchRoom")}
                  </Button>
                )}
                {/* Leaving a room of a saved index goes back to its room list. */}
                <Button variant="tonal" onClick={() => void link.unpair()}>
                  {indexPairing ? t("indexLeaveRoom") : t("unpair")}
                </Button>
              </div>
            </div>
          )}
          {/* No room yet, but an index is saved: the Link card is the room picker. */}
          {indexPairing && !link.url && !pairing && (
            <>
              <IndexBrowser index={indexPairing} onJoin={joinRoom} canJoin={canJoinRoom} ownRooms={ownIndexRooms}
                onCreated={keepOwnRoom} onOwnRoomGone={forgetOwnRoom} embedded />
              <div className="anim-fade-in flex flex-wrap justify-end gap-2 border-t border-outline-variant pt-3">
                <Button variant="text" onClick={() => setPairing(true)}>{t("indexOtherLink")}</Button>
                <Button variant="text" onClick={() => void forgetIndex()}>{t("indexForget")}</Button>
              </div>
            </>
          )}
          {((!link.url && !indexMode) || pairing) && (
            <div className="anim-fade-in flex flex-col gap-4">
              <TextField
                id="pair-url"
                label={t("deviceUrl")}
                type="url"
                autoComplete="off"
                spellCheck={false}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="https://…/device/…"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void pair(input)}>{t("pair")}</Button>
                <IconButton icon="qr" label={t("scanQr")} tonal onClick={() => setScanning(true)} />
                {(link.url || indexMode) && (
                  <Button
                    variant="text"
                    onClick={() => {
                      setPairing(false);
                      setInput("");
                    }}
                  >
                    {t("cancel")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </Card>

        {/* In a room of a saved index: the other rooms open in a sheet, so the main page stays as it was. */}
        {indexPairing && link.url && browsing && (
          <NativeDialog open label={t("indexSwitchRoom")} onDismiss={() => setBrowsing(false)}>
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <h2 className="min-w-0 flex-1 text-2xl font-extrabold">{t("indexSwitchRoom")}</h2>
                <IconButton icon="close" label={t("close")} onClick={() => setBrowsing(false)} />
              </div>
              <IndexBrowser index={indexPairing} onJoin={joinRoom} canJoin={canJoinRoom} ownRooms={ownIndexRooms}
                onCreated={keepOwnRoom} onOwnRoomGone={forgetOwnRoom} embedded />
            </div>
          </NativeDialog>
        )}

        {battery.show && <BatteryCard onAllow={battery.allow} onDismiss={battery.dismiss} />}
        {alertPrompt.show && <AlertsCard onAllow={alertPrompt.allow} onDismiss={alertPrompt.dismiss} />}

        {hub.profileRequired && <ProfileCard hub={hub} collapsible />}
        {group && hub.hubName && <HubNameRow name={hub.hubName} description={hub.hubDescription} />}

        {hub.punishing !== null && <PunishmentBanner until={hub.punishing} />}

        {hub.bridgeId && <TaskList hub={hub} />}

        {hub.bridgeId && hub.lock.lock && <LockCard lock={hub.lock} onPhotograph={() => setLockCamera(true)} />}

        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 flex-1 text-xl font-extrabold">{t("toys")}</h2>
          {hub.bridgeId && hub.lock.supported && !hub.lock.lock && (
            <Button variant="tonal" onClick={hub.lock.add}>
              <Icon name="lock" className="size-5" /> {t("addLock")}
            </Button>
          )}
          <Button variant="tonal" onClick={() => void bridge.stop().catch((e) => toast(bridgeErrorText(e)))} disabled={!bridge.toys.length || hub.punishing !== null}>
            {t("stopAll")}
          </Button>
        </div>

        {!bridge.toys.length && <EmptyState icon="bluetooth" label={t("noToys")} />}

        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start">
        {bridge.toys.map((toy, toyIndex) => {
          const tone = candyTone(toyIndex);
          return (
            <Card key={toy.id} className={cx("flex flex-col gap-4 p-5 shadow-elevation-1", hub.punishing !== null && "anim-pulse")}>
              <div className="flex items-center gap-3">
                <Shape kind="cookie" className="size-12 bg-primary-container text-on-primary-container text-xl font-extrabold">
                  <span aria-hidden="true">{Array.from(toy.name.trim())[0]?.toLocaleUpperCase() || "?"}</span>
                </Shape>
                <h3 className="min-w-0 flex-1 truncate text-lg font-extrabold">{toy.name}</h3>
                {toy.battery !== undefined && (
                  <Chip tone="sky" title={t("battery")}>
                    <Icon name="battery" className="size-4" />
                    {toy.battery}%
                  </Chip>
                )}
              </div>
              {toy.features.flatMap((feature) =>
                Object.entries(feature.output ?? {}).map(([name, spec]) => {
                  const index = feature.index;
                  const value = toy.levels[`${index}:${name}`] ?? 0;
                  const max = Math.max(Math.abs(spec.value[0] ?? 0), Math.abs(spec.value[1] ?? 1));
                  const level = Math.min(Math.abs(value), max || 1);
                  return (
                    <div key={`${index}:${name}`} className="flex flex-col gap-2 rounded-shape-2xl bg-surface-container-lowest p-4">
                      <div className="flex items-center justify-between gap-2 text-sm font-bold">
                        <span>{feature.description || outputLabel(name)}</span>
                        <span className="rounded-full bg-surface-container-highest px-2.5 py-0.5 font-extrabold tabular-nums">
                          {value} / {max}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`${toy.name} ${feature.description || outputLabel(name)}`}
                        aria-valuemin={0}
                        aria-valuemax={max || 1}
                        aria-valuenow={level}
                        className="h-4 w-full overflow-hidden rounded-full bg-surface-container-highest"
                      >
                        <div
                          className="h-full rounded-full transition-[width] duration-(--duration-default) ease-spring motion-reduce:transition-none"
                          style={{ width: `${(level / (max || 1)) * 100}%`, backgroundColor: candyColor(tone) }}
                        />
                      </div>
                    </div>
                  );
                }),
              )}
              <div className="flex justify-end">
                <Button variant="tonal" disabled={hub.punishing !== null} onClick={() => void bridge.stop(toy.id).catch((e) => toast(bridgeErrorText(e)))}>
                  {t("stop")}
                </Button>
              </div>
            </Card>
          );
        })}
        </div>
      </main>

      {scanning && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim/55 p-5" role="dialog" aria-modal="true" aria-label={t("scanQr")}>
          <div className="w-full max-w-md rounded-shape-4xl bg-surface-container-high p-5 shadow-elevation-3">
            <div className="flex items-center justify-between pb-3 pl-2">
              <h2 className="text-lg font-extrabold">{t("scanQr")}</h2>
              <IconButton icon="close" label={t("close")} onClick={() => setScanning(false)} />
            </div>
            <div className="h-72 overflow-hidden rounded-shape-3xl bg-surface-container-highest">
              <QrScanner
                onResult={(value) => void pair(value)}
                onError={(e) => {
                  setScanning(false);
                  toast(e.message);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {hub.request && <PhotoRequestSheet hub={hub} request={hub.request} />}

      {lockCamera && hub.bridgeId && <LockCameraSheet lock={hub.lock} onClose={() => setLockCamera(false)} />}

      <PairControllerDialog link={controllerLink} onDismiss={() => setControllerLink(null)} />

      {isNative && <DevicePicker />}

      <Fab icon="add" label={t("addToy")} extended pulse={bridge.scanRequested} onClick={() => void bridge.scan().catch((e) => toast(bridgeErrorText(e)))} />
    </>
  );
};
