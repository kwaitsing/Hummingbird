import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const ja: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "カメラには HTTPS が必要です（または Chrome の insecure-origin フラグ）",
  cameraDenied: "カメラの許可がありません",
  cameraNotFound: "カメラが見つかりません",
  cameraBusy: "カメラは他のアプリで使用中です",
  cameraFailed: "カメラを使用できません",
  flipCamera: "カメラ切替",
  cameraStarting: "カメラを起動中",
  notUrl: "URL ではありません",
  noPairingAddress: "リンクにペアリング先がありません",
  useWs: "http(s):// または ws(s):// のペアリングリンクを使用してください",
  noCredentials: "アドレスに認証情報は含められません",
  unexpectedQuery: "クエリやフラグメントは使用できません",
  badPath: "/control/<key> または /device/<key> の形式が必要です",
  badKey: "キーは 16 進数 32 文字です",
  masterNotSlave: "これは主人用のアドレスです（奴隷用ではありません）",
  slaveNotMaster: "これは奴隷用のアドレスです（主人用ではありません）",
  update: "更新",
  updateHint: "新しいバージョンがあります。タップで再読み込み",
};
