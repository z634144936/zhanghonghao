package com.nuansunwa.plugin;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.iflytek.sparkchain.core.SparkChain;
import com.iflytek.sparkchain.core.SparkChainConfig;
import com.iflytek.sparkchain.core.asr.ASR;
import com.iflytek.sparkchain.core.asr.AsrCallbacks;

import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 讯飞 SparkChain 在线语音听写版 NativeVoice。
 * 三元组由 inject.py 构建时把占位符替换为 scripts/native/xfyun/ 下 appid.txt / apikey.txt / apisecret.txt。
 * 前端接口 recognize/speak/stop/checkAsr 与系统版一致，js/voice.js 无需改动。
 *
 * 识别流程（流式）：
 *   recognize() -> SDK.init(一次) -> ASR.start() -> 录音线程边录边 asr.write()
 *   用户说完(VAD 或 12s 兜底) -> asr.stop(false) -> onResult(status==2) -> call.resolve({text})
 */
@CapacitorPlugin(
    name = "NativeVoice",
    requestCodes = {1001},
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class NativeVoice extends Plugin {
    private static final String TAG = "NSW-ASR";
    // 构建时替换
    private static final String APPID = "__XF_APPID__";
    private static final String APIKEY = "__XF_APIKEY__";
    private static final String APISECRET = "__XF_APISECRET__";
    // 备用凭证（应对用户把 apiKey/apiSecret 贴反，或贴了 base64 原文）：构建时注入，空串表示无
    private static final String APIKEY_ALT = "__XF_APIKEY_ALT__";

    private TextToSpeech tts;
    private volatile boolean sdkInited = false;
    private volatile boolean initFailed = false;
    private volatile ASR asr;
    private PluginCall pendingCall;
    private final AtomicBoolean recognizing = new AtomicBoolean(false);
    private Thread recordThread;
    private final AtomicBoolean recording = new AtomicBoolean(false);
    private AudioRecord audioRecord;
    // v34 诊断计数
    private volatile int writeCount = 0;
    private volatile int writeErr = 0;
    private volatile long audioBytes = 0;
    private volatile String lastEvent = "idle";

    /** 把识别过程实时推给前端面板（一次定位，不再黑盒猜） */
    private void ev(String s) {
        lastEvent = s;
        Log.i(TAG, "EV " + s);
        try {
            JSObject d = new JSObject();
            d.put("msg", s);
            notifyListeners("asrEvent", d);
        } catch (Throwable ignored) {}
    }

    /* ---------------- SDK 初始化（全局一次，多凭证组合自动探测） ---------------- */
    private int initSdk() {
        if (sdkInited) return 0;
        if (initFailed) return -1;
        try {
            String workDir = getContext().getFilesDir().getAbsolutePath() + "/iflytek";
            java.io.File d = new java.io.File(workDir);
            if (!d.exists()) d.mkdirs();

            // 用户可能把 apiKey/apiSecret 贴反，或第一串是 base64 原文。
            // 依次尝试所有合理组合，直到 init 返回 0（18007/18705/18504/18505 都是凭证问题）。
            String[][] combos = new String[][] {
                    { APIKEY, APISECRET },        // 常规：apiKey, apiSecret
                    { APISECRET, APIKEY },        // 贴反：apiSecret, apiKey
                    { APIKEY_ALT, APISECRET },    // 备用串作 apiKey
                    { APISECRET, APIKEY_ALT },    // 备用串作 apiSecret
                    { APIKEY, APIKEY_ALT },
                    { APIKEY_ALT, APIKEY }
            };
            int lastRet = -1;
            for (int i = 0; i < combos.length; i++) {
                String k = combos[i][0], s = combos[i][1];
                if (k == null || s == null || k.isEmpty() || s.isEmpty()) continue;
                try { SparkChain.getInst().unInit(); } catch (Throwable ignored) {}
                SparkChainConfig config = SparkChainConfig.builder()
                        .appID(APPID)
                        .apiKey(k)
                        .apiSecret(s)
                        .workDir(workDir)
                        .logLevel(5);
                int ret = SparkChain.getInst().init(getContext().getApplicationContext(), config);
                Log.i(TAG, "SparkChain init combo#" + i + " ret=" + ret + " k=" + mask(k) + " s=" + mask(s));
                if (ret == 0) {
                    sdkInited = true;
                    return 0;
                }
                lastRet = ret;
            }
            initFailed = true;
            return lastRet;
        } catch (Throwable t) {
            initFailed = true;
            Log.e(TAG, "init exception", t);
            return -99;
        }
    }

    private static String mask(String v) {
        if (v == null) return "null";
        if (v.length() <= 8) return v;
        return v.substring(0, 4) + "***" + v.substring(v.length() - 4);
    }

    /* ---------------- TTS：系统合成，接口不变 ---------------- */
    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1.0f);
        float vol = call.getFloat("volume", 1.0f);
        if (tts == null) {
            final String ft = text; final float fr = rate; final float fv = vol;
            tts = new TextToSpeech(getContext(), status -> {
                if (status == TextToSpeech.SUCCESS) doSpeak(ft, fr, fv, call);
                else call.reject("tts-init-failed");
            });
        } else doSpeak(text, rate, vol, call);
    }

    private void doSpeak(String text, float rate, float vol, PluginCall call) {
        try {
            int r = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED)
                tts.setLanguage(Locale.CHINA);
            tts.setSpeechRate(rate);
            Bundle p = new Bundle();
            p.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, vol);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, p, "nsw" + System.currentTimeMillis());
            JSObject ret = new JSObject(); ret.put("ok", true); call.resolve(ret);
        } catch (Exception e) { call.reject("tts-failed: " + e.getMessage()); }
    }

    @PluginMethod
    public void checkAsr(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("backend", "xfyun-sparkchain");
        ret.put("sdkInited", sdkInited);
        ret.put("initFailed", initFailed);
        ret.put("appid", APPID);
        ret.put("writeCount", writeCount);
        ret.put("writeErr", writeErr);
        ret.put("audioBytes", audioBytes);
        ret.put("lastEvent", lastEvent);
        boolean mic = false;
        try {
            mic = androidx.core.content.ContextCompat.checkSelfPermission(
                    getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) {}
        ret.put("micGranted", mic);
        call.resolve(ret);
    }

    /* ---------------- ASR ---------------- */
    @PluginMethod
    public void recognize(PluginCall call) {
        if (!recognizing.compareAndSet(false, true)) {
            call.reject("asr-busy"); return;
        }
        boolean granted = false;
        try {
            granted = androidx.core.content.ContextCompat.checkSelfPermission(
                    getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) {}
        if (granted) {
            doRecognize(call);
        } else {
            requestPermissionForAlias("microphone", call, "onMicPermission");
        }
    }

    @PermissionCallback
    private void onMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doRecognize(call);
        } else {
            recognizing.set(false);
            call.reject("no-permission");
        }
    }

    private void doRecognize(PluginCall call) {
        pendingCall = call;
        writeCount = 0; writeErr = 0; audioBytes = 0;
        ev("识别启动中");
        final int initRet = initSdk();
        if (initRet != 0) {
            recognizing.set(false);
            ev("SDK初始化失败:" + initRet);
            call.reject("xfyun-init-failed-" + initRet);
            pendingCall = null;
            return;
        }
        ev("SDK就绪,创建会话");
        getBridge().getActivity().runOnUiThread(() -> {
            try {
                if (asr != null) { try { asr.stop(true); } catch (Exception ignored) {} asr = null; }
                asr = new ASR();
                final PluginCall active = pendingCall;
                asr.registerCallbacks(new AsrCallbacks() {
                    private volatile boolean done = false;
                    private void finish(String text) {
                        if (done) return;
                        done = true;
                        ev("拿到结果:" + (text == null ? "" : text));
                        recognizing.set(false);
                        PluginCall c = pendingCall;
                        pendingCall = null;
                        stopRecordThread();
                        if (c == null || c.isReleased()) return;
                        JSObject ret = new JSObject();
                        ret.put("text", text == null ? "" : text);
                        c.resolve(ret);
                    }
                    private void fail(String code) {
                        if (done) return;
                        done = true;
                        ev("失败:" + code);
                        recognizing.set(false);
                        PluginCall c = pendingCall;
                        pendingCall = null;
                        stopRecordThread();
                        if (c == null || c.isReleased()) return;
                        c.reject(code);
                    }
                    @Override public void onResult(ASR.ASRResult result, Object tag) {
                        try {
                            int status = result.getStatus();
                            String txt = result.getBestMatchText();
                            ev("回调status=" + status + " (包" + writeCount + ")");
                            Log.d(TAG, "onResult status=" + status + " text=" + txt);
                            if (status == 2) {
                                finish(txt);  // 最后一包是完整文本
                                try { if (asr != null) asr.stop(false); } catch (Exception ignored) {}
                            }
                        } catch (Throwable t) { Log.e(TAG, "onResult err", t); }
                    }
                    @Override public void onError(ASR.ASRError error, Object tag) {
                        int code = error != null ? error.getCode() : -1;
                        String msg = error != null ? error.getErrMsg() : "";
                        Log.e(TAG, "onError code=" + code + " msg=" + msg);
                        fail("xfyun-" + code + (msg == null || msg.isEmpty() ? "" : ":" + msg));
                    }
                    @Override public void onBeginOfSpeech() {}
                    @Override public void onEndOfSpeech() {}
                });
                asr.language("zh_cn");
                asr.domain("iat");
                asr.accent("mandarin");
                asr.ptt(true);
                asr.vadEos(2000);
                int ret = asr.start("nsw" + System.currentTimeMillis());
                ev("会话start ret=" + ret);
                Log.i(TAG, "asr.start ret=" + ret);
                if (ret != 0) {
                    recognizing.set(false);
                    PluginCall c = pendingCall; pendingCall = null;
                    if (c != null && !c.isReleased()) c.reject("xfyun-start-" + ret);
                    return;
                }
                startRecordThread();
            } catch (Throwable t) {
                Log.e(TAG, "doRecognize exception", t);
                recognizing.set(false);
                PluginCall c = pendingCall; pendingCall = null;
                if (c != null && !c.isReleased()) c.reject("xfyun-start-failed: " + (t.getMessage() == null ? "" : t.getMessage()));
            }
        });
    }

    /* ---------------- 录音线程：16k/16bit/mono，边录边写 ---------------- */
    private void startRecordThread() {
        stopRecordThread();
        recording.set(true);
        recordThread = new Thread(() -> {
            AudioRecord rec = null;
            try {
                int rate = 16000, ch = AudioFormat.CHANNEL_IN_MONO, enc = AudioFormat.ENCODING_PCM_16BIT;
                int min = AudioRecord.getMinBufferSize(rate, ch, enc);
                if (min == AudioRecord.ERROR_BAD_VALUE || min <= 0) throw new IllegalStateException("audio-bad-value");
                int bufSize = Math.max(min, 2560);
                rec = new AudioRecord(MediaRecorder.AudioSource.MIC, rate, ch, enc, bufSize);
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("audio-not-init");
                audioRecord = rec;
                rec.startRecording();
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
                ev("录音线程已启动,开始送数据");
                byte[] buf = new byte[1280]; // 40ms @16k/16bit/mono
                while (recording.get()) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n <= 0) {
                        if (n == AudioRecord.ERROR_INVALID_OPERATION || n == AudioRecord.ERROR_BAD_VALUE) {
                            ev("录音read错误:" + n); break;
                        }
                        continue;
                    }
                    byte[] chunk = new byte[n];
                    System.arraycopy(buf, 0, chunk, 0, n);
                    ASR a = asr;
                    if (a != null) {
                        int wr = a.write(chunk); // 40ms/包，不能再 sleep 拉长节奏
                        if (wr != 0) { writeErr++; if (writeErr <= 3) ev("write返回" + wr); }
                        writeCount++; audioBytes += n;
                        if (writeCount == 1) ev("首包已送出(" + n + "字节)");
                        else if (writeCount % 25 == 0) ev("已送" + writeCount + "包/" + (audioBytes/1024) + "KB");
                    }
                }
                ev("录音线程结束,共" + writeCount + "包,通知SDK结算");
            } catch (Throwable t) {
                Log.e(TAG, "record thread err", t);
                recognizing.set(false);
                PluginCall c = pendingCall; pendingCall = null;
                if (c != null && !c.isReleased()) c.reject("record-failed: " + (t.getMessage() == null ? "" : t.getMessage()));
            } finally {
                if (rec != null) {
                    try { rec.stop(); } catch (Exception ignored) {}
                    try { rec.release(); } catch (Exception ignored) {}
                }
                audioRecord = null;
            }
        }, "nsw-asr-record");
        recordThread.start();
    }

    private void stopRecordThread() {
        recording.set(false);
        Thread t = recordThread;
        recordThread = null;
        if (t != null && t.isAlive()) {
            try { t.join(300); } catch (Exception ignored) {}
        }
    }

    /** 前端松手：停录音 + 通知SDK数据传完，等云端下发最终结果走 onResult->finish */
    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) tts.stop();
        ev("收到stop,停录音并结算");
        if (!recording.get()) { // 录音线程已停（可能VAD已结束）
            JSObject ret = new JSObject(); ret.put("ok", true);
            if (call != null) call.resolve(ret);
            return;
        }
        stopRecordThread(); // join 等待录音线程真正退出，确保最后的数据已 write
        ASR a = asr;
        if (a != null) {
            int sr = a.stop(false); // false=等云端最后一包下发后结束
            ev("asr.stop(false) ret=" + sr + ",等待最终结果");
        }
        JSObject ret = new JSObject(); ret.put("ok", true);
        if (call != null) call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        stopRecordThread();
        if (asr != null) { try { asr.stop(true); } catch (Exception ignored) {} asr = null; }
        if (tts != null) { tts.stop(); tts.shutdown(); tts = null; }
        super.handleOnDestroy();
    }
}
