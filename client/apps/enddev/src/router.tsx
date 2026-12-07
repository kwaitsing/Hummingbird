import { createBrowserRouter } from "react-router";
import { DialogProvider, SnackbarProvider } from "@hummingbird/ui";
import { HomePage } from "./pages/HomePage";

export const router = createBrowserRouter([{ path: "/", element: <SnackbarProvider><DialogProvider><HomePage /></DialogProvider></SnackbarProvider> }]);
