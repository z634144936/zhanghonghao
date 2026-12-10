package com.nuansunwa.plugin;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.Manifest;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.Locale;

/**
 * 原生语音：TTS 用系统 TextToSpeech；ASR 走应用内 SpeechRecognizer / RecognizerIntent。
 *
 * v29 关键修复（前几版一直失败的真正原因）：
 * 1) 旧版 onMicPermission 没有 @PermissionCallback 注解 —— Capacitor 5 的权限申请
 *    回调必须用该注解注册 launcher，否则 requestPermissionForAlias 找不到 launcher，
 *    直接 call.reject，导致 recognize 一进来就失败（表现为 "unknown"）。
 * 2) 旧版 startInAppRecognize.onError 里 finish("") resolve 空文本 —— JS 侧当成"成功但空"，
 *    不会触发 catch/fallback，错误被吞。改为 reject 带真实错误码。
 * 3) Manifest 增加 <queries> 声明（Android 11+/targetSdk33 包可见性）—— 否则
 *    SpeechRecognizer.isRecognitionAvailable()/RecognizerIntent 找不到系统识别服务。
 *    这是"QQ/微信语音能用（它们用自己云端ASR），但本 App 找不到系统服务"的根因。
 */
@CapacitorPlugin(
    name = "NativeVoice",
    requestCodes = {1001},
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class NativeVoice extends Plugin {
    private TextToSpeech tts;
    private PluginCall pendingCall;
    private SpeechRecognizer speechRecognizer;
    private static final int REQ_SPEECH = 1001;

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1.0f);
        float volume = call.getFloat("volume", 1.0f);
        if (tts == null) {
            final String fText = text;
            final float fRate = rate;
            final float fVol = volume;
            tts = new TextToSpeech(getContext(), status -> {
                if (status == TextToSpeech.SUCCESS) doSpeak(fText, fRate, fVol, call);
                else call.reject("tts-init-failed");
            });
        } else {
            doSpeak(text, rate, volume, call);
        }
    }

    private void doSpeak(String text, float rate, float volume, PluginCall call) {
        try {
            int r = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.CHINA);
            }
            tts.setSpeechRate(rate);
            String utteranceId = "nsw" + System.currentTimeMillis();
            Bundle params = new Bundle();
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("tts-failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) tts.stop();
        if (speechRecognizer != null) {
            try { speechRecognizer.stopListening(); } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    /** 诊断：返回本设备可用的识别能力，便于前端选择/定位 */
    @PluginMethod
    public void checkAsr(PluginCall call) {
        JSObject ret = new JSObject();
        boolean recognizerService = SpeechRecognizer.isRecognitionAvailable(getContext());
        ret.put("recognizerService", recognizerService);
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        PackageManager pm = getContext().getPackageManager();
        boolean hasActivity = intent.resolveActivity(pm) != null;
        ret.put("recognizerActivity", hasActivity);
        ret.put("micGranted", getPermissionState("microphone") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        // v30：直接以系统真实权限为准（不再只看 Capacitor 缓存状态）。
        // 这样即使启动弹窗被拒，用户之后在设置里开了权限，点语音也能立刻用。
        boolean systemGranted = false;
        try {
            systemGranted = androidx.core.content.ContextCompat.checkSelfPermission(
                    getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) {}
        if (systemGranted) {
            doRecognize(call);
            return;
        }
        // 没权限：再次申请（给拒绝过的用户二次授权机会）
        // 回调方法带 @PermissionCallback，否则 launcher 找不到 -> reject
        requestPermissionForAlias("microphone", call, "onMicPermission");
    }

    /** 录音权限申请结果回调（v29：必须 @PermissionCallback） */
    @PermissionCallback
    private void onMicPermission(PluginCall call) {
        PermissionState micState = getPermissionState("microphone");
        if (micState == PermissionState.GRANTED) {
            doRecognize(call);
        } else {
            call.reject("no-permission");
        }
    }

    private void doRecognize(PluginCall call) {
        // 优先：应用内 SpeechRecognizer（走 RecognitionService）
        boolean serviceOk = false;
        try { serviceOk = SpeechRecognizer.isRecognitionAvailable(getContext()); } catch (Exception ignored) {}
        if (serviceOk) {
            startInAppRecognize(call);
            return;
        }
        // 兜底：系统 RecognizerIntent Activity（先确认有 Activity 能处理，避免直接抛异常）
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "皓皓在听您说…");
        try {
            if (intent.resolveActivity(getContext().getPackageManager()) == null) {
                call.reject("no-asr-service");
                return;
            }
            pendingCall = call;
            getBridge().getActivity().startActivityForResult(intent, REQ_SPEECH);
        } catch (Exception e) {
            pendingCall = null;
            call.reject("no-asr-service");
        }
    }

    private void startInAppRecognize(PluginCall call) {
        final PluginCall activeCall = call;
        getBridge().getActivity().runOnUiThread(() -> {
            try {
                if (speechRecognizer != null) {
                    try { speechRecognizer.destroy(); } catch (Exception ignored) {}
                }
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                if (speechRecognizer == null) {
                    activeCall.reject("asr-create-failed");
                    return;
                }
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean done = false;
                    private void finish(String text) {
                        if (done) return;
                        done = true;
                        JSObject ret = new JSObject();
                        ret.put("text", text == null ? "" : text);
                        activeCall.resolve(ret);
                    }
                    private void fail(String code) {
                        if (done) return;
                        done = true;
                        activeCall.reject(code);
                    }
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onError(int error) {
                        // v29 关键：带真实错误码 reject，让 JS 兜底链能捕获并显示
                        String code;
                        switch (error) {
                            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: code = "no-permission"; break;
                            case SpeechRecognizer.ERROR_NO_MATCH: code = "no-match"; break;
                            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: code = "timeout"; break;
                            case SpeechRecognizer.ERROR_NETWORK:
                            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: code = "network"; break;
                            case SpeechRecognizer.ERROR_CLIENT: code = "asr-client"; break;
                            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: code = "asr-busy"; break;
                            default: code = "asr-error-" + error;
                        }
                        fail(code);
                    }
                    @Override public void onResults(Bundle results) {
                        ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        finish(matches != null && !matches.isEmpty() ? matches.get(0) : "");
                    }
                    @Override public void onPartialResults(Bundle partialResults) {}
                    @Override public void onEvent(int eventType, Bundle params) {}
                });
                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                speechRecognizer.startListening(recIntent);
            } catch (Exception e) {
                activeCall.reject("asr-start-failed: " + e.getMessage());
            }
        });
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_SPEECH) return;
        PluginCall call = pendingCall;
        pendingCall = null;
        if (call == null) return;
        if (resultCode == Activity.RESULT_OK && data != null) {
            ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (results != null && !results.isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("text", results.get(0));
                call.resolve(ret);
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("text", "");
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) { tts.stop(); tts.shutdown(); tts = null; }
        if (speechRecognizer != null) { try { speechRecognizer.destroy(); } catch (Exception ignored) {} speechRecognizer = null; }
        super.handleOnDestroy();
    }
}
