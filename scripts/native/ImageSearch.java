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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * v88：真实照片搜索插件（双图源：Bing 图片 + 百度图片）。
 * 背景：云端无文生图接口；WebView 直连图库有 CORS 限制，故由原生线程代取真实照片 URL 与标题。
 * 返回给前端后再做严格相关性打分，只显示与回答内容对得上的照片，宁可无图不可错图。
 * 全程 try/catch + 超时，任何失败只返回 ok:false，前端不显示图，绝不崩 App。
 */
@CapacitorPlugin(name = "ImageSearch")
public class ImageSearch extends Plugin {
    private static final String TAG = "NSW-ImageSearch";
    private static final Pattern BING_M = Pattern.compile("m=\"(\\{[^\"]*\\})\"");
    private static final String UA = "Mozilla/5.0 (Linux; Android 12; Pixel 5) AppleWebKit/537.36 "
            + "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

    @PluginMethod
    public void search(final PluginCall call) {
        final String query = call.getString("query", "");
        final int limit = Math.min(8, Math.max(1, call.getInt("limit", 6)));
        if (query == null || query.trim().length() == 0) {
            call.resolve(fail("empty_query"));
            return;
        }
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

    /** v90：Bing 与百度并发抓取，避免真机移动网络下前一源超时拖垮后一源（旧版串行最长 26s，前端 9s 就放弃了） */
    private static JSObject doSearch(final String query, final int limit) {
        final JSONArray bingItems = new JSONArray();
        final JSONArray baiduItems = new JSONArray();
        final int[] bingCount = new int[1], baiduCount = new int[1];
        final CountDownLatch latch = new CountDownLatch(2);
        new Thread(new Runnable() {
            @Override public void run() {
                try { bingCount[0] = searchBing(query, limit, bingItems, new HashSet<String>()); }
                catch (Throwable e) { Log.w(TAG, "bing failed: " + e.getMessage()); }
                finally { latch.countDown(); }
            }
        }, "nsw-img-bing").start();
        new Thread(new Runnable() {
            @Override public void run() {
                try { baiduCount[0] = searchBaidu(query, limit, baiduItems, new HashSet<String>()); }
                catch (Throwable e) { Log.w(TAG, "baidu failed: " + e.getMessage()); }
                finally { latch.countDown(); }
            }
        }, "nsw-img-baidu").start();
        try { latch.await(9, TimeUnit.SECONDS); } catch (Throwable ignored) {}

        JSONArray items = new JSONArray();
        Set<String> seen = new HashSet<String>();
        appendUnique(items, seen, bingItems);
        appendUnique(items, seen, baiduItems);
        if (items.length() == 0) return fail("no_photo_url");
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("query", query);
        ret.put("items", items);
        ret.put("bing", bingCount[0]);
        ret.put("baidu", baiduCount[0]);
        return ret;
    }

    private static void appendUnique(JSONArray out, Set<String> seen, JSONArray src) {
        for (int i = 0; i < src.length(); i++) {
            JSONObject it = src.optJSONObject(i);
            if (it == null) continue;
            String u = it.optString("url", "");
            if (u == null || u.length() == 0 || !seen.add(u)) continue;
            out.put(it);
        }
    }

    /** Bing 图片：中文实物/场景质量高，且自带原始标题，便于前端严格过滤 */
    private static int searchBing(String query, int limit, JSONArray out, Set<String> seen) throws Exception {
        String url = "https://www.cn.bing.com/images/async?q=" + URLEncoder.encode(query, "UTF-8")
                + "&first=0&count=24&mmasync=1";
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(4000);
        conn.setReadTimeout(5000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", UA);
        conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,*/*");
        try {
            if (conn.getResponseCode() != 200) return 0;
            String body = new String(readAll(conn.getInputStream(), 1024 * 1024), "UTF-8");
            Matcher m = BING_M.matcher(body);
            int added = 0;
            while (m.find() && added < limit) {
                try {
                    JSONObject d = new JSONObject(unescape(m.group(1)));
                    String turl = cleanUrl(d.optString("turl", ""));
                    String murl = cleanUrl(d.optString("murl", ""));
                    String u = turl.length() > 0 ? turl : murl;
                    if (!isPhotoUrl(u)) continue;
                    if (!seen.add(u)) continue;
                    String title = d.optString("t", "");
                    if (title == null || title.trim().length() == 0) title = d.optString("desc", "");
                    JSONObject item = new JSONObject();
                    item.put("url", u);
                    item.put("alt", turl.length() > 0 ? murl : "");
                    item.put("title", title == null ? "" : title.replace("\n", " ").trim());
                    item.put("source", "bing");
                    out.put(item);
                    added++;
                } catch (Throwable ignored) {}
            }
            return added;
        } finally {
            try { conn.disconnect(); } catch (Throwable ignored) {}
        }
    }

    /** 百度图片：补充源，覆盖中文家常菜/生活场景 */
    private static int searchBaidu(String query, int limit, JSONArray out, Set<String> seen) throws Exception {
        String url = "https://image.baidu.com/search/acjson"
                + "?tn=resultjson_com&word=" + URLEncoder.encode(query, "UTF-8")
                + "&pn=0&rn=16&ipn=rj&ct=201326592&fp=result&cl=2&lm=-1"
                + "&ie=utf-8&oe=utf-8&st=-1&face=0&vs=0&fr=&sf=&pv=0";
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(4000);
        conn.setReadTimeout(5000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", UA);
        conn.setRequestProperty("Referer", "https://image.baidu.com/");
        conn.setRequestProperty("Accept", "application/json, text/plain, */*");
        try {
            if (conn.getResponseCode() != 200) return 0;
            String body = new String(readAll(conn.getInputStream(), 512 * 1024), "UTF-8");
            // 百度 acjson 偶发非法转义（如 \'），先清洗再解析
            body = body.replaceAll("\\\\(?![\"\\\\/bfnrtu])", "");
            JSONArray data = new JSONObject(body).optJSONArray("data");
            if (data == null || data.length() == 0) return 0;
            int added = 0;
            for (int i = 0; i < data.length() && added < limit; i++) {
                JSONObject d = data.optJSONObject(i);
                if (d == null) continue;
                String u = d.optString("thumbURL", "");
                if (u == null || u.length() == 0) u = d.optString("middleURL", "");
                if (u == null || u.length() == 0) u = d.optString("hoverURL", "");
                u = cleanUrl(u);
                if (!isPhotoUrl(u) || d.optBoolean("is_gif", false)) continue;
                if (!seen.add(u)) continue;
                String title = d.optString("fromPageTitleEnc", "");
                JSONObject item = new JSONObject();
                item.put("url", u);
                item.put("alt", "");
                item.put("title", title == null ? "" : title.replace("\n", " ").trim());
                item.put("source", "baidu");
                out.put(item);
                added++;
            }
            return added;
        } finally {
            try { conn.disconnect(); } catch (Throwable ignored) {}
        }
    }

    private static String cleanUrl(String s) {
        if (s == null) return "";
        return s.replace("&amp;", "&").trim();
    }

    private static boolean isPhotoUrl(String u) {
        if (u == null || (!u.startsWith("http://") && !u.startsWith("https://"))) return false;
        String low = u.toLowerCase();
        return low.indexOf(".svg") < 0 && low.indexOf(".gif") < 0
                && low.indexOf("f=svg") < 0 && low.indexOf("f=gif") < 0;
    }

    private static String unescape(String s) {
        if (s == null) return "";
        return s.replace("&quot;", "\"").replace("&amp;", "&")
                .replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">");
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
