package dev.hummingbird.slave;

import android.view.KeyEvent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * JS name "ShutterKeys". Bluetooth camera-shutter remotes pair as HID keyboards and mostly send Volume Up (some
 * Volume Down or the camera key). Android handles volume keys itself before the WebView sees them, so while a
 * viewfinder is open the activity hands them here instead and the page gets a "press" event.
 *
 * <pre>
 *   enable(): Promise&lt;void&gt;    start intercepting (a viewfinder is shown)
 *   disable(): Promise&lt;void&gt;   stop intercepting; volume keys change the volume again
 *   events: "press" {}            one per key press (auto-repeat ignored)
 * </pre>
 */
@CapacitorPlugin(name = "ShutterKeys")
public class ShutterKeysPlugin extends Plugin {

    /** The plugin while enabled, else null. Read on the UI thread by MainActivity.dispatchKeyEvent. */
    private static volatile ShutterKeysPlugin active;

    @PluginMethod
    public void enable(PluginCall call) {
        active = this;
        call.resolve();
    }

    @PluginMethod
    public void disable(PluginCall call) {
        if (active == this) active = null;
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (active == this) active = null;
    }

    /** Called for every key event of the activity; true when the event was consumed as a shutter press. */
    static boolean handle(KeyEvent event) {
        ShutterKeysPlugin plugin = active;
        if (plugin == null) return false;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_VOLUME_UP:
            case KeyEvent.KEYCODE_VOLUME_DOWN:
            case KeyEvent.KEYCODE_CAMERA:
                // Consume down, repeats and up alike so the volume never changes; fire once per press.
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    plugin.notifyListeners("press", new JSObject());
                }
                return true;
            default:
                return false;
        }
    }
}
