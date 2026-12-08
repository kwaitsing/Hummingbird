import type { Message } from "../i18n";
import type { en } from "./en";

export const ja: { [K in keyof typeof en]: Message } = {
  cancel: "キャンセル",
  ok: "OK",
  name: "名前",
  server: "サーバー",
  client: "クライアント",
  showMore: "もっと見る",
  showLess: "閉じる",
};
