import type { Message } from "../i18n";
import type { en } from "./en";

export const fr: { [K in keyof typeof en]: Message } = {
  cancel: "Annuler",
  ok: "OK",
  name: "Nom",
  server: "serveur",
  client: "client",
  showMore: "Plus",
  showLess: "Moins",
};
