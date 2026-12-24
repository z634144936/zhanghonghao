package com.nuansunwa.plugin;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;

/**
 * v84：把任意视频（尤其是 Android WebView MediaRecorder 产出的 WebM/VP8+Opus）
 * 用 Android 硬件 MediaCodec 解码并重编码为 H.264 + AAC 的 MP4。
 * 原因：微信小程序 video 组件在 iOS 上完全不支持 webm/VP8，播 APK 发来的 WebM 会黑屏；
 *       mp4 + H.264 是 iOS/Android 双端唯一通用格式。
 * 调用：Capacitor.nativePromise('VideoTranscode','transcode',{base64:'<纯base64>'})
 * 返回：{base64:'<mp4纯base64>', mime:'video/mp4', bytes:n}
 * 全程后台线程 + try/catch：任何异常只 reject，绝不崩 App。
 */
@CapacitorPlugin(name = "VideoTranscode")
public class VideoTranscode extends Plugin {
    private static final String TAG = "NSW-VideoTranscode";
    private static final int MAX_OUT_BYTES = 2 * 1024 * 1024; // 输出上限 2MB，转发内联安全

    private static class Pending {
        final byte[] data;
        final MediaCodec.BufferInfo info;
        Pending(ByteBuffer buf, MediaCodec.BufferInfo src) {
            info = new MediaCodec.BufferInfo();
            info.set(src.offset, src.size, src.presentationTimeUs, src.flags);
            data = new byte[src.size];
            ByteBuffer dup = buf.duplicate();
            dup.position(src.offset);
            dup.limit(src.offset + src.size);
            dup.get(data);
        }
    }

    @PluginMethod
    public void transcode(final PluginCall call) {
        String b64 = call.getString("base64", "");
        if (b64 == null || b64.trim().isEmpty()) {
            call.reject("empty input");
            return;
        }
        int comma = b64.indexOf(',');
        if (b64.startsWith("data:") && comma > 0) b64 = b64.substring(comma + 1);
        final String inputB64 = b64;

        new Thread(new Runnable() {
            @Override
            public void run() {
                File in = null, out = null;
                try {
                    android.content.Context ctx = getContext();
                    if (ctx == null) { call.reject("no context"); return; }
                    long stamp = System.currentTimeMillis();
                    in = new File(ctx.getCacheDir(), "ns_vin_" + stamp + ".bin");
                    out = new File(ctx.getCacheDir(), "ns_vout_" + stamp + ".mp4");

                    byte[] raw = Base64.decode(inputB64, Base64.DEFAULT);
                    if (raw.length == 0) { call.reject("decode base64 failed"); return; }
                    FileOutputStream fos = new FileOutputStream(in);
                    fos.write(raw);
                    fos.close();

                    String mp4B64 = transcodeFile(in, out);
                    long len = out.length();
                    if (len <= 0 || len > MAX_OUT_BYTES) {
                        call.reject("output too large or empty: " + len);
                        return;
                    }
                    JSObject ret = new JSObject();
                    ret.put("base64", mp4B64);
                    ret.put("mime", "video/mp4");
                    ret.put("bytes", (int) len);
                    call.resolve(ret);
                } catch (Throwable t) {
                    Log.w(TAG, "transcode failed", t);
                    call.reject("transcode failed: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
                } finally {
                    if (in != null) in.delete();
                    if (out != null) out.delete();
                }
            }
        }, "ns-video-transcode").start();
    }

    private static String transcodeFile(File in, File out) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        MediaMuxer muxer = null;
        MediaCodec vdec = null, venc = null, adec = null, aenc = null;
        try {
            ex.setDataSource(in.getAbsolutePath());
            int vi = -1, ai = -1;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime == null) continue;
                if (vi < 0 && mime.startsWith("video/")) vi = i;
                else if (ai < 0 && mime.startsWith("audio/")) ai = i;
            }
            if (vi < 0) throw new Exception("no video track");
            MediaFormat vf = ex.getTrackFormat(vi);
            String vMime = vf.getString(MediaFormat.KEY_MIME);
            int sw = vf.getInteger(MediaFormat.KEY_WIDTH);
            int sh = vf.getInteger(MediaFormat.KEY_HEIGHT);
            if (sw <= 0 || sh <= 0) throw new Exception("bad video size");

            // 缩放到最大边 480、偶数尺寸：12 秒 220kbps → 约 300KB，适合内联发送
            int scale = Math.max(1, (Math.max(sw, sh) + 479) / 480);
            int ow = Math.max(2, (sw / scale) / 2 * 2);
            int oh = Math.max(2, (sh / scale) / 2 * 2);

            MediaFormat vof = MediaFormat.createVideoFormat("video/avc", ow, oh);
            vof.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            vof.setInteger(MediaFormat.KEY_BIT_RATE, 220000);
            vof.setInteger(MediaFormat.KEY_FRAME_RATE, 15);
            vof.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
            venc = MediaCodec.createEncoderByType("video/avc");
            venc.configure(vof, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            android.view.Surface encSurface = venc.createInputSurface();
            venc.start();

            // 用 extractor 原始格式（含 codec-specific data），仅补 MAX_INPUT_SIZE，兼容 H.264/VP8/VP9
            vf.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 2 * 1024 * 1024);
            vdec = MediaCodec.createDecoderByType(vMime);
            vdec.configure(vf, encSurface, null, 0);
            vdec.start();

