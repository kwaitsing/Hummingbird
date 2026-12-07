import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { registerServiceWorker } from "@hummingbird/core";
import { router } from "./router";
import { installRipple } from "@hummingbird/ui";
import { isNative } from "./native/platform";

installRipple();

// The Android app serves its bundled assets; a service worker there would only cache stale copies.
if (!isNative) void registerServiceWorker();

createRoot(document.getElementById("root")!).render(
  <RouterProvider router={router} />,
);
