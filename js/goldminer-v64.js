/* 暖孙娃 · 黄金矿工（适老化 · 大按钮 · 慢节奏） 独立模块 window.GM
   v64：新增选关页 + 完整进度存档（unlocked / stars / best / lastLevel）；
        进入游戏默认恢复上次玩的关卡，不再写死第 1 关。 */
(function () {
  'use strict';

  var W = 360, H = 430;              /* 逻辑画布尺寸（H 在全屏铺满时按容器比例动态计算） */
  var PIVOT = { x: W / 2, y: 34 };    /* 钩子支点 */
  var MAX_LEN = 600;
  var SWING_LIMIT = 1.35;             /* 摆动幅度（弧度） */
  var SAVE_KEY = 'nuanSunWa.gm';
  var MAX_LEVEL = 20;                 /* v64：黄金矿工总关卡数 */

  /* 物体类型：价值 / 重量 / 显示（自绘图形，兼容老手机，不依赖 emoji 字体） */
  var KINDS = [
    { id: 'goldS', r: 16, value: 50, weight: 1, color: '#FFCE3A', label: '50', shape: 'coin' },
    { id: 'goldL', r: 25, value: 200, weight: 2.2, color: '#FFB520', label: '200', shape: 'bag' },
    { id: 'gem', r: 16, value: 300, weight: 1, color: '#49C1F0', label: '300', shape: 'gem' },
    { id: 'rock', r: 27, value: 15, weight: 4, color: '#9E968A', label: '15', shape: 'rock' }
  ];

  var G = {
    onToast: null, onCheer: null, onWin: null, onLose: null,
    onScore: null, onTime: null, onSelectLevel: null
  };

  /* 音效（GameAudio 缺失时静默降级） */
  function sfx(name, arg) { try { if (window.GameAudio) window.GameAudio.play(name, arg); } catch (e) {} }

  var canvas, ctx, raf = null, lastTs = 0, running = false;
  var state = {
    level: 1, score: 0, target: 300, timeLeft: 90,
    phase: 'swing', angle: 0, swingDir: 1, ropeLen: 0,
    grabbed: null, objects: [], bombs: 2, over: false,
    unlocked: 1
  };

  /* v64：完整存档。保持同一个 SAVE_KEY，兼容老版本只写 unlocked 的数据。 */
  var save = { unlocked: 1, stars: {}, best: {}, lastLevel: 1 };

  function loadSave() {
    try {
      var s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}');
      var u = Math.max(1, Math.min(MAX_LEVEL, s.unlocked || 1));
      var last = Math.max(1, Math.min(u, s.lastLevel || 1));
      return {
        unlocked: u,
        lastLevel: last,
        stars: (s.stars && typeof s.stars === 'object') ? s.stars : {},
        best: (s.best && typeof s.best === 'object') ? s.best : {}
      };
    } catch (e) { return { unlocked: 1, lastLevel: 1, stars: {}, best: {} }; }
  }
  function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }
  function syncSave() { save = loadSave(); state.unlocked = save.unlocked; }

  function rand(a, b) { return a + Math.random() * (b - a); }

  /* 生成物体，避免重叠 */
  function genObjects(level) {
    var arr = [];
    var count = 7 + Math.min(4, Math.floor(level / 3));
    var tries = 0;
    while (arr.length < count && tries++ < 400) {
      var kind;
      var roll = Math.random();
      if (level <= 2) kind = roll < 0.5 ? KINDS[0] : (roll < 0.75 ? KINDS[2] : (roll < 0.92 ? KINDS[1] : KINDS[3]));
      else kind = roll < 0.38 ? KINDS[0] : (roll < 0.62 ? KINDS[2] : (roll < 0.86 ? KINDS[1] : KINDS[3]));
      var o = {
        kind: kind,
        x: rand(34, W - 34),
        y: rand(120, H - 42),
        r: kind.r,
        dead: false
      };
      var ok = true;
      for (var i = 0; i < arr.length; i++) {
        var p = arr[i];
        var dx = p.x - o.x, dy = p.y - o.y;
        if (Math.sqrt(dx * dx + dy * dy) < p.r + o.r + 12) { ok = false; break; }
      }
      if (ok) arr.push(o);
    }
    return arr;
  }

  function startLevel(level) {
    state.level = level;
    /* v64：记住"上次玩的关"，退出再进来从这里继续 */
    save.lastLevel = level;
    persist();
    state.score = 0;
    state.timeLeft = level <= 2 ? 95 : 85;
    state.phase = 'swing'; state.angle = 0; state.swingDir = 1;
    state.ropeLen = 0; state.grabbed = null; state.bombs = 2;
    state.over = false;
    state.objects = genObjects(level);
    /* v51 死局修复：先生成物体，再按「场上实际总价值」封顶目标。 */
    var totalValue = 0;
    for (var i = 0; i < state.objects.length; i++) totalValue += state.objects[i].kind.value;
    var nominal = 320 + (level - 1) * 120;
    state.target = Math.max(120, Math.min(nominal, Math.floor(totalValue * 0.72)));
    emitHUD();
    if (G.onCheer) G.onCheer('第 ' + level + ' 关：点大按钮放钩子，抓金子得高分，慢慢来～');
    startLoop();
  }

  function newGame() { startLevel(state.level); }

  function emitHUD() {
    var q = function (s) { return document.querySelector(s); };
    var lv = q('#gm-level'); if (lv) lv.textContent = '第 ' + state.level + ' 关';
    var sc = q('#gm-score'); if (sc) sc.textContent = state.score;
    var tg = q('#gm-target'); if (tg) tg.textContent = state.target;
    var tm = q('#gm-time'); if (tm) tm.textContent = Math.ceil(state.timeLeft) + ' 秒';
    var bm = q('#gm-bomb-n'); if (bm) bm.textContent = state.bombs;
    var drop = q('#gm-drop'); if (drop) drop.textContent = state.phase === 'swing' ? '放钩子' : (state.phase === 'extend' ? '钩子出去啦…' : '收钩中…');
    if (G.onScore) G.onScore(state.score, state.target);
    if (G.onTime) G.onTime(Math.ceil(state.timeLeft));
  }

  /* ---------- 画布绘制 ---------- */
  function setupCanvas() {
    if (!canvas) canvas = document.getElementById('gm-canvas');
    if (!canvas) return false;
    var dpr = window.devicePixelRatio || 1;
    /* v46 铺满：全屏模式下按容器宽高比动态计算逻辑高度 H，并用统一比例缩放 */
    var nativeFull = document.body.classList.contains('native-full');
    if (nativeFull) {
      var wrap = canvas.parentElement;
      var cw = wrap ? wrap.clientWidth : 0;
      var ch = wrap ? wrap.clientHeight : 0;
      if (cw > 40 && ch > 40) {
        var scale = cw / W;
        H = Math.round(ch / scale);
        MAX_LEN = Math.max(600, H + 120);
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
        ctx = canvas.getContext('2d');
        ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
        return true;
      }
    }
    H = 430; MAX_LEN = 600;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  function hookTip() {
    return {
      x: PIVOT.x + Math.sin(state.angle) * state.ropeLen,
      y: PIVOT.y + Math.cos(state.angle) * state.ropeLen
    };
  }

  /* 自绘单个物体（可在任意位置绘制，供抓取时跟随钩子） */
  function drawObject(o, x, y) {
    var r = o.r, k = o.kind;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    if (k.shape === 'coin') {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#E8A800'; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#B97800'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, r - 6, 0, Math.PI * 2);
      ctx.strokeStyle = '#FFE37A'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#7A4E00'; ctx.font = 'bold 13px sans-serif';
      ctx.fillText(k.label, x, y + 1);
    } else if (k.shape === 'bag') {
      ctx.beginPath();
      ctx.moveTo(x, y - r + 4);
      ctx.bezierCurveTo(x - r, y - r + 6, x - r - 2, y + r, x, y + r);
      ctx.bezierCurveTo(x + r + 2, y + r, x + r, y - r + 6, x, y - r + 4);
      ctx.closePath();
      ctx.fillStyle = k.color; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#B97800'; ctx.stroke();
      ctx.strokeStyle = '#8A5A00'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x - 8, y - r + 6); ctx.lineTo(x + 8, y - r + 6); ctx.stroke();
      ctx.fillStyle = '#7A4E00'; ctx.font = 'bold 15px sans-serif';
      ctx.fillText(k.label, x, y + 4);
    } else if (k.shape === 'gem') {
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y - r * 0.3);
      ctx.lineTo(x, y + r); ctx.lineTo(x - r, y - r * 0.3);
      ctx.closePath();
      ctx.fillStyle = k.color; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#1F88B8'; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r, y - r * 0.3); ctx.lineTo(x + r, y - r * 0.3);
      ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#0B5878'; ctx.font = 'bold 11px sans-serif';
      ctx.fillText(k.label, x, y + r * 0.45);
    } else {
      ctx.beginPath();
      for (var i = 0; i < 8; i++) {
        var a = i / 8 * Math.PI * 2;
        var rr = r * (0.82 + 0.18 * Math.sin(i * 2.3));
        var px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = k.color; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#6E675E'; ctx.stroke();
      ctx.fillStyle = '#4A443C'; ctx.font = 'bold 12px sans-serif';
      ctx.fillText('石头 ' + k.label, x, y + 1);
    }
    ctx.restore();
  }

  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);

    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#EBD3A8');
    grad.addColorStop(0.5, '#D9B684');
    grad.addColorStop(1, '#B98E5C');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(120,80,40,.14)'; ctx.lineWidth = 2;
    for (var y = 70; y < H; y += 46) {
      ctx.beginPath();
      for (var x = 0; x <= W; x += 20) {
        var yy = y + Math.sin(x * 0.05 + y) * 3;
        if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }

    state.objects.forEach(function (o) { drawObject(o, o.x, o.y); });

    var tip = hookTip();
    ctx.strokeStyle = '#6E5238'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(PIVOT.x, PIVOT.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();

    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.rotate(-state.angle);
    ctx.strokeStyle = '#4A3826'; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -2); ctx.lineTo(-11, 10);
    ctx.moveTo(0, -2); ctx.lineTo(11, 10);
    ctx.moveTo(-11, 10); ctx.lineTo(-7, 17);
    ctx.moveTo(11, 10); ctx.lineTo(7, 17);
    ctx.stroke();
    ctx.restore();
    if (state.grabbed) drawObject(state.grabbed, tip.x, tip.y + 26);

    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.beginPath(); ctx.arc(PIVOT.x, PIVOT.y + 2, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#FFD9A8'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#B98E5C'; ctx.stroke();
    ctx.beginPath(); ctx.arc(PIVOT.x, PIVOT.y - 6, 12, Math.PI, 0);
    ctx.fillStyle = '#FFC107'; ctx.fill();
    ctx.fillStyle = '#5A4028'; ctx.font = 'bold 10px sans-serif';
    ctx.fillText('•  •', PIVOT.x, PIVOT.y + 3);
    ctx.restore();
  }

  /* ---------- 游戏循环 ---------- */
  function tick(ts) {
    if (!running) return;
    var dt = Math.min(0.05, (ts - lastTs) / 1000 || 0);
    lastTs = ts;

    if (!state.over) {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        emitHUD();
        endLevel(false);
      } else {
        if (state.phase === 'swing') {
          state.angle += state.swingDir * 1.25 * dt;
          if (state.angle > SWING_LIMIT) { state.angle = SWING_LIMIT; state.swingDir = -1; }
          if (state.angle < -SWING_LIMIT) { state.angle = -SWING_LIMIT; state.swingDir = 1; }
        } else if (state.phase === 'extend') {
          state.ropeLen += 320 * dt;
          var tip = hookTip();
          var hit = null;
          for (var i = 0; i < state.objects.length; i++) {
            var o = state.objects[i];
            if (o.dead) continue;
            var dx = o.x - tip.x, dy = o.y - tip.y;
            if (Math.sqrt(dx * dx + dy * dy) < o.r + 16) { hit = o; break; }
          }
          if (hit) {
            state.grabbed = hit;
            state.phase = 'retract';
            sfx('swap');
          } else if (state.ropeLen > MAX_LEN || tip.y > H - 6 || tip.x < 6 || tip.x > W - 6) {
            state.phase = 'retract';
          }
        } else if (state.phase === 'retract') {
          var speed = state.grabbed ? (250 / Math.max(1, state.grabbed.kind.weight)) : 420;
          state.ropeLen -= speed * dt;
          if (state.ropeLen <= 6) {
            if (state.grabbed) {
              state.score += state.grabbed.kind.value;
              state.grabbed.dead = true;
              sfx('match', state.grabbed.kind.shape === 'gem' ? 5 : (state.grabbed.kind.value >= 200 ? 3 : 1));
              if (G.onCheer) {
                var nm = state.grabbed.kind.shape === 'gem' ? '钻石' : (state.grabbed.kind.shape === 'rock' ? '石头' : '金子');
                G.onCheer('抓到' + nm + ' 啦，加 ' + state.grabbed.kind.value + ' 分！');
              }
              state.grabbed = null;
              if (state.score >= state.target) { emitHUD(); endLevel(true); return; }
            }
            state.ropeLen = 0;
            state.phase = 'swing';
          }
        }
        emitHUD();
      }
    }
    draw();
    raf = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (raf) cancelAnimationFrame(raf);
    running = true; lastTs = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function stopLoop() {
    running = false;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }

  function dropHook() {
    try { if (window.GameAudio) { window.GameAudio.unlock(); window.GameAudio.bgmStart(); } } catch (e) {}
    if (state.over || state.phase !== 'swing') return;
    state.phase = 'extend';
    emitHUD();
  }

  function useBomb() {
    if (state.over) return;
    if (state.bombs <= 0) { if (G.onToast) G.onToast('炸药用完啦'); return; }
    if (!state.grabbed) { if (G.onToast) G.onToast('抓到石头后再用炸药哦'); return; }
    if (state.grabbed.kind.shape !== 'rock') {
      if (G.onToast) G.onToast('这是值钱的，直接收下就好，炸药留着炸石头～');
      return;
    }
    state.grabbed.dead = true;
    state.grabbed = null;
    state.bombs--;
    state.ropeLen = Math.max(0, state.ropeLen - 120);
    emitHUD();
    sfx('ice');
    if (G.onCheer) G.onCheer('轰！把石头炸掉咯～');
  }

  function endLevel(win) {
    stopLoop();
    state.over = true;
    state.phase = 'over';
    emitHUD();
    sfx(win ? 'win' : 'lose');
    if (win) {
      var id = state.level;
      /* v64：通关写回完整存档——解锁下一关、评星、记录最佳分。 */
      save.unlocked = Math.max(save.unlocked, Math.min(MAX_LEVEL, id + 1));
      var full = id <= 2 ? 95 : 85;
      var ratio = Math.max(0, state.timeLeft) / full;
      var stars = ratio >= 0.5 ? 3 : (ratio >= 0.2 ? 2 : 1);
      save.stars[id] = Math.max(save.stars[id] || 0, stars);
      save.best[id] = Math.max(save.best[id] || 0, state.score);
      save.lastLevel = Math.min(MAX_LEVEL, id + 1);
      persist();
      state.unlocked = save.unlocked;
      if (G.onWin) G.onWin(id, state.score);
    } else {
      if (G.onLose) G.onLose(state.level, state.score, state.target);
    }
  }

  /* v64：选关页渲染，复用消消乐的 m3-levels 样式类，风格统一 */
  function renderLevels(container) {
    if (!container) return;
    syncSave();
    var tiers = [
      { name: '新手矿工', from: 1, to: 5 },
      { name: '黄金矿工', from: 6, to: 10 },
      { name: '钻石高手', from: 11, to: 15 },
      { name: '矿洞之王', from: 16, to: 20 }
    ];
    var html = '<div class="m3-levels-quick">'
      + '<button class="m3-quick-btn" data-jump="' + save.lastLevel + '">⚡ 继续第 ' + save.lastLevel + ' 关</button>'
      + '<span class="m3-levels-progress">已解锁 ' + save.unlocked + ' / ' + MAX_LEVEL + ' 关</span></div>';
    html += '<div class="m3-levels-grid">';
    tiers.forEach(function (t) {
      html += '<div class="m3-tier-title">—— ' + t.name + ' · ' + t.from + '-' + t.to + ' 关 ——</div>';
      for (var i = t.from; i <= t.to; i++) {
        var unlocked = i <= save.unlocked;
        var st = save.stars[i] || 0;
        var best = save.best[i] || 0;
        var sub = unlocked
          ? (st ? '★'.repeat(st) + '☆'.repeat(3 - st) : (best ? best + '分' : '未通关'))
          : '🔒';
        html += '<button class="m3-level-btn' + (unlocked ? '' : ' locked') + (i % 5 === 0 ? ' boss' : '')
          + '" data-lv="' + i + '"' + (unlocked ? '' : ' disabled') + '>'
          + '<b>' + i + '</b><span>' + sub + '</span></button>';
      }
    });
    html += '</div>';
    container.innerHTML = html;
    var jump = container.querySelector('.m3-quick-btn');
    if (jump) jump.addEventListener('click', function () {
      if (G.onSelectLevel) G.onSelectLevel(save.lastLevel);
    });
    container.querySelectorAll('.m3-level-btn:not(.locked)').forEach(function (btn) {
      btn.addEventListener('click', function () { if (G.onSelectLevel) G.onSelectLevel(+btn.dataset.lv); });
    });
  }

  function bind() {
    var d = document.getElementById('gm-drop'); if (d) d.addEventListener('click', dropHook);
    var b = document.getElementById('gm-bomb'); if (b) b.addEventListener('click', useBomb);
    var n = document.getElementById('gm-new'); if (n) n.addEventListener('click', function () { startLevel(state.level); });
    var cv = document.getElementById('gm-canvas');
    if (cv) cv.addEventListener('click', dropHook);
  }

  G.init = bind;
  G.MAX_LEVEL = MAX_LEVEL;
  G.renderLevels = renderLevels;
  G.start = function (level) {
    syncSave();
    var lv = level || save.lastLevel || 1;   /* v64：默认进上次那关，不再写死 1 */
    if (lv > save.unlocked) lv = save.unlocked; /* 防止越过未解锁关卡 */
    if (!setupCanvas()) return;
    startLevel(lv);
  };
  G.stop = stopLoop;
  G.newGame = newGame;
  G.drop = dropHook;
  G.bomb = useBomb;
  G.getSave = function () {
    return {
      unlocked: save.unlocked, stars: save.stars, best: save.best,
      lastLevel: save.lastLevel, maxLevel: MAX_LEVEL
    };
  };
  G.getState = function () {
    return {
      level: state.level, score: state.score, target: state.target,
      timeLeft: Math.ceil(state.timeLeft), phase: state.phase,
      bombs: state.bombs, over: state.over, objects: state.objects.length,
      grabbed: !!state.grabbed, unlocked: state.unlocked
    };
  };
  G.setUnlocked = function (v) {
    save.unlocked = Math.max(1, Math.min(MAX_LEVEL, v | 0));
    if (save.lastLevel > save.unlocked) save.lastLevel = save.unlocked;
    persist(); state.unlocked = save.unlocked;
  };
  G.resetSave = function () {
    save = { unlocked: 1, lastLevel: 1, stars: {}, best: {} };
    persist(); state.unlocked = 1;
  };

  window.GM = G;
})();
