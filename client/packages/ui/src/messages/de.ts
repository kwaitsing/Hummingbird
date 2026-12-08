import type { Message } from "../i18n";
import type { en } from "./en";

export const de: { [K in keyof typeof en]: Message } = {
  cancel: "Abbrechen",
  ok: "OK",
  name: "Name",
  server: "Server",
  client: "Client",
  showMore: "Mehr",
  showLess: "Weniger",
};
