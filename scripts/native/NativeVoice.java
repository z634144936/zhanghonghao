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

import java.util.ArrayList;
import java.util.Locale;

/**
 * 原生语音：TTS 用系统 TextToSpeech；ASR 优先用应用内 SpeechRecognizer（直接绑定
 * 系统/厂商识别服务，国产 ROM 通常自带讯飞等引擎），失败再退回 RecognizerIntent。
 *
 * v28：旧版只用 RecognizerIntent（需要系统里有 App 注册该 Activity，国产机常没有，
 * 表现为"没听清"）。SpeechRecognizer.createSpeechRecognizer 走 RecognitionService，
 * 在国内 ROM 上可用性显著更高，且不弹系统界面。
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
            tts = new TextToSpeech(getContext(), status -> {
                if (status == TextToSpeech.SUCCESS) doSpeak(text, rate, volume, call);
                else call.reject("TTS 初始化失败");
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
            call.reject("朗读失败: " + e.getMessage());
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
        call.resolve(ret);
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        // 先确保录音权限（应用内 SpeechRecognizer 必须）
        PermissionState micState = getPermissionState("microphone");
        if (micState != PermissionState.GRANTED) {
            if (micState == PermissionState.DENIED) {
                call.reject("no-permission");
                return;
            }
            requestPermissionForAlias("microphone", call, "onMicPermission");
            return;
        }
        doRecognize(call);
    }

    /** 录音权限申请结果回调 */
    private void onMicPermission(PluginCall call) {
        PermissionState micState = getPermissionState("microphone");
        if (micState == PermissionState.GRANTED) {
            // 复用触发申请时的 call：Capacitor 会把原 call 传给回调
            doRecognize(call);
        } else {
            call.reject("no-permission");
        }
    }

    private void doRecognize(PluginCall call) {
        // 优先：应用内 SpeechRecognizer（走 RecognitionService，国产 ROM 更可能自带）
        boolean serviceOk = SpeechRecognizer.isRecognitionAvailable(getContext());
        if (serviceOk) {
            startInAppRecognize(call);
            return;
        }
        // 兜底：系统 RecognizerIntent Activity
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "皓皓在听您说…");
        try {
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
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean done = false;
                    private void finish(String text) {
                        if (done) return;
                        done = true;
                        JSObject ret = new JSObject();
                        ret.put("text", text == null ? "" : text);
                        activeCall.resolve(ret);
                    }
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onError(int error) {
                        finish("");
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
                call.reject("asr-start-failed: " + e.getMessage());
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
