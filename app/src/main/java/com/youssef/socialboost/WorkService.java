package com.youssef.socialboost;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

/** Keeps encoding alive while the screen is off or another app is open, and shows progress. */
public class WorkService extends Service {
    private static final String CHANNEL = "work";
    private static final int ID = 1;
    private static volatile boolean running;
    private PowerManager.WakeLock lock;

    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    static void show(Context c, String text, int percent) {
        MAIN.removeCallbacksAndMessages(null);
        if (running) {
            c.getSystemService(NotificationManager.class).notify(ID, build(c, text, percent));
        } else {
            c.startForegroundService(new Intent(c, WorkService.class).putExtra("text", text).putExtra("percent", percent));
        }
    }

    /** Android crashes an app that stops a foreground service before it has fully started, so a very short job waits a moment. */
    static void hide(Context c) {
        Context app = c.getApplicationContext();
        MAIN.removeCallbacksAndMessages(null);
        MAIN.postDelayed(() -> app.stopService(new Intent(app, WorkService.class)), running ? 0 : 2000);
    }

    private static Notification build(Context c, String text, int percent) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Progress", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_stat).setContentTitle("Optimizing").setContentText(text)
                .setProgress(100, percent, false).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open).build();
    }

    @Override public int onStartCommand(Intent i, int flags, int startId) {
        String text = i == null ? "" : i.getStringExtra("text");
        startForeground(ID, build(this, text, i == null ? 0 : i.getIntExtra("percent", 0)), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        running = true;
        if (lock == null) {
            lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SocialBoost:work");
            lock.acquire(6 * 60 * 60 * 1000L);
        }
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        running = false;
        if (lock != null && lock.isHeld()) lock.release();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }
}
