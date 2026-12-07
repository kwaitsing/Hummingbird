import { createBrowserRouter, Navigate, Outlet } from "react-router";
import { DialogProvider } from "./components/Dialogs";
import { SnackbarProvider } from "./components/Snackbar";
import { TopAppBar } from "./components/TopAppBar";
import { StateProvider } from "./lib/state";
import { useToken } from "./lib/session";
import { useVersionUpdater } from "./lib/updater";
import { ChannelPage } from "./pages/ChannelPage";
import { ChannelsPage } from "./pages/ChannelsPage";
import { LoginPage } from "./pages/LoginPage";

function RootLayout() {
  useVersionUpdater();
  return (
    <SnackbarProvider>
      <DialogProvider>
        <TopAppBar />
        <Outlet />
      </DialogProvider>
    </SnackbarProvider>
  );
}

// Auth guard: without a token, everything except /login redirects to /login.
function RequireAuth() {
  const token = useToken();
  if (!token) return <Navigate to="/login" replace />;
  return (
    <StateProvider>
      <Outlet />
    </StateProvider>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      { path: "/login", element: <LoginPage /> },
      {
        element: <RequireAuth />,
        children: [
          { index: true, element: <ChannelsPage /> },
          { path: "channels/:id", element: <ChannelPage /> },
        ],
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);
