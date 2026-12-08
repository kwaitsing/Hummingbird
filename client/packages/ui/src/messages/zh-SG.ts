import type { Message } from "../i18n";
import type { en } from "./en";

export const zhSG: { [K in keyof typeof en]: Message } = {
  cancel: "取消",
  ok: "确定",
  name: "名称",
  server: "服务器",
  client: "客户端",
  showMore: "展开",
  showLess: "收起",
};
