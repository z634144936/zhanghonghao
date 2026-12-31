# -*- coding: utf-8 -*-
"""CI 构建时注入原生语音插件 NativeVoice 到 Capacitor 生成的 android 工程。
android/ 被 gitignore，CI 每次 cap add android 全新生成，故必须现场复制插件、注册、加权限。

语音识别后端二选一（自动判定）：
  A) 讯飞语音听写 WebAPI（v38 起）：三元组齐全时启用，WebSocket 直连 ws-api.xfyun.cn。
     需要：appid.txt / apikey.txt / apisecret.txt（apikey_alt.txt 可选，自动多组合探测）
     不再依赖 SparkChain.aar / Codec.aar，也不依赖 SDK 的异步回调时序。
  B) 系统识别（默认）：缺少三元组时，保持原有系统 SpeechRecognizer 方案。
"""
import json, os, shutil

XF_DIR = 'scripts/native/xfyun'

def _read(path):
    return open(path, encoding='utf-8').read().strip() if os.path.exists(path) else ''

def _xfyun_ready():
    appid = _read(os.path.join(XF_DIR, 'appid.txt'))
    apikey = _read(os.path.join(XF_DIR, 'apikey.txt'))
    apisecret = _read(os.path.join(XF_DIR, 'apisecret.txt'))
    return bool(appid and apikey and apisecret), appid, apikey, apisecret

