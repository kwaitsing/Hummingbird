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
import { cx } from "../cx";
import { Button } from "./Button";
import { useT } from "../messages";

type DialogRequest =
  | { id: number; kind: "prompt"; title: string; initial: string; ok?: string }
  | { id: number; kind: "confirm"; title: string; ok?: string; danger: boolean };

interface Pending {
  request: DialogRequest;
  resolve: (value: unknown) => void;
}

export interface DialogApi {
  /** Resolves true on confirm, false on cancel or dismiss. `ok` defaults to the translated "OK". */
  confirm: (title: string, ok?: string, danger?: boolean) => Promise<boolean>;
  /** Resolves the trimmed text on submit, or null on cancel or dismiss. `ok` defaults to the translated "OK". */
  prompt: (title: string, initial: string, ok?: string) => Promise<string | null>;
}

const DialogContext = createContext<DialogApi | null>(null);

// Value returned when the dialog is dismissed without an explicit choice.
const fallbackOf = (request: DialogRequest): unknown => (request.kind === "prompt" ? null : false);

const INPUT =
  "block h-14 w-full min-w-0 appearance-none rounded-shape-xl border-2 border-outline-variant bg-surface-container-highest px-5 text-base font-semibold text-on-surface outline-none transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)]";

// Centered card at ≥600px; full-width sheet below that (MD3 compact window). Corners stay round.
// `fixed inset-0 m-auto` centers the dialog despite preflight's margin reset. The sheet keeps a height cap too, so tall
// content (and the on-screen keyboard) scrolls inside it instead of pushing its top above the viewport.
const DIALOG =
  "anim-dialog fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-3rem))] min-w-[280px] overflow-y-auto overscroll-contain rounded-shape-4xl bg-surface-container-high p-7 text-on-surface shadow-elevation-3 backdrop:bg-scrim/55 max-[599px]:mt-auto max-[599px]:mb-0 max-[599px]:max-h-[calc(100dvh-max(1rem,env(safe-area-inset-top)))] max-[599px]:w-screen max-[599px]:min-w-0 max-[599px]:max-w-none max-[599px]:rounded-b-none max-[599px]:pb-[max(1.5rem,env(safe-area-inset-bottom))]";

// Action row: right-aligned on wide, stacked full-width with the primary action on top on narrow.
const ACTIONS = "flex flex-col-reverse gap-3 min-[600px]:flex-row min-[600px]:justify-end";
// 56px touch target on narrow screens.
const ACTION_BUTTON = "max-[599px]:h-14 max-[599px]:w-full";

// Mounts the single app-wide dialog. Place it inside the router root so every route can call useDialogs().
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
        const next = build(++nextId.current);
        pendingRef.current = { request: next, resolve };
        setRequest(next);
      }),
    [],
  );

  const api = useMemo<DialogApi>(
    () => ({
      prompt: (title, initial, ok) =>
        ask((id) => ({ id, kind: "prompt", title, initial, ok })) as Promise<string | null>,
      confirm: (title, ok, danger = false) =>
        ask((id) => ({ id, kind: "confirm", title, ok, danger })) as Promise<boolean>,
    }),
    [ask],
  );

  return (
    <DialogContext.Provider value={api}>
      {children}
      <NativeDialog open={request !== null} onDismiss={dismiss}>
        {request?.kind === "prompt" && (
          <PromptForm key={request.id} request={request} onSubmit={settle} onCancel={dismiss} />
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
  label,
}: {
  open: boolean;
  onDismiss: () => void;
  children: ReactNode;
  label?: string;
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
    const onClose = () => onDismiss();
    dialog.addEventListener("close", onClose);
    return () => dialog.removeEventListener("close", onClose);
  }, [onDismiss]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={cx(DIALOG)}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
};

const PromptForm = ({
  request,
  onSubmit,
  onCancel,
}: {
  request: Extract<DialogRequest, { kind: "prompt" }>;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) => {
  const t = useT();
  const [value, setValue] = useState(request.initial);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = value.trim();
    if (text) onSubmit(text);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <h2 className="text-2xl font-extrabold break-words">{request.title}</h2>
      <input
        autoFocus
        required
        maxLength={64}
        aria-label={t("name")}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        className={INPUT}
      />
      <div className={ACTIONS}>
        <Button variant="text" onClick={onCancel} className={ACTION_BUTTON}>
          {t("cancel")}
        </Button>
        <Button type="submit" className={ACTION_BUTTON}>
          {request.ok ?? t("ok")}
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
          {t("cancel")}
        </Button>
        <Button variant={request.danger ? "error" : "filled"} onClick={onConfirm} className={ACTION_BUTTON}>
          {request.ok ?? t("ok")}
        </Button>
      </div>
    </div>
  );
};

// Returns the confirm/prompt API. Must be used below DialogProvider.
export const useDialogs = (): DialogApi => {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialogs must be used inside DialogProvider");
  return ctx;
};
