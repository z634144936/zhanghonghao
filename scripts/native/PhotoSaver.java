package com.nuansunwa.plugin;

import android.content.ContentValues;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * v68：图片保存到手机相册。
 * - 接收前端传来的 dataUrl（data:image/...;base64,xxx）或 http(s) 图片直链。
 * - Android 10+ 用 MediaStore 写入（无需存储权限）；低版本用 MediaStore insertImage。
 * - 全程不弹权限框，老人无感；失败给出明确 reason，前端可提示。
 */
@CapacitorPlugin(name = "PhotoSaver")
public class PhotoSaver extends Plugin {
    private static final String TAG = "NSW-PhotoSaver";

    @PluginMethod
    public void saveImage(final PluginCall call) {
        String src = call.getString("data");
        if (src == null || src.trim().isEmpty()) {
            call.reject("empty data");
            return;
        }
        final String data = src.trim();
        // 解码放到后台线程，避免阻塞 WebView 主线程
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    byte[] bytes = decodeToBytes(data);
                    if (bytes == null || bytes.length == 0) {
                        call.reject("decode failed");
                        return;
                    }
                    Bitmap bm = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                    if (bm == null) {
                        call.reject("bitmap null");
                        return;
                    }
                    Uri uri = insertToGallery(getContext(), bm);
                    if (uri == null) {
                        call.reject("gallery insert failed");
                        return;
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("uri", uri.toString());
                    call.resolve(ret);
                } catch (Throwable e) {
                    Log.e(TAG, "saveImage error", e);
                    call.reject("save error: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
                }
            }
        }, "ns-photo-save").start();
    }

    /** 把 dataUrl / http(s) URL 转成字节 */
    private byte[] decodeToBytes(String data) throws Exception {
        if (data.startsWith("data:")) {
            int comma = data.indexOf(',');
            if (comma < 0) return null;
            String meta = data.substring(0, comma).toLowerCase(Locale.US);
            String payload = data.substring(comma + 1);
            if (meta.contains(";base64")) {
                return Base64.decode(payload, Base64.DEFAULT);
            }
            // data:image/svg+xml 等纯文本：不处理
            return null;
        }
        if (data.startsWith("http://") || data.startsWith("https://")) {
            HttpURLConnection conn = (HttpURLConnection) new URL(data).openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(12000);
            try {
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) return null;
                InputStream is = conn.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                is.close();
                return bos.toByteArray();
            } finally {
                conn.disconnect();
            }
        }
        // 裸 base64
        try {
            return Base64.decode(data, Base64.DEFAULT);
        } catch (Throwable t) {
            return null;
        }
    }

    /** 写入系统相册，返回 Uri；兼容 Android 5 ~ 14 */
    private Uri insertToGallery(Context ctx, Bitmap bm) {
        String ts = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
        String display = "暖孙娃_" + ts + ".jpg";
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, display);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Android 10+：写 RELATIVE_PATH，无需 WRITE_EXTERNAL_STORAGE
            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/暖孙娃");
            values.put(MediaStore.Images.Media.IS_PENDING, 1);
        }
        Uri uri = null;
        try {
            uri = ctx.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        } catch (Throwable t) {
            Log.e(TAG, "insert failed", t);
        }
        if (uri == null) return null;
        OutputStream os = null;
        try {
            os = ctx.getContentResolver().openOutputStream(uri);
            if (os == null) return null;
            bm.compress(Bitmap.CompressFormat.JPEG, 92, os);
            os.flush();
        } catch (Throwable t) {
            Log.e(TAG, "write failed", t);
            return null;
        } finally {
            if (os != null) { try { os.close(); } catch (Throwable ignored) {} }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Images.Media.IS_PENDING, 0);
                ctx.getContentResolver().update(uri, done, null, null);
            } catch (Throwable ignored) {}
        }
        return uri;
    }
}
