import { Button, NativeDialog, Shape, WavyIndicator } from "@hummingbird/ui";
import { useT } from "../i18n";
import { cancelPicker, pickDevice, usePicker, type PickerDevice } from "./picker-store";

// Signal strength in 0–4 bars from RSSI (dBm).
const bars = (rssi?: number): number =>
  rssi === undefined ? 0 : rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : rssi >= -90 ? 1 : 0;

const Signal = ({ rssi }: { rssi?: number }) => {
  const level = bars(rssi);
  return (
    <span className="flex items-center gap-2 text-sm font-semibold text-on-surface-variant tabular-nums">
      {rssi !== undefined && <span>{rssi} dBm</span>}
      <span aria-hidden="true" className="flex h-4 items-end gap-0.5">
        {[1, 2, 3, 4].map((bar) => (
          <span key={bar} className={bar <= level ? "w-1 rounded-full bg-primary" : "w-1 rounded-full bg-outline-variant"} style={{ height: `${bar * 25}%` }} />
        ))}
      </span>
    </span>
  );
};

const Row = ({ device }: { device: PickerDevice }) => (
  <li>
    <button
      type="button"
      onClick={() => pickDevice(device.id)}
      className="flex w-full cursor-pointer items-center gap-3 rounded-shape-2xl bg-surface-container-lowest p-3 text-left transition-colors hover:bg-surface-container-highest"
    >
      <Shape kind="cookie" className="size-10 shrink-0 bg-primary-container text-on-primary-container text-lg font-extrabold">
        <span aria-hidden="true">{Array.from(device.name.trim())[0]?.toLocaleUpperCase() || "?"}</span>
      </Shape>
      <span className="min-w-0 flex-1 truncate text-base font-bold">{device.name}</span>
      <Signal rssi={device.rssi} />
    </button>
  </li>
);

// In-app replacement for the browser's Bluetooth chooser (Android app). Lists nearby devices matching the engine's filters.
export const DevicePicker = () => {
  const t = useT();
  const picker = usePicker();
  return (
    <NativeDialog open={picker.open} onDismiss={cancelPicker} label={t("chooseToy")}>
      {picker.open && (
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-2xl font-extrabold">{t("chooseToy")}</h2>
            {picker.scanning && <span className="text-primary"><WavyIndicator /></span>}
          </div>
          <div aria-live="polite">
            {picker.devices.length ? (
              <ul className="flex max-h-[50dvh] flex-col gap-2 overflow-y-auto">
                {picker.devices.map((device) => <Row key={device.id} device={device} />)}
              </ul>
            ) : (
              <p className="py-6 text-center text-sm font-semibold text-on-surface-variant">{t("searchingToys")}</p>
            )}
          </div>
          <div className="flex justify-end">
            <Button variant="text" className="max-[599px]:h-14 max-[599px]:w-full" onClick={cancelPicker}>{t("cancel")}</Button>
          </div>
        </div>
      )}
    </NativeDialog>
  );
};
