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
        'import com.getcapacitor.BridgeActivity;\n' +
        'import com.nuansunwa.plugin.NativeVoice;\n\n' +
        'public class MainActivity extends BridgeActivity {\n' +
        '    @Override\n' +
        '    public void onCreate(Bundle savedInstanceState) {\n' +
        '        registerPlugin(NativeVoice.class);\n' +
        '        super.onCreate(savedInstanceState);\n' +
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
