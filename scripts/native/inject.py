# -*- coding: utf-8 -*-
"""CI 构建时注入原生语音插件 NativeVoice 到 Capacitor 生成的 android 工程。
android/ 被 gitignore，CI 每次 cap add android 全新生成，故必须现场复制插件、注册、加权限。

语音识别后端二选一（自动判定）：
  A) 讯飞 SparkChain 在线听写：当 scripts/native/xfyun/ 下三元组齐全且两个 AAR 都在时启用
     需要：appid.txt / apikey.txt / apisecret.txt / SparkChain.aar / Codec.aar
  B) 系统识别（默认）：缺少上述任一文件时，保持原有系统 SpeechRecognizer 方案
这样在用户补齐讯飞凭证前，构建出来的 APK 与现状完全一致，不会被破坏。
"""
import json, os, shutil

XF_DIR = 'scripts/native/xfyun'

def _read(path):
    return open(path, encoding='utf-8').read().strip() if os.path.exists(path) else ''

def _xfyun_ready():
    appid = _read(os.path.join(XF_DIR, 'appid.txt'))
    apikey = _read(os.path.join(XF_DIR, 'apikey.txt'))
    apisecret = _read(os.path.join(XF_DIR, 'apisecret.txt'))
    aar1 = os.path.join(XF_DIR, 'SparkChain.aar')
    aar2 = os.path.join(XF_DIR, 'Codec.aar')
    ok = bool(appid and apikey and apisecret and os.path.exists(aar1) and os.path.exists(aar2))
    return ok, appid, apikey, apisecret

def main():
    app_id = json.load(open('capacitor.config.json', encoding='utf-8'))['appId']
    pkg_path = app_id.replace('.', '/')

    xf_ready, xf_appid, xf_apikey, xf_apisecret = _xfyun_ready()

    # 1) 复制插件源码：讯飞就绪则用 SparkChain 版，否则用系统版
    if xf_ready:
        tpl = open('scripts/native/NativeVoiceXf.java', encoding='utf-8').read()
        xf_apikey_alt = _read(os.path.join(XF_DIR, 'apikey_alt.txt'))
        tpl = (tpl.replace('__XF_APPID__', xf_appid)
                  .replace('__XF_APIKEY__', xf_apikey)
                  .replace('__XF_APISECRET__', xf_apisecret)
                  .replace('__XF_APIKEY_ALT__', xf_apikey_alt))
        print('ASR backend: XFYUN SPARKCHAIN (appid=%s, alt=%s)' % (xf_appid, bool(xf_apikey_alt)))
    else:
        tpl = open('scripts/native/NativeVoice.java', encoding='utf-8').read()
        print('ASR backend: SYSTEM (xfyun credentials/AAR not complete)')
    dst = 'android/app/src/main/java/com/nuansunwa/plugin/NativeVoice.java'
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'w', encoding='utf-8') as f:
        f.write(tpl)
    print('plugin copied:', dst)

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
        'import com.nuansunwa.plugin.NativeVoice;\n\n' +
        'public class MainActivity extends BridgeActivity {\n' +
        '    private static final int MIC_PERM_REQ = 2007;\n' +
        '    @Override\n' +
        '    public void onCreate(Bundle savedInstanceState) {\n' +
        '        registerPlugin(NativeVoice.class);\n' +
        '        super.onCreate(savedInstanceState);\n' +
        '        try {\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)\n' +
        '                    != PackageManager.PERMISSION_GRANTED) {\n' +
        '                ActivityCompat.requestPermissions(this,\n' +
        '                        new String[]{Manifest.permission.RECORD_AUDIO}, MIC_PERM_REQ);\n' +
        '            }\n' +
        '        } catch (Exception ignored) {}\n' +
        '    }\n' +
        '    @Override\n' +
        '    public void onResume() {\n' +
        '        super.onResume();\n' +
        '        try {\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)\n' +
        '                    != PackageManager.PERMISSION_GRANTED) {\n' +
        '                ActivityCompat.requestPermissions(this,\n' +
        '                        new String[]{Manifest.permission.RECORD_AUDIO}, MIC_PERM_REQ);\n' +
        '            }\n' +
        '        } catch (Exception ignored) {}\n' +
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
        'android.permission.INTERNET',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.ACCESS_WIFI_STATE',
        'android.permission.READ_PHONE_STATE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.READ_EXTERNAL_STORAGE',
    ]
    for perm in extra_perms:
        if perm not in s:
            s = s.replace('</manifest>',
                          '    <uses-permission android:name="%s" />\n</manifest>' % perm)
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
    with open(p, 'w', encoding='utf-8') as f:
        f.write(s)
    print('Manifest patched')

    # 4) 讯飞 SparkChain SDK 注入（仅当三元组+AAR齐全）
    if xf_ready:
        appdir = 'android/app'
        libdir = os.path.join(appdir, 'libs')
        os.makedirs(libdir, exist_ok=True)
        for aar in ('SparkChain.aar', 'Codec.aar'):
            shutil.copyfile(os.path.join(XF_DIR, aar), os.path.join(libdir, aar))

        gradle = os.path.join(appdir, 'build.gradle')
        g = open(gradle, encoding='utf-8').read()
        if 'implementation files(' not in g or 'SparkChain.aar' not in g:
            g = g.replace('dependencies {',
                          'dependencies {\n    implementation files("libs/SparkChain.aar")\n    implementation files("libs/Codec.aar")', 1)
        # 保留 java8（Capacitor 默认已开，保险起见）
        open(gradle, 'w', encoding='utf-8').write(g)
        print('XFYUN SparkChain SDK injected: 2 AAR + gradle deps')

if __name__ == '__main__':
    main()
