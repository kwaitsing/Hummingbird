import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { QrScanner, useCollection } from "@hummingbird/core";
import {
  Button,
  CANDY_SWATCH,
  Card,
  candyTone,
  cx,
  EmptyState,
  Fab,
  IconButton,
  NativeDialog,
  Shape,
  TextField,
  useDialogs,
  useToast,
} from "@hummingbird/ui";
import { addServer, refreshServerName, servers } from "../lib/servers";
import { isAutoNamed } from "../lib/server-name";
import { useT } from "../i18n";

export const HomePage = () => {
  const list = useCollection(servers);
  const navigate = useNavigate();
  const location = useLocation();
  const dialogs = useDialogs();
  const toast = useToast();
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");

  // Automatically named servers pick up a renamed channel once per visit (non-blocking; failures keep the name).
  const refreshed = useRef(new Set<string>());
  useEffect(() => {
    for (const { value: server } of list ?? []) {
      if (refreshed.current.has(server.id) || !isAutoNamed(server)) continue;
      refreshed.current.add(server.id);
      void refreshServerName(server.id, server.url);
    }
  }, [list]);

  useEffect(() => {
    const deep = (location.state as { pairUrl?: unknown } | null)?.pairUrl;
    if (typeof deep === "string") {
      setUrl(deep);
      setName("");
      setAdding(true);
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location, navigate]);

  const save = async () => {
    try {
      const server = await addServer(url, name);
      setAdding(false);
      navigate(`/s/${server.id}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : t("home.invalidUrl"));
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 pb-32 lg:max-w-5xl">
      <div className="flex flex-wrap gap-3">
        <Button variant="tonal" onClick={() => navigate("/patterns", { viewTransition: true })}>
          {t("common.patterns")}
        </Button>
        <Button variant="tonal" onClick={() => navigate("/record")}>
          {t("common.record")}
        </Button>
      </div>

      {list?.length === 0 && <EmptyState icon="link" label={t("home.noServers")} />}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {list?.map(({ value: server }, index) => (
          <Card key={server.id} className="flex items-center gap-3 p-4 shadow-elevation-1">
            <Shape kind="cookie" className={cx("size-13 text-xl font-extrabold", CANDY_SWATCH[candyTone(index)])}>
              <span aria-hidden="true">{Array.from(server.name.trim())[0]?.toLocaleUpperCase() || "?"}</span>
            </Shape>
            <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => navigate(`/s/${server.id}`, { viewTransition: true })}>
              <strong className="block truncate text-lg font-extrabold">{server.name}</strong>
              <span className="block truncate text-sm font-semibold text-on-surface-variant">{new URL(server.url).host}</span>
            </button>
            <IconButton
              icon="edit"
              label={t("common.rename")}
              onClick={() => void (async () => {
                const next = await dialogs.prompt(t("common.rename"), server.name, t("common.save"));
                // A manual name is kept: the server's own name no longer replaces it.
                if (next?.trim()) await servers.put(server.id, { ...server, name: next.trim(), named: true });
              })()}
            />
            <IconButton
              icon="delete"
              label={t("common.delete")}
              onClick={() => void (async () => {
                if (await dialogs.confirm(t("home.deleteServer"), t("common.delete"), true)) await servers.delete(server.id);
              })()}
            />
          </Card>
        ))}
      </div>

      <Fab
        icon="add"
        label={t("home.addServer")}
        extended
        onClick={() => {
          setUrl("");
          setName("");
          setAdding(true);
        }}
      />

      <NativeDialog
        open={adding}
        label={t("home.addServer")}
        onDismiss={() => {
          setAdding(false);
          setScanning(false);
        }}
      >
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h2 className="text-2xl font-extrabold">{t("home.addServer")}</h2>
          <TextField label={t("home.url")} value={url} onChange={(event) => setUrl(event.target.value)} autoComplete="off" required />
          <TextField label={t("common.name")} placeholder={t("home.nameAuto")} value={name} onChange={(event) => setName(event.target.value)} />
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="tonal" onClick={() => setScanning(true)}>
              {t("home.qr")}
            </Button>
            <Button variant="text" onClick={() => setAdding(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit">{t("home.connect")}</Button>
          </div>
        </form>
        {scanning && (
          <div className="fixed inset-0 z-50 bg-surface" role="dialog" aria-modal="true" aria-label={t("home.scanQr")}>
            <QrScanner
              onResult={(text) => {
                setUrl(text);
                setScanning(false);
              }}
              onError={(error) => {
                toast(error.message);
                setScanning(false);
              }}
            />
            <div className="absolute top-4 right-4">
              <IconButton icon="close" label={t("common.close")} className="bg-surface-container-high" onClick={() => setScanning(false)} />
            </div>
          </div>
        )}
      </NativeDialog>
    </main>
  );
};
