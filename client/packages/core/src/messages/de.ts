import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const de: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "Die Kamera braucht HTTPS (oder das Chrome-Flag für unsichere Ursprünge)",
  cameraDenied: "Kamerazugriff verweigert",
  cameraNotFound: "Keine Kamera gefunden",
  cameraBusy: "Kamera wird von einer anderen App genutzt",
  cameraFailed: "Kamera nicht verfügbar",
  flipCamera: "Kamera wechseln",
  cameraStarting: "Kamera wird gestartet",
  notUrl: "Keine URL",
  noPairingAddress: "Der Link enthält keine Kopplungsadresse",
  useWs: "Verwende einen http(s)://- oder ws(s)://-Kopplungslink",
  noCredentials: "Zugangsdaten sind in der Adresse nicht erlaubt",
  unexpectedQuery: "Unerwartete Parameter oder Fragment",
  badPath: "Erwartet: /control/<key> oder /device/<key>",
  badKey: "Der Schlüssel muss 32 Hex-Zeichen lang sein",
  masterNotSlave: "Das ist eine Herrn-Adresse, keine Sklaven-Adresse",
  slaveNotMaster: "Das ist eine Sklaven-Adresse, keine Herrn-Adresse",
  update: "Aktualisieren",
  updateHint: "Neue Version bereit – tippen zum Neuladen",
};
