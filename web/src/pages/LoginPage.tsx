import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Shape } from "../components/Shape";
import { WavyIndicator } from "../components/Wavy";
import { INPUT } from "../components/Dialogs";
import { isUnauthorized, verifyToken } from "../lib/api";
import { session, useSessionMessage, useToken } from "../lib/session";
import { useT } from "../i18n";

export const LoginPage = () => {
  const t = useT();
  const token = useToken();
  const sessionMessage = useSessionMessage();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"" | "invalid" | "failed">("");

  if (token) return <Navigate to="/" replace />;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const candidate = value.trim();
    if (!candidate) return;
    setBusy(true);
    setError("");
    try {
      await verifyToken(candidate);
      session.set(candidate);
    } catch (err) {
      setError(isUnauthorized(err) ? "invalid" : "failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-[calc(100dvh-7rem)] place-items-center p-5">
      <form
        onSubmit={submit}
        autoComplete="off"
        className="flex w-full max-w-sm flex-col items-center gap-6 rounded-shape-4xl bg-surface-container-high p-8 shadow-elevation-2 max-sm:p-6"
      >
        <Shape kind="flower" morph className="anim-bob size-28 bg-secondary-container text-on-secondary-container">
          <Icon name="key" className="size-12" />
        </Shape>
        <label className="flex w-full flex-col gap-2">
          <span className="pl-2 text-sm font-bold text-on-surface-variant">{t("login.token")}</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            spellCheck={false}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className={INPUT}
          />
        </label>
        <Button type="submit" block disabled={busy}>
          <span>{t("login.signIn")}</span>
          {busy && <WavyIndicator />}
        </Button>
        <p role="alert" className="min-h-5 text-center text-sm font-bold text-error">
          {error === "invalid"
            ? t("login.invalidToken")
            : error === "failed"
              ? t("error.requestFailed")
              : sessionMessage === "expired"
                ? t("login.sessionExpired")
                : ""}
        </p>
      </form>
    </main>
  );
};
