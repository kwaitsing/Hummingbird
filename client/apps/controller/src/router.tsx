import { useEffect } from "react";
import { createBrowserRouter, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { APP_VERSION, loadServerVersion, readDeepLink, UpdateButton, useCollection, useServerVersion, useVersionUpdater } from "@hummingbird/core";
import { DialogProvider, IconButton, SnackbarProvider, TopAppBar } from "@hummingbird/ui";
import { HomePage } from "./pages/HomePage";
import { SessionPage } from "./pages/SessionPage";
import { IndexPage } from "./pages/IndexPage";
import { PatternEditor, PatternsPage } from "./pages/PatternsPage";
import { SessionProvider } from "./lib/session";
import { HubProvider } from "./lib/hub";
import { PhotoVoteOverlay } from "./pages/HubControls";
import { TaskVoteBanner } from "./pages/TaskControls";
import { LockVoteOverlay } from "./pages/LockControls";
import { PunishVoteBanner } from "./pages/PunishVoteControls";
import { PunishVoteProvider } from "./lib/punish-vote";
import { RecordPage } from "./recorder/RecordPage";
import { servers } from "./lib/servers";
import { parentOf } from "./lib/navigation";
import { useT } from "./i18n";

const RootLayout = () => {
  useVersionUpdater(); const server = useServerVersion(); const navigate = useNavigate(); const location = useLocation(); const t = useT();
  const goBack = (): void => { void navigate(parentOf(location.pathname, location.search), { replace: true, viewTransition: true }); };
  const saved = useCollection(servers);
  useEffect(() => {
    const handlePair = () => {
      const url = readDeepLink();
      if (url === null) return;
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
      navigate("/", { state: { pairUrl: url }, replace: true });
    };
    handlePair();
    window.addEventListener("hashchange", handlePair);
    return () => window.removeEventListener("hashchange", handlePair);
  }, [navigate]);
  useEffect(() => {
    if (location.pathname.startsWith("/s/") || !saved?.length) return;
    const latest = saved.reduce((a, b) => a.value.lastUsed >= b.value.lastUsed ? a : b).value;
    const url = new URL(latest.url);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/healthz";
    void loadServerVersion(url.toString());
  }, [saved, location.pathname]);
  return <SnackbarProvider><DialogProvider><TopAppBar title={t("app.title")} client={APP_VERSION} server={server} leading={location.pathname !== "/" ? <IconButton icon="back" label={t("common.back")} onClick={goBack} /> : undefined} trailing={<UpdateButton />} /><Outlet /></DialogProvider></SnackbarProvider>;
};
const SessionLayout = () => {
  const { id } = useParams();
  return id ? <SessionProvider id={id}><HubProvider><PunishVoteProvider><Outlet /><PhotoVoteOverlay /><TaskVoteBanner /><div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center"><PunishVoteBanner /><LockVoteOverlay /></div></PunishVoteProvider></HubProvider></SessionProvider> : null;
};
export const router = createBrowserRouter([{ element: <RootLayout />, children: [
  { path: "/", element: <HomePage /> },
  { path: "/patterns", element: <PatternsPage /> },
  { path: "/patterns/:id", element: <PatternEditor /> },
  { path: "/record", element: <RecordPage /> },
  { path: "/i/:id", element: <IndexPage /> },
  { path: "/s/:id", element: <SessionLayout />, children: [
    { index: true, element: <SessionPage /> }, { path: "record", element: <RecordPage /> },
  ] },
] }]);
