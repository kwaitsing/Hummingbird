import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const ru: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "Для камеры нужен HTTPS (или флаг insecure-origin в Chrome)",
  cameraDenied: "Нет доступа к камере",
  cameraNotFound: "Камера не найдена",
  cameraBusy: "Камера занята другим приложением",
  cameraFailed: "Камера недоступна",
  flipCamera: "Сменить камеру",
  cameraStarting: "Запуск камеры",
  notUrl: "Это не URL",
  noPairingAddress: "В ссылке нет адреса для подключения",
  useWs: "Нужна ссылка http(s):// или ws(s)://",
  noCredentials: "Логин и пароль в адресе недопустимы",
  unexpectedQuery: "Лишние параметры или фрагмент в адресе",
  badPath: "Ожидается /control/<key> или /device/<key>",
  badKey: "Ключ должен состоять из 32 шестнадцатеричных символов",
  masterNotSlave: "Это адрес хозяина, а не раба",
  slaveNotMaster: "Это адрес раба, а не хозяина",
  update: "Обновить",
  updateHint: "Новая версия готова — нажмите, чтобы перезагрузить",
};
