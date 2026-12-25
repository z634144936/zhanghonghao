package com.nuansunwa.plugin;

import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.HashSet;
import java.util.Set;

/**
 * v87：真实照片搜索插件（聊天问答配真实图片，不是手绘插画）。
 * 背景：百度图片搜索接口 image.baidu.com/search/acjson 允许服务端请求，但 CORS 只允许
 * baidu 域，WebView 内 fetch 会因跨域被拦；云端也无文生图接口。故由原生线程代取真实照片 URL，
 * 返回给前端 <img> 直接加载（百度图片 CDN 实测无防盗链，任意 Referer 均 200 image/jpeg）。
 * 全程 try/catch + 超时，任何失败只返回 ok:false，前端降级到本地内置真实照片，绝不崩 App。
 */
@CapacitorPlugin(name = "ImageSearch")
public class ImageSearch extends Plugin {
    private static final String TAG = "NSW-ImageSearch";

    @PluginMethod
    public void search(final PluginCall call) {
        final String query = call.getString("query", "");
        final int limit = Math.min(8, Math.max(1, call.getInt("limit", 6)));
        if (query == null || query.trim().length() == 0) {
            call.resolve(fail("empty_query"));
            return;
        }
        // 后台线程请求，避免阻塞 WebView 主线程
        new Thread(new Runnable() {
            @Override
            public void run() {
                final JSObject result = doSearch(query.trim(), limit);
                try {
                    if (getBridge() != null) {
                        getBridge().executeOnMainThread(new Runnable() {
                            @Override
                            public void run() {
                                try { call.resolve(result); } catch (Throwable ignored) {}
                            }
                        });
                    } else {
                        call.resolve(result);
                    }
                } catch (Throwable e) {
                    try { call.resolve(result); } catch (Throwable ignored) {}
                }
            }
        }, "nsw-image-search").start();
    }

    private static JSObject fail(String reason) {
        JSObject o = new JSObject();
        o.put("ok", false);
        o.put("reason", reason);
        return o;
    }

    private static JSObject doSearch(String query, int limit) {
        HttpURLConnection conn = null;
        try {
            String url = "https://image.baidu.com/search/acjson"
                    + "?tn=resultjson_com&word=" + URLEncoder.encode(query, "UTF-8")
                    + "&pn=0&rn=16&ipn=rj&ct=201326592&fp=result&cl=2&lm=-1"
                    + "&ie=utf-8&oe=utf-8&st=-1&face=0&vs=0&fr=&sf=&pv=0";
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(7000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 12; Pixel 5) AppleWebKit/537.36 "
                            + "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
            conn.setRequestProperty("Referer", "https://image.baidu.com/");
            conn.setRequestProperty("Accept", "application/json, text/plain, */*");
            int code = conn.getResponseCode();
            if (code != 200) return fail("http_" + code);
            byte[] bytes = readAll(conn.getInputStream(), 512 * 1024);
            String body = new String(bytes, "UTF-8");
            // 百度 acjson 偶发非法转义（如 \'），先清洗再解析，避免整次搜图失败
            body = body.replaceAll("\\\\(?![\"\\\\/bfnrtu])", "");
            JSONArray data = new JSONObject(body).optJSONArray("data");
            if (data == null || data.length() == 0) return fail("empty_data");

            JSONArray items = new JSONArray();
            Set<String> seen = new HashSet<String>();
            for (int i = 0; i < data.length() && items.length() < limit; i++) {
                JSONObject d = data.optJSONObject(i);
                if (d == null) continue;
                String u = d.optString("thumbURL", "");
                if (u == null || u.length() == 0) u = d.optString("middleURL", "");
                if (u == null || u.length() == 0) u = d.optString("hoverURL", "");
                if (u == null || u.length() == 0) continue;
                u = u.trim();
                if (!u.startsWith("http://") && !u.startsWith("https://")) continue;
                // 排除 svg/gif 等非照片资源
                String low = u.toLowerCase();
                if (low.contains(".svg") || low.contains(".gif") || low.contains("f=svg")
                        || low.contains("f=gif") || d.optBoolean("is_gif", false)) continue;
                if (!seen.add(u)) continue;
                JSONObject item = new JSONObject();
                item.put("url", u);
                String title = d.optString("fromPageTitleEnc", "");
                if (title == null) title = "";
                item.put("title", title.replace("\n", " ").trim());
                items.put(item);
            }
            if (items.length() == 0) return fail("no_photo_url");
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("query", query);
            ret.put("items", items);
            return ret;
        } catch (Throwable e) {
            Log.w(TAG, "search failed: " + e.getMessage());
            return fail("exception");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
    }

    private static byte[] readAll(InputStream in, int maxBytes) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n, total = 0;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) break;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }
}
