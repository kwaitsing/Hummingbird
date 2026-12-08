import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  Button,
  candyTone,
  Card,
  Chip,
  cx,
  EmptyState,
  Fab,
  Icon,
  Shape,
  Slider,
} from "@hummingbird/ui";
import { usePatterns, type Pattern } from "../lib/patterns";
import { useFullSession } from "../lib/session";
import { useHub, useNow } from "../lib/hub";
import { pendingFor } from "../lib/hub-state";
import { PatternSheet, SpeedStepper } from "./PatternControls";
import { BridgeCard, BridgeHeader, PhotoRequestSheet } from "./HubControls";
import { TaskList } from "./TaskControls";
import { HubHero } from "./HubHero";
import { PunishVoteButton } from "./PunishVoteControls";
import { outputLabel, useT } from "../i18n";

// The device name is "<bridge> · <device>" in hub mode; the bridge header already names the bridge.
const deviceLabel = (name: string, bridge: string | undefined): string =>
  bridge && name.startsWith(`${bridge} · `) ? name.slice(bridge.length + 3) : name;

export const SessionPage = () => {
  const session = useFullSession();
  const hub = useHub();
  const patterns = usePatterns();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [speeds, setSpeeds] = useState<Record<string, number>>({});
  const [picker, setPicker] = useState<string | null>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);

  const hubMode = hub?.mode === "hub";
  // A single channel is a hub limited to one slave: its page opens directly, without a gallery or group hero.
  const single = hub?.single ?? false;
  const hubActive =
    hubMode && hub !== null && (hub.bridges.some((bridge) => bridge.punishing !== null) || Object.values(hub.requests).some((request) => request.phase !== "verdict"));
  const now = useNow(hubActive);
  const t = useT();

  // Devices of slaves under punishment: the punishment drives them, so the masters' controls are off (the server
  // refuses their outputs too). Patterns playing on them end without sending anything.
  const punishedDevices = hubMode && hub
    ? hub.bridges.filter((bridge) => bridge.punishing !== null && bridge.punishing > now).flatMap((bridge) => bridge.devices.map((device) => device.index))
    : [];
  const punishedKey = punishedDevices.join(",");
  useEffect(() => {
    if (!session || !punishedKey) return;
    const indexes = new Set(punishedKey.split(",").map(Number));
    for (const target of session.details) if (indexes.has(target.deviceIndex)) session.cancelPattern(target.key);
  }, [session, punishedKey]);

  if (!session) return null;

  if (session.notFound || session.unavailable) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-5">
        <EmptyState icon="link" label={session.notFound ? t("session.notFound") : t("session.unavailable")} />
        <div className="flex justify-center">
          <Button variant="tonal" onClick={() => navigate("/")}>
            {t("common.back")}
          </Button>
        </div>
      </main>
    );
  }

  const deviceIndexes = [...new Set(session.details.map((target) => target.deviceIndex))];
  const bridges = hubMode && hub ? hub.bridges : [];
  const selectedBridge = single ? bridges[0] : bridges.find((bridge) => bridge.id === search.get("bridge"));
  const gallery = hubMode && !single && !selectedBridge;
  const bridgeOf = new Map<number, string>();
  for (const bridge of bridges) for (const device of bridge.devices) bridgeOf.set(device.index, bridge.id);
  const unassigned = deviceIndexes.filter((index) => !bridgeOf.has(index));
  const locked = new Set(punishedDevices);
  // The open slave is being punished: every control of hers is greyed out.
  const selectedPunished = selectedBridge !== undefined && selectedBridge.punishing !== null && selectedBridge.punishing > now;
  const vibrators = session.details.filter((target) => target.output === "vibrate" &&
    (!hubMode || bridgeOf.get(target.deviceIndex) === selectedBridge?.id));
  const activePattern = picker && picker !== "all" ? session.playing.get(picker)?.pattern.id : undefined;
  const photoBridge = bridges.find((bridge) => bridge.id === photoFor);

  const assign = (pattern: Pattern | null) => {
    const keys = picker === "all" ? vibrators.map((target) => target.key) : picker ? [picker] : [];
    for (const key of keys) {
      if (pattern) {
        const speed = pattern.speedDefault ?? 1;
        setSpeeds((old) => ({ ...old, [key]: speed }));
        session.play(key, pattern, speed);
      } else {
        session.stopPattern(key);
      }
    }
  };

  const connected = session.status === "connected";

  const allVibrators = vibrators.length > 0 && (
        <button
          type="button"
          disabled={selectedPunished}
          onClick={() => setPicker("all")}
          className="flex min-h-16 w-full cursor-pointer items-center gap-4 rounded-shape-3xl bg-secondary-container px-6 text-left font-extrabold text-on-secondary-container shadow-elevation-1 transition-shadow duration-(--duration-fast) ease-effects hover:shadow-elevation-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:grayscale"
        >
          <span className="grid size-11 place-items-center rounded-full bg-secondary text-on-secondary">
            <Icon name="layers" className="size-6" />
          </span>
          <span className="flex-1">{t("session.allVibrators")}</span>
          <Icon name="wave" className="size-6" />
        </button>
  );

  const renderDevice = (index: number, bridge: string | undefined) => {
    const targets = session.details.filter((target) => target.deviceIndex === index);
    const tone = candyTone(index);
    const isLocked = locked.has(index);
    const name = deviceLabel(targets[0]?.deviceName ?? "", bridge);
    return (
      <Card key={index} aria-disabled={isLocked || undefined}
        className={cx("flex flex-col gap-4 p-5 shadow-elevation-1 transition-[opacity,filter] duration-(--duration-default)", isLocked && "opacity-60 grayscale")}>
        <div className="flex items-center gap-3">
          <Shape kind="cookie" className="size-11 bg-primary-container text-on-primary-container text-xl font-extrabold">
            <span aria-hidden="true">{Array.from(name.trim())[0]?.toLocaleUpperCase() || "?"}</span>
          </Shape>
          <h2 className="min-w-0 flex-1 truncate text-lg font-extrabold">{name}</h2>
          {isLocked && (
            <Chip tone="error" small>
              <Icon name="lock" className="size-4" />
              {t("hub.punishing")}
            </Chip>
          )}
          {session.batteries[index] !== undefined && (
            <Chip tone="sky" title={t("session.battery", { percent: Math.round(session.batteries[index]!) })}>
              <Icon name="battery" className="size-4" />
              {Math.round(session.batteries[index]!)}%
            </Chip>
          )}
        </div>
        <div className="flex flex-col gap-3">
          {targets.map((target) => {
            const shortLabel = outputLabel(t, target.output, target.featureIndex);
            const playing = session.playing.get(target.key);
            return (
              <div key={target.key} className="flex flex-col gap-3 rounded-shape-2xl bg-surface-container-lowest p-4">
                <Slider
                  label={shortLabel}
                  tone={tone}
                  min={target.min}
                  max={target.max}
                  step={1}
                  disabled={isLocked}
                  value={Math.round(target.min + (session.levels[target.key] ?? 0) * (target.max - target.min))}
                  onChange={(value) => {
                    session.stopPattern(target.key);
                    session.setLevel(target.key, (value - target.min) / (target.max - target.min || 1));
                  }}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Chip tone={tone} title={t("session.patternFor", { label: shortLabel })} onClick={isLocked ? undefined : () => setPicker(target.key)}>
                    <Icon name="wave" className="size-4" />
                    {playing?.pattern.name ?? t("common.none")}
                  </Chip>
                  <SpeedStepper
                    label={t("session.speedFor", { label: shortLabel })}
                    value={speeds[target.key] ?? 1}
                    disabled={isLocked}
                    onChange={(speed) => {
                      setSpeeds((old) => ({ ...old, [target.key]: speed }));
                      if (playing) session.play(target.key, playing.pattern, speed);
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    );
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 pb-[calc(9rem+env(safe-area-inset-bottom))] lg:max-w-6xl">
      <div className="flex flex-wrap items-center gap-3">
        <Chip tone={connected ? "ok" : "outline"} small>
          <span className={cx("mr-1 size-2.5 rounded-full", connected ? "bg-on-tertiary-container" : "bg-outline")} />
          {t(`session.status.${session.status}`)}
        </Chip>
        {hubMode && !single && hub && (
          <Chip tone={hub.connected ? "ok" : "outline"} small>
            {hub.connected ? t("session.hubOnline") : t("session.hubOffline")}
          </Chip>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {!gallery && <Button variant="tonal" onClick={() => {
            session.setSelected(session.targets
              .filter(target => !selectedBridge || bridgeOf.get(target.deviceIndex) === selectedBridge.id)
              .map(target => target.key));
            navigate(`record${selectedBridge ? `?${new URLSearchParams({ bridge: selectedBridge.id })}` : ""}`);
          }}>
            <Icon name="record" className="size-5" />
            {t("common.record")}
          </Button>}
          <Button variant="tonal" onClick={() => navigate("/patterns", { viewTransition: true })}>
            <Icon name="wave" className="size-5" />
            {t("common.patterns")}
          </Button>
        </div>
      </div>

      {gallery && hub && (
        <HubHero name={hub.name} description={hub.description} bridges={bridges} now={now} imageUrl={hub.imageUrl}
          onOpen={(id) => {
            setPicker(null);
            setSearch({ bridge: id }, { viewTransition: true });
          }} />
      )}

      {gallery && !bridges.length && <EmptyState icon="link" label={t("session.noSlaves")} />}
      {!hubMode && !deviceIndexes.length && <EmptyState icon="bluetooth" label={t("session.noDevices")} />}
      {single && !selectedBridge && <EmptyState icon="link" label={t("session.waitingSlave")} />}

      {selectedBridge && !single && (
        <Button variant="tonal" className="self-start" onClick={() => setSearch({}, { viewTransition: true })}>
          <Icon name="back" className="size-5" /> {t("session.slaves")}
        </Button>
      )}

      {gallery && bridges.length > 0 && (
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold">{t("session.slaves")}</h2>
          <Chip small tone="neutral">{bridges.length}</Chip>
        </div>
      )}

      {gallery && (
        <div className="grid items-start gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {bridges.map((bridge) => (
            <BridgeCard key={bridge.id} bridge={bridge}
              src={bridge.cover && hub ? hub.imageUrl(bridge.cover) : null}
              onOpen={() => {
                setPicker(null);
                setSearch({ bridge: bridge.id }, { viewTransition: true });
              }} />
          ))}
        </div>
      )}

      {!hubMode && allVibrators}

      {(selectedBridge ? [selectedBridge] : []).map((bridge, position) => {
        const indexes = deviceIndexes.filter((index) => bridgeOf.get(index) === bridge.id);
        const pending = hub ? pendingFor(hub.requests, bridge.id) : undefined;
        return (
          // Desktop: cover column on the left stays vertically centred in the viewport while the controls scroll.
          <section key={bridge.id} aria-label={bridge.name}
            className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-6">
            {/* min-h, not a fixed height: a card taller than the column grows it instead of overflowing upwards over
                the status row. The cover's height budget leaves room for the header (and the single channel's vote). */}
            <div className="lg:sticky lg:top-16 lg:flex lg:min-h-[calc(100dvh-4rem)] lg:items-center">
            <Card className={cx("md-morph w-full p-5 shadow-elevation-1 lg:[&_img]:object-contain",
              single ? "lg:[&_img]:max-h-[calc(100dvh-20rem)]" : "lg:[&_img]:max-h-[calc(100dvh-16rem)]")}>
              <BridgeHeader
                bridge={bridge}
                src={bridge.cover && hub ? hub.imageUrl(bridge.cover) : null}
                tone={candyTone(position)}
                now={now}
                pending={pending}
                onPhoto={() => setPhotoFor(bridge.id)}
              />
              {/* A single channel has no group hero: its yes/no punishment vote starts here. */}
              {single && <div className="mt-4"><PunishVoteButton bridges={bridges} /></div>}
            </Card>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              {allVibrators}
              {indexes.map((index) => renderDevice(index, bridge.name))}
              <Card className="p-5 shadow-elevation-1">
                <TaskList bridge={bridge} />
              </Card>
            </div>
          </section>
        );
      })}

      {!hubMode && unassigned.length > 0 && (
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
          {unassigned.map((index) => renderDevice(index, undefined))}
        </div>
      )}


      <Fab
        icon="stop"
        label={selectedBridge ? t("session.stopSlave") : t("session.stopAll")}
        extended
        tone="error"
        disabled={selectedPunished}
        onClick={() => {
          if (selectedBridge) {
            for (const target of session.details) {
              if (bridgeOf.get(target.deviceIndex) !== selectedBridge.id) continue;
              session.stopPattern(target.key);
              session.setLevel(target.key, 0);
            }
          } else void session.stopAll();
        }}
      />

      {picker && (
        <PatternSheet
          title={picker === "all" ? t("session.allVibrators") : t("session.pattern")}
          patterns={patterns ?? []}
          selected={activePattern}
          onSelect={assign}
          onClose={() => setPicker(null)}
        />
      )}

      {photoBridge && <PhotoRequestSheet bridge={photoBridge} onClose={() => setPhotoFor(null)} />}
    </main>
  );
};
