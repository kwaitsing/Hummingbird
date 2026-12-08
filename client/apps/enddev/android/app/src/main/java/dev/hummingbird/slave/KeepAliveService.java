package dev.hummingbird.slave;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;

/**
 * Foreground service that keeps the process (and the WebView's network connections) alive while the screen
 * is off. It owns an ongoing low-importance notification, a partial wake lock and Wi-Fi locks. It does no
 * work itself: the bridge logic runs in the WebView. Controlled by {@link KeepAlivePlugin}.
 */
public class KeepAliveService extends Service {

    static final String ACTION_START = "dev.hummingbird.slave.keepalive.START";
    static final String ACTION_STOP_REQUEST = "dev.hummingbird.slave.keepalive.STOP_REQUEST";
    static final String CHANNEL_ID = "connection";
    static final int NOTIFICATION_ID = 0x4842; // "HB"

    private static final String LOCK_TAG = "Hummingbird:keepalive";

    /** Notification content, shared with the plugin so update() can re-post without a service round trip. */
    static volatile String title = "";
    static volatile String text = "";
    static volatile String stopLabel = null;
    static volatile boolean running = false;

    /** Set by the plugin while it is loaded; receives the notification's stop action. */
    @Nullable
    static volatile Runnable stopRequestListener = null;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock highPerfLock;
    private WifiManager.WifiLock lowLatencyLock;

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_START.equals(action)) {
            startInForeground();
            return START_NOT_STICKY;
        }
        if (ACTION_STOP_REQUEST.equals(action) && running) {
            Runnable listener = stopRequestListener;
            if (listener != null) {
                listener.run(); // the web app decides and calls KeepAlive.stop()
                return START_NOT_STICKY;
            }
        }
        // Restarted by the system after the process died (null intent), or a stale stop action without a
        // WebView behind it: nothing to keep alive.
        if (!running) stopSelf(startId);
        else stopKeepAlive();
        return START_NOT_STICKY;
    }

    private void startInForeground() {
        createChannel(this);
        Notification notification = buildNotification(this);
        int type = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
        running = true;
        acquireLocks();
    }

    // No timeout on purpose: the locks live exactly as long as the foreground service (released in stop/onDestroy).
    @SuppressLint("WakelockTimeout")
    private void acquireLocks() {
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, LOCK_TAG);
                wakeLock.setReferenceCounted(false);
            }
        }
        if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire();

        // Which Wi-Fi lock still works with the screen off depends on the release:
        //  - HIGH_PERF keeps Wi-Fi out of power save even with the screen off, but on API 34+ the system
        //    silently turns it into LOW_LATENCY.
        //  - LOW_LATENCY (API 29+) only works while the app is in the foreground with the screen on.
        // So: HIGH_PERF up to API 33 (the only lock that covers screen-off), plus LOW_LATENCY on API 29+ for
        // the lowest latency while the app is on screen. When both are held, the system applies the stronger
        // one that is eligible. On API 34+ no lock can keep Wi-Fi out of power save with the screen off. The
        // partial wake lock keeps the link up anyway (power save only adds beacon-interval latency, far
        // below the 15 s / 20 s heartbeat in heartbeat.ts).
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            if (highPerfLock == null && Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                highPerfLock = wm.createWifiLock(legacyHighPerfMode(), LOCK_TAG + ":highperf");
                highPerfLock.setReferenceCounted(false);
            }
            if (lowLatencyLock == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                lowLatencyLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, LOCK_TAG + ":lowlatency");
                lowLatencyLock.setReferenceCounted(false);
            }
        }
        acquire(highPerfLock);
        acquire(lowLatencyLock);
    }

    @SuppressWarnings("deprecation")
    private static int legacyHighPerfMode() {
        return WifiManager.WIFI_MODE_FULL_HIGH_PERF;
    }

    private static void acquire(@Nullable WifiManager.WifiLock lock) {
        if (lock != null && !lock.isHeld()) lock.acquire();
    }

    private static void release(@Nullable WifiManager.WifiLock lock) {
        if (lock != null && lock.isHeld()) lock.release();
    }

    private void releaseLocks() {
        release(lowLatencyLock);
        release(highPerfLock);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        lowLatencyLock = null;
        highPerfLock = null;
        wakeLock = null;
    }

    private void stopKeepAlive() {
        running = false;
        releaseLocks();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The user swiped the app away: the activity and its WebView are gone, so the service has no purpose.
        stopKeepAlive();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        releaseLocks();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Connection", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while the bridge keeps the connection alive");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
    }

    static Notification buildNotification(Context context) {
        int immutable = PendingIntent.FLAG_IMMUTABLE;

        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (open == null) open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | immutable);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_hummingbird)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);

        String label = stopLabel;
        if (label != null && !label.isEmpty()) {
            Intent stop = new Intent(context, KeepAliveService.class).setAction(ACTION_STOP_REQUEST);
            PendingIntent stopIntent = PendingIntent.getService(context, 1, stop, PendingIntent.FLAG_UPDATE_CURRENT | immutable);
            builder.addAction(0, label, stopIntent);
        }
        return builder.build();
    }

    /** Re-posts the notification with the current static content (no-op when the service is not running). */
    @SuppressWarnings("MissingPermission") // POST_NOTIFICATIONS checked via areNotificationsEnabled()
    static void refreshNotification(Context context) {
        if (!running) return;
        NotificationManagerCompat nm = NotificationManagerCompat.from(context);
        if (!nm.areNotificationsEnabled()) return;
        nm.notify(NOTIFICATION_ID, buildNotification(context));
    }
}
