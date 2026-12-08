import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "./Button";
import { cx } from "../lib/cx";
import type { ChannelKind } from "../lib/types";
import { useT, type MessageKey } from "../i18n";

export interface NewChannel {
  name: string;
  kind: ChannelKind;
}

type DialogRequest =
  | { id: number; kind: "name"; title: string; initial: string; ok: string }
  | { id: number; kind: "text"; title: string; initial: string; ok: string }
  | { id: number; kind: "channel"; title: string; ok: string }
  | { id: number; kind: "confirm"; title: string; ok: string; danger: boolean };

interface Pending {
  request: DialogRequest;
  resolve: (value: unknown) => void;
}

interface DialogApi {
  askName: (title: string, initial: string, ok: string) => Promise<string | null>;
  // Multi-line, optional text (a hub description). Resolves to the trimmed text ("" clears), or null when dismissed.
  askText: (title: string, initial: string, ok: string) => Promise<string | null>;
  askChannel: (title: string, ok: string) => Promise<NewChannel | null>;
  confirm: (title: string, ok: string, danger?: boolean) => Promise<boolean>;
}

const DialogContext = createContext<DialogApi | null>(null);

// Value returned when the dialog is dismissed without an explicit choice.
const fallbackOf = (req: DialogRequest): unknown => (req.kind === "confirm" ? false : null);

export const INPUT =
  "block h-14 w-full min-w-0 appearance-none rounded-shape-xl border-2 border-outline-variant bg-surface-container-highest px-5 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)]";

// INPUT without the fixed height, for multi-line text.
const TEXTAREA =
  "block max-h-[50dvh] min-h-32 w-full resize-none appearance-none rounded-shape-xl border-2 [field-sizing:content] border-outline-variant bg-surface-container-highest px-5 py-4 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)]";

// Centered card at ≥600px; full-width sheet below that (MD3 compact window). Corners stay round.
// `fixed inset-0 m-auto` centers the dialog despite preflight's margin reset.
export const DIALOG =
  "anim-dialog fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-3rem))] min-w-[280px] overflow-y-auto rounded-shape-4xl bg-surface-container-high p-7 text-on-surface shadow-elevation-3 backdrop:bg-scrim/55 max-[599px]:mt-auto max-[599px]:mb-0 max-[599px]:max-h-none max-[599px]:w-screen max-[599px]:min-w-0 max-[599px]:max-w-none max-[599px]:rounded-b-none max-[599px]:pb-[max(1.5rem,env(safe-area-inset-bottom))]";

// Action row: right-aligned on wide, stacked full-width with the primary action on top on narrow.
export const ACTIONS = "flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end";
// 56px touch target on narrow screens.
export const ACTION_BUTTON = "max-[599px]:h-14 max-[599px]:w-full";

export const DialogProvider = ({ children }: { children: ReactNode }) => {
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const nextId = useRef(0);

  const settle = useCallback((value: unknown) => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    setRequest(null);
    pending.resolve(value);
  }, []);

  const dismiss = useCallback(() => {
    const pending = pendingRef.current;
    if (pending) settle(fallbackOf(pending.request));
  }, [settle]);

  const ask = useCallback(
    (build: (id: number) => DialogRequest) =>
      new Promise<unknown>((resolve) => {
        const previous = pendingRef.current;
        if (previous) previous.resolve(fallbackOf(previous.request));
        const req = build(++nextId.current);
        pendingRef.current = { request: req, resolve };
        setRequest(req);
      }),
    [],
  );

  const api = useMemo<DialogApi>(
    () => ({
      askName: (title, initial, ok) =>
        ask((id) => ({ id, kind: "name", title, initial, ok })) as Promise<string | null>,
      askText: (title, initial, ok) =>
        ask((id) => ({ id, kind: "text", title, initial, ok })) as Promise<string | null>,
      askChannel: (title, ok) => ask((id) => ({ id, kind: "channel", title, ok })) as Promise<NewChannel | null>,
      confirm: (title, ok, danger = false) =>
        ask((id) => ({ id, kind: "confirm", title, ok, danger })) as Promise<boolean>,
    }),
    [ask],
  );

  return (
    <DialogContext.Provider value={api}>
      {children}
      <NativeDialog open={request !== null} onDismiss={dismiss}>
        {request?.kind === "name" && (
          <NameForm key={request.id} request={request} onSubmit={settle} onCancel={dismiss} />
        )}
        {request?.kind === "text" && (
          <TextForm key={request.id} request={request} onSubmit={settle} onCancel={dismiss} />
        )}
        {request?.kind === "channel" && (
          <ChannelForm key={request.id} request={request} onSubmit={settle} onCancel={dismiss} />
        )}
        {request?.kind === "confirm" && (
          <ConfirmBody key={request.id} request={request} onConfirm={() => settle(true)} onCancel={dismiss} />
        )}
      </NativeDialog>
    </DialogContext.Provider>
  );
};

