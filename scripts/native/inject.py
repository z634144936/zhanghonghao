# -*- coding: utf-8 -*-
"""CI 构建时注入原生语音插件 NativeVoice 到 Capacitor 生成的 android 工程。
android/ 被 gitignore，CI 每次 cap add android 全新生成，故必须现场复制插件、注册、加权限。
独立文件避免嵌在 workflow YAML run 块里引发缩进解析错误。"""
import json, os

def main():
    app_id = json.load(open('capacitor.config.json', encoding='utf-8'))['appId']
    pkg_path = app_id.replace('.', '/')

    # 1) 复制插件源码
    src = 'scripts/native/NativeVoice.java'
    dst = 'android/app/src/main/java/com/nuansunwa/plugin/NativeVoice.java'
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'w', encoding='utf-8') as f:
        f.write(open(src, encoding='utf-8').read())
    print('plugin copied:', dst)

    # 2) 生成 MainActivity（Capacitor 5：registerPlugin 必须在 super.onCreate 之前）
    main = 'android/app/src/main/java/%s/MainActivity.java' % pkg_path
    # 删除 cap add 可能在其他包路径生成的 MainActivity，避免重复类编译错误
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
        '        // v30: App 一启动就主动申请录音权限（QQ/微信同款做法）。\n' +
        '        // 之前只在点语音时靠插件内部申请，在这台手机上没成功弹出授权框 ->\n' +
        '        // WebView 请求麦克风被拒 -> Web Speech 报 not-allowed。\n' +
        '        // 启动即申请，用户授权一次后，原生识别/WebView识别都有权限。\n' +
        '        try {\n' +
        '            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)\n' +
        '                    != PackageManager.PERMISSION_GRANTED) {\n' +
        '                ActivityCompat.requestPermissions(this,\n' +
        '                        new String[]{Manifest.permission.RECORD_AUDIO}, MIC_PERM_REQ);\n' +
        '            }\n' +
        '        } catch (Exception ignored) {}\n' +
        '    }\n' +
        '    // v31: 从系统设置开启权限后直接切回 App（不重启）时，在 onResume 重新检测。\n' +
        '    // 用户此前"权限开了但没重启直接切回去"，App 内缓存状态没刷新。\n' +
        '    @Override\n' +
        '    protected void onResume() {\n' +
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

    # 3) Manifest：键盘模式 + 录音权限
    p = 'android/app/src/main/AndroidManifest.xml'
    s = open(p, encoding='utf-8').read()
    if 'windowSoftInputMode' not in s:
        s = s.replace('android:exported="true">',
                      'android:exported="true"\n            android:windowSoftInputMode="adjustResize">')
    if 'android.permission.RECORD_AUDIO' not in s:
        s = s.replace('</manifest>',
                      '    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n</manifest>')
    # v29 关键：Android 11+ (targetSdk33) 包可见性限制。不加 <queries>，系统会判定本 App
    # "看不到"语音识别服务 —— SpeechRecognizer.isRecognitionAvailable() 返回 false、
    # RecognizerIntent.resolveActivity() 返回 null，导致语音识别彻底不可用。
    # 这正是"QQ/微信语音能用（自家用云端ASR），但本 App 找不到系统识别服务"的根因。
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
    print('Manifest patched: adjustResize=%s RECORD_AUDIO=%s queries=%s' %
          ('adjustResize' in s, 'RECORD_AUDIO' in s, '<queries>' in s))

if __name__ == '__main__':
    main()
