package com.nuansunwa.plugin;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URLEncoder;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * v38：讯飞「语音听写 WebAPI」直连版 NativeVoice。
 * 不再依赖 SparkChain SDK 的异步回调时序；用标准 WebSocket 协议自己控制：
 * 握手 -> 边录边发 PCM -> 松手发结束帧 -> 读 status==2 最终结果。
 * 任何一步失败都会把真实码传给前端诊断窗，不会再出现"按住没反应"。
 */
@CapacitorPlugin(
        name = "NativeVoice",
        requestCodes = {1001},
        permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class NativeVoice extends Plugin {
    private static final String TAG = "NSW-ASR-WS";
    private static final String HOST = "ws-api.xfyun.cn";
    private static final String PATH = "/v2/iat";
    // v47：真人音色 TTS —— 讯飞在线语音合成 WebAPI（精品音色）
    private static final String TTS_HOST = "tts-api.xfyun.cn";
    private static final String TTS_PATH = "/v2/tts";
    private static final String TTS_VOICE = "aisjinger";     // 精品女声·静儿（普通话，自然温暖）
    // v99：讯飞已授权的四川话真人音色「川妹子」，与普通话静儿为不同音库。
    //      实测 code=0、PCM 与 aisjinger 明显不同，老人友好语速(speed 33~45)下合成稳定。
    private static final String TTS_VOICE_SC = "x2_chuanmeizi"; // 四川话女声·川妹子
    // v101：v100 用 aisbabyxu(许小宝·少男童声) 真机听感仍偏女声，改为明确青年男声。
    //      aisjiuxu  = 许久·青年男声（讯飞经典男声，辨识度高，作默认"男孩音色"）；
    //      aisxiaoyu = 宇峰·青年男声（独立音库，作男声兜底）。
    //      实测 aisjiuxu/aisxiaoyu/aisduoxu/xiaoyu 音频 SHA 各不相同，均为已授权独立男声。
    private static final String TTS_VOICE_BOY = "aisjiuxu";   // 青年男声·许久（默认）
    private static final String TTS_VOICE_MAN = "aisxiaoyu";  // 青年男声·宇峰（兜底）
    private static final String APPID = "__XF_APPID__";
    private static final String APIKEY = "__XF_APIKEY__";
    private static final String APISECRET = "__XF_APISECRET__";
    private static final String APIKEY_ALT = "__XF_APIKEY_ALT__";

    private TextToSpeech tts;
    private AudioTrack ttsTrack;
    private volatile boolean ttsPlaying = false;
    private PluginCall pendingCall;
    private final AtomicBoolean recognizing = new AtomicBoolean(false);
    private Thread recordThread;
    private Thread readThread;
    private final AtomicBoolean recording = new AtomicBoolean(false);
    private final AtomicBoolean finalSent = new AtomicBoolean(false);
    private AudioRecord audioRecord;

    private volatile String lastEvent = "idle";
    private volatile long lastEventAt = 0;
    private volatile int writeCount = 0;
    private volatile long audioBytes = 0;
    private volatile int writeErr = 0;
    private volatile String partialText = "";
    private volatile boolean settled = false;
    private volatile long recognizeStartTime = 0;

    private android.os.Handler mainHandler = null;
    private Runnable settleGuard = null;

    private SSLSocket socket;
    private InputStream socketIn;
    private OutputStream socketOut;
    private final Object sendLock = new Object();

    private void ev(String msg) {
        String s = msg == null ? "" : msg;
        if (s.length() > 180) s = s.substring(0, 180) + "…";
        lastEvent = s;
        lastEventAt = System.currentTimeMillis();
        Log.i(TAG, "EV " + s);
        try {
            JSObject d = new JSObject();
            d.put("msg", s);
            notifyListeners("asrEvent", d);
        } catch (Throwable ignored) {}
    }

    private void scheduleGuard(long delayMs) {
        cancelGuard();
        if (mainHandler == null) mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        settleGuard = new Runnable() {
            @Override public void run() {
                settleGuard = null;
                if (settled) return;
                String t = partialText == null ? "" : partialText.trim();
                ev("兜底结算(" + delayMs + "ms) 文本=" + (t.isEmpty() ? "(空)" : t));
                if (!t.isEmpty()) settle(t);
                else failCall("xfyun-no-result:包" + writeCount + "/字节" + audioBytes + "/最后事件" + lastEvent);
            }
        };
        mainHandler.postDelayed(settleGuard, delayMs);
    }

    private void cancelGuard() {
        if (mainHandler != null && settleGuard != null) mainHandler.removeCallbacks(settleGuard);
        settleGuard = null;
    }

    private void settle(String text) {
        if (settled) return;
        settled = true;
        cancelGuard();
        recognizing.set(false);
        PluginCall c = pendingCall;
        pendingCall = null;
        sendFinalFrame();
        stopRecordThread();
        closeSocket();
        if (c == null || c.isReleased()) return;
        JSObject ret = new JSObject();
        ret.put("text", text == null ? "" : text);
        c.resolve(ret);
    }

    private void failCall(String code) {
        if (settled) return;
        settled = true;
        writeErr++;
        cancelGuard();
        recognizing.set(false);
        PluginCall c = pendingCall;
        pendingCall = null;
        stopRecordThread();
        closeSocket();
        ev("失败:" + code);
        if (c == null || c.isReleased()) return;
        c.reject(code);
    }

    private String[][] credentialCombos() {
        // v40：本地实测已确认唯一正确组合——apiKey=5aaa...(apikey.txt)，
        // apiSecret=ZTYx...(apisecret.txt)。放首位命中，其余仅作兜底。
        return new String[][] {
                { APIKEY, APISECRET },
                { APIKEY_ALT, APISECRET },
                { APISECRET, APIKEY_ALT },
                { APISECRET, APIKEY },
                { APIKEY, APIKEY_ALT },
                { APIKEY_ALT, APIKEY }
        };
    }

    private String hmacSha256(String data, String key) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key.getBytes("UTF-8"), "HmacSHA256"));
        return android.util.Base64.encodeToString(mac.doFinal(data.getBytes("UTF-8")), android.util.Base64.NO_WRAP);
    }

    private String rfc1123Now() {
        SimpleDateFormat f = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("GMT"));
        return f.format(new Date());
    }

    private String enc(String s) throws Exception {
        return URLEncoder.encode(s, "UTF-8");
    }

    private String readHttpHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        int prev = -1;
        while (true) {
            int b = in.read();
            if (b < 0) throw new EOFException("handshake-eof");
            bo.write(b);
            if (prev == '\r' && b == '\n') {
                String s = bo.toString("US-ASCII");
                if (s.endsWith("\r\n\r\n")) return s;
            }
            prev = b;
        }
    }

    private void connect(String apiKey, String apiSecret) throws Exception {
        String date = rfc1123Now();
        String signData = "host: " + HOST + "\ndate: " + date + "\nGET " + PATH + " HTTP/1.1";
        String sig = hmacSha256(signData, apiSecret);
        // 说明：signature 必须用 API Secret 计算，apiKey 只放进 api_key 参数。
        String authOrigin = "api_key=\"" + apiKey + "\", algorithm=\"hmac-sha256\", headers=\"host date request-line\", signature=\"" + sig + "\"";
        // v40 关键修复：讯飞 IAT WebAPI 要求 authorization 先做 Base64 编码，再放进 URL。
        // 之前直接明文 urlencode，讯飞返回 401{"message":"Unauthorized"}，导致永远卡在"正在连接讯飞"。
        // 本地用真实凭证实测：Base64 后握手返回 101 Switching Protocols，且收到 code=0/status=2 最终结果帧。
        String auth = android.util.Base64.encodeToString(authOrigin.getBytes("UTF-8"), android.util.Base64.NO_WRAP);
        String target = PATH + "?authorization=" + enc(auth) + "&date=" + enc(date) + "&host=" + enc(HOST);

        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
        SSLSocket s = (SSLSocket) factory.createSocket();
        s.connect(new InetSocketAddress(HOST, 443), 6000);
        s.setSoTimeout(8000);
        s.startHandshake();
        OutputStream out = s.getOutputStream();
        String req = "GET " + target + " HTTP/1.1\r\n"
                + "Host: " + HOST + "\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + android.util.Base64.encodeToString(rand4(), android.util.Base64.NO_WRAP) + "\r\n"
                + "Sec-WebSocket-Version: 13\r\n\r\n";
        out.write(req.getBytes("UTF-8"));
        out.flush();
        String headers = readHttpHeaders(s.getInputStream());
        String firstLine = headers.split("\r\n")[0];
        if (!firstLine.contains(" 101")) {
            try { s.close(); } catch (Throwable ignored) {}
            throw new IOException("handshake-" + firstLine);
        }
        socket = s;
        socketIn = s.getInputStream();
        socketOut = out;
    }

    private void openSocket() throws Exception {
        Exception last = null;
        String[][] combos = credentialCombos();
        for (int i = 0; i < combos.length; i++) {
            String key = combos[i][0];
            String secret = combos[i][1];
            if (key == null || key.isEmpty() || secret == null || secret.isEmpty()) continue;
            try {
                connect(key, secret);
                ev("讯飞已连接(凭证组合" + (i + 1) + ")");
                return;
            } catch (Exception e) {
                last = e;
                Log.w(TAG, "connect combo#" + i + " failed: " + e.getMessage());
            }
        }
        throw (last == null ? new IOException("no-credential") : last);
    }

    private byte[] rand4() {
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        return b;
    }

    private void sendFrame(int opcode, byte[] payload) throws IOException {
        if (socketOut == null) throw new IOException("socket-closed");
        sendFrameTo(socketOut, opcode, payload);
    }

    /* v47：TTS 用独立 socket，帧发送抽成可传入 OutputStream 的通用方法 */
    private void sendFrameTo(OutputStream out, int opcode, byte[] payload) throws IOException {
        if (out == null) throw new IOException("socket-closed");
        synchronized (sendLock) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            bo.write(0x80 | opcode);
            int len = payload.length;
            if (len <= 125) {
                bo.write(0x80 | len);
            } else if (len <= 65535) {
                bo.write(0x80 | 126);
                bo.write((len >>> 8) & 0xff);
                bo.write(len & 0xff);
            } else {
                bo.write(0x80 | 127);
                for (int i = 7; i >= 0; i--) bo.write((int) (((long) len >>> (8 * i)) & 0xff));
            }
            byte[] mask = rand4();
            bo.write(mask, 0, 4);
            for (int i = 0; i < len; i++) bo.write(payload[i] ^ mask[i % 4]);
            out.write(bo.toByteArray());
            out.flush();
        }
    }

    private void sendJson(String json) {
        if (settled || socketOut == null) return;
        try {
            sendFrame(1, json.getBytes("UTF-8"));
        } catch (Throwable t) {
            writeErr++;
            ev("发送失败:" + safeMsg(t));
            failCall("ws-send-failed:" + safeMsg(t));
        }
    }

    private String safeMsg(Throwable t) {
        String m = t == null ? "" : t.getMessage();
        return m == null || m.isEmpty() ? t.getClass().getSimpleName() : m;
    }

    private JSONObject dataFrame(int status, String base64Audio) throws Exception {
        JSONObject data = new JSONObject();
        data.put("status", status);
        data.put("format", "audio/L16;rate=16000");
        data.put("encoding", "raw");
        data.put("audio", base64Audio == null ? "" : base64Audio);
        JSONObject root = new JSONObject();
        root.put("data", data);
        return root;
    }

    private void sendFirstFrame(String base64Audio) throws Exception {
        JSONObject common = new JSONObject();
        common.put("app_id", APPID);
        JSONObject biz = new JSONObject();
        biz.put("language", "zh_cn");
        biz.put("domain", "iat");
        biz.put("accent", "mandarin");
        // v41 根因修复：讯飞后端点静默参数名是 eos（默认2000ms），
        // 之前误写 vad_eos 属无效参数被忽略，老人说话停顿2秒就被判定结束 -> "按住几秒自动失效"。
        // 官方 FAQ：超过 eos 静默时间引擎认为音频结束并自动断开。设 10000ms 容忍长停顿。
        biz.put("eos", 10000);
        // ptt=1 是标点添加（非按键说话），保留；不开启 dwa 动态修正，保持增量结果拼接逻辑不变。
        biz.put("ptt", 1);
        JSONObject root = dataFrame(0, base64Audio);
        root.put("common", common);
        root.put("business", biz);
        sendJson(root.toString());
    }

    private void sendFinalFrame() {
        if (finalSent.get() || socketOut == null) return;
        finalSent.set(true);
        try {
            sendJson(dataFrame(2, "").toString());
            ev("已发送结束帧，等待最终文字");
        } catch (Throwable ignored) {}
    }

    private byte[] readExact(InputStream in, int len) throws IOException {
        byte[] b = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(b, off, len - off);
            if (n < 0) throw new EOFException("ws-eof");
            off += n;
        }
        return b;
    }

    private void startReadThread() {
        readThread = new Thread(() -> {
            try {
                while (!settled && socketIn != null) {
                    int h = socketIn.read();
                    int h2 = socketIn.read();
                    if (h < 0 || h2 < 0) throw new EOFException("ws-closed");
                    int opcode = h & 0x0f;
                    int len = h2 & 0x7f;
                    if (len == 126) {
                        byte[] ext = readExact(socketIn, 2);
                        len = ((ext[0] & 0xff) << 8) | (ext[1] & 0xff);
                    } else if (len == 127) {
                        byte[] ext = readExact(socketIn, 8);
                        long v = 0;
                        for (int i = 0; i < 8; i++) v = (v << 8) | (ext[i] & 0xff);
                        len = (int) v;
                    }
                    byte[] payload = readExact(socketIn, len);
                    if (opcode == 9) {
                        try { sendFrame(10, payload); } catch (Throwable ignored) {}
                    } else if (opcode == 8) {
                        break;
                    } else if (opcode == 1) {
                        handleServerText(new String(payload, "UTF-8"));
                    }
                }
            } catch (Throwable t) {
                if (!settled) {
                    ev("读取结束:" + safeMsg(t));
                    if (!settled) failCall("ws-read-failed:" + safeMsg(t));
                }
            }
        }, "nsws-asr-read");
        readThread.start();
    }

    private void handleServerText(String text) {
        try {
            JSONObject root = new JSONObject(text);
            int code = root.optInt("code", -1);
            String msg = root.optString("message", "");
            if (code != 0) {
                failCall("xfyun-" + code + (msg.isEmpty() ? "" : ":" + msg));
                return;
            }
            JSONObject data = root.optJSONObject("data");
            if (data == null) return;
            int status = data.optInt("status", -1);
            JSONObject result = data.optJSONObject("result");
            if (result != null) {
                JSONArray ws = result.optJSONArray("ws");
                StringBuilder frameText = new StringBuilder();
                if (ws != null) {
                    for (int i = 0; i < ws.length(); i++) {
                        JSONObject w = ws.optJSONObject(i);
                        if (w == null) continue;
                        JSONArray cw = w.optJSONArray("cw");
                        if (cw == null) continue;
                        for (int j = 0; j < cw.length(); j++) {
                            JSONObject c = cw.optJSONObject(j);
                            if (c == null) continue;
                            String word = c.optString("w", "");
                            if (!word.isEmpty()) frameText.append(word);
                        }
                    }
                }
                mergeText(frameText.toString());
            }
            if (status == 2) {
                settle(partialText == null ? "" : partialText.trim());
            }
        } catch (Throwable t) {
            Log.e(TAG, "handleServerText", t);
        }
    }

    private void mergeText(String frameText) {
        if (frameText == null || frameText.isEmpty()) return;
        String p = partialText == null ? "" : partialText;
        if (frameText.startsWith(p)) partialText = frameText;
        else if (!p.startsWith(frameText)) partialText = p + frameText;
        ev("识别中:" + partialText);
    }

    private void closeSocket() {
        try { if (socketOut != null) socketOut.close(); } catch (Throwable ignored) {}
        try { if (socketIn != null) socketIn.close(); } catch (Throwable ignored) {}
        try { if (socket != null) socket.close(); } catch (Throwable ignored) {}
        socket = null; socketIn = null; socketOut = null;
    }

    /* ---------------- TTS（v47：讯飞在线真人音色，失败降级系统合成音） ---------------- */
    /* v100：按请求选定音色；默认男孩童声 aisbabyxu。
       voice 可选：boy(默认)/man(青年男声)/sc(四川话川妹子)/girl(普通话静儿)。 */
    private String pickVoice(String voice, String lang) {
        String v = voice == null ? "" : voice.trim().toLowerCase(Locale.US);
        if ("sc".equals(v) || "chuanmeizi".equals(v) || TTS_VOICE_SC.equals(v)) return TTS_VOICE_SC;
        if ("boy".equals(v) || "jiuxu".equals(v) || TTS_VOICE_BOY.equals(v)) return TTS_VOICE_BOY;
        if ("man".equals(v) || "xiaoyu".equals(v) || TTS_VOICE_MAN.equals(v)) return TTS_VOICE_MAN;
        if ("girl".equals(v) || "jing'er".equals(v) || TTS_VOICE.equals(v)) return TTS_VOICE;
        return TTS_VOICE_BOY;
    }
    private String voiceLabel(String vcn) {
        if (TTS_VOICE_BOY.equals(vcn)) return "男孩音色·许久男声";
        if (TTS_VOICE_MAN.equals(vcn)) return "青年男声·宇峰";
        if (TTS_VOICE_SC.equals(vcn)) return "四川话川妹子";
        return "普通话静儿";
    }
    private int speedForRate(float rate) {
        int speed = Math.round((rate - 0.72f) / 0.28f * 34f) + 33; // 33..67
        return speed < 0 ? 0 : (speed > 100 ? 100 : speed);
    }
    private int optClamped(JSONObject o, String k, int def, int lo, int hi) {
        int v = o.optInt(k, def);
        return v < lo ? lo : (v > hi ? hi : v);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1.0f);
        float vol = call.getFloat("volume", 1.0f);
        if (text == null || text.trim().isEmpty()) {
            JSObject ret = new JSObject(); ret.put("ok", true); call.resolve(ret); return;
        }
        // 每次先停掉上一段朗读，避免叠音
        stopTtsPlayback();
        final String ft = text; final float fr = rate; final float fv = vol;
        // v100：前端可传 segments（按文字情感分析出的逐句语速/音高/音量/停顿）实现"有感情地读"；
        //      音色默认男孩童声 aisbabyxu；失败依次回退单段同音色 -> 青年男声 -> 系统音。
        final String vcn = pickVoice(call.getString("voice", ""), call.getString("lang", ""));
        final JSArray segs = call.getArray("segments");
        final int baseSpeed = speedForRate(fr);
        final String label = voiceLabel(vcn);
        new Thread(() -> {
            try {
                byte[] pcm = synthesizeSegments(ft, segs, baseSpeed, 50, 50, vcn);
                if (pcm == null || pcm.length < 128) throw new IOException("tts-empty-audio");
                ev(label + (segs != null && segs.length() > 1 ? "·情感分段(" + segs.length() + ")" : "")
                        + "合成成功 " + (pcm.length / 1024) + "KB");
                playTts(pcm, fv, call);
            } catch (Throwable t) {
                Log.w(TAG, label + " TTS failed, try fallback: " + safeMsg(t));
                ev(label + "合成失败，回退单段:" + safeMsg(t));
                try {
                    byte[] pcm = synthesizeTts(ft, baseSpeed, 50, 50, vcn);
                    if (pcm == null || pcm.length < 128) throw new IOException("tts-empty-audio");
                    playTts(pcm, fv, call);
                } catch (Throwable t2) {
                    Log.w(TAG, label + " fallback single failed, try man voice: " + safeMsg(t2));
                    ev("男孩音色失败，回退青年男声:" + safeMsg(t2));
                    try {
                        byte[] pcm = synthesizeTts(ft, baseSpeed, 50, 50, TTS_VOICE_MAN);
                        if (pcm == null || pcm.length < 128) throw new IOException("tts-empty-audio");
                        playTts(pcm, fv, call);
                    } catch (Throwable t3) {
                        Log.w(TAG, "xfyun TTS failed, fallback system: " + safeMsg(t3));
                        ev("真人音色失败，降级系统音:" + safeMsg(t3));
                        new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> speakSystem(ft, fr, fv, call));
                    }
                }
            }
        }, "nsws-tts").start();
    }

    /* v100：按前端情感韵律分段逐句合成，段间插入静音停顿，拼成一条 PCM 播放。
       标准 /v2/tts 无独立 emotion 字段，情感由 speed/pitch/volume + 停顿起伏表达。 */
    private byte[] synthesizeSegments(String fallbackText, JSONArray segs,
                                      int baseSpeed, int basePitch, int baseVolume, String vcn) throws Exception {
        if (segs == null || segs.length() == 0)
            return synthesizeTts(fallbackText, baseSpeed, basePitch, baseVolume, vcn);
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        int written = 0;
        for (int i = 0; i < segs.length(); i++) {
            JSONObject s = segs.optJSONObject(i);
            if (s == null) continue;
            String t = s.optString("text", "");
            if (t == null || t.trim().isEmpty()) continue;
            int sp = optClamped(s, "speed", baseSpeed, 15, 85);
            int pi = optClamped(s, "pitch", basePitch, 20, 80);
            int vo = optClamped(s, "volume", baseVolume, 20, 80);
            byte[] part = synthesizeTts(t, sp, pi, vo, vcn);
            if (part != null && part.length > 0) { all.write(part); written++; }
            int pause = s.optInt("pauseMs", 0);
            if (pause > 0 && pause < 1500 && i < segs.length() - 1 && written > 0) {
                // 16kHz / 16bit / mono = 32 字节每毫秒
                all.write(new byte[(int) (pause * 32L)]);
            }
        }
        if (written == 0) throw new IOException("tts-empty-segments");
        return all.toByteArray();
    }

    /* 讯飞在线语音合成 WebAPI：握手 -> 发合成请求 -> 收 MP3 分片 -> 拼成完整字节。
       与 ASR 完全独立的 socket，不碰 recognizing/settled 等识别状态。 */
    private byte[] synthesizeTts(String text, int speed, int pitch, int volume, String vcn) throws Exception {
        String date = rfc1123Now();
        String signData = "host: " + TTS_HOST + "\ndate: " + date + "\nGET " + TTS_PATH + " HTTP/1.1";
        String sig = hmacSha256(signData, APISECRET);
        String authOrigin = "api_key=\"" + APIKEY + "\", algorithm=\"hmac-sha256\", headers=\"host date request-line\", signature=\"" + sig + "\"";
        String auth = android.util.Base64.encodeToString(authOrigin.getBytes("UTF-8"), android.util.Base64.NO_WRAP);
        String target = TTS_PATH + "?authorization=" + enc(auth) + "&date=" + enc(date) + "&host=" + enc(TTS_HOST);

        SSLSocket s = null; InputStream in = null; OutputStream out = null;
        try {
            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            s = (SSLSocket) factory.createSocket();
            s.connect(new InetSocketAddress(TTS_HOST, 443), 6000);
            s.setSoTimeout(15000);
            s.startHandshake();
            out = s.getOutputStream();
            String req = "GET " + target + " HTTP/1.1\r\n"
                    + "Host: " + TTS_HOST + "\r\n"
                    + "Upgrade: websocket\r\n"
                    + "Connection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: " + android.util.Base64.encodeToString(rand4(), android.util.Base64.NO_WRAP) + "\r\n"
                    + "Sec-WebSocket-Version: 13\r\n\r\n";
            out.write(req.getBytes("UTF-8"));
            out.flush();
            in = s.getInputStream();
            String headers = readHttpHeaders(in);
            String firstLine = headers.split("\r\n")[0];
            if (!firstLine.contains(" 101")) throw new IOException("tts-handshake-" + firstLine);

            JSONObject common = new JSONObject(); common.put("app_id", APPID);
            JSONObject biz = new JSONObject();
            // v48：改用裸 PCM（aue=raw）。v47 的 MP3 分片是流式拼接，Android MediaPlayer
            // 对这种非帧边界拼接的 MP3 解码兼容差，真机播放出来是乱码听不懂。
            // 裸 PCM 用 AudioTrack 直接写，零解码，最可靠。
            // v49 关键修复：必须显式传 tte=utf8。讯飞文档虽称默认 UTF8，但实测不传时
            // 会把 UTF-8 中文按错误编码解读，合成出读音错乱的"乱码"（IAT 回环验证：
            // 不传 tte -> "新年产却还郭熙蝶划付洪山堆毯"；传 tte=utf8 -> 原文完全一致）。
            biz.put("aue", "raw");
            biz.put("auf", "audio/L16;rate=16000");
            biz.put("vcn", vcn);                     // v100：按 voice 选男孩/男声/川妹子/静儿
            biz.put("tte", "utf8");                  // v49：文本按 UTF-8 解读，根治乱码
            // v100：语速/音高/音量由前端情感韵律分析逐句给出，实测三参数均真实生效
            biz.put("speed", speed);
            biz.put("volume", volume);
            biz.put("pitch", pitch);
            biz.put("bgs", 0);
            biz.put("reg", "0");
            JSONObject data = new JSONObject();
            data.put("text", android.util.Base64.encodeToString(text.getBytes("UTF-8"), android.util.Base64.NO_WRAP));
            data.put("status", 2);                   // 一次性合成
            JSONObject root = new JSONObject();
            root.put("common", common); root.put("business", biz); root.put("data", data);
            sendFrameTo(out, 1, root.toString().getBytes("UTF-8"));

            ByteArrayOutputStream mp3 = new ByteArrayOutputStream();
            long t0 = System.currentTimeMillis();
            while (System.currentTimeMillis() - t0 < 30000 && mp3.size() < 4 * 1024 * 1024) {
                int h = in.read(); int h2 = in.read();
                if (h < 0 || h2 < 0) throw new EOFException("tts-ws-closed");
                int opcode = h & 0x0f;
                int len = h2 & 0x7f;
                if (len == 126) { byte[] e = readExact(in, 2); len = ((e[0] & 0xff) << 8) | (e[1] & 0xff); }
                else if (len == 127) { byte[] e = readExact(in, 8); long v = 0; for (int i = 0; i < 8; i++) v = (v << 8) | (e[i] & 0xff); len = (int) v; }
                byte[] payload = readExact(in, len);
                if (opcode == 9) { try { sendFrameTo(out, 10, payload); } catch (Throwable ignored) {} continue; }
                if (opcode == 8) break;
                if (opcode == 1) {
                    JSONObject r = new JSONObject(new String(payload, "UTF-8"));
                    int code = r.optInt("code", -1);
                    if (code != 0) throw new IOException("xfyun-tts-" + code + ":" + r.optString("message", ""));
                    JSONObject d = r.optJSONObject("data");
                    if (d == null) continue;
                    String audio = d.optString("audio", "");
                    if (!audio.isEmpty()) mp3.write(android.util.Base64.decode(audio, android.util.Base64.NO_WRAP));
                    if (d.optInt("status", -1) == 2) break;
                }
            }
            return mp3.toByteArray();
        } finally {
            try { if (out != null) out.close(); } catch (Throwable ignored) {}
            try { if (in != null) in.close(); } catch (Throwable ignored) {}
            try { if (s != null) s.close(); } catch (Throwable ignored) {}
        }
    }

    private void stopTtsPlayback() {
        AudioTrack at = ttsTrack;
        ttsTrack = null;
        ttsPlaying = false;
        if (at != null) {
            try { if (at.getState() == AudioTrack.STATE_INITIALIZED) at.stop(); at.release(); } catch (Throwable ignored) {}
        }
        if (tts != null) { try { tts.stop(); } catch (Throwable ignored) {} }
    }

    /* v48：用 AudioTrack 直接播放讯飞返回的裸 PCM（16kHz/16bit/mono），
       彻底绕开 MediaPlayer 解码流式 MP3 的兼容问题。全部数据写入后按实际时长
       post 一个收尾 resolve，让 JS 的口型动画等到读完。 */
    private void playTts(byte[] pcm, float vol, PluginCall call) {
        final int SR = 16000;
        final float vv = (vol < 0f) ? 0f : (vol > 1f ? 1f : vol);
        new Thread(() -> {
            AudioTrack at = null;
            try {
                stopTtsPlayback();
                int minBuf = AudioTrack.getMinBufferSize(SR, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
                int bufSize = Math.max(minBuf, Math.max(4096, pcm.length));
                at = new AudioTrack(AudioManager.STREAM_MUSIC, SR,
                        AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT,
                        bufSize, AudioTrack.MODE_STREAM);
                ttsTrack = at;
                at.setVolume(vv);
                at.play();
                ttsPlaying = true;
                ev("真人音色开始播放 " + (pcm.length / 1024) + "KB PCM");
                int off = 0;
                while (off < pcm.length && ttsPlaying && at == ttsTrack) {
                    int chunk = Math.min(4096, pcm.length - off);
                    int n = at.write(pcm, off, chunk);
                    if (n <= 0) break;
                    off += n;
                }
                long playMs = (long) (pcm.length / 2.0 / SR * 1000);
                if (playMs < 300) playMs = 300;
                final AudioTrack ref = at;
                new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                    ttsPlaying = false;
                    try { if (ref.getState() == AudioTrack.STATE_INITIALIZED) ref.stop(); ref.release(); } catch (Throwable ignored) {}
                    if (ttsTrack == ref) ttsTrack = null;
                    JSObject ret = new JSObject(); ret.put("ok", true); ret.put("engine", "xfyun-pcm");
                    if (call != null && !call.isReleased()) call.resolve(ret);
                }, playMs + 120);
            } catch (Throwable t) {
                ttsPlaying = false;
                if (at != null) { try { at.release(); } catch (Throwable ignored) {} }
                if (ttsTrack == at) ttsTrack = null;
                ev("真人音色播放异常:" + safeMsg(t));
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() ->
                        speakSystem(call.getString("text", ""), 1.0f, vv, call));
            }
        }, "nsws-tts-play").start();
    }

    /* 降级：系统自带合成音（老路径），保留保证任何情况下都能出声 */
    private void speakSystem(String text, float rate, float vol, PluginCall call) {
        try {
            if (tts == null) {
                final String ft = text; final float fr = rate; final float fv = vol;
                tts = new TextToSpeech(getContext(), status -> {
                    if (status == TextToSpeech.SUCCESS) doSpeak(ft, fr, fv, call);
                    else { JSObject ret = new JSObject(); ret.put("ok", false); ret.put("engine", "none"); if (call != null && !call.isReleased()) call.resolve(ret); }
                });
            } else doSpeak(text, rate, vol, call);
        } catch (Throwable t) {
            JSObject ret = new JSObject(); ret.put("ok", false); ret.put("engine", "none");
            if (call != null && !call.isReleased()) call.resolve(ret);
        }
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
            // 系统音无法精确知道结束时刻，用估算时长后 resolve，保证口型动画能收尾
            long approx = Math.max(1200L, (long) (text.length() * 260L / Math.max(0.5f, rate)));
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                JSObject ret = new JSObject(); ret.put("ok", true); ret.put("engine", "system-fallback");
                if (call != null && !call.isReleased()) call.resolve(ret);
            }, approx);
        } catch (Exception e) {
            JSObject ret = new JSObject(); ret.put("ok", false); ret.put("engine", "none");
            if (call != null && !call.isReleased()) call.resolve(ret);
        }
    }

    @PluginMethod
    public void checkAsr(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("backend", "xfyun-webapi");
        ret.put("sdkInited", true);
        ret.put("appid", APPID);
        ret.put("writeCount", writeCount);
        ret.put("writeErr", writeErr);
        ret.put("audioBytes", audioBytes);
        ret.put("lastEvent", lastEvent);
        ret.put("eventAgeMs", lastEventAt > 0 ? (System.currentTimeMillis() - lastEventAt) : -1);
        ret.put("partialText", partialText == null ? "" : partialText);
        ret.put("recognizing", recognizing.get());
        ret.put("ttsEngine", "xfyun-online:" + TTS_VOICE_BOY + "/" + TTS_VOICE_MAN + "/" + TTS_VOICE_SC + "/" + TTS_VOICE);
        ret.put("ttsPlaying", ttsPlaying);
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
        if (recognizing.get()) {
            long elapsed = System.currentTimeMillis() - recognizeStartTime;
            if (elapsed > 20000) {
                ev("检测到上次识别卡死(" + (elapsed / 1000) + "s)，强制复位");
                settled = true; cancelGuard(); stopRecordThread(); closeSocket();
                recognizing.set(false);
            }
        }
        if (!recognizing.compareAndSet(false, true)) {
            call.reject("asr-busy"); return;
        }
        boolean granted = false;
        try {
            granted = androidx.core.content.ContextCompat.checkSelfPermission(
                    getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) {}
        if (granted) doRecognize(call);
        else requestPermissionForAlias("microphone", call, "onMicPermission");
    }

    @PermissionCallback
    private void onMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) doRecognize(call);
        else { recognizing.set(false); call.reject("no-permission"); }
    }

    private void doRecognize(PluginCall call) {
        pendingCall = call;
        writeCount = 0; writeErr = 0; audioBytes = 0;
        partialText = ""; settled = false;
        finalSent.set(false);
        recognizeStartTime = System.currentTimeMillis();
        // v41：eos 容忍10秒停顿，总兜底相应放宽到20秒，避免说话慢被误判空结果
        scheduleGuard(20000);
        ev("正在连接讯飞…");
        new Thread(() -> {
            try {
                openSocket();
                startReadThread();
                startRecordThread();
            } catch (Throwable t) {
                failCall("connect-failed:" + safeMsg(t));
            }
        }, "nsws-asr-start").start();
    }

    private void startRecordThread() {
        stopRecordThread();
        recording.set(true);
        recordThread = new Thread(() -> {
            AudioRecord rec = null;
            boolean first = true;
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
                ev("已开麦，开始说话");
                byte[] buf = new byte[1280];
                while (recording.get() && !settled) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n <= 0) {
                        if (n == AudioRecord.ERROR_INVALID_OPERATION || n == AudioRecord.ERROR_BAD_VALUE) {
                            ev("录音read错误:" + n); break;
                        }
                        continue;
                    }
                    byte[] chunk = new byte[n];
                    System.arraycopy(buf, 0, chunk, 0, n);
                    String b64 = android.util.Base64.encodeToString(chunk, android.util.Base64.NO_WRAP);
                    if (first) { sendFirstFrame(b64); first = false; ev("首包已送出(" + n + "字节)"); }
                    else sendJson(dataFrame(1, b64).toString());
                    writeCount++; audioBytes += n;
                    // v41：每10帧(≈0.4s)上报一次，面板能实时看到收音进度，用户不会以为"没反应"
                    if (writeCount % 10 == 0) ev("正在听·已送" + writeCount + "包/" + (audioBytes / 1024) + "KB");
                }
                ev("录音结束，共" + writeCount + "包");
                sendFinalFrame();
            } catch (Throwable t) {
                Log.e(TAG, "record thread", t);
                failCall("record-failed:" + safeMsg(t));
            } finally {
                if (rec != null) {
                    try { rec.stop(); } catch (Throwable ignored) {}
                    try { rec.release(); } catch (Throwable ignored) {}
                }
                audioRecord = null;
            }
        }, "nsws-asr-record");
        recordThread.start();
    }

    private void stopRecordThread() {
        recording.set(false);
        Thread t = recordThread;
        recordThread = null;
        if (t != null && t != Thread.currentThread()) {
            try { t.join(800); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        AudioRecord ar = audioRecord;
        if (ar != null) {
            try { ar.stop(); } catch (Throwable ignored) {}
            try { ar.release(); } catch (Throwable ignored) {}
            audioRecord = null;
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopTtsPlayback();
        ev("收到stop，结束收音");
        stopRecordThread();
        sendFinalFrame();
        if (!settled && pendingCall != null) scheduleGuard(5000);
        JSObject ret = new JSObject(); ret.put("ok", true);
        if (call != null) call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        settled = true;
        cancelGuard();
        stopRecordThread();
        closeSocket();
        stopTtsPlayback();
        if (tts != null) { try { tts.shutdown(); } catch (Throwable ignored) {} tts = null; }
        super.handleOnDestroy();
    }
}
