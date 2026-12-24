package com.nuansunwa.plugin;

import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * v85：自写定位插件，替代 APK 里从未注册过的 window.Geolocation。
 * 真因：本项目未打包 @capacitor/geolocation 的 web 绑定（index.html 注释明确写明
 * "APK 内未打包 capacitor.js，window.Capacitor 不存在"），js/apk.js 里依赖的
 * global.Geolocation 恒 undefined，导致 sosWithLocation() 永远返回空，
 * 云端 9 条 SOS 全是纯文本、没有任何位置。
 * 本插件直接走 Capacitor.nativePromise('LocationFix','getLocation',{})，
 * 用系统 LocationManager（GPS + 网络）取真实经纬度，转 GCJ-02（腾讯地图/wx.openLocation 坐标系）。
 * 全程 try/catch，任何失败只返回 ok:false，绝不崩 App。
 */
@CapacitorPlugin(name = "LocationFix")
public class LocationFix extends Plugin {
    private static final String TAG = "NSW-LocationFix";
    private static final int LOC_PERM_REQ = 3007;

    @PluginMethod
    public void getLocation(final PluginCall call) {
        final Context ctx = getContext();
        final JSObject fail = new JSObject();
        fail.put("ok", false);
        fail.put("reason", "position_unavailable");
        if (ctx == null) {
            call.resolve(fail);
            return;
        }
        // 后台线程执行，避免阻塞 WebView 主线程
        new Thread(new Runnable() {
            @Override
            public void run() {
                JSObject ret = null;
                try {
                    if (!hasLocationPermission(ctx)) {
                        requestLocationPermission();
                        // 等用户点允许/拒绝，最多 15 秒
                        for (int i = 0; i < 75 && !hasLocationPermission(ctx); i++) {
                            Thread.sleep(200);
                        }
                    }
                    if (!hasLocationPermission(ctx)) {
                        JSObject r = new JSObject();
                        r.put("ok", false);
                        r.put("reason", "no_permission");
                        call.resolve(r);
                        return;
                    }
                    ret = locate(ctx);
                } catch (Throwable e) {
                    Log.w(TAG, "getLocation error", e);
                    JSObject r = new JSObject();
                    r.put("ok", false);
                    r.put("reason", "exception");
                    call.resolve(r);
                    return;
                }
                call.resolve(ret != null ? ret : fail);
            }
        }, "ns-location-fix").start();
    }

    private boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestLocationPermission() {
        try {
            final android.app.Activity act = getActivity();
            if (act == null) return;
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    try {
                        ActivityCompat.requestPermissions(act, new String[]{
                                android.Manifest.permission.ACCESS_FINE_LOCATION,
                                android.Manifest.permission.ACCESS_COARSE_LOCATION
                        }, LOC_PERM_REQ);
                    } catch (Throwable e) {
                        Log.w(TAG, "requestPermissions failed", e);
                    }
                }
            });
        } catch (Throwable e) {
            Log.w(TAG, "requestLocationPermission failed", e);
        }
    }

    private JSObject locate(Context ctx) {
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return null;
        Location best = null;
        long now = System.currentTimeMillis();
        try {
            boolean gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            boolean netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            if (gpsOn) best = pick(best, lm.getLastKnownLocation(LocationManager.GPS_PROVIDER), now);
            if (netOn) best = pick(best, lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER), now);
            // 缓存位置超过 3 分钟就重新实时取一次
            if (best != null && now - best.getTime() < 180000L) {
                return toResult(best);
            }
        } catch (Throwable e) {
            Log.w(TAG, "lastKnownLocation failed", e);
        }

        final AtomicReference<Location> holder = new AtomicReference<Location>(best);
        final CountDownLatch latch = new CountDownLatch(1);
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (location != null) {
                    holder.set(location);
                    latch.countDown();
                }
            }
            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override
            public void onProviderEnabled(String provider) {}
            @Override
            public void onProviderDisabled(String provider) {}
        };
        try {
            // 后台线程没有 Looper，必须显式指定主线程 Looper，否则真机抛
            // "Can't create handler inside thread that has not called Looper.prepare()"
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }
            latch.await(9, TimeUnit.SECONDS);
        } catch (Throwable e) {
            Log.w(TAG, "requestLocationUpdates failed", e);
        } finally {
            try { lm.removeUpdates(listener); } catch (Throwable e) {}
        }
        Location finalLoc = holder.get();
        return finalLoc != null ? toResult(finalLoc) : null;
    }

    private Location pick(Location a, Location b, long now) {
        if (b == null) return a;
        if (a == null) return b;
        if (now - b.getTime() > 300000L && now - a.getTime() <= 300000L) return a;
        if (now - a.getTime() > 300000L && now - b.getTime() <= 300000L) return b;
        return b.getAccuracy() < a.getAccuracy() ? b : a;
    }

    private JSObject toResult(Location loc) {
        double lat = loc.getLatitude();
        double lon = loc.getLongitude();
        // 中国境内把 GPS 的 WGS-84 转成 GCJ-02，与腾讯地图 URI / 小程序 wx.openLocation 一致
        if (!outOfChina(lat, lon)) {
            double[] gcj = wgs84ToGcj02(lat, lon);
            lat = gcj[0];
            lon = gcj[1];
        }
        JSObject o = new JSObject();
        o.put("ok", true);
        o.put("lat", lat);
        o.put("lon", lon);
        o.put("accuracy", loc.getAccuracy());
        o.put("provider", loc.getProvider());
        o.put("time", loc.getTime());
        o.put("coordType", "gcj02");
        return o;
    }

    private static boolean outOfChina(double lat, double lon) {
        return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
    }

    private static double[] wgs84ToGcj02(double lat, double lon) {
        double a = 6378245.0;
        double ee = 0.00669342162296594323;
        double dLat = transformLat(lon - 105.0, lat - 35.0);
        double dLon = transformLon(lon - 105.0, lat - 35.0);
        double radLat = lat / 180.0 * Math.PI;
        double magic = Math.sin(radLat);
        magic = 1 - ee * magic * magic;
        double sqrtMagic = Math.sqrt(magic);
        dLat = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
        dLon = (dLon * 180.0) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
        return new double[]{lat + dLat, lon + dLon};
    }

    private static double transformLat(double x, double y) {
        double ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y
                + 0.2 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin(y / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (160.0 * Math.sin(y / 12.0 * Math.PI) + 320 * Math.sin(y * Math.PI / 30.0)) * 2.0 / 3.0;
        return ret;
    }

    private static double transformLon(double x, double y) {
        double ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y
                + 0.1 * Math.sqrt(Math.abs(x));
        ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
        ret += (20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin(x / 3.0 * Math.PI)) * 2.0 / 3.0;
        ret += (150.0 * Math.sin(x / 12.0 * Math.PI) + 300.0 * Math.sin(x / 30.0 * Math.PI)) * 2.0 / 3.0;
        return ret;
    }
}
