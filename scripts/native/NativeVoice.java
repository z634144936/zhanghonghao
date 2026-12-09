package com.nuansunwa.plugin;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.RecognizerIntent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Locale;

/**
 * 原生语音：TTS 用系统 TextToSpeech；ASR 用系统语音识别（RecognizerIntent）。
 * 关键：recognize() 用保存的 PluginCall，在 onActivityResult 里 resolve({text:...}) 直接返回结果，
 * 与 js/voice.js 的 Promise 接口匹配（旧版用 notifyListeners 导致 voice.js 永远拿不到文本）。
 */
@CapacitorPlugin(name = "NativeVoice", requestCodes = {1001})
public class NativeVoice extends Plugin {
    private TextToSpeech tts;
    private PluginCall pendingCall;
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
            // TextToSpeech 无 setVolume(float) 方法；音量用 speak 的 params Bundle 传入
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
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "皓皓在听您说…");
        try {
            pendingCall = call;
            getBridge().getActivity().startActivityForResult(intent, REQ_SPEECH);
        } catch (Exception e) {
            pendingCall = null;
            call.reject("语音识别不可用");
        }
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
        super.handleOnDestroy();
    }
}
