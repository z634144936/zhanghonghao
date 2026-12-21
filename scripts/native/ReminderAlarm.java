package com.nuansunwa.plugin;

import android.app.AlarmManager;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;

/**
 * v80：自写系统闹钟插件，彻底替代一调用就闪退的 @capacitor/local-notifications。
 * - 用 AlarmManager.setExactAndAllowWhileIdle 排程，App 被杀/锁屏/待机照样触发。
 * - 静态 BroadcastReceiver(ReminderAlarmReceiver) 到点发通知并自动重排次日，实现每天循环。
 * - 小图标用系统自带 drawable，绝不用全透明 vector（v76 闪退真凶）。
 * - 全程 try/catch：任何异常只 reject，绝不崩 App——最坏只是闹钟不响。
 * 调用：Capacitor.nativePromise('ReminderAlarm','schedule',{notifications:[...]})
 */
@CapacitorPlugin(name = "ReminderAlarm")
public class ReminderAlarm extends Plugin {
    private static final String TAG = "NSW-ReminderAlarm";
    public static final String ACTION_FIRE = "com.nuansunwa.REMINDER_FIRE";
    public static final String PREFS = "ns_reminder_alarms";
    private static final int NOTIF_PERM_REQ = 2008;

    @PluginMethod
    public void schedule(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) { call.reject("no context"); return; }
            JSArray arr = call.getArray("notifications");
            SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            int count = 0;
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    try {
                        JSONObject o = arr.getJSONObject(i);
                        int id = o.optInt("id", 1000 + i);
                        String title = o.optString("title", "暖孙娃提醒");
                        String body = o.optString("body", "到点啦，点开看看～");
                        JSONObject sch = o.optJSONObject("schedule");
                        String at = (sch != null && sch.has("at")) ? sch.optString("at", "")
                                                                     : o.optString("at", "");
                        long trigger = parseIso(at);
                        if (trigger <= 0) continue;
                        ed.putString("title_" + id, title);
                        ed.putString("body_" + id, body);
                        ed.putLong("trigger_" + id, trigger);
                        setAlarm(ctx, am, id, title, body, trigger);
                        count++;
                    } catch (Throwable one) {
                        Log.w(TAG, "skip one reminder", one);
                    }
                }
            }
            ed.apply();
            requestNotifyPermission();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("count", count);
            call.resolve(ret);
        } catch (Throwable e) {
            Log.e(TAG, "schedule error", e);
            call.reject("schedule error: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) { call.reject("no context"); return; }
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            JSArray ids = call.getArray("ids");
            if (ids != null && am != null) {
                for (int i = 0; i < ids.length(); i++) {
                    try {
                        int id = ids.getInt(i);
                        am.cancel(makePendingIntent(ctx, id, null, null, 0));
                        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                           .remove("title_" + id).remove("body_" + id).remove("trigger_" + id).apply();
                    } catch (Throwable ignored) {}
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable e) {
            Log.e(TAG, "cancel error", e);
            call.reject("cancel error");
        }
    }

    /** 通知权限（Android 13+）：用户点保存时在此交互上下文申请，不阻塞排程，失败静默 */
    private void requestNotifyPermission() {
        try {
            if (Build.VERSION.SDK_INT < 33) return;
            Activity act = (getBridge() != null) ? getBridge().getActivity() : null;
            if (act == null) return;
            if (ContextCompat.checkSelfPermission(act, "android.permission.POST_NOTIFICATIONS")
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(act,
                        new String[]{"android.permission.POST_NOTIFICATIONS"}, NOTIF_PERM_REQ);
            }
        } catch (Throwable e) {
            Log.w(TAG, "request notify permission skipped", e);
        }
    }

    /** 排一个精确闹钟；无精确闹钟权限时降级；全程不抛异常 */
    public static void setAlarm(Context ctx, AlarmManager am, int id, String title, String body, long trigger) {
        try {
            if (am == null) return;
            PendingIntent pi = makePendingIntent(ctx, id, title, body, trigger);
            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    if (am.canScheduleExactAlarms()) {
                        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
                    } else {
                        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
                    }
                } catch (Throwable e) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
                }
            } else if (Build.VERSION.SDK_INT >= 23) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, trigger, pi);
            }
        } catch (Throwable e) {
            Log.e(TAG, "setAlarm error", e);
        }
    }

    public static PendingIntent makePendingIntent(Context ctx, int id, String title, String body, long trigger) {
        Intent in = new Intent(ctx, ReminderAlarmReceiver.class);
        in.setAction(ACTION_FIRE);
        in.putExtra("id", id);
        in.putExtra("title", title != null ? title : "暖孙娃提醒");
        in.putExtra("body", body != null ? body : "到点啦，点开看看～");
        in.putExtra("trigger", trigger);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, id, in, flags);
    }

    /** 解析前端传来的 ISO 时间（UTC），兼容带/不带毫秒 */
    public static long parseIso(String s) {
        if (s == null || s.isEmpty()) return 0;
        String[] fmts = {"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'"};
        for (String f : fmts) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(f, Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                return sdf.parse(s).getTime();
            } catch (Throwable ignored) {}
        }
        return 0;
    }
}
