/* ============================================================
   暖孙娃 · 统一弹窗 + 提醒引擎（ui-overlay-v78）
   ------------------------------------------------------------
   v78 新增（本次真机反馈「软件退出后到点能不能像闹钟一样响」）：
     · 保存提醒 / 打卡 / 删除 / 稍后提醒时，同步调用 APK.scheduleReminders
       把系统级闹钟排进 Android AlarmManager（App 被杀/锁屏/待机也能响）。
       注：v76 的 notifySystem 只在保存/删除时调，打卡(✓)与列表点选未同步，
       v78 补齐所有状态变更点，保证系统闹钟与列表状态一致。
     · 系统闹钟是"退出后能响"的唯一途径；前台巡检引擎负责 App 开着时的
       全屏+语音+响铃+震动，两者互补。

   继承 v76（保留，勿删其设计）：
   v76 新增（本次真机反馈）：
     1) 新增提醒的时间输入由「文本框手打」改为「上下滑动滚轮选择」
        （时 00-23 / 分 00-59，原生惯性滚动 + 吸附，大字易滑，老人友好）。
     2) 到点巡检引擎：App 前台每 10 秒检查一次，时间到则弹全屏提醒 +
        语音播报 + 叮咚响铃 + 震动，彻底解决「设了时间到点没反应」。
        之前所谓「到点提醒」只是进提醒页时弹一次，与时间无关。
     3) 每天跨天自动重置打卡状态，保证「每天」提醒次日仍会响。

   继承 v74（保留，勿删其设计）：
     · 三个入口（新增提醒 / 一键求助 / 紧急联系人）统一到单一弹窗层
       #ns-ui-layer，打开任何弹窗前先销毁旧层，永不叠加。
     · z-index 2147483000；绝不自动 focus，避免软键盘顶飞弹窗。
     · 捕获阶段拦截按钮，stopImmediatePropagation 阻止 app.js 旧绑定重复弹窗。
     · 完全自包含，app.js 中途报错也能工作。

   注意：本文件替换 index.html 中 ui-overlay-v74.js 的引用（二者不可并存，
   否则同按钮双拦截）。v74 文件保留作历史，不再加载。
   ============================================================ */
