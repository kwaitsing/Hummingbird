// Local dev: watch-mode build into dist/ (no-op service worker), served on 127.0.0.1 with SPA fallback.
import { join } from "node:path";
import { buildApp, serveDev } from "@hummingbird/pwa";
import { DEV_PORT, appOptions } from "./app";

const port = Number(process.env.DEV_PORT ?? DEV_PORT);
await buildApp({ ...appOptions, watch: true });
serveDev({ dir: join(import.meta.dir, "dist"), port });
console.log(`controller dev server: http://127.0.0.1:${port}`);