def main():
    app_id = json.load(open('capacitor.config.json', encoding='utf-8'))['appId']
    pkg_path = app_id.replace('.', '/')

    xf_ready, xf_appid, xf_apikey, xf_apisecret = _xfyun_ready()

    # 1) 复制插件源码：讯飞就绪则用 SparkChain 版，否则用系统版
    if xf_ready:
        tpl = open('scripts/native/NativeVoiceXfWs.java', encoding='utf-8').read()
        xf_apikey_alt = _read(os.path.join(XF_DIR, 'apikey_alt.txt'))
        tpl = (tpl.replace('__XF_APPID__', xf_appid)
                  .replace('__XF_APIKEY__', xf_apikey)
                  .replace('__XF_APISECRET__', xf_apisecret)
                  .replace('__XF_APIKEY_ALT__', xf_apikey_alt))
        print('ASR backend: XFYUN WEBAPI (appid=%s, alt=%s)' % (xf_appid, bool(xf_apikey_alt)))
    else:
        tpl = open('scripts/native/NativeVoice.java', encoding='utf-8').read()
        print('ASR backend: SYSTEM (xfyun credentials/AAR not complete)')
    dst = 'android/app/src/main/java/com/nuansunwa/plugin/NativeVoice.java'
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'w', encoding='utf-8') as f:
        f.write(tpl)
    print('plugin copied:', dst)

    # v72：带真实进度+超时+可取消的 OTA 下载插件（Capgo 5.5.1 把进度事件吞了，且下载无超时）
    odst = 'android/app/src/main/java/com/nuansunwa/plugin/OtaDownloader.java'
    with open(odst, 'w', encoding='utf-8') as f:
        f.write(open('scripts/native/OtaDownloader.java', encoding='utf-8').read())
    print('plugin copied:', odst)

    # v75：OTA 根治——把 APK 内置 assets 补齐到 Capgo bundle 目录（精简代码包方案）
    li_src = 'scripts/native/LiteInstaller.java'
    if os.path.exists(li_src):
        li_dst = os.path.join(os.path.dirname(dst), 'LiteInstaller.java')
        with open(li_dst, 'w', encoding='utf-8') as f:
            f.write(open(li_src, encoding='utf-8').read())
        print('plugin copied:', li_dst)

    # v68：独立图片保存插件（家人消息照片存到手机相册）
    # 与 NativeVoice 同包，复用上面的 dst 目录，避免包路径写死出错
    ps_src = 'scripts/native/PhotoSaver.java'
    if os.path.exists(ps_src):
        ps_dst = os.path.join(os.path.dirname(dst), 'PhotoSaver.java')
        os.makedirs(os.path.dirname(ps_dst), exist_ok=True)
        with open(ps_dst, 'w', encoding='utf-8') as f:
            f.write(open(ps_src, encoding='utf-8').read())
        print('plugin copied:', ps_dst)

    # v80：自写系统闹钟插件，彻底替代一调用就闪退的 @capacitor/local-notifications
    # 插件本体 + 静态广播接收器（App 被杀也响）一起复制
    for ra_file in ('ReminderAlarm.java', 'ReminderAlarmReceiver.java'):
        ra_src = os.path.join('scripts/native', ra_file)
        if os.path.exists(ra_src):
            ra_dst = os.path.join(os.path.dirname(dst), ra_file)
            with open(ra_dst, 'w', encoding='utf-8') as f:
                f.write(open(ra_src, encoding='utf-8').read())
            print('plugin copied:', ra_dst)

    # v84：视频转码插件（WebM/VP8 -> H.264/AAC MP4），解决 iOS 小程序 <video> 不兼容 WebM 黑屏
    vt_src = 'scripts/native/VideoTranscode.java'
    if os.path.exists(vt_src):
        vt_dst = os.path.join(os.path.dirname(dst), 'VideoTranscode.java')
        with open(vt_dst, 'w', encoding='utf-8') as f:
            f.write(open(vt_src, encoding='utf-8').read())
        print('plugin copied:', vt_dst)

    # v85：自写定位插件，替代 APK 里从未注册过的 window.Geolocation，SOS 求助必须附带真实位置
    lf_src = 'scripts/native/LocationFix.java'
    if os.path.exists(lf_src):
        lf_dst = os.path.join(os.path.dirname(dst), 'LocationFix.java')
        with open(lf_dst, 'w', encoding='utf-8') as f:
            f.write(open(lf_src, encoding='utf-8').read())
        print('plugin copied:', lf_dst)

    # v87：真实照片搜索插件，绕开百度图片接口 CORS，为聊天问答配真实照片
    is_src = 'scripts/native/ImageSearch.java'
    if os.path.exists(is_src):
        is_dst = os.path.join(os.path.dirname(dst), 'ImageSearch.java')
        with open(is_dst, 'w', encoding='utf-8') as f:
            f.write(open(is_src, encoding='utf-8').read())
        print('plugin copied:', is_dst)

    # 2) 生成 MainActivity（Capacitor 5：registerPlugin 必须在 super.onCreate 之前）
    main = 'android/app/src/main/java/%s/MainActivity.java' % pkg_path
    java_root = 'android/app/src/main/java'
    for root, dirs, files in os.walk(java_root):
        for fn in files:
            fp = os.path.join(root, fn)
            if fn == 'MainActivity.java' and os.path.abspath(fp) != os.path.abspath(main):
                os.remove(fp)
                print('removed stray MainActivity:', fp)
    os.makedirs(os.path.dirname(main), exist_ok=True)
    java = (
        'package %s;\n\n' % app_id +
        'import android.os.Bundle;\n' +
        'import android.Manifest;\n' +
        'import android.content.pm.PackageManager;\n' +
        'import androidx.core.app.ActivityCompat;\n' +
        'import androidx.core.content.ContextCompat;\n' +
        'import com.getcapacitor.BridgeActivity;\n' +
        'import com.getcapacitor.Bridge;\n' +
        'import android.webkit.WebView;\n' +
        'import com.nuansunwa.plugin.NativeVoice;\n' +
        'import com.nuansunwa.plugin.PhotoSaver;\n' +
        'import com.nuansunwa.plugin.OtaDownloader;\n' +
        'import com.nuansunwa.plugin.LiteInstaller;\n' +
        'import com.nuansunwa.plugin.ReminderAlarm;\n' +
        'import com.nuansunwa.plugin.VideoTranscode;\n' +
        'import com.nuansunwa.plugin.LocationFix;\n' +
        'import com.nuansunwa.plugin.ImageSearch;\n' +
        'import ee.forgr.capacitor_updater.CapacitorUpdaterPlugin;\n\n' +
        'public class MainActivity extends BridgeActivity {\n' +
        '    private static final int MIC_PERM_REQ = 2007;\n' +
        '    @Override\n' +
        '    public void onCreate(Bundle savedInstanceState) {\n' +
        '        registerPlugin(NativeVoice.class);\n' +
        '        registerPlugin(PhotoSaver.class);\n' +
        '        registerPlugin(OtaDownloader.class);\n' +
        '        registerPlugin(LiteInstaller.class);\n' +
        '        registerPlugin(ReminderAlarm.class);\n' +
        '        registerPlugin(VideoTranscode.class);\n' +
        '        registerPlugin(LocationFix.class);\n' +
        '        registerPlugin(ImageSearch.class);\n' +
        '        registerPlugin(CapacitorUpdaterPlugin.class);\n' +
        '        super.onCreate(savedInstanceState);\n' +
        '        try {\n' +
        '            java.util.List<String> perms = new java.util.ArrayList<String>();\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.RECORD_AUDIO);\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.ACCESS_FINE_LOCATION);\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);\n' +
        '            if (!perms.isEmpty()) ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), MIC_PERM_REQ);\n' +
        '        } catch (Exception ignored) {}\n' +
        '    }\n' +
        '    @Override\n' +
        '    public void onResume() {\n' +
        '        super.onResume();\n' +
        '        try {\n' +
        '            java.util.List<String> perms = new java.util.ArrayList<String>();\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.RECORD_AUDIO);\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.ACCESS_FINE_LOCATION);\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);\n' +
        '            if (!perms.isEmpty()) ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), MIC_PERM_REQ);\n' +
        '        } catch (Exception ignored) {}\n' +
        '    }\n' +
        '    /* v44：系统返回键/手势导航返回都走这里，交给 JS 返回栈逐级退页。\n' +
        '       不调用 super.onBackPressed()，避免出现"直接退出/没反应"。*/\n' +
        '    @Override\n' +
        '    public void onBackPressed() {\n' +
        '        try {\n' +
        '            Bridge bridge = getBridge();\n' +
        '            if (bridge != null) {\n' +
        '                WebView wv = bridge.getWebView();\n' +
        '                if (wv != null) {\n' +
        '                    wv.evaluateJavascript("window.__nswBack&&window.__nswBack()", null);\n' +
        '                    return;\n' +
        '                }\n' +
        '            }\n' +
        '        } catch (Throwable ignored) {}\n' +
        '        super.onBackPressed();\n' +
        '    }\n' +
        '}\n'
    )
    with open(main, 'w', encoding='utf-8') as f:
        f.write(java)
    print('MainActivity written:', main)

    # 3) Manifest：键盘模式 + 权限
    p = 'android/app/src/main/AndroidManifest.xml'
    s = open(p, encoding='utf-8').read()
    if 'windowSoftInputMode' not in s:
        s = s.replace('android:exported="true">',
                      'android:exported="true"\n            android:windowSoftInputMode="adjustResize">')
    extra_perms = [
        'android.permission.RECORD_AUDIO',
        # v92：原生 LocationFix 动态申请定位权限必须以 Manifest 声明为前提（v91 遗漏导致真机定位失败）
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.INTERNET',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.ACCESS_WIFI_STATE',
        'android.permission.READ_PHONE_STATE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.READ_EXTERNAL_STORAGE',
        # v80：自写闹钟——通知权限(Android13+)、精确闹钟(Android12+)、开机自启
        'android.permission.POST_NOTIFICATIONS',
        'android.permission.SCHEDULE_EXACT_ALARM',
        'android.permission.RECEIVE_BOOT_COMPLETED',
        'android.permission.VIBRATE',
    ]
    for perm in extra_perms:
        if perm not in s:
            s = s.replace('</manifest>',
                          '    <uses-permission android:name="%s" />\n</manifest>' % perm)
    # v80：静态注册闹钟接收器——App 被杀/未启动也能被系统闹钟唤醒响铃
    if 'ReminderAlarmReceiver' not in s:
        s = s.replace('</application>',
                      '        <receiver android:name="com.nuansunwa.plugin.ReminderAlarmReceiver"\n'
                      '                  android:exported="false" android:enabled="true">\n'
                      '            <intent-filter>\n'
                      '                <action android:name="com.nuansunwa.REMINDER_FIRE" />\n'
                      '            </intent-filter>\n'
                      '        </receiver>\n'
                      '    </application>')
    if xf_ready and 'requestLegacyExternalStorage' not in s:
        s = s.replace('<application', '<application android:requestLegacyExternalStorage="true"', 1)
    if '<queries>' not in s:
        queries = (
            '    <queries>\n'
            '        <intent>\n'
            '            <action android:name="android.speech.RecognitionService" />\n'
            '        </intent>\n'
            '        <intent>\n'
            '            <action android:name="android.speech.action.RECOGNIZE_SPEECH" />\n'
            '        </intent>\n'
            '    </queries>\n'
        )
        s = s.replace('</manifest>', queries + '</manifest>')
    # v96：Android 11+ (targetSdk>=30) 查询第三方 Intent 处理器需在 <queries> 声明，
    # 否则 LocationFix.openMap 的 resolveActivity 对腾讯/高德/百度/geo scheme 恒返回 null。
    if 'android:scheme="qqmap"' not in s:
        map_queries = ''
        for scheme in ('qqmap', 'androidamap', 'baidumap', 'geo'):
            map_queries += (
                '        <intent>\n'
                '            <action android:name="android.intent.action.VIEW" />\n'
                '            <data android:scheme="%s" />\n'
                '        </intent>\n' % scheme
            )
        s = s.replace('    </queries>', map_queries + '    </queries>', 1)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(s)
    print('Manifest patched')

    # v38：WebAPI 版不再注入 SparkChain AAR；只用 Android 原生 HTTPS/WebSocket + INTERNET 权限。
    # 这样 APK 更小，也不会再卡在 SDK 的初始化/回调时序上。

if __name__ == '__main__':
    main()