(function (global) {
  'use strict';

  var LS_KEY = 'nuanSunWa';
  var LAYER_ID = 'ns-ui-layer';
  var FIRE_ID = 'ns-fire-layer';
  var Z = '2147483000';
  var _bound = false;
  var _fireBusy = false;
  var ITEM = 44;          // 滚轮每项高度 px
  var VISIBLE = 5;        // 滚轮可见项数

  function $(s, r) { return (r || document).querySelector(s); }

  /* ---------- 状态读写（与 app.js 共享 localStorage） ---------- */
  function readStore() {
    try {
      var d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      return (d && typeof d === 'object') ? d : {};
    } catch (e) { return {}; }
  }
  function writeStore(o) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function getState() {
    try {
      if (global.__NSW__ && typeof global.__NSW__.getS === 'function') {
        var s = global.__NSW__.getS();
        if (s && Array.isArray(s.reminders)) return s;
      }
    } catch (e) {}
    var o = readStore();
    if (!Array.isArray(o.reminders)) o.reminders = [];
    return o;
  }
  function persist(state) { writeStore(state); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function pad2(n) { return ('0' + n).slice(-2); }
  function nowHM() { var d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function normHM(t) {
    var p = String(t || '').split(':');
    if (p.length < 2) return '';
    var h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
    return pad2(h) + ':' + pad2(m);
  }
  function rand() { return Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([120, 80, 120, 80, 200]); } catch (e) {} }

  /* ---------- 叮咚响铃（Web Audio 合成，无需音频文件） ---------- */
  function playChime() {
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return;
      var ctx = playChime._ctx || (playChime._ctx = new AC());
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      [0, 0.42, 0.84].forEach(function (t0) {
        [880, 1174].forEach(function (freq, k) {
          var osc = ctx.createOscillator(), gain = ctx.createGain();
          osc.type = 'sine'; osc.frequency.value = freq;
          var t = ctx.currentTime + t0 + k * 0.14;
          gain.gain.setValueAtTime(0, t);
          gain.gain.linearRampToValueAtTime(0.24, t + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(t); osc.stop(t + 0.56);
        });
      });
    } catch (e) {}
  }

  /* ---------- 滚轮时间选择器 ---------- */
  function injectWheelCSS() {
    if (document.getElementById('ns-wheel-css')) return;
    var s = document.createElement('style');
    s.id = 'ns-wheel-css';
    s.textContent = '.ns-wheel-col::-webkit-scrollbar{width:0!important;height:0!important;background:transparent!important;}' +
      '.ns-wheel-col{scrollbar-width:none!important;-ms-overflow-style:none!important;}';
    (document.head || document.documentElement).appendChild(s);
  }
  function makeWheelCol(max, initVal) {
    var col = document.createElement('div');
    col.className = 'ns-wheel-col';
    col.style.cssText = 'width:78px;height:' + (ITEM * VISIBLE) + 'px;overflow-y:scroll;' +
      'scroll-snap-type:y mandatory;-webkit-overflow-scrolling:touch;text-align:center;box-sizing:border-box;' +
      'border-radius:14px;background:#FFF6E8;border:2px solid #F0D9AE;';
    var pad = document.createElement('div'); pad.style.height = (ITEM * 2) + 'px';
    var inner = document.createElement('div');
    for (var i = 0; i < max; i++) {
      var it = document.createElement('div');
      it.textContent = pad2(i);
      it.style.cssText = 'height:' + ITEM + 'px;line-height:' + ITEM + 'px;scroll-snap-align:center;' +
        'font-size:26px;font-weight:800;color:#8A6A45;';
      inner.appendChild(it);
    }
    var pad2el = document.createElement('div'); pad2el.style.height = (ITEM * 2) + 'px';
    col.appendChild(pad); col.appendChild(inner); col.appendChild(pad2el);
    col._getVal = function () {
      var idx = Math.round(col.scrollTop / ITEM);
      return Math.max(0, Math.min(max - 1, idx));
    };
    var snapTimer;
    col.addEventListener('scroll', function () {
      clearTimeout(snapTimer);
      snapTimer = setTimeout(function () {
        var idx = col._getVal();
        try { col.scrollTo({ top: idx * ITEM, behavior: 'smooth' }); }
        catch (e) { col.scrollTop = idx * ITEM; }
      }, 140);
    });
    // 布局完成后定位到初始值
    setTimeout(function () { try { col.scrollTop = initVal * ITEM; } catch (e) {} }, 40);
    return col;
  }
  function buildTimeWheel(card, initialHM) {
    injectWheelCSS();
    var parts = String(initialHM || '08:00').split(':');
    var h = parseInt(parts[0], 10); if (isNaN(h) || h < 0 || h > 23) h = 8;
    var m = parseInt(parts[1], 10); if (isNaN(m) || m < 0 || m > 59) m = 0;

    var wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:10px;' +
      'margin:2px 0 14px;position:relative;';
    // 中间高亮选中条（不拦截触摸）
    var hi = document.createElement('div');
    hi.style.cssText = 'position:absolute;left:50%;top:' + (ITEM * 2) + 'px;height:' + ITEM + 'px;' +
      'width:186px;transform:translateX(-50%);border:2px solid #F7613B;border-radius:12px;' +
      'background:rgba(247,97,59,.10);pointer-events:none;z-index:2;';
    var hCol = makeWheelCol(24, h);
    var colon = document.createElement('div');
    colon.textContent = ':';
    colon.style.cssText = 'font-size:30px;font-weight:900;color:#E8432A;line-height:' + ITEM + 'px;';
    var mCol = makeWheelCol(60, m);
    wrap.appendChild(hCol); wrap.appendChild(colon); wrap.appendChild(mCol);
    wrap.appendChild(hi);
    card.appendChild(wrap);

    var tip = document.createElement('div');
    tip.textContent = '↑↓ 滑动选择时间';
    tip.style.cssText = 'font-size:13px;color:#B08A5E;margin:-8px 0 12px;';
    card.appendChild(tip);

    return {
      getHM: function () { return pad2(hCol._getVal()) + ':' + pad2(mCol._getVal()); }
    };
  }

  /* ---------- 统一弹窗层 ---------- */
  function destroyLayer() {
    var old = document.getElementById(LAYER_ID);
    if (old && old.parentNode) { try { old.parentNode.removeChild(old); } catch (e) {} }
  }
  function close() { destroyLayer(); }

  function openLayer(titleText, iconText) {
    destroyLayer();
    try {
      var appModal = document.getElementById('modal-layer');
      if (appModal) appModal.classList.add('hidden');
    } catch (e) {}
    ['ns-remind-layer'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n && n.parentNode) { try { n.parentNode.removeChild(n); } catch (e) {} }
    });

    var layer = document.createElement('div');
    layer.id = LAYER_ID;
    layer.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:' + Z + ';' +
      'background:rgba(40,28,16,.56);display:flex;align-items:flex-start;justify-content:center;' +
      'padding:8vh 16px 16px;box-sizing:border-box;-webkit-tap-highlight-color:transparent;' +
      'overflow-y:auto;-webkit-overflow-scrolling:touch;';
    layer.addEventListener('click', function (e) { if (e.target === layer) close(); });

    var card = document.createElement('div');
    card.style.cssText = 'width:100%;max-width:360px;background:#FFFDF7;border:2px solid #F0B86A;' +
      'border-radius:20px;padding:20px 18px;box-shadow:0 18px 46px rgba(0,0,0,.32);' +
      'text-align:center;box-sizing:border-box;';
    if (iconText) {
      var ic = document.createElement('div');
      ic.textContent = iconText;
      ic.style.cssText = 'font-size:42px;line-height:1;margin-bottom:6px;';
      card.appendChild(ic);
    }
    if (titleText) {
      var ttl = document.createElement('div');
      ttl.textContent = titleText;
      ttl.style.cssText = 'font-size:21px;font-weight:900;color:#5A3410;margin:4px 0 12px;';
      card.appendChild(ttl);
    }
    layer.appendChild(card);
    document.body.appendChild(layer);
    return { layer: layer, card: card };
  }
  function addDesc(card, text) {
    var d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = 'font-size:15px;color:#8A6A45;line-height:1.6;margin-bottom:12px;white-space:pre-wrap;';
    card.appendChild(d);
    return d;
  }
  function addButton(card, label, primary, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:14px 12px;border:0;' +
      'border-radius:14px;font-size:17px;font-weight:800;cursor:pointer;' +
      '-webkit-tap-highlight-color:transparent;' +
      (primary
        ? 'background:linear-gradient(135deg,#F7613B,#E8432A);color:#fff;box-shadow:0 6px 16px rgba(232,67,42,.3);'
        : 'background:#FFF1E2;color:#B06A2E;');
    b.addEventListener('click', function (e) { e.stopPropagation(); onClick && onClick(); });
    card.appendChild(b);
    return b;
  }
  function addInput(card, opts) {
    var inp = document.createElement('input');
    inp.id = opts.id;
    inp.type = opts.type || 'text';
    if (opts.inputmode) inp.setAttribute('inputmode', opts.inputmode);
    inp.value = opts.value || '';
    inp.placeholder = opts.placeholder || '';
    inp.style.cssText = 'width:100%;box-sizing:border-box;margin-bottom:10px;padding:13px;' +
      'font-size:17px;border:2px solid #F0B86A;border-radius:12px;background:#fff;color:#5B4830;';
    card.appendChild(inp);
    return inp;
  }
  function toast(msg) {
    try {
      var t = document.createElement('div');
      t.textContent = msg;
      t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);' +
        'background:rgba(60,45,30,.95);color:#fff;padding:12px 22px;border-radius:24px;' +
        'font-size:16px;font-weight:700;z-index:' + Z + ';max-width:90%;text-align:center;pointer-events:none;';
      document.body.appendChild(t);
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
    } catch (e) {}
  }

  /* ---------- 系统通知 & 首页刷新 ---------- */
  function notifySystem(reminders) {
    try { if (global.APK && typeof global.APK.scheduleReminders === 'function') global.APK.scheduleReminders(reminders); }
    catch (e) {}
  }
  function refreshCompanions() {
    try { if (global.__NSW__ && typeof global.__NSW__.renderDailyRemind === 'function') global.__NSW__.renderDailyRemind(); }
    catch (e) {}
  }
  function renderList(state) {
    var list = $('#remind-list');
    if (!list) return;
    var rs = state.reminders || [];
    if (!rs.length) { list.innerHTML = '<div class="hint">还没有提醒，点右上角新增一个吧</div>'; return; }
    list.innerHTML = '';
    rs.forEach(function (r) {
      var d = document.createElement('div');
      d.className = 'remind-item';
      var checked = r.done ? '已完成' : (r.checkedToday ? '今日已打卡' : '待提醒');
      d.innerHTML =
        '<div class="remind-time">' + esc(r.time) + '</div>' +
        '<div class="remind-info"><b>' + esc(r.title) + '</b><span>' +
        esc(r.repeat || '每天') + ' · ' + esc(r.source || '长辈') + '设置 · ' + checked +
        '</span></div>' +
        '<button class="remind-check" title="打卡">' + (r.done || r.checkedToday ? '✓' : '○') + '</button>' +
        '<button class="remind-del">✕</button>';
      var del = d.querySelector('.remind-del');
      if (del) del.addEventListener('click', function (e) {
        e.stopPropagation();
        state.reminders = state.reminders.filter(function (x) { return x.id !== r.id; });
        persist(state); renderList(state); notifySystem(state.reminders);
      });
      var chk = d.querySelector('.remind-check');
      if (chk) chk.addEventListener('click', function (e) {
        e.stopPropagation();
        r.checkedToday = true; r.done = true; r.checkedAt = nowHM();
        persist(state); renderList(state); refreshCompanions();
        notifySystem(state.reminders); // v78：打卡后同步系统闹钟（跳过 done，避免重复响）
      });
      d.addEventListener('click', function (e) {
        if (e.target.closest('.remind-del') || e.target.closest('.remind-check')) return;
        r.done = !r.done; persist(state); renderList(state);
        notifySystem(state.reminders); // v78：开关状态同步系统闹钟
      });
      list.appendChild(d);
    });
  }

  /* ================= 新增提醒（滚轮选时间） ================= */
  function openRemindDialog() {
    var ui = openLayer('新增提醒', '⏰');
    addDesc(ui.card, '给皓皓设个提醒，到点会大声叫您。');
    var titleEl = addInput(ui.card, { id: 'ns-ui-rm-title', placeholder: '提醒事项，如：吃降压药', value: '吃降压药' });
    var wheel = buildTimeWheel(ui.card, nowHM());
    addButton(ui.card, '取消', false, function () { close(); });
    addButton(ui.card, '保存', true, function () {
      var title = (titleEl.value || '').trim();
      var time = normHM(wheel.getHM()) || '08:00';
      if (!title) { toast('先写提醒事项吧'); return; }
      var state = getState();
      if (!Array.isArray(state.reminders)) state.reminders = [];
      state.reminders.push({ id: Date.now(), title: title, time: time, repeat: '每天', done: false, source: '长辈' });
      persist(state);
      close();
      renderList(state);
      notifySystem(state.reminders);
      refreshCompanions();
      toast('提醒设好啦，到点皓皓会叫您（退出软件也会响）');
    });
  }

  /* ================= 到点提醒引擎 ================= */
  function fireKey(r, d) { return 'ns_fired_' + r.id + '_' + d; }

  function dailyReset(state) {
    var today = todayStr();
    try {
      if (localStorage.getItem('ns_last_reset') === today) return;
    } catch (e) {}
    (state.reminders || []).forEach(function (r) { r.done = false; r.checkedToday = false; });
    persist(state);
    try { localStorage.setItem('ns_last_reset', today); } catch (e) {}
  }

  function checkDue() {
    var state = getState();
    dailyReset(state);
    var rs = state.reminders || [];
    var hm = nowHM();
    var today = todayStr();
    rs.forEach(function (r) {
      if (r.done || r.checkedToday) return;
      if (normHM(r.time) !== hm) return;
      var key = fireKey(r, today);
      try { if (localStorage.getItem(key)) return; } catch (e) {}
      try { localStorage.setItem(key, '1'); } catch (e) {}
      fireReminder(r);
    });
  }

  function stopVoice() {
    try { if (global.Voice && typeof global.Voice.stopSpeak === 'function') global.Voice.stopSpeak(); } catch (e) {}
  }
  function closeFire() {
    var old = document.getElementById(FIRE_ID);
    if (old && old.parentNode) { try { old.parentNode.removeChild(old); } catch (e) {} }
    stopVoice();
    _fireBusy = false;
  }

  function fireReminder(r) {
    if (_fireBusy) return;
    _fireBusy = true;
    var old = document.getElementById(FIRE_ID);
    if (old && old.parentNode) { try { old.parentNode.removeChild(old); } catch (e) {} }
    destroyLayer();

    var call = '';
    try { call = (getState().call || readStore().call || ''); } catch (e) {}

    var layer = document.createElement('div');
    layer.id = FIRE_ID;
    layer.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:' + Z + ';' +
      'background:linear-gradient(160deg,#FF8A3D,#E8432A);display:flex;flex-direction:column;' +
      'align-items:center;justify-content:center;padding:26px;box-sizing:border-box;text-align:center;' +
      '-webkit-tap-highlight-color:transparent;';

    var icon = document.createElement('div');
    icon.textContent = '⏰';
    icon.style.cssText = 'font-size:76px;line-height:1;margin-bottom:10px;animation:nsPulse 1s ease-in-out infinite;';
    layer.appendChild(icon);

    var title = document.createElement('div');
    title.textContent = '该' + r.title + '啦！';
    title.style.cssText = 'font-size:30px;font-weight:900;color:#fff;margin-bottom:8px;text-shadow:0 2px 8px rgba(0,0,0,.2);';
    layer.appendChild(title);

    var sub = document.createElement('div');
    sub.textContent = (call ? call + '，' : '') + '现在是 ' + esc(r.time) + '，记得' + esc(r.title) + '哦～';
    sub.style.cssText = 'font-size:19px;font-weight:700;color:#FFF3E6;line-height:1.6;margin-bottom:26px;';
    layer.appendChild(sub);

    function bigBtn(label, primary, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.style.cssText = 'display:block;width:100%;max-width:300px;margin:8px auto 0;padding:16px;border:0;' +
        'border-radius:16px;font-size:19px;font-weight:900;cursor:pointer;' +
        (primary ? 'background:#fff;color:#E8432A;box-shadow:0 8px 20px rgba(0,0,0,.2);'
                 : 'background:rgba(255,255,255,.24);color:#fff;border:2px solid rgba(255,255,255,.7);');
      b.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
      layer.appendChild(b);
      return b;
    }
    bigBtn('✅ 我做好了', true, function () {
      var st = getState();
      (st.reminders || []).forEach(function (x) { if (x.id === r.id) { x.done = true; x.checkedToday = true; x.checkedAt = nowHM(); } });
      persist(st); closeFire(); renderList(st); refreshCompanions(); notifySystem(st.reminders);
      toast('真棒，皓皓记下啦');
    });
    bigBtn('⏰ 10 分钟后再提醒', false, function () {
      var st = getState();
      (st.reminders || []).forEach(function (x) {
        if (x.id === r.id) {
          var d = new Date(); d.setMinutes(d.getMinutes() + 10);
          x.time = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
          x.done = false; x.checkedToday = false;
        }
      });
      persist(st); closeFire(); renderList(st); notifySystem(st.reminders);
      toast('好，10 分钟后再叫您');
    });
    bigBtn('知道了', false, function () { closeFire(); });

    document.body.appendChild(layer);

    // 提醒动作：震动 + 响铃 + 语音播报
    buzz();
    playChime();
    try {
      if (global.Voice && typeof global.Voice.speak === 'function') {
        global.Voice.speak('叮咚，到点啦！该' + r.title + '了。' + (call ? call + '，记得' + r.title + '哦。' : ''), { volume: 100 });
      }
    } catch (e) {}
  }

  function startEngine() {
    checkDue();
    setInterval(checkDue, 10000); // 每 10 秒巡检
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') checkDue();
    });
  }

  /* ================= 一键求助（继承 v74） ================= */
  function getPhone() {
    var p = readStore().sosContact;
    return (typeof p === 'string') ? p.trim() : '';
  }
  function setPhone(p) {
    var o = readStore();
    o.sosContact = String(p || '').trim();
    writeStore(o);
    try {
      var v = document.getElementById('sos-contact-val');
      if (v) v.textContent = o.sosContact ? (o.sosContact + '  ›') : '点此设置 ›';
    } catch (e) {}
  }
  function dial(phone) {
    var url = 'tel:' + phone;
    buzz();
    try {
      var Cap = global.Capacitor;
      if (Cap && Cap.Plugins && Cap.Plugins.App && typeof Cap.Plugins.App.openUrl === 'function') {
        Cap.Plugins.App.openUrl({ url: url }).catch(function () { fallbackDial(url); });
        toast('正在打开拨号…'); return;
      }
    } catch (e) {}
    try { var w = window.open(url, '_system'); if (w) { toast('正在打开拨号…'); return; } } catch (e) {}
    fallbackDial(url);
  }
  function fallbackDial(url) {
    try {
      var a = document.createElement('a');
      a.href = url; a.style.cssText = 'display:none;';
      document.body.appendChild(a); a.click();
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
      toast('正在打开拨号…'); return;
    } catch (e) {}
    try { window.location.href = url; } catch (e) { toast('拨号失败，请手动拨打'); }
  }
  function sendHelp() {
    var loc = '';
    try {
      if (global.APK && typeof global.APK.sosWithLocation === 'function') {
        var r = global.APK.sosWithLocation();
        if (r && typeof r.then === 'function') {
          r.then(function (x) { finishSend(x || ''); }).catch(function () { finishSend(''); });
          return;
        }
        loc = r || '';
      }
    } catch (e) {}
    finishSend(loc);
  }
  function finishSend(loc) {
    var msg = {
      id: rand(), from: 'elder', type: 'text',
      text: '🆘 我需要帮助！' + loc,
      image: '', time: nowHM(), read: false
    };
    var o = readStore();
    if (!Array.isArray(o.familyChat)) o.familyChat = [];
    o.familyChat.push(msg);
    if (o.familyChat.length > 60) o.familyChat = o.familyChat.slice(-60);
    if (!o.familyUnread || typeof o.familyUnread !== 'object') o.familyUnread = { elder: 0, family: 0 };
    o.familyUnread.family = (o.familyUnread.family || 0) + 1;
    if (!Array.isArray(o.activity)) o.activity = [];
    o.activity.unshift({ t: nowHM(), k: 'chat' });
    if (o.activity.length > 30) o.activity = o.activity.slice(0, 30);
    writeStore(o);
    try { if (global.CloudSync && typeof global.CloudSync.pushChatMsg === 'function') global.CloudSync.pushChatMsg(msg); } catch (e) {}
    buzz(); close();
    toast(/纬度\s*\d/.test(loc) ? '已把求助和位置发给子女 ❤️' : '已发出求助，位置暂未获取，请尽快电话联系子女');
  }
  function openPhoneInput() {
    var ui = openLayer('紧急联系人', '📞');
    addDesc(ui.card, '填孩子的电话号码，遇到急事点一下就能打过去。');
    var inp = addInput(ui.card, { id: 'ns-ui-sos-phone', type: 'tel', inputmode: 'tel', placeholder: '例如 13800138000', value: getPhone() });
    addButton(ui.card, '取消', false, function () { openSOSPanel(); });
    addButton(ui.card, '保存号码', true, function () {
      var val = (inp.value || '').trim();
      if (!val) { toast('请输入电话号码'); return; }
      if (!/^\+?[\d\s-]{5,20}$/.test(val)) { toast('号码格式好像不对，请检查'); return; }
      setPhone(val); openSOSPanel(); toast('紧急联系人已保存 ✓');
    });
  }
  function openSOSPanel() {
    var phone = getPhone();
    var ui = openLayer('一键求助', '🆘');
    addDesc(ui.card, phone
      ? '遇到急事，先给子女发位置和求助消息，或直接打电话。'
      : '遇到急事，先把求助和位置发给子女；打电话可先设个号码。');
    addButton(ui.card, '🆘 发求助和位置给子女', true, function () { sendHelp(); });
    if (phone) addButton(ui.card, '📞 拨打 ' + phone, false, function () { close(); dial(phone); });
    else addButton(ui.card, '📞 拨打紧急联系人', false, function () { openPhoneInput(); });
    addButton(ui.card, '⚙️ ' + (phone ? '修改号码' : '设置紧急联系人号码'), false, function () { openPhoneInput(); });
    addButton(ui.card, '取消', false, function () { close(); });
  }

  /* ================= 捕获阶段拦截三个入口 ================= */
  function bind() {
    if (_bound) return;
    _bound = true;
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('#remind-add')) {
        e.preventDefault(); e.stopImmediatePropagation();
        buzz(); openRemindDialog(); return;
      }
      if (t.closest('#sos-btn, #sos-contact')) {
        e.preventDefault(); e.stopImmediatePropagation();
        buzz(); openSOSPanel(); return;
      }
    }, true);
    startEngine();
  }

  global.NSUI78 = {
    openRemind: openRemindDialog, openSOS: openSOSPanel, openPhone: openPhoneInput,
    close: close, getPhone: getPhone, setPhone: setPhone,
    checkDue: checkDue, fireTest: function () { fireReminder({ id: 'test', title: '吃药', time: nowHM() }); }
  };
  // v76/v74 兼容别名（万一有别的模块引用）
  global.NSUI76 = global.NSUI78;
  global.NSUI74 = global.NSUI78;

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
  } catch (e) {}
})(window);
