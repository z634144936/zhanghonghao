package com.nuansunwa.plugin;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/**
 * v80：系统闹钟到点唤醒的广播接收器（静态注册在 Manifest，App 被杀也能收到）。
 * - 收到广播 → 弹系统通知（响铃+震动，走系统默认声音，像闹钟一样）。
 * - 读 SharedPreferences 里该提醒的时间 → 自动排第二天，实现每天循环。
 * - 全程 try/catch：任何异常都不崩进程。
 */
public class ReminderAlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "NSW-ReminderReceiver";
    private static final String CHANNEL_ID = "ns_reminder_alarm";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        try {
            if (ctx == null || intent == null) return;
            int id = intent.getIntExtra("id", 1000);
            String title = intent.getStringExtra("title");
            String body = intent.getStringExtra("body");
            long trigger = intent.getLongExtra("trigger", 0);
            if (title == null || title.isEmpty()) title = "暖孙娃提醒";
            if (body == null || body.isEmpty()) body = "到点啦，点开看看～";

            showNotification(ctx, id, title, body);
            scheduleNextDay(ctx, id, title, body, trigger);
        } catch (Throwable e) {
            Log.e(TAG, "onReceive error", e);
        }
    }

    /** 弹通知：Android 8+ 高重要级渠道（默认响铃+震动），小图标用系统自带 drawable */
    private void showNotification(Context ctx, int id, String title, String body) {
        try {
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                try {
                    NotificationChannel ch = new NotificationChannel(
                            CHANNEL_ID, "暖孙娃提醒", NotificationManager.IMPORTANCE_HIGH);
                    ch.setDescription("吃药、喝水等提醒到点响铃");
                    ch.enableVibration(true);
                    nm.createNotificationChannel(ch);
                } catch (Throwable ignored) {}
            }
            Notification.Builder b = (Build.VERSION.SDK_INT >= 26)
                    ? new Notification.Builder(ctx, CHANNEL_ID)
                    : new Notification.Builder(ctx);
            // 用系统自带小图标，绝不用全透明 vector（v76 闪退真凶）
            b.setSmallIcon(android.R.drawable.ic_dialog_info)
             .setContentTitle(title)
             .setContentText(body)
             .setAutoCancel(true)
             .setDefaults(Notification.DEFAULT_ALL);
            // 点通知打开 App
            try {
                Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
                if (open != null) {
                    int fl = PendingIntent.FLAG_UPDATE_CURRENT;
                    if (Build.VERSION.SDK_INT >= 23) fl |= PendingIntent.FLAG_IMMUTABLE;
                    b.setContentIntent(PendingIntent.getActivity(ctx, id, open, fl));
                }
            } catch (Throwable ignored) {}
            nm.notify(id, b.build());
        } catch (Throwable e) {
            Log.e(TAG, "showNotification error", e);
        }
    }

    /** 自动排第二天同一时间，实现每天循环（App 被杀也能持续） */
    private void scheduleNextDay(Context ctx, int id, String title, String body, long trigger) {
        try {
            if (trigger <= 0) {
                SharedPreferencesSafe p = new SharedPreferencesSafe(ctx);
                trigger = p.getLong("trigger_" + id, 0);
                String t = p.getString("title_" + id, title);
                String b = p.getString("body_" + id, body);
                if (t != null && !t.isEmpty()) title = t;
                if (b != null && !b.isEmpty()) body = b;
            }
            if (trigger <= 0) return;
            long next = trigger + 24L * 60 * 60 * 1000;
            long guard = System.currentTimeMillis() + 60 * 1000;
            while (next <= guard) next += 24L * 60 * 60 * 1000;
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            ReminderAlarm.setAlarm(ctx, am, id, title, body, next);
        } catch (Throwable e) {
            Log.e(TAG, "scheduleNextDay error", e);
        }
    }

    /** 极简 SharedPreferences 包装，避免额外 import 出错 */
    private static class SharedPreferencesSafe {
        private final android.content.SharedPreferences sp;
        SharedPreferencesSafe(Context ctx) {
            sp = ctx.getSharedPreferences(ReminderAlarm.PREFS, Context.MODE_PRIVATE);
        }
        long getLong(String k, long def) { try { return sp.getLong(k, def); } catch (Throwable e) { return def; } }
        String getString(String k, String def) { try { return sp.getString(k, def); } catch (Throwable e) { return def; } }
    }
}