// Thin wrapper over <dialog> so Escape and backdrop clicks report back as dismissals.
export const NativeDialog = ({
  open,
  onDismiss,
  children,
}: {
  open: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // `close` is dispatched asynchronously. If the dialog was reopened in the meantime, it is not a dismissal.
    const onClose = () => {
      if (!dialog.open) onDismiss();
    };
    dialog.addEventListener("close", onClose);
    return () => dialog.removeEventListener("close", onClose);
  }, [onDismiss]);

  return (
    <dialog ref={ref} className={DIALOG}>
      {children}
    </dialog>
  );
};

const NameForm = ({
  request,
  onSubmit,
  onCancel,
}: {
  request: Extract<DialogRequest, { kind: "name" }>;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) => {
  const t = useT();
  const [value, setValue] = useState(request.initial);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = value.trim();
    if (name) onSubmit(name);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <h2 className="text-2xl font-extrabold break-words">{request.title}</h2>
      <input
        autoFocus
        required
        maxLength={64}
        aria-label={t("dialog.name")}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        className={INPUT}
      />
      <div className={ACTIONS}>
        <Button variant="text" onClick={onCancel} className={ACTION_BUTTON}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" className={ACTION_BUTTON}>
          {request.ok}
        </Button>
      </div>
    </form>
  );
};

// Same limit as the server (counted by code point).
const MAX_DESCRIPTION_LENGTH = 500;

const TextForm = ({
  request,
  onSubmit,
  onCancel,
}: {
  request: Extract<DialogRequest, { kind: "text" }>;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) => {
  const t = useT();
  const [value, setValue] = useState(request.initial);
  const length = Array.from(value.trim()).length;
  const tooLong = length > MAX_DESCRIPTION_LENGTH;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tooLong) onSubmit(value.trim());
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <h2 className="text-2xl font-extrabold break-words">{request.title}</h2>
      <label className="block">
        <textarea
          autoFocus
          rows={5}
          maxLength={MAX_DESCRIPTION_LENGTH * 2}
          aria-label={t("dialog.description")}
          aria-invalid={tooLong}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={TEXTAREA}
        />
        <span className={cx("mt-1 block pr-2 text-right text-sm font-semibold tabular-nums text-on-surface-variant", tooLong && "text-error")}>
          {`${length}/${MAX_DESCRIPTION_LENGTH}`}
        </span>
      </label>
      <div className={ACTIONS}>
        <Button variant="text" onClick={onCancel} className={ACTION_BUTTON}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={tooLong} className={ACTION_BUTTON}>
          {request.ok}
        </Button>
      </div>
    </form>
  );
};

const KIND_OPTIONS: { kind: ChannelKind; label: MessageKey }[] = [
  { kind: "direct", label: "channel.kindDirect" },
  { kind: "hub", label: "channel.kindHub" },
  { kind: "index", label: "channel.kindIndex" },
];

// Name field with the channel kind toggle beside it. Resolves to { name, kind }.
const ChannelForm = ({
  request,
  onSubmit,
  onCancel,
}: {
  request: Extract<DialogRequest, { kind: "channel" }>;
  onSubmit: (value: NewChannel) => void;
  onCancel: () => void;
}) => {
  const t = useT();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ChannelKind>("direct");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed) onSubmit({ name: trimmed, kind });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <h2 className="text-2xl font-extrabold break-words">{request.title}</h2>
      <div className="flex flex-col gap-3 min-[600px]:flex-row min-[600px]:items-center">
        <input
          autoFocus
          required
          maxLength={64}
          aria-label={t("dialog.name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={cx(INPUT, "min-[600px]:flex-1")}
        />
        <div role="group" aria-label={t("channel.kind")} className="flex h-14 shrink-0 gap-1 rounded-full bg-surface-container-highest p-1">
          {KIND_OPTIONS.map((option) => {
            const selected = option.kind === kind;
            return (
              <button
                key={option.kind}
                type="button"
                aria-pressed={selected}
                onClick={() => setKind(option.kind)}
                className={cx(
                  "h-full cursor-pointer rounded-full px-5 text-[15px] font-bold",
                  "transition-colors duration-(--duration-fast) ease-effects",
                  selected ? "bg-secondary-container text-on-secondary-container" : "text-on-surface-variant hover:bg-on-surface/8",
                )}
              >
                {t(option.label)}
              </button>
            );
          })}
        </div>
      </div>
      <div className={ACTIONS}>
        <Button variant="text" onClick={onCancel} className={ACTION_BUTTON}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" className={ACTION_BUTTON}>
          {request.ok}
        </Button>
      </div>
    </form>
  );
};

const ConfirmBody = ({
  request,
  onConfirm,
  onCancel,
}: {
  request: Extract<DialogRequest, { kind: "confirm" }>;
  onConfirm: () => void;
  onCancel: () => void;
}) => {
  const t = useT();
  return (
  <div className="flex flex-col gap-6">
    <h2 className="text-2xl font-extrabold break-words">{request.title}</h2>
    <div className={ACTIONS}>
      <Button variant="text" onClick={onCancel} className={ACTION_BUTTON}>
        {t("common.cancel")}
      </Button>
      <Button variant={request.danger ? "error" : "filled"} onClick={onConfirm} className={ACTION_BUTTON}>
        {request.ok}
      </Button>
    </div>
  </div>
  );
};

export const useDialogs = (): DialogApi => {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used inside DialogProvider");
  return ctx;
};