            // 音频：有则转 AAC；解码/编码任一失败就静音兜底，不影响视频输出
            boolean hasAudio = false;
            if (ai >= 0) {
                try {
                    MediaFormat af = ex.getTrackFormat(ai);
                    String aMime = af.getString(MediaFormat.KEY_MIME);
                    int sampleRate = af.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? af.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
                    int channels = af.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? af.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 1;
                    if (sampleRate <= 0) sampleRate = 44100;
                    if (channels <= 0 || channels > 2) channels = 1;

                    MediaFormat aof = MediaFormat.createAudioFormat("audio/mp4a-latm", sampleRate, channels);
                    aof.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
                    aof.setInteger(MediaFormat.KEY_BIT_RATE, 32000);
                    aenc = MediaCodec.createEncoderByType("audio/mp4a-latm");
                    aenc.configure(aof, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);

                    adec = MediaCodec.createDecoderByType(aMime);
                    adec.configure(af, null, null, 0);
                    adec.start();
                    aenc.start();
                    hasAudio = true;
                } catch (Throwable ae) {
                    Log.w(TAG, "audio disabled", ae);
                    try { if (adec != null) adec.release(); } catch (Throwable ignore) {}
                    try { if (aenc != null) aenc.release(); } catch (Throwable ignore) {}
                    adec = null; aenc = null; hasAudio = false;
                }
            }

            MediaCodec.BufferInfo vInfo = new MediaCodec.BufferInfo();
            MediaCodec.BufferInfo voInfo = new MediaCodec.BufferInfo();
            MediaCodec.BufferInfo aInfo = new MediaCodec.BufferInfo();
            MediaCodec.BufferInfo aoInfo = new MediaCodec.BufferInfo();

            MediaFormat vFmt = null, aFmt = null;
            List<Pending> pendingV = new ArrayList<Pending>();
            List<Pending> pendingA = new ArrayList<Pending>();
            int vTrack = -1, aTrack = -1;

            boolean vFeedDone = false, vDecDone = false, vEncDone = false;
            boolean aFeedDone = !hasAudio, aDecDone = !hasAudio, aEncDone = !hasAudio, aEosSent = !hasAudio;
            final long t0 = System.currentTimeMillis();
            final long deadline = t0 + 60000L;

