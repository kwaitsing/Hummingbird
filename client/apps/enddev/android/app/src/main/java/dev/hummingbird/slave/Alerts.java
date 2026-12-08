package dev.hummingbird.slave;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/**
 * Heads-up notifications for what needs the slave's attention (a photo request, a new task), posted by
 * {@link KeepAlivePlugin#showAlert} while the app is not in front. Separate high-importance channel, so the ongoing
 * connection notification stays quiet.
 */
final class Alerts {

    static final String CHANNEL_ID = "alerts";
    static final int NOTIFICATION_ID = 0x4843;

    private Alerts() {}

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Requests and tasks", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Photo requests and new tasks from the masters");
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 300, 150, 300 });
        nm.createNotificationChannel(channel);
    }

    static Notification build(Context context, String title, String text) {
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (open == null) open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            2,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_hummingbird)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVibrate(new long[] { 0, 300, 150, 300 })
            .setDefaults(NotificationCompat.DEFAULT_SOUND)
            .build();
    }
}
