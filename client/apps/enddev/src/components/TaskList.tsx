import { useEffect, useState } from "react";
import { Button, Card, Chip, cx, Icon, NativeDialog, type ChipTone } from "@hummingbird/ui";
import type { Hub, SlaveTask } from "../lib/hub";
import type { TaskStatus } from "../lib/protocol";
import { useNow, useObjectUrl } from "../lib/hooks";
import { useT } from "../i18n";
import { TaskProofSheet } from "./TaskProofSheet";

// Tasks the masters voted to give this slave. Open tasks first, then done ones. Hidden while there are none.
// Done needs a proof photo: the Done button opens the camera, the masters review the photo (one reject fails the task
// and punishes), and the task then shows the photo that was sent.

const STATUS_TONE: Record<TaskStatus, ChipTone> = { assigned: "secondary", acknowledged: "tertiary", review: "sky", done: "ok", failed: "error" };
const STATUS_KEY = { assigned: "taskNew", acknowledged: "taskAcknowledged", review: "taskReview", done: "taskDone", failed: "taskFailed" } as const;
const isOpen = (task: SlaveTask) => task.status === "assigned" || task.status === "acknowledged";

// Seconds as "1d 02:03:04", "02:03:04" or "03:04".
const formatClock = (totalSeconds: number): string => {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = hours > 0 || days > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds % 60)}` : `${pad(minutes)}:${pad(seconds % 60)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
};

// Thumbnail of the proof photo this slave sent; tap to view it full size.
const ProofThumbnail = ({ hub, task }: { hub: Hub; task: SlaveTask }) => {
  const t = useT();
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [open, setOpen] = useState(false);
  const url = useObjectUrl(photo);
  useEffect(() => {
    let active = true;
    void hub.fetchTaskPhoto(task.id).then((blob) => { if (active) setPhoto(blob); }).catch(() => {});
    return () => { active = false; };
  }, [hub, task.id]);
  if (!url) return null;
  return (
    <>
      <button type="button" aria-label={t("taskProofTitle")} onClick={() => setOpen(true)} className="size-20 cursor-pointer overflow-hidden rounded-shape-lg bg-surface-container-highest">
        <img src={url} alt="" className="size-full object-cover" />
      </button>
      <NativeDialog open={open} onDismiss={() => setOpen(false)} label={t("taskProofTitle")}>
        <div className="flex flex-col gap-4">
          <img src={url} alt={t("taskProofTitle")} className="max-h-[70dvh] w-full rounded-shape-2xl bg-surface-container-highest object-contain" />
          <Button variant="text" block onClick={() => setOpen(false)}>{t("close")}</Button>
        </div>
      </NativeDialog>
    </>
  );
};

const TaskRow = ({ hub, task, now }: { hub: Hub; task: SlaveTask; now: number }) => {
  const t = useT();
  const [proving, setProving] = useState(false);
  const open = isOpen(task);
  const left = task.due === null ? null : (task.due - now) / 1000;
  const reviewLeft = task.status === "review" && task.reviewDeadline ? (task.reviewDeadline - now) / 1000 : null;
  return (
    <li className={cx("flex flex-col gap-3 rounded-shape-xl bg-surface-container-high p-4", task.status === "done" && "opacity-70")}>
      <p className="whitespace-pre-wrap break-words text-base font-semibold">{task.text}</p>
      {!open && task.photo && <ProofThumbnail hub={hub} task={task} />}
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={STATUS_TONE[task.status]} small>{t(STATUS_KEY[task.status])}</Chip>
        {open && left !== null && (
          <Chip tone={left > 0 ? "outline" : "error"} small>
            {left > 0 ? t("taskDueIn", { time: formatClock(left) }) : t("taskOverdue")}
          </Chip>
        )}
        {reviewLeft !== null && reviewLeft > 0 && (
          <span className="text-sm tabular-nums text-on-surface-variant">{formatClock(reviewLeft)}</span>
        )}
      </div>
      {open && (
        <div className="flex flex-wrap justify-end gap-2">
          {task.status === "assigned" && (
            <Button variant="tonal" onClick={() => hub.acknowledgeTask(task.id)}>
              <Icon name="eye" className="size-5" />
              {t("taskAcknowledge")}
            </Button>
          )}
          <Button disabled={hub.finishing !== null} onClick={() => setProving(true)}>
            <Icon name="camera" className="size-5" />
            {t("taskMarkDone")}
          </Button>
        </div>
      )}
      {proving && open && <TaskProofSheet hub={hub} task={task} onClose={() => setProving(false)} />}
    </li>
  );
};

export const TaskList = ({ hub }: { hub: Hub }) => {
  const t = useT();
  const now = useNow(1000);
  if (hub.tasks.length === 0) return null;
  // Open tasks first, then those under review, then finished ones.
  const order = (task: SlaveTask) => (isOpen(task) ? 0 : task.status === "review" ? 1 : 2);
  const tasks = [...hub.tasks].sort((a, b) => order(a) - order(b));
  const open = tasks.filter(isOpen).length;
  return (
    <Card className="flex flex-col gap-4 p-5 shadow-elevation-1">
      <section aria-label={t("tasks")} className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <h2 className="flex-1 text-xl font-extrabold">{t("tasks")}</h2>
          {open > 0 && <Chip tone="secondary" small>{open}</Chip>}
        </div>
        <ul className="flex flex-col gap-2">
          {tasks.map((task) => <TaskRow key={task.id} hub={hub} task={task} now={now} />)}
        </ul>
      </section>
    </Card>
  );
};