            while (true) {
                if ((vEncDone && aEncDone) || System.currentTimeMillis() > deadline) break;
                // 音频编码器 8 秒内没吐出格式（某些设备音频轨不支持），自动降级为无声 MP4，保证视频能发出去
                if (hasAudio && aFmt == null && muxer == null && System.currentTimeMillis() - t0 > 8000L) {
                    Log.w(TAG, "audio format timeout, fallback to silent mp4");
                    try { if (adec != null) { adec.stop(); adec.release(); } } catch (Throwable ignore) {}
                    try { if (aenc != null) { aenc.stop(); aenc.release(); } } catch (Throwable ignore) {}
                    adec = null; aenc = null; hasAudio = false;
                    aFeedDone = true; aDecDone = true; aEncDone = true; aEosSent = true;
                    pendingA.clear();
                }
                if (muxer == null && vFmt != null && (aFmt != null || !hasAudio)) {
                    muxer = new MediaMuxer(out.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
                    vTrack = muxer.addTrack(vFmt);
                    if (hasAudio) aTrack = muxer.addTrack(aFmt);
                    muxer.start();
                    for (Pending p : pendingV) muxer.writeSampleData(vTrack, ByteBuffer.wrap(p.data), p.info);
                    for (Pending p : pendingA) muxer.writeSampleData(aTrack, ByteBuffer.wrap(p.data), p.info);
                    pendingV.clear();
                    pendingA.clear();
                }

                // ---- 视频 feed ----
                if (!vFeedDone) {
                    ex.selectTrack(vi);
                    int idx = vdec.dequeueInputBuffer(50000);
                    if (idx >= 0) {
                        ByteBuffer buf = vdec.getInputBuffer(idx);
                        buf.clear();
                        int size = ex.readSampleData(buf, 0);
                        if (size < 0) {
                            vdec.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            vFeedDone = true;
                        } else {
                            vdec.queueInputBuffer(idx, 0, size, ex.getSampleTime(), ex.getSampleFlags());
                            ex.advance();
                        }
                    }
                }
                // ---- 视频 decode -> surface -> encode ----
                if (!vDecDone) {
                    int idx = vdec.dequeueOutputBuffer(vInfo, 50000);
                    if (idx >= 0) {
                        if ((vInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) vDecDone = true;
                        vdec.releaseOutputBuffer(idx, true);
                    }
                }
                if (!vEncDone) {
                    int idx = venc.dequeueOutputBuffer(voInfo, 50000);
                    if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        vFmt = venc.getOutputFormat();
                    } else if (idx >= 0) {
                        if (voInfo.size > 0) {
                            ByteBuffer buf = venc.getOutputBuffer(idx);
                            if (buf != null) {
                                if (muxer != null) muxer.writeSampleData(vTrack, buf, voInfo);
                                else pendingV.add(new Pending(buf, voInfo));
                            }
                        }
                        if ((voInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) vEncDone = true;
                        venc.releaseOutputBuffer(idx, false);
                    }
                }

                // ---- 音频 feed / decode / encode ----
                if (hasAudio) {
                    if (!aFeedDone) {
                        ex.selectTrack(ai);
                        int idx = adec.dequeueInputBuffer(50000);
                        if (idx >= 0) {
                            ByteBuffer buf = adec.getInputBuffer(idx);
                            buf.clear();
                            int size = ex.readSampleData(buf, 0);
                            if (size < 0) {
                                adec.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                                aFeedDone = true;
                            } else {
                                adec.queueInputBuffer(idx, 0, size, ex.getSampleTime(), ex.getSampleFlags());
                                ex.advance();
                            }
                        }
                    }
                    if (!aDecDone) {
                        int idx = adec.dequeueOutputBuffer(aInfo, 50000);
                        if (idx >= 0) {
                            boolean eos = (aInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                            if (eos) aDecDone = true;
                            ByteBuffer src = adec.getOutputBuffer(idx);
                            int aencIdx = aenc.dequeueInputBuffer(50000);
                            if (aencIdx >= 0) {
                                ByteBuffer dst = aenc.getInputBuffer(aencIdx);
                                dst.clear();
                                int consumed = 0;
                                if (src != null && aInfo.size > 0) {
                                    int pcmEnc = 0;
                                    try { pcmEnc = adec.getOutputFormat().getInteger(MediaFormat.KEY_PCM_ENCODING); } catch (Throwable ignore) {}
                                    if (pcmEnc == AudioFormat.ENCODING_PCM_FLOAT) {
                                        src.limit(src.position() + aInfo.size);
                                        ByteBuffer fbBytes = src.duplicate();
                                        fbBytes.order(ByteOrder.LITTLE_ENDIAN);
                                        java.nio.FloatBuffer fb = fbBytes.asFloatBuffer();
                                        int n = Math.min(aInfo.size / 4, dst.capacity() / 2);
                                        for (int k = 0; k < n; k++) {
                                            float s = fb.get();
                                            if (s > 1f) s = 1f; else if (s < -1f) s = -1f;
                                            dst.putShort((short) (s * 32767f));
                                        }
                                        consumed = dst.position();
                                    } else {
                                        int n = Math.min(aInfo.size, dst.capacity());
                                        src.limit(src.position() + n);
                                        dst.put(src);
                                        consumed = n;
                                    }
                                }
                                int flags = eos ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0;
                                if (consumed > 0 || eos) {
                                    aenc.queueInputBuffer(aencIdx, 0, consumed, aInfo.presentationTimeUs, flags);
                                    if (eos) aEosSent = true;
                                }
                            }
                            adec.releaseOutputBuffer(idx, false);
                        }
                    }
                    if (!aEncDone) {
                        int idx = aenc.dequeueOutputBuffer(aoInfo, 50000);
                        if (idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                            aFmt = aenc.getOutputFormat();
                        } else if (idx >= 0) {
                            if (aoInfo.size > 0) {
                                ByteBuffer buf = aenc.getOutputBuffer(idx);
                                if (buf != null) {
                                    if (muxer != null) muxer.writeSampleData(aTrack, buf, aoInfo);
                                    else pendingA.add(new Pending(buf, aoInfo));
                                }
                            }
                            if ((aoInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) aEncDone = true;
                            aenc.releaseOutputBuffer(idx, false);
                        }
                    }
                    // 音频解码完成但 EOS 未送入编码器时补发
                    if (aDecDone && !aEosSent && !aEncDone) {
                        int idx = aenc.dequeueInputBuffer(100000);
                        if (idx >= 0) {
                            aenc.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            aEosSent = true;
                        }
                    }
                }
            }
            if (muxer != null) {
                muxer.stop();
                muxer.release();
                muxer = null;
            }
        } finally {
            try { ex.release(); } catch (Throwable ignore) {}
            try { if (muxer != null) muxer.release(); } catch (Throwable ignore) {}
            try { if (vdec != null) { vdec.stop(); vdec.release(); } } catch (Throwable ignore) {}
            try { if (venc != null) { venc.stop(); venc.release(); } } catch (Throwable ignore) {}
            try { if (adec != null) { adec.stop(); adec.release(); } } catch (Throwable ignore) {}
            try { if (aenc != null) { aenc.stop(); aenc.release(); } } catch (Throwable ignore) {}
        }

        long size = out.length();
        if (size <= 0 || size > Integer.MAX_VALUE) throw new Exception("bad output size");
        FileInputStream fis = new FileInputStream(out);
        byte[] data = new byte[(int) size];
        int read = 0;
        while (read < data.length) {
            int n = fis.read(data, read, data.length - read);
            if (n < 0) break;
            read += n;
        }
        fis.close();
        return Base64.encodeToString(data, 0, read, Base64.NO_WRAP);
    }
}
