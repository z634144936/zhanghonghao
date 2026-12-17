/* 暖孙娃 · 通关烟花（独立模块 window.Fireworks）
   适老化：暖色柔光、不频闪、不刺眼；Canvas 自绘，无外部资源依赖；
   约 3 秒自动收尾并移除画布，pointer-events:none 不挡弹窗按钮；
   任何异常静默降级，绝不影响游戏流程。 */
(function () {
  'use strict';

  var canvas = null, ctx = null, raf = null, running = false, endAt = 0, guardTimer = null;
  var W = 0, H = 0, lastTs = 0;
  var rockets = [], sparks = [], confetti = [];

  /* 柔和暖色系：金/橙/粉/杏 + 少量薄荷点缀，避免高饱和红绿频闪 */
  var PALETTE = [
    '#FFD166', '#FFB35C', '#FF8FB1', '#FFE29A', '#FFC970', '#9FE3C4'
  ];

  function reduceMotion() {
    try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

  function ensureCanvas() {
    if (canvas && canvas.parentNode) return true;
    try {
      canvas = document.getElementById('ns-fireworks');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'ns-fireworks';
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:90';
        document.body.appendChild(canvas);
      }
      ctx = canvas.getContext('2d');
      return !!ctx;
    } catch (e) { return false; }
  }

  function resize() {
    if (!canvas || !ctx) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth || 360; H = window.innerHeight || 640;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function makeRocket(delay) {
    var x = rand(W * 0.18, W * 0.82);
    rockets.push({
      x: x, y: H + 12,
      tx: x + rand(-W * 0.08, W * 0.08),
      ty: rand(H * 0.18, H * 0.5),
      vx: 0, vy: -rand(H * 0.018, H * 0.026),
      delay: delay, color: pick(PALETTE), tail: []
    });
  }

  function burst(x, y, color) {
    var n = reduceMotion() ? 16 : 34;
    var i, a, sp;
    for (i = 0; i < n; i++) {
      a = (i / n) * Math.PI * 2 + rand(-0.1, 0.1);
      sp = rand(1.2, 3.4);
      sparks.push({
        x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 1, decay: rand(0.008, 0.016), r: rand(1.6, 3.2),
        color: (Math.random() < 0.25) ? pick(PALETTE) : color
      });
    }
    /* 中心柔光一闪（径向渐隐，非整屏频闪） */
    flashes.push({ x: x, y: y, life: 1, color: color });
  }
  var flashes = [];

  function makeConfetti() {
    if (reduceMotion()) return;
    var n = 26;
    for (var i = 0; i < n; i++) {
      confetti.push({
        x: rand(0, W), y: rand(-H * 0.4, 0),
        vy: rand(1.2, 2.6), vx: rand(-0.4, 0.4),
        sway: rand(0, Math.PI * 2), r: rand(3, 6),
        color: pick(PALETTE), rot: rand(0, Math.PI * 2), vr: rand(-0.06, 0.06)
      });
    }
  }

  function step(ts) {
    if (!running) return;
    var dt = Math.min(2.5, (ts - lastTs) / 16.67 || 1);
    lastTs = ts;
    ctx.clearRect(0, 0, W, H);

    /* 礼花弹升空 */
    for (var i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      if (r.delay > 0) { r.delay -= dt; continue; }
      r.tail.push({ x: r.x, y: r.y });
      if (r.tail.length > 8) r.tail.shift();
      r.x += (r.tx - r.x) * 0.02 * dt;
      r.y += r.vy * dt;
      r.vy += 0.32 * dt; // 轻微减速（升空约半秒后爆炸）
      // 尾迹
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      for (var t = 0; t < r.tail.length; t++) {
        var p = r.tail[t];
        if (t === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.lineTo(r.x, r.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (r.y <= r.ty || r.vy >= -0.2) {
        burst(r.x, r.y, r.color);
        rockets.splice(i, 1);
      }
    }

    /* 中心柔光 */
    for (var f = flashes.length - 1; f >= 0; f--) {
      var fl = flashes[f];
      fl.life -= 0.05 * dt;
      if (fl.life <= 0) { flashes.splice(f, 1); continue; }
      var g = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, 34 * (1.5 - fl.life));
      g.addColorStop(0, hexA(fl.color, 0.35 * fl.life));
      g.addColorStop(1, hexA(fl.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, 34 * (1.5 - fl.life), 0, Math.PI * 2);
      ctx.fill();
    }

    /* 爆炸火星 */
    for (var j = sparks.length - 1; j >= 0; j--) {
      var s = sparks[j];
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.vy += 0.03 * dt;      // 重力
      s.vx *= 0.985; s.vy *= 0.985; // 阻力
      s.life -= s.decay * dt;
      if (s.life <= 0) { sparks.splice(j, 1); continue; }
      ctx.globalAlpha = Math.max(0, Math.min(1, s.life));
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * (0.5 + s.life * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    /* 顶部飘落的彩带碎屑 */
    for (var k = confetti.length - 1; k >= 0; k--) {
      var c = confetti[k];
      c.sway += 0.05 * dt;
      c.x += (c.vx + Math.sin(c.sway) * 0.5) * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
      if (c.y > H + 10) { confetti.splice(k, 1); continue; }
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.r / 2, -c.r, c.r, c.r * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    /* 到点无条件收尾：烟花是有限时长的表演，不能用"粒子全清空"当条件——
       否则个别火箭没炸完就会一直挂着画布不释放。 */
    if (ts >= endAt) {
      cleanup();
      return;
    }
    raf = requestAnimationFrame(step);
  }

  function hexA(hex, a) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function cleanup() {
    running = false;
    if (guardTimer) { clearTimeout(guardTimer); guardTimer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    rockets = []; sparks = []; flashes = []; confetti = [];
    if (ctx) ctx.clearRect(0, 0, W, H);
    if (canvas && canvas.parentNode) {
      try { canvas.parentNode.removeChild(canvas); } catch (e) {}
    }
    canvas = null; ctx = null;
  }

  var F = {
    /* 播放一轮通关烟花；duration 可覆盖默认 3 秒 */
    celebrate: function (duration) {
      try {
        if (!ensureCanvas()) return;
        resize();
        cleanup(); // 若上一轮还在，先清掉重叠
        if (!ensureCanvas()) return;
        resize();
        running = true;
        lastTs = performance.now();
        endAt = lastTs + (duration || (reduceMotion() ? 1400 : 3000));
        var waves = reduceMotion() ? 2 : 4;
        for (var i = 0; i < waves; i++) makeRocket(i * 320);
        makeConfetti();
        /* 兜底：切后台 requestAnimationFrame 停摆时，靠定时器也一定清画布 */
        if (guardTimer) clearTimeout(guardTimer);
        guardTimer = setTimeout(cleanup, (duration || (reduceMotion() ? 1400 : 3000)) + 800);
        raf = requestAnimationFrame(step);
      } catch (e) { /* 静默降级，绝不影响游戏 */ }
    },
    stop: cleanup
  };

  window.Fireworks = F;
})();
