export type ButtplugServerCallback = (msg: Uint8Array) => void;
export type ButtplugServerHandle = number;
export declare function loadButtplugWasm(): Promise<void>;
export declare function createServer(callback: ButtplugServerCallback): ButtplugServerHandle;
export declare function freeServer(handle: ButtplugServerHandle): void;
export declare function sendMessage(handle: ButtplugServerHandle, msg: Uint8Array, callback: ButtplugServerCallback): void;
export declare function activateLogging(level?: string): void;
//# sourceMappingURL=index.d.ts.map