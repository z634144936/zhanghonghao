package com.nuansunwa.plugin;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * v85：自写定位插件，替代 APK 里从未注册过的 window.Geolocation。
 * v92：前端增加 GCJ-02→WGS-84 反算 + 逆地理编码具体地址。
 * v93：真机定位加固——放宽 lastKnown 缓存到 15 分钟、覆盖 GPS/网络/被动三 provider、
 *      等待期间每秒轮询 lastKnown（应对国产 ROM 不触发 listener 回调）、返回权限/GPS 开关
 *      诊断字段、返回 WGS-84 原始坐标、尝试系统 Geocoder 取中文地址，并新增 openSettings。
 *      前端在原生拿不到坐标时还有 IP 定位兜底，绝不出现"完全没位置"。
 * v96：新增 openMap——像微信/QQ 一样用地图 App 私有 scheme 直接唤起腾讯/高德/百度地图
 *      定位到目标点或一键导航，避免 ACTION_VIEW(https) 弹出「使用以下方式打开」浏览器选择器。
 */
@CapacitorPlugin(name = "LocationFix")
public class LocationFix extends Plugin {
    private static final String TAG = "NSW-LocationFix";
    private static final int LOC_PERM_REQ = 3007;

    @PluginMethod
    public void getLocation(final PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            call.resolve(diag(new JSObject(), "no_context", ctx));
            return;
        }
        // 后台线程执行，避免阻塞 WebView 主线程
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    boolean hasPerm = hasLocationPermission(ctx);
                    if (!hasPerm) {
                        requestLocationPermission();
                        // 等用户点允许/拒绝，最多 20 秒
                        for (int i = 0; i < 100 && !hasLocationPermission(ctx); i++) {
                            Thread.sleep(200);
                        }
                        hasPerm = hasLocationPermission(ctx);
                    }
                    if (!hasPerm) {
                        call.resolve(diag(new JSObject(), "no_permission", ctx));
                        return;
                    }
                    JSObject ret = locate(ctx);
                    call.resolve(ret != null ? ret : diag(new JSObject(), "position_unavailable", ctx));
                } catch (Throwable e) {
                    Log.w(TAG, "getLocation error", e);
                    call.resolve(diag(new JSObject(), "exception", ctx));
                }
            }
        }, "ns-location-fix").start();
    }

    /* v94：打开「暖孙娃」应用详情页（权限页），老人可在此直接看到并开启「位置信息」权限。
       比 ACTION_LOCATION_SOURCE_SETTINGS（仅有定位总开关、国产 ROM 常不列单应用）更符合实际授权入口。 */
    @PluginMethod
    public void openSettings(final PluginCall call) {
        try {
            final Context ctx = getContext();
            if (ctx == null) { call.resolve(diag(new JSObject(), "no_context", ctx)); return; }
            Intent it = null;
            try {
                it = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName()));
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(it);
            } catch (Throwable e1) {
                Log.w(TAG, "openAppDetails failed, fallback to location settings", e1);
                Intent it2 = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                it2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(it2);
            }
            JSObject ok = new JSObject(); ok.put("ok", true);
            call.resolve(ok);
        } catch (Throwable e) {
            Log.w(TAG, "openSettings failed", e);
            JSObject r = new JSObject(); r.put("ok", false); r.put("reason", "cannot_open_settings");
            call.resolve(r);
        }
    }

    /* v96：像微信/QQ 一样直接唤起导航地图 App，不弹「使用以下方式打开」浏览器选择器。
       按优先级尝试已安装的地图 App 私有 scheme：
         腾讯地图 qqmap://（微信/QQ 同系，GCJ-02）→ 高德 androidamap://（GCJ-02）
         → 百度 baidumap://（BD-09，先做偏移转换）→ geo: → 腾讯地图网页兜底。
       mode=view 打开点位详情（地图 App 内自带「到这去/导航」按钮），
       mode=navi 直接发起驾车导航路线。
       入参 lat/lon 为 GCJ-02（与消息里的坐标、小程序 wx.openLocation 一致）。 */
    @PluginMethod
    public void openMap(final PluginCall call) {
        try {
            final Context ctx = getContext();
            if (ctx == null) { call.resolve(noMapResult("no_context")); return; }
            final Double latObj = call.getDouble("lat");
            final Double lonObj = call.getDouble("lon");
            if (latObj == null || lonObj == null) { call.resolve(noMapResult("bad_coord")); return; }
            final double lat = latObj;
            final double lon = lonObj;
            if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) < 0.01 || Math.abs(lon) < 0.01) {
                call.resolve(noMapResult("bad_coord")); return;
            }
            final String title = Uri.encode(call.getString("title", "老人位置"));
            final String addr = Uri.encode(call.getString("address", ""));
            final boolean navi = "navi".equals(call.getString("mode", "view"));
            final double[] bd = gcj02ToBd09(lat, lon);
            final String bdLat = String.format(java.util.Locale.US, "%.6f", bd[0]);
            final String bdLon = String.format(java.util.Locale.US, "%.6f", bd[1]);

            String[] candidates = new String[]{
                navi
                    ? "qqmap://map/routeplan?type=drive&to=" + title + "&tocoord=" + lat + "," + lon + "&referer=nuansunwa"
                    : "qqmap://map/marker?marker=coord:" + lat + "," + lon + ";title:" + title + ";addr:" + addr + "&referer=nuansunwa",
                navi
                    ? "androidamap://navi?sourceApplication=nuansunwa&poiname=" + title + "&lat=" + lat + "&lon=" + lon + "&dev=0&style=2"
                    : "androidamap://viewMap?sourceApplication=nuansunwa&poiname=" + title + "&lat=" + lat + "&lon=" + lon + "&dev=0",
                navi
                    ? "baidumap://map/direction?destination=latlng:" + bdLat + "," + bdLon + "|name:" + title + "&mode=driving&src=nuansunwa"
                    : "baidumap://map/marker?location=" + bdLat + "," + bdLon + "&title=" + title + "&content=" + addr + "&src=nuansunwa",
                "geo:" + lat + "," + lon + "?q=" + lat + "," + lon + "(" + title + ")"
            };
            String used = "fallback_web";
            for (String u : candidates) {
                try {
                    Intent it = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
                    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (it.resolveActivity(ctx.getPackageManager()) != null) {
                        ctx.startActivity(it);
                        used = u.substring(0, u.indexOf("://"));
                        break;
                    }
                } catch (Throwable e) {
                    Log.w(TAG, "openMap candidate failed: " + u, e);
                }
            }
            if ("fallback_web".equals(used)) {
                String web = "https://apis.map.qq.com/uri/v1/marker?marker=coord:" + lat + "," + lon + ";title:" + title;
                Intent it = new Intent(Intent.ACTION_VIEW, Uri.parse(web));
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(it);
            }
            JSObject r = new JSObject();
            r.put("ok", true);
            r.put("by", used);
            r.put("mode", navi ? "navi" : "view");
            call.resolve(r);
        } catch (Throwable e) {
            Log.w(TAG, "openMap failed", e);
            call.resolve(noMapResult("cannot_open_map"));
        }
    }

    private JSObject noMapResult(String reason) {
        JSObject r = new JSObject();
        r.put("ok", false);
        r.put("reason", reason);
        return r;
    }

    /* GCJ-02 → BD-09（百度地图坐标系），供 baidumap:// URI 使用 */
    private static double[] gcj02ToBd09(double lat, double lon) {
        double x = lon, y = lat;
        double z = Math.sqrt(x * x + y * y) + 0.00002 * Math.sin(y * Math.PI * 3000.0 / 180.0);
        double theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * Math.PI * 3000.0 / 180.0);
        return new double[]{ z * Math.sin(theta) + 0.006, z * Math.cos(theta) + 0.0065 };
    }

    /* 附加诊断字段，便于前端提示用户具体该怎么处理 */
    private JSObject diag(JSObject o, String reason, Context ctx) {
        o.put("ok", false);
        o.put("reason", reason);
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            o.put("gpsEnabled", lm != null && lm.isProviderEnabled(LocationManager.GPS_PROVIDER));
            o.put("netEnabled", lm != null && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
            o.put("hasPermission", hasLocationPermission(ctx));
        } catch (Throwable e) {}
        return o;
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
        long now = System.currentTimeMillis();
        boolean gpsOn = false, netOn = false;
        Location best = null;
        try {
            gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            boolean passiveOn = lm.isProviderEnabled(LocationManager.PASSIVE_PROVIDER);
            // 无条件读取三个 provider 的最后已知位置（部分 ROM 即使开关显示关闭也有有效缓存）
            best = pick(best, safeLast(lm, LocationManager.GPS_PROVIDER), now);
            best = pick(best, safeLast(lm, LocationManager.NETWORK_PROVIDER), now);
            if (passiveOn) best = pick(best, safeLast(lm, LocationManager.PASSIVE_PROVIDER), now);
            // 15 分钟内的缓存直接用，避免室内/无信号时干等超时
            if (best != null && now - best.getTime() < 900000L) {
                return toResult(ctx, best, gpsOn, netOn);
            }
        } catch (Throwable e) {
            Log.w(TAG, "lastKnownLocation failed", e);
        }

        final AtomicReference<Location> holder = new AtomicReference<Location>(best);
        final LocationManager fm = lm;
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (location != null) holder.set(location);
            }
            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}
            @Override
            public void onProviderEnabled(String provider) {}
            @Override
            public void onProviderDisabled(String provider) {}
        };
        try {
            if (netOn) fm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            if (gpsOn) fm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            if (!netOn && !gpsOn && fm.isProviderEnabled(LocationManager.PASSIVE_PROVIDER)) {
                fm.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }
            // 最多等 12 秒，且每秒轮询一次 lastKnown（国产 ROM 常不触发 listener 但会更新 lastKnown）
            for (int i = 0; i < 12; i++) {
                Location fresh = pick(
                        safeLast(fm, LocationManager.NETWORK_PROVIDER),
                        safeLast(fm, LocationManager.GPS_PROVIDER), System.currentTimeMillis());
                if (fresh != null) holder.set(pick(holder.get(), fresh, System.currentTimeMillis()));
                Location cur = holder.get();
                if (cur != null && System.currentTimeMillis() - cur.getTime() < 900000L && cur.getAccuracy() <= 200f) {
                    break;
                }
                Thread.sleep(1000);
            }
        } catch (Throwable e) {
            Log.w(TAG, "requestLocationUpdates failed", e);
        } finally {
            try { fm.removeUpdates(listener); } catch (Throwable e) {}
        }
        // 即便只有陈旧缓存，也优先返回，好过完全没位置
        Location finalLoc = holder.get();
        return finalLoc != null ? toResult(ctx, finalLoc, gpsOn, netOn) : null;
    }

    private Location safeLast(LocationManager lm, String provider) {
        try { return lm.getLastKnownLocation(provider); } catch (Throwable e) { return null; }
    }

    private Location pick(Location a, Location b, long now) {
        if (b == null) return a;
        if (a == null) return b;
        if (now - b.getTime() > 300000L && now - a.getTime() <= 300000L) return a;
        if (now - a.getTime() > 300000L && now - b.getTime() <= 300000L) return b;
        if (b.getTime() > a.getTime() + 60000L) return b; // 明显更新的优先
        return b.getAccuracy() < a.getAccuracy() ? b : a;
    }

    private JSObject toResult(Context ctx, Location loc, boolean gpsOn, boolean netOn) {
        double latWgs = loc.getLatitude();
        double lonWgs = loc.getLongitude();
        double lat = latWgs, lon = lonWgs;
        // 中国境内把 GPS 的 WGS-84 转成 GCJ-02，与腾讯地图 URI / 小程序 wx.openLocation 一致
        if (!outOfChina(lat, lon)) {
            double[] gcj = wgs84ToGcj02(lat, lon);
            lat = gcj[0];
            lon = gcj[1];
        }
        JSObject o = new JSObject();
        o.put("ok", true);
        o.put("reason", "ok");
        o.put("lat", lat);
        o.put("lon", lon);
        o.put("latWgs", latWgs);
        o.put("lonWgs", lonWgs);
        o.put("accuracy", loc.getAccuracy());
        o.put("provider", loc.getProvider());
        o.put("time", loc.getTime());
        o.put("coordType", "gcj02");
        o.put("gpsEnabled", gpsOn);
        o.put("netEnabled", netOn);
        o.put("hasPermission", true);
        // 尝试系统 Geocoder 取中文地址（部分机型可用，失败交给前端逆地理编码/IP 兜底）
        try {
            if (Geocoder.isPresent()) {
                Geocoder geocoder = new Geocoder(ctx, Locale.CHINA);
                List<Address> list = geocoder.getFromLocation(latWgs, lonWgs, 1);
                if (list != null && !list.isEmpty()) {
                    Address a = list.get(0);
                    StringBuilder sb = new StringBuilder();
                    if (a.getAdminArea() != null) sb.append(a.getAdminArea());
                    if (a.getSubAdminArea() != null) sb.append(a.getSubAdminArea());
                    if (a.getLocality() != null) sb.append(a.getLocality());
                    if (a.getSubLocality() != null) sb.append(a.getSubLocality());
                    if (a.getThoroughfare() != null) sb.append(a.getThoroughfare());
                    if (a.getFeatureName() != null) sb.append(a.getFeatureName());
                    if (sb.length() > 0) o.put("address", sb.toString());
                }
            }
        } catch (Throwable e) {
            Log.w(TAG, "Geocoder failed", e);
        }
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
