package com.nuansunwa.plugin;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ConcurrentHashMap;

/**
 * v72：带真实进度 + 超时 + 可取消的 OTA 下载插件。
 *
 * 背景：@capgo/capacitor-updater@5.5.1 官方包把 notifyDownload/notifyListeners
 * 写成空方法（return;），原生进度事件全被吞；其 downloadFile 用 URLConnection
 * 且 connect/read 都不设超时，卡在慢源上会无限挂起。表现就是「提示在下载，
 * 但看不到进度、很久不出来」。
 *
 * 本插件自己下载 zip 到本地缓存，进度通过 notifyListeners("progress") 回传 JS，
 * 前端显示真实百分比进度条；下载完返回本地路径，JS 再把 file:// 路径交给 Capgo
 * 的 download() 复用其解压/bundle/next 逻辑（本地读，瞬间完成，不再走网络）。
 *
 * - 连接超时 15s、读取超时 30s、整体 8 分钟硬上限，杜绝无限挂起。
 * - 进度按 1% 或 400ms 节流回传，避免刷屏。
 * - cancel(taskId) 可中断当前下载，供前端换源/超时降级。
 */
@CapacitorPlugin(name = "OtaDownloader")
public class OtaDownloader extends Plugin {
    private static final String TAG = "NSW-OtaDownloader";
    private static final ConcurrentHashMap<String, HttpURLConnection> ACTIVE = new ConcurrentHashMap<>();
    private static final long HARD_TIMEOUT_MS = 8 * 60 * 1000L;

    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url");
        final String name = call.getString("name");
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            call.reject("bad url");
            return;
        }
        final String taskId = (name == null || name.trim().isEmpty())
                ? String.valueOf(System.currentTimeMillis()) : name.trim();

        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    ACTIVE.put(taskId, conn);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) NuansunwaUpdater");

                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 400) throw new IOException("HTTP " + code);
                    long total = conn.getContentLength();

                    File dir = new File(getContext().getCacheDir(), "ota");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("mkdir failed");
                    File dest = new File(dir, safeName(taskId) + ".zip");

                    emit(taskId, 0, 0, total);
                    InputStream is = conn.getInputStream();
                    FileOutputStream fos = new FileOutputStream(dest);
                    byte[] buf = new byte[16384];
                    long loaded = 0;
                    int n;
                    int lastPct = -1;
                    long lastEmit = 0;
                    long started = System.currentTimeMillis();
                    try {
                        while ((n = is.read(buf)) > 0) {
                            fos.write(buf, 0, n);
                            loaded += n;
                            long now = System.currentTimeMillis();
                            if (now - started > HARD_TIMEOUT_MS) {
                                throw new IOException("download too slow / timeout");
                            }
                            int pct = total > 0 ? (int) ((loaded * 100) / total) : -1;
                            if (pct != lastPct || now - lastEmit > 400) {
                                lastPct = pct;
                                lastEmit = now;
                                emit(taskId, pct, loaded, total);
                            }
                        }
                    } finally {
                        try { fos.close(); } catch (Throwable ignored) {}
                        try { is.close(); } catch (Throwable ignored) {}
                    }
                    if (dest.length() < 1024) throw new IOException("file too small");

                    emit(taskId, 100, loaded, total > 0 ? total : loaded);
                    JSObject done = new JSObject();
                    done.put("path", dest.getAbsolutePath());
                    done.put("size", dest.length());
                    call.resolve(done);
                } catch (Throwable e) {
                    String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                    android.util.Log.e(TAG, "download error: " + msg, e);
                    call.reject("download error: " + msg);
                } finally {
                    ACTIVE.remove(taskId);
                    if (conn != null) { try { conn.disconnect(); } catch (Throwable ignored) {} }
                }
            }
        }, "ns-ota-download").start();
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        String taskId = call.getString("taskId");
        HttpURLConnection conn = (taskId == null) ? null : ACTIVE.get(taskId);
        if (conn != null) {
            try { conn.disconnect(); } catch (Throwable ignored) {}
        }
        ACTIVE.remove(taskId);
        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    private void emit(String taskId, int percent, long loaded, long total) {
        try {
            JSObject p = new JSObject();
            p.put("taskId", taskId);
            p.put("percent", percent);
            p.put("loaded", loaded);
            p.put("total", total);
            notifyListeners("progress", p);
        } catch (Throwable ignored) {}
    }

    private static String safeName(String s) {
        return s == null ? "update" : s.replaceAll("[^A-Za-z0-9._-]", "_");
    }
}
