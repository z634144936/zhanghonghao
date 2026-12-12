/* 暖孙娃 · 游戏音效与背景音乐（Web Audio 程序合成，无外部音频文件） */
(function () {
  'use strict';

  var KEY = 'nuanSunWa.gameAudio';
  var enabled = true;
  try {
    var s = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (typeof s.enabled === 'boolean') enabled = s.enabled;
  } catch (e) {}

  var ctx = null, master = null;

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
    } catch (e) { ctx = null; }
    return ctx;
  }

  function unlock() {
    var c = ensure();
    if (c && c.state === 'suspended') { try { c.resume().catch(function () {}); } catch (e) {} }
  }

  /* 单个音符：frequency 频率, dur 时长(秒), type 波形, vol 音量, when 延迟(秒), glideTo 滑音目标 */
  function tone(frequency, dur, type, vol, when, glideTo) {
    if (!enabled) return;
    var c = ensure(); if (!c) return;
    if (c.state === 'suspended') { try { c.resume().catch(function () {}); } catch (e) {} }
    var t0 = c.currentTime + (when || 0);
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(frequency, t0);
    if (glideTo) { try { osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur); } catch (e) {} }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.2), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  /* 噪声脉冲：用于敲冰碎裂、爆炸等 */
  function noise(dur, vol, when, filterFreq) {
    if (!enabled) return;
    var c = ensure(); if (!c) return;
    var t0 = c.currentTime + (when || 0);
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource(); src.buffer = buf;
    var bp = c.createBiquadFilter(); bp.type = 'highpass'; bp.frequency.value = filterFreq || 2400;
    var g = c.createGain(); g.gain.value = vol || 0.14;
    src.connect(bp); bp.connect(g); g.connect(master);
    src.start(t0);
  }

  function play(name, arg) {
    if (!enabled) return;
    switch (name) {
      case 'swap':    tone(430, 0.09, 'sine', 0.16, 0, 650); break;
      case 'nope':    tone(300, 0.13, 'sine', 0.13, 0, 210); break;
      case 'click':   tone(620, 0.07, 'sine', 0.12); break;
      case 'match': {
        var n = Math.max(1, Math.min(9, arg || 1));
        var f = 523.25 * Math.pow(2, (n - 1) * 2 / 12); // 连消越高音调越高
        tone(f, 0.15, 'triangle', 0.2);
        tone(f * 1.5, 0.12, 'sine', 0.09, 0.02);
        break;
      }
      case 'ice':
        noise(0.2, 0.15, 0, 2800);
        tone(1200, 0.12, 'square', 0.06, 0, 620);
        break;
      case 'venom':
        tone(220, 0.16, 'sine', 0.1, 0, 90);   // 毒液消除：闷闷的"噗"
        break;
      case 'special':
        tone(320, 0.34, 'sawtooth', 0.15, 0, 1300);
        tone(1500, 0.2, 'sine', 0.1, 0.14);
        break;
      case 'win':
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.2, i * 0.12); });
        break;
      case 'lose':
        [392, 329.63, 261.63].forEach(function (f, i) { tone(f, 0.32, 'sine', 0.18, i * 0.15); });
        break;
    }
  }

  /* ---------- 背景音乐：轻快五声音阶循环 ---------- */
  var MELODY = [523.25, 659.25, 783.99, 659.25, 587.33, 783.99, 880, 783.99,
                523.25, 659.25, 783.99, 1046.5, 987.77, 783.99, 659.25, 587.33];
  var bgmIdx = 0, bgmTimer = null;

  function bgmStep() {
    if (!enabled) return;
    var f = MELODY[bgmIdx % MELODY.length];
    bgmIdx++;
    tone(f, 0.3, 'triangle', 0.045);
    if (bgmIdx % 2 === 1) tone(f / 2, 0.22, 'sine', 0.028);
  }

  function bgmStart() {
    if (!enabled || bgmTimer) return;
    var c = ensure(); if (!c) return;
    if (c.state === 'suspended') { try { c.resume().catch(function () {}); } catch (e) {} }
    bgmStep();
    bgmTimer = setInterval(bgmStep, 380);
  }

  function bgmStop() {
    if (bgmTimer) { clearInterval(bgmTimer); bgmTimer = null; }
  }

  function toggle() {
    enabled = !enabled;
    try { localStorage.setItem(KEY, JSON.stringify({ enabled: enabled })); } catch (e) {}
    if (!enabled) bgmStop();
    return enabled;
  }

  window.GameAudio = {
    unlock: unlock,
    play: play,
    bgmStart: bgmStart,
    bgmStop: bgmStop,
    toggle: toggle,
    isBgmOn: function () { return !!bgmTimer; },
    get enabled() { return enabled; }
  };
})();
