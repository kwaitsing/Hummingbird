import { useRef } from "react";
import { useNavigate, useParams } from "react-router";
import {
  Button,
  CANDY_SWATCH,
  candyTone,
  Card,
  Chip,
  cx,
  Icon,
  SegmentedButtons,
  Switch,
  TextField,
  useDialogs,
  useToast,
} from "@hummingbird/ui";
import { isPattern, patterns as store, savePattern, usePatterns, type Pattern } from "../lib/patterns";
import { PatternPreview, SpeedStepper } from "./PatternControls";
import { useT } from "../i18n";

const exportPattern = async (pattern: Pattern) => {
  const file = new File([JSON.stringify(pattern, null, 2)], `${pattern.name}.json`, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: pattern.name });
    return;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const PatternsPage = () => {
  const list = usePatterns();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const t = useT();

  const onFile = async (file: File | undefined) => {
    try {
      if (!file) return;
      const parsed: unknown = JSON.parse(await file.text());
      if (!isPattern(parsed)) throw new Error("Invalid pattern");
      const saved = await savePattern({
        name: parsed.name,
        duration: parsed.duration,
        points: parsed.points,
        loop: parsed.loop,
        interpolation: parsed.interpolation,
        speedDefault: parsed.speedDefault,
      });
      navigate(`/patterns/${saved.id}`);
    } catch {
      toast(t("patterns.invalid"));
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 pb-24 lg:max-w-6xl">
      <div className="flex flex-wrap gap-3">
        <Button variant="tonal" onClick={() => input.current?.click()}>
          <Icon name="upload" className="size-5" />
          {t("patterns.import")}
        </Button>
        <Button variant="tonal" onClick={() => navigate("/record")}>
          <Icon name="record" className="size-5" />
          {t("common.record")}
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => void onFile(event.target.files?.[0])}
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list?.map((pattern, index) => (
          <div
            key={pattern.id}
            className={cx("rounded-shape-3xl p-5 shadow-elevation-1", CANDY_SWATCH[candyTone(index)])}
          >
            <button
              type="button"
              className="flex w-full cursor-pointer flex-col gap-4 text-left"
              onClick={() => navigate(`/patterns/${pattern.id}`)}
            >
              <div className="flex items-center justify-between gap-3">
                <strong className="min-w-0 truncate text-lg font-extrabold">{pattern.name}</strong>
                {pattern.builtin && <Chip small tone="outline">{t("patterns.builtin")}</Chip>}
              </div>
              <PatternPreview pattern={pattern} tone={candyTone(index)} className="h-14 w-full" />
            </button>
          </div>
        ))}
      </div>
    </main>
  );
};

export const PatternEditor = () => {
  const { id } = useParams();
  const list = usePatterns();
  const pattern = list?.find((candidate) => candidate.id === id);
  const navigate = useNavigate();
  const dialogs = useDialogs();
  const toast = useToast();
  const t = useT();

  if (!pattern) {
    return <main className="p-5">{list ? t("patterns.notFound") : null}</main>;
  }

  const update = (changes: Partial<Pattern>) => {
    if (!pattern.builtin) void savePattern({ ...pattern, ...changes });
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5">
      <Card className="flex flex-col gap-4 p-6 shadow-elevation-1">
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 truncate text-2xl font-extrabold">{pattern.name}</h2>
          {pattern.builtin && <Chip small tone="secondary">{t("patterns.builtin")}</Chip>}
        </div>
        <PatternPreview pattern={pattern} tone="primary" className="h-24 w-full" />
      </Card>

      <Card className="flex flex-col gap-6 p-6">
        <TextField
          label={t("common.name")}
          aria-label={t("common.name")}
          disabled={pattern.builtin}
          value={pattern.name}
          onChange={(event) => update({ name: event.target.value })}
        />
        <div className="flex items-center justify-between gap-3">
          <span className="font-bold">{t("patterns.loop")}</span>
          <Switch label={t("patterns.loop")} disabled={pattern.builtin} checked={pattern.loop} onChange={(checked) => update({ loop: checked })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="font-bold">{t("patterns.speed")}</span>
          <SpeedStepper
            disabled={pattern.builtin}
            value={pattern.speedDefault ?? 1}
            onChange={(speedDefault) => update({ speedDefault })}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-bold">{t("patterns.interpolation")}</span>
          <SegmentedButtons
            label={t("patterns.interpolation")}
            disabled={pattern.builtin}
            value={pattern.interpolation}
            options={[
              { value: "linear", label: t("patterns.linear") },
              { value: "step", label: t("patterns.step") },
            ]}
            onChange={(interpolation) => update({ interpolation })}
          />
        </div>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button variant="tonal" onClick={() => void exportPattern(pattern).catch(() => toast(t("patterns.exportFailed")))}>
          <Icon name="download" className="size-5" />
          {t("patterns.export")}
        </Button>
        <Button
          variant="tonal"
          onClick={() =>
            void (async () => {
              const copy = await savePattern({ ...pattern, id: undefined, name: t("patterns.copyName", { name: pattern.name }) });
              navigate(`/patterns/${copy.id}`);
            })()
          }
        >
          <Icon name="copy" className="size-5" />
          {t("patterns.duplicate")}
        </Button>
        {!pattern.builtin && (
          <Button
            variant="errorTonal"
            onClick={() =>
              void (async () => {
                if (await dialogs.confirm(t("patterns.delete"), t("common.delete"), true)) {
                  await store.delete(pattern.id);
                  navigate("/patterns");
                }
              })()
            }
          >
            {t("common.delete")}
          </Button>
        )}
      </div>
    </main>
  );
};
