import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const zhTW: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "相機需要 HTTPS（或 Chrome 的不安全來源旗標）",
  cameraDenied: "相機權限遭拒",
  cameraNotFound: "找不到相機",
  cameraBusy: "相機正被其他 App 使用",
  cameraFailed: "無法使用相機",
  flipCamera: "切換鏡頭",
  cameraStarting: "正在啟動鏡頭",
  notUrl: "不是網址",
  noPairingAddress: "連結中沒有配對網址",
  useWs: "請使用 http(s):// 或 ws(s):// 配對連結",
  noCredentials: "網址中不可包含帳號密碼",
  unexpectedQuery: "網址不應包含查詢參數或片段",
  badPath: "路徑應為 /control/<key> 或 /device/<key>",
  badKey: "金鑰必須是 32 個十六進位字元",
  masterNotSlave: "這是主人端網址，不是性奴端網址",
  slaveNotMaster: "這是性奴端網址，不是主人端網址",
  update: "更新",
  updateHint: "新版本已就緒，點一下重新載入",
};
