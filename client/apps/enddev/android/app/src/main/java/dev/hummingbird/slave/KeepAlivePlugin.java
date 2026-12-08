package dev.hummingbird.slave;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * JS name "KeepAlive". Contract (the web app codes against exactly this):
 *
 * <pre>
 *   start({ title, text, stopLabel? }): Promise&lt;void&gt;   foreground service + ongoing notification (idempotent)
 *   update({ title, text }): Promise&lt;void&gt;              new notification text, if running
 *   stop(): Promise&lt;void&gt;                               stop the service, release the locks
 *   sleep({ ms }): Promise&lt;void&gt;                         native timer, ms clamped to 0..600000
 *   batteryOptimization(): Promise&lt;{ ignoring }&gt;
 *   requestIgnoreBatteryOptimization(): Promise&lt;void&gt;
 *   networkStatus(): Promise&lt;{ connected, type }&gt;         (extra: current value of the "network" event)
 *   showAlert({ tag, title, text }): Promise&lt;{ shown }&gt;     heads-up alert (photo request, task); not while in front
 *   cancelAlert({ tag }): Promise&lt;void&gt;
 *   events: "network" { connected, type: wifi|cellular|ethernet|other|none }, "stopRequested", "resume"
 * </pre>
 */
@CapacitorPlugin(
    name = "KeepAlive",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = KeepAlivePlugin.NOTIFICATIONS) }
)
public class KeepAlivePlugin extends Plugin {

