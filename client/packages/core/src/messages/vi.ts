import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const vi: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "Camera cần HTTPS (hoặc cờ insecure-origin của Chrome)",
  cameraDenied: "Không có quyền dùng camera",
  cameraNotFound: "Không tìm thấy camera",
  cameraBusy: "Camera đang được ứng dụng khác dùng",
  cameraFailed: "Không dùng được camera",
  flipCamera: "Đổi camera",
  cameraStarting: "Đang mở camera",
  notUrl: "Không phải URL",
  noPairingAddress: "Liên kết không chứa địa chỉ ghép nối",
  useWs: "Hãy dùng liên kết ghép nối http(s):// hoặc ws(s)://",
  noCredentials: "Địa chỉ không được chứa thông tin đăng nhập",
  unexpectedQuery: "Địa chỉ có tham số hoặc phân đoạn thừa",
  badPath: "Cần dạng /control/<key> hoặc /device/<key>",
  badKey: "Khóa phải gồm 32 ký tự hex",
  masterNotSlave: "Đây là địa chỉ của Chủ nhân, không phải của Nô lệ",
  slaveNotMaster: "Đây là địa chỉ của Nô lệ, không phải của Chủ nhân",
  update: "Cập nhật",
  updateHint: "Đã có phiên bản mới — chạm để tải lại",
};
