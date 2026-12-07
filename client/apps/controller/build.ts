// Production build: `bun run build` → dist/. Watch mode is only used by dev.ts.
import { buildApp } from "@hummingbird/pwa";
import { appOptions } from "./app";

const ok = await buildApp({ ...appOptions, watch: false });
process.exit(ok ? 0 : 1);
