import type { CapacitorConfig } from "@capacitor/cli";

// Native shell for the Slave app (Android). `bunx cap sync android` copies dist/ into the Android project.
// Build and signing: scripts/android.sh and docs/ANDROID.md.
const config: CapacitorConfig = {
  appId: "dev.hummingbird.slave",
  appName: "Hummingbird Slave",
  webDir: "dist",
  server: {
    // https://localhost origin: secure context for the bundled app.
    androidScheme: "https",
  },
  android: {
    // The app talks to plain http/ws servers on the LAN from the https://localhost origin.
    allowMixedContent: true,
  },
};

export default config;
