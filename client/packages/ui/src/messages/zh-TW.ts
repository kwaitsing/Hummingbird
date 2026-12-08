import type { Message } from "../i18n";
import type { en } from "./en";

export const zhTW: { [K in keyof typeof en]: Message } = {
  cancel: "取消",
  ok: "確定",
  name: "名稱",
  server: "伺服器",
  client: "用戶端",
  showMore: "展開",
  showLess: "收起",
};
