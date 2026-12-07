import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const zhSG: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "相机需要 HTTPS（或 Chrome 的不安全来源标志）",
  cameraDenied: "相机权限被拒绝",
  cameraNotFound: "找不到相机",
  cameraBusy: "相机正被其他 App 使用",
  cameraFailed: "无法使用相机",
  flipCamera: "切换镜头",
  cameraStarting: "正在启动相机",
  notUrl: "不是网址",
  noPairingAddress: "链接中没有配对网址",
  useWs: "请使用 http(s):// 或 ws(s):// 配对链接",
  noCredentials: "网址中不能包含账号密码",
  unexpectedQuery: "网址不应包含查询参数或片段",
  badPath: "路径应为 /control/<key> 或 /device/<key>",
  badKey: "密钥必须是 32 个十六进制字符",
  masterNotSlave: "这是主人端网址，不是性奴端网址",
  slaveNotMaster: "这是性奴端网址，不是主人端网址",
  update: "更新",
  updateHint: "新版本已就绪，点一下重新加载",
};
