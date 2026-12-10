// Public API of @hummingbird/core. Each module is documented in docs/ARCHITECTURE.md.
export { APP_VERSION, getServerVersion, setServerVersion, subscribeServerVersion, useServerVersion, loadServerVersion } from "./version";
export { registerBusy, isBusy, useBusyWhile } from "./busy";
export { applyUpdate, isUpdateReady, useUpdateReady, useVersionUpdater, type VersionUpdaterOptions } from "./updater";
export { UpdateButton } from "./update-button";
export {
  registerServiceWorker,
  hasWaitingWorker,
  activateWaitingWorker,
  checkServiceWorker,
  onControllerChange,
} from "./sw-register";
export { collection, useCollection, type Collection, type Entry } from "./store";
export {
  parsePairingUrl,
  buildDeepLink,
  readDeepLink,
  redactPairing,
  shareLink,
  pairingOn,
  type Pairing,
  type PairingKind,
  type PairingResult,
} from "./pairing";
export {
  createIndexRoom,
  fetchIndex,
  fetchRoomInfo,
  IndexError,
  parseIndexListing,
  parseIndexRoom,
  parseRoomDescription,
  parseRoomName,
  ROOM_DESCRIPTION_MAX,
  ROOM_NAME_MAX,
  roomImageUrl,
  roomTitle,
  withOwnRooms,
  type IndexListing,
  type IndexRoom,
  type NewRoom,
  type RoomKind,
  type RoomInfo,
  type RoomProfile,
} from "./index-rooms";
export { IndexBrowser, roomLinks, type IndexBrowserProps } from "./index-browser";
export { copyText } from "./clipboard";
export { LinkRow } from "./link-row";
export { foldText, matchesQuery } from "./search";
export { QrScanner, type QrScannerProps } from "./qr";
export {
  useCameraStream,
  BLANK_POSTER,
  openCamera,
  cameraError,
  type CameraFacing,
  type CameraStream,
  type CameraStreamOptions,
} from "./camera";
export { createWakeLock, useWakeLock, type WakeLock } from "./wakelock";
export * from "./id";
export { ServerClock, serverClock, serverNow, type ClockSample } from "./clock";
