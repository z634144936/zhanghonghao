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
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * v75：OTA 根治——精简代码包 + assets 本地补齐。
 *
 * 背景（实测铁证）：
 *   更新包 34MB 中 33MB 是 assets（皓皓动画视频/口型/图片），这些资源从 APK 出厂
 *   就内置、OTA 从不修改；真正每次更新的只有 index.html/js/css ≈ 656KB。
 *   让老人为改几行代码在移动网络连续下 34MB → 必然中途断流
 *   （unexpected end of stream on com.android.okhttp.Address，见用户截图）。
 *   换源/超时/进度条都只是打补丁，无法根治。
 *
 * 根治思路：
 *   1) 网络只下发精简代码包（index.html + js + css，~650KB），秒级完成、极难断流。
 *   2) 精简包由 Capgo 从 file:// 本地解压进 bundle 目录（本地操作，瞬间）。
 *   3) 本插件 prepareBundle({id})：把 APK 内置 assets/public/assets 递归复制到
 *      Capgo 的 bundle 目录 getFilesDir()/versions/<id>/assets/。本地复制，毫秒级。
 *   4) JS 调 Capgo next({id}) 切换，下次启动生效。
 *
 * 全程网络传输从 34MB 降到 ~650KB，且 assets 永远用的是 APK 内置的正确版本，
 * 不存在遗漏或版本错配。
 */
@CapacitorPlugin(name = "LiteInstaller")
public class LiteInstaller extends Plugin {

    /* APK 内置 webDir=www，Capacitor 打包后资源位于 assets/public/ */
    private static final String ASSET_ROOT = "public/assets";

    @PluginMethod
    public void prepareBundle(final PluginCall call) {
        final String id = call.getString("id");
        if (id == null || id.trim().isEmpty()) {
            call.reject("missing id");
            return;
        }
        final String safeId = id.replaceAll("[^A-Za-z0-9._-]", "_");
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    // Capgo bundle 目录：getFilesDir()/versions/<id>/
                    File versions = new File(getContext().getFilesDir(), "versions");
                    File bundleDir = new File(versions, safeId);
                    if (!bundleDir.exists()) {
                        throw new IOException("bundle dir not found: " + bundleDir.getAbsolutePath());
                    }
                    File indexHtml = new File(bundleDir, "index.html");
                    if (!indexHtml.exists()) {
                        throw new IOException("index.html missing in bundle");
                    }

                    // 从 APK 内置 assets/public/assets 递归复制到 bundle/assets
                    File targetAssets = new File(bundleDir, "assets");
                    int copied = copyAssetFolder(ASSET_ROOT, targetAssets);

                    JSObject res = new JSObject();
                    res.put("ok", true);
                    res.put("id", safeId);
                    res.put("filesCopied", copied);
                    res.put("path", bundleDir.getAbsolutePath());
                    call.resolve(res);
                } catch (Throwable e) {
                    String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                    android.util.Log.e("NSW-LiteInstaller", "prepareBundle error: " + msg, e);
                    call.reject("prepare error: " + msg);
                }
            }
        }, "ns-lite-install").start();
    }

    /** 递归复制 assets 下的一个目录到目标文件系统目录，返回复制的文件数 */
    private int copyAssetFolder(String assetPath, File destDir) throws IOException {
        String[] children;
        try {
            children = getContext().getAssets().list(assetPath);
        } catch (IOException e) {
            children = null;
        }
        if (children == null || children.length == 0) {
            // 是文件
            File parent = destDir.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                throw new IOException("mkdir failed: " + parent);
            }
            copyAssetFile(assetPath, destDir);
            return 1;
        }
        // 是目录
        if (!destDir.exists() && !destDir.mkdirs()) {
            throw new IOException("mkdir failed: " + destDir);
        }
        int count = 0;
        for (String child : children) {
            // 跳过 Android 构建产生的隐藏文件
            if (child.startsWith(".") || child.equals("__MACOSX")) continue;
            String subAsset = assetPath.isEmpty() ? child : (assetPath + "/" + child);
            count += copyAssetFolder(subAsset, new File(destDir, child));
        }
        return count;
    }

    private void copyAssetFile(String assetPath, File dest) throws IOException {
        InputStream in = null;
        OutputStream out = null;
        try {
            in = getContext().getAssets().open(assetPath);
            out = new FileOutputStream(dest);
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
        } finally {
            if (out != null) { try { out.close(); } catch (Throwable ignored) {} }
            if (in != null) { try { in.close(); } catch (Throwable ignored) {} }
        }
    }

    /** 诊断：返回 APK 内置 assets 文件数，供前端判断补齐是否完整 */
    @PluginMethod
    public void builtinAssetCount(final PluginCall call) {
        try {
            int count = countAssets(ASSET_ROOT);
            JSObject res = new JSObject();
            res.put("count", count);
            call.resolve(res);
        } catch (Throwable e) {
            call.reject("count error: " + e.getMessage());
        }
    }

    private int countAssets(String assetPath) throws IOException {
        String[] children = getContext().getAssets().list(assetPath);
        if (children == null || children.length == 0) return 1;
        int count = 0;
        for (String child : children) {
            if (child.startsWith(".") || child.equals("__MACOSX")) continue;
            String sub = assetPath.isEmpty() ? child : (assetPath + "/" + child);
            count += countAssets(sub);
        }
        return count;
    }
}
