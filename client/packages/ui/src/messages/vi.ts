import type { Message } from "../i18n";
import type { en } from "./en";

export const vi: { [K in keyof typeof en]: Message } = {
  cancel: "Hủy",
  ok: "OK",
  name: "Tên",
  server: "máy chủ",
  client: "ứng dụng",
  showMore: "Xem thêm",
  showLess: "Thu gọn",
};
