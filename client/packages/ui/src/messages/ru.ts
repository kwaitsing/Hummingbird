import type { Message } from "../i18n";
import type { en } from "./en";

export const ru: { [K in keyof typeof en]: Message } = {
  cancel: "Отмена",
  ok: "ОК",
  name: "Имя",
  server: "сервер",
  client: "клиент",
  showMore: "Ещё",
  showLess: "Свернуть",
};
