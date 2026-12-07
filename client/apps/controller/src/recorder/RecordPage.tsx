import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Button, Chip, Fab, Icon, IconButton, Switch, useDialogs, useToast } from "@hummingbird/ui";
import { nextRecordingName, savePattern, sampleAt, type Pattern } from "../lib/patterns";
import { useFullSession } from "../lib/session";
import { useHub } from "../lib/hub";
import { parentOf } from "../lib/navigation";
import type { Point } from "./rdp";
import { finishTake, formatTimer, SAMPLE_INTERVAL_MS } from "./sampling";
import { LiveWaveform, StaticWaveform } from "./Waveform";
import { useTakeRecorder } from "./useTakeRecorder";
import { outputLabel, useT } from "../i18n";

type Mode = "idle" | "armed" | "review";
type View = Mode | "recording";

interface Take {
  name: string;
  points: Point[];
  durationMs: number;
}

interface PreviewRun {
  frame: number;
  startedAt: number;
}

// The record screen. Full-bleed touch pad, one take at a time, then a review with play, save and discard.
export const RecordPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useFullSession();
  const hub = useHub();
  const bridgeId = new URLSearchParams(location.search).get("bridge");
  const bridge = hub?.bridges.find(item => item.id === bridgeId);
  const targets = (session?.details ?? []).filter(target =>
    !bridgeId || bridge?.devices.some(device => device.index === target.deviceIndex));
  const selectedKeys = (session?.selected ?? []).filter(key => targets.some(target => target.key === key));
  const dialogs = useDialogs();
  const toast = useToast();
  const t = useT();

  const [mode, setMode] = useState<Mode>("idle");
  const [take, setTake] = useState<Take | null>(null);
  const [liveOn, setLiveOn] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [saving, setSaving] = useState(false);

  // Refs let the long-lived recorder and preview loops read the latest values without being rebuilt.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const liveRef = useRef(liveOn);
  liveRef.current = liveOn;
  const selectedRef = useRef(selectedKeys);
  selectedRef.current = selectedKeys;
  const drivenRef = useRef(new Set<string>());
  const fillRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<PreviewRun | null>(null);
  const previewLastSendRef = useRef(0);

  // Sends a level to every selected target, when live output is on.
  const outputLevel = (level: number): void => {
    const current = sessionRef.current;
    if (!current || current.status !== "connected" || !liveRef.current) return;
    for (const key of selectedRef.current) {
      if (!drivenRef.current.has(key)) {
        current.stopPattern(key);
        drivenRef.current.add(key);
      }
      current.setLevel(key, level);
    }
  };

  const stopDevices = (): void => {
    const current = sessionRef.current;
    if (!current) return;
    for (const key of drivenRef.current) current.setLevel(key, 0);
    drivenRef.current.clear();
  };

  const recorder = useTakeRecorder({
    onLevel: (level) => {
      if (fillRef.current) fillRef.current.style.height = `${level * 100}%`;
      outputLevel(level);
    },
    onFinish: (raw) => {
      stopDevices();
      const points = finishTake(raw);
      if (points.length === 0) {
        toast(t("record.nothing"));
        setMode("idle");
        return;
      }
      setTake({ name: "", points, durationMs: points[points.length - 1]!.t });
      setMode("review");
      void nextRecordingName().then((name) => setTake((current) => (current ? { ...current, name } : current)));
    },
  });

  // Stops playback without touching state, so it is safe to call from unmount.
  const cancelPreview = (): void => {
    const run = previewRef.current;
    if (!run) return;
    cancelAnimationFrame(run.frame);
    previewRef.current = null;
    stopDevices();
  };

  const stopPreview = (): void => {
    cancelPreview();
    setPreviewing(false);
    setPlayheadMs(0);
  };

  const startPreview = (pattern: Pattern): void => {
    cancelPreview();
    const run: PreviewRun = { frame: 0, startedAt: performance.now() };
    previewRef.current = run;
    previewLastSendRef.current = 0;
    setPreviewing(true);

    const tick = (): void => {
      if (previewRef.current !== run) return;
      const elapsed = performance.now() - run.startedAt;
      if (elapsed >= pattern.duration) {
        stopPreview();
        return;
      }
      // Throttle the output to the sample rate. The waveform playhead still moves every frame.
      if (elapsed - previewLastSendRef.current >= SAMPLE_INTERVAL_MS) {
        previewLastSendRef.current = elapsed;
        outputLevel(sampleAt(pattern, elapsed));
      }
      setPlayheadMs(elapsed);
      run.frame = requestAnimationFrame(tick);
    };
    run.frame = requestAnimationFrame(tick);
  };

  useEffect(() => () => { cancelPreview(); stopDevices(); }, []);

  const buildPreviewPattern = (current: Take): Pattern => ({
    id: "preview",
    name: current.name,
    builtin: false,
    duration: current.durationMs,
    points: current.points,
    loop: false,
    interpolation: "linear",
    createdAt: 0,
  });

  const togglePreview = (): void => {
    if (previewing) {
      stopPreview();
      return;
    }
    if (take) startPreview(buildPreviewPattern(take));
  };

  const rerecord = (): void => {
    stopPreview();
    setTake(null);
    setMode("armed");
  };

  const discard = async (): Promise<void> => {
    if (!(await dialogs.confirm(t("record.discardConfirm"), t("record.discard"), true))) return;
    stopPreview();
    setTake(null);
    setMode("idle");
  };

  const rename = async (): Promise<void> => {
    if (!take) return;
    const next = await dialogs.prompt(t("common.name"), take.name, t("common.rename"));
    if (next) setTake((current) => (current ? { ...current, name: next } : current));
  };

  const save = async (): Promise<void> => {
    if (!take || saving) return;
    setSaving(true);
    stopPreview();
    try {
      const name = take.name || (await nextRecordingName());
      const saved = await savePattern({
        name,
        duration: take.durationMs,
        points: take.points,
        loop: true,
        interpolation: "linear",
      });
      navigate(`/patterns/${saved.id}`);
    } catch {
      toast(t("record.saveFailed"));
      setSaving(false);
    }
  };

  const leave = (): void => {
    if (recorder.recording) recorder.stop();
    stopPreview();
    navigate(parentOf(location.pathname, location.search), { replace: true });
  };

  const view: View = mode === "review" ? "review" : recorder.recording ? "recording" : mode;
  const showPad = view === "armed" || view === "recording";

  const toggleTarget = (key: string): void => {
    if (!session) return;
    if (selectedKeys.includes(key) && drivenRef.current.delete(key)) session.setLevel(key, 0);
    const next = selectedKeys.includes(key) ? selectedKeys.filter((selected) => selected !== key) : [...selectedKeys, key];
    session.setSelected(next);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface text-on-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {showPad && (
        <div
          className="absolute inset-0 touch-none select-none"
          onPointerDown={recorder.pad.onPointerDown}
          onPointerMove={recorder.pad.onPointerMove}
          onPointerUp={recorder.pad.onPointerUp}
          onPointerCancel={recorder.pad.onPointerCancel}
        >
          <div ref={fillRef} className="absolute inset-x-0 bottom-0 h-0 bg-primary/25" />
          {view === "armed" && (
            <div className="grid h-full place-items-center">
              <div className="anim-pulse grid size-32 place-items-center rounded-full bg-error-container text-on-error-container shadow-elevation-2">
                <Icon name="record" className="size-12" />
              </div>
            </div>
          )}
          {view === "recording" && (
            <div className="pointer-events-none absolute inset-x-0 bottom-28 h-[28dvh] px-3">
              <LiveWaveform read={recorder.readWaveform} />
            </div>
          )}
        </div>
      )}

      <header className="pointer-events-none relative z-10 flex flex-wrap items-center gap-2 px-3 pt-3">
        <div className="pointer-events-auto">
          <IconButton icon="back" label={t("common.back")} onClick={leave} />
        </div>
        {view === "recording" && (
          <div className="pointer-events-none mx-auto rounded-full bg-surface-container-high px-5 py-2 font-mono text-xl font-extrabold tabular-nums shadow-elevation-1">{formatTimer(recorder.elapsedMs)}</div>
        )}
        <span className="ml-auto text-sm font-semibold">{t("record.title")}</span>
      </header>

      <section aria-label={t("record.liveOutput")} className="pointer-events-auto relative z-10 mx-3 mt-3 flex max-h-[35%] shrink-0 flex-col gap-3 overflow-y-auto rounded-shape-xl bg-surface-container p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">{t("record.liveOutput")}</h2>
          <Switch label={t("record.liveOutput")} checked={liveOn && !!session} disabled={!session}
            onChange={(enabled) => {
              if (!enabled) stopDevices();
              liveRef.current = enabled;
              setLiveOn(enabled);
            }} />
        </div>
        <p className="text-sm text-on-surface-variant">
          {!session ? t("record.hintNoSession")
            : session.status !== "connected" ? t("record.hintDisconnected")
            : !liveOn ? t("record.hintLiveOff")
            : !selectedKeys.length ? t("record.hintChoose")
            : t("record.hintReady")}
        </p>
        {targets.map(target => {
          const label = `${target.deviceName} · ${outputLabel(t, target.output, target.featureIndex)}`;
          return (
          <div key={target.key} className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-sm">{label}</span>
            <Switch label={t("record.liveOutputFor", { label })} checked={selectedKeys.includes(target.key)}
              disabled={!liveOn} onChange={() => toggleTarget(target.key)} />
          </div>
          );
        })}
      </section>

      {view === "idle" && (
        <main className="relative z-10 grid flex-1 place-items-center">
          <button
            type="button"
            aria-label={t("common.record")}
            title={t("common.record")}
            onClick={() => setMode("armed")}
            className="grid size-36 cursor-pointer place-items-center rounded-[44px] bg-error text-on-error shadow-elevation-3 transition-shadow duration-(--duration-fast) ease-effects hover:shadow-elevation-2"
          >
            <Icon name="record" className="size-12" />
          </button>
        </main>
      )}

      {view === "armed" && (
        <footer className="pointer-events-none relative z-10 mt-auto flex items-center justify-between px-3 pb-6">
          <div className="pointer-events-auto">
            <IconButton icon="close" label={t("common.cancel")} tonal onClick={() => setMode("idle")} />
          </div>
          <p className="rounded-full bg-surface-container-high px-5 py-2 text-sm font-bold text-on-surface">{t("record.touchToStart")}</p>
          <span className="size-11" aria-hidden="true" />
        </footer>
      )}

      {view === "recording" && (
        <footer className="pointer-events-none relative z-10 mt-auto flex justify-center pb-6">
          <div className="pointer-events-auto">
            <Fab icon="stop" label={t("common.stop")} onClick={() => recorder.stop()} extended placement="static" tone="error" />
          </div>
        </footer>
      )}

      {view === "review" && take && (
        <main className="relative z-10 flex min-h-0 flex-1 flex-col gap-5 px-4 pt-2 pb-5">
          <div className="flex items-center gap-2">
            <Chip tone="ok">{take.name || "…"}</Chip>
            <IconButton icon="edit" label={t("common.rename")} onClick={rename} />
            <span className="ml-auto font-mono text-sm font-bold tabular-nums text-on-surface-variant">{formatTimer(take.durationMs)}</span>
          </div>
          <div className="min-h-0 flex-1 rounded-shape-4xl bg-surface-container-high p-5 text-on-primary-container shadow-elevation-1">
            <StaticWaveform points={take.points} durationMs={take.durationMs} playheadMs={playheadMs} />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <IconButton
              icon={previewing ? "stop" : "play"}
              label={previewing ? t("record.stopPreview") : t("record.playPreview")}
              tonal
              onClick={togglePreview}
            />
            <IconButton icon="refresh" label={t("record.rerecord")} tonal onClick={rerecord} />
            <IconButton icon="delete" label={t("record.discard")} tonal onClick={() => void discard()} />
            <Button onClick={() => void save()} disabled={saving}>
              <Icon name="check" className="size-5" />
              {t("common.save")}
            </Button>
          </div>
        </main>
      )}
    </div>
  );
};