    static final String NOTIFICATIONS = "notifications";
    private static final long MAX_SLEEP_MS = 600_000L;

    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "KeepAlive-sleep");
        t.setDaemon(true);
        return t;
    });

    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback networkCallback;
    private String lastNetwork = null;
    private boolean notificationPermissionAsked = false;
    /** Activity resumed (on screen): alerts are left to the app's own UI then. */
    private volatile boolean inForeground = true;

    @Override
    public void load() {
        KeepAliveService.stopRequestListener = () -> notifyListeners("stopRequested", new JSObject(), true);
        registerNetworkCallback();
    }

    @Override
    protected void handleOnResume() {
        inForeground = true;
        notifyListeners("resume", new JSObject());
    }

    @Override
    protected void handleOnPause() {
        inForeground = false;
    }

    @Override
    protected void handleOnDestroy() {
        // The WebView goes away with the activity; a running service would keep nothing alive.
        KeepAliveService.stopRequestListener = null;
        stopService();
        if (connectivity != null && networkCallback != null) {
            try {
                connectivity.unregisterNetworkCallback(networkCallback);
            } catch (IllegalArgumentException ignored) {}
        }
        networkCallback = null;
        timer.shutdownNow();
    }

    // ---- foreground service -------------------------------------------------------------------------

    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title");
        String text = call.getString("text");
        if (title == null || text == null) {
            call.reject("title and text are required");
            return;
        }
        KeepAliveService.title = title;
        KeepAliveService.text = text;
        KeepAliveService.stopLabel = call.getString("stopLabel");

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !notificationPermissionAsked &&
            getPermissionState(NOTIFICATIONS) != PermissionState.GRANTED
        ) {
            // Ask once per process; the service runs either way (the notification is just hidden if denied).
            notificationPermissionAsked = true;
            requestPermissionForAlias(NOTIFICATIONS, call, "startAfterPermission");
            return;
        }
        startService(call);
    }

    @PermissionCallback
    private void startAfterPermission(PluginCall call) {
        startService(call);
    }

    private void startService(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(context, KeepAliveService.class).setAction(KeepAliveService.ACTION_START);
        try {
            ContextCompat.startForegroundService(context, intent);
            call.resolve();
        } catch (RuntimeException e) {
            // ForegroundServiceStartNotAllowedException (API 31+) when called from the background, or a
            // SecurityException if the connectedDevice type prerequisites are missing.
            call.reject("could not start the foreground service: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        String title = call.getString("title");
        String text = call.getString("text");
        if (title == null || text == null) {
            call.reject("title and text are required");
            return;
        }
        KeepAliveService.title = title;
        KeepAliveService.text = text;
        KeepAliveService.refreshNotification(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopService();
        call.resolve();
    }

    private void stopService() {
        Context context = getContext();
        context.stopService(new Intent(context, KeepAliveService.class));
    }

    // ---- alerts -------------------------------------------------------------------------------------

    @SuppressWarnings("MissingPermission") // POST_NOTIFICATIONS checked via areNotificationsEnabled()
    @PluginMethod
    public void showAlert(PluginCall call) {
        String tag = call.getString("tag");
        String title = call.getString("title");
        String text = call.getString("text");
        if (tag == null || title == null || text == null) {
            call.reject("tag, title and text are required");
            return;
        }
        JSObject ret = new JSObject();
        Context context = getContext();
        NotificationManagerCompat nm = NotificationManagerCompat.from(context);
        if (inForeground || !nm.areNotificationsEnabled()) {
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }
        Alerts.createChannel(context);
        nm.notify(tag, Alerts.NOTIFICATION_ID, Alerts.build(context, title, text));
        ret.put("shown", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelAlert(PluginCall call) {
        String tag = call.getString("tag");
        if (tag == null) {
            call.reject("tag is required");
            return;
        }
        NotificationManagerCompat.from(getContext()).cancel(tag, Alerts.NOTIFICATION_ID);
        call.resolve();
    }

    // ---- timers -------------------------------------------------------------------------------------

    @PluginMethod
    public void sleep(PluginCall call) {
        Double raw = call.getDouble("ms");
        if (raw == null || raw.isNaN()) {
            call.reject("ms is required");
            return;
        }
        long ms = (long) Math.max(0, Math.min(MAX_SLEEP_MS, Math.ceil(raw)));
        try {
            Runnable done = () -> call.resolve();
            timer.schedule(done, ms, TimeUnit.MILLISECONDS);
        } catch (RuntimeException e) {
            call.reject("timer unavailable", e);
        }
    }

    // ---- battery optimisation -----------------------------------------------------------------------

    @PluginMethod
    public void batteryOptimization(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ignoring", isIgnoringBatteryOptimizations());
        call.resolve(ret);
    }

    @SuppressLint("BatteryLife") // Exactly the purpose of this app: a long-lived device bridge.
    @PluginMethod
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        if (isIgnoringBatteryOptimizations()) {
            call.resolve();
            return;
        }
        Context context = getContext();
        Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.getPackageName()));
        try {
            getActivity().startActivity(intent);
        } catch (ActivityNotFoundException e) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (ActivityNotFoundException ignored) {
                call.reject("battery optimisation settings are not available on this device");
                return;
            }
        }
        call.resolve();
    }

    private boolean isIgnoringBatteryOptimizations() {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    // ---- network ------------------------------------------------------------------------------------

    @PluginMethod
    public void networkStatus(PluginCall call) {
        call.resolve(currentNetwork());
    }

    private void registerNetworkCallback() {
        connectivity = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivity == null) return;
        emitNetwork(currentNetwork());
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                // Capabilities can still be null here; onCapabilitiesChanged follows immediately then.
                NetworkCapabilities caps = connectivity.getNetworkCapabilities(network);
                if (caps != null) emitNetwork(describe(caps));
            }

            @Override
            public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
                emitNetwork(describe(caps));
            }

            @Override
            public void onLost(@NonNull Network network) {
                emitNetwork(describe(null));
            }
        };
        try {
            connectivity.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException e) {
            networkCallback = null;
        }
    }

    private JSObject currentNetwork() {
        if (connectivity == null) return describe(null);
        Network active = connectivity.getActiveNetwork();
        return describe(active == null ? null : connectivity.getNetworkCapabilities(active));
    }

    private static JSObject describe(NetworkCapabilities caps) {
        String type;
        if (caps == null) type = "none";
        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) type = "wifi";
        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) type = "ethernet";
        else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) type = "cellular";
        else type = "other";
        JSObject ret = new JSObject();
        ret.put("connected", caps != null);
        ret.put("type", type);
        return ret;
    }

    /** Emits only changes; retained until a listener exists, so the value from load() is not lost. */
    private synchronized void emitNetwork(JSObject state) {
        String key = state.toString();
        if (key.equals(lastNetwork)) return;
        lastNetwork = key;
        notifyListeners("network", state, true);
    }
}
