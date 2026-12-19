/* ============================================================
   暖孙娃 · 统一弹窗管理（ui-overlay-v74）
   ------------------------------------------------------------
   根因（v73 真机诊断实测，非猜测）：
     1) remind-add-v73.js 打开提醒框时自动 .focus() 输入框 → 软键盘弹出，
        把 position:fixed 居中的弹窗顶出可视区 → 用户「只看到输入法，什么也干不了」。
     2) 提醒弹窗 z-index:99997，SOS/紧急联系人弹窗仅 z-index:400。
        用户点「新增」后弹窗残留（被软键盘挡住关不掉），此 99997 层一直盖在最上；
        再点「求助 / 紧急联系人」时，其 400 层弹窗虽创建却被 99997 残层完全遮住
        → 用户「点求助/紧急联系人什么反应也没有」。
   对策：
     · 三个入口统一到「单一弹窗层」#ns-ui-layer，打开任何弹窗前先销毁旧层，永不叠加。
     · 统一 z-index 2147483000（仅低于登录门），彻底消除层级错乱。
     · 绝不自动 focus，避免软键盘顶飞弹窗；弹窗靠上布局(padding-top)，输入靠用户主动点。
     · 捕获阶段拦截三个按钮，stopImmediatePropagation 阻止 app.js 旧绑定重复弹窗。
     · 完全自包含，app.js 中途报错也能工作。
   ============================================================ */
(function (global) {
  'use strict';

  var LS_KEY = 'nuanSunWa';
  var LAYER_ID = 'ns-ui-layer';
  var Z = '2147483000';
  var _bound = false;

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
  /* 优先复用 app.js 的 S（若存在），否则 localStorage */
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
  function nowHM() { return new Date().toTimeString().slice(0, 5); }
  function rand() { return Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([40, 60, 40]); } catch (e) {} }

  /* ---------- 统一弹窗层：任何弹窗打开前先销毁旧层 ---------- */
  function destroyLayer() {
    var old = document.getElementById(LAYER_ID);
    if (old && old.parentNode) { try { old.parentNode.removeChild(old); } catch (e) {} }
  }
  function close() { destroyLayer(); }

  /* 打开弹窗：强制先清理旧层 + app.js 的 modal-layer，杜绝叠加/遮挡 */
  function openLayer(titleText, iconText) {
    destroyLayer();
    // 关键：把 app.js 的 modal-layer 收起，防止它的旧层盖在上面
    try {
      var appModal = document.getElementById('modal-layer');
      if (appModal) appModal.classList.add('hidden');
    } catch (e) {}
    // 也清理历史遗留的其他弹窗层
    ['ns-remind-layer'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n && n.parentNode) { try { n.parentNode.removeChild(n); } catch (e) {} }
    });

    var layer = document.createElement('div');
    layer.id = LAYER_ID;
    // padding-top 让弹窗靠上，软键盘弹出时不易被顶出可视区
    layer.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:' + Z + ';' +
      'background:rgba(40,28,16,.56);display:flex;align-items:flex-start;justify-content:center;' +
      'padding:10vh 16px 16px;box-sizing:border-box;-webkit-tap-highlight-color:transparent;' +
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
    d.style.cssText = 'font-size:15px;color:#8A6A45;line-height:1.6;margin-bottom:14px;white-space:pre-wrap;';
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
    // 不自动 focus；样式保证足够大、易点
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

  /* ================= 新增提醒 ================= */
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
      });
      d.addEventListener('click', function (e) {
        if (e.target.closest('.remind-del') || e.target.closest('.remind-check')) return;
        r.done = !r.done; persist(state); renderList(state);
      });
      list.appendChild(d);
    });
  }

  function openRemindDialog() {
    var ui = openLayer('新增提醒', '⏰');
    addDesc(ui.card, '给皓皓设个提醒，到点会大声叫您。');
    var titleEl = addInput(ui.card, { id: 'ns-ui-rm-title', placeholder: '提醒事项，如：吃降压药', value: '吃降压药' });
    var timeEl = addInput(ui.card, { id: 'ns-ui-rm-time', placeholder: '时间，如 08:00', value: '08:00', inputmode: 'numeric' });
    addButton(ui.card, '取消', false, function () { close(); });
    addButton(ui.card, '保存', true, function () {
      var title = (titleEl.value || '').trim();
      var time = (timeEl.value || '').trim() || '08:00';
      if (!title) { toast('先写提醒事项吧'); return; }
      if (!/^\d{1,2}:\d{2}$/.test(time)) time = '08:00';
      var state = getState();
      if (!Array.isArray(state.reminders)) state.reminders = [];
      state.reminders.push({ id: Date.now(), title: title, time: time, repeat: '每天', done: false, source: '长辈' });
      persist(state);
      close();
      renderList(state);
      notifySystem(state.reminders);
      refreshCompanions();
      toast('提醒设好啦，到点皓皓会叫您');
    });
    // 关键：不自动 focus，避免软键盘顶飞弹窗
  }

  /* ================= 一键求助 ================= */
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
        toast('正在打开拨号…');
        return;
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
      toast('正在打开拨号…');
      return;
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
    buzz();
    close();
    toast('已把求助和位置发给子女 ❤️');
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
      setPhone(val);
      openSOSPanel();
      toast('紧急联系人已保存 ✓');
    });
    // 关键：不自动 focus
  }

  function openSOSPanel() {
    var phone = getPhone();
    var ui = openLayer('一键求助', '🆘');
    addDesc(ui.card, phone
      ? '遇到急事，先给子女发位置和求助消息，或直接打电话。'
      : '遇到急事，先把求助和位置发给子女；打电话可先设个号码。');
    addButton(ui.card, '🆘 发求助和位置给子女', true, function () { sendHelp(); });
    if (phone) {
      addButton(ui.card, '📞 拨打 ' + phone, false, function () { close(); dial(phone); });
    } else {
      addButton(ui.card, '📞 拨打紧急联系人', false, function () { openPhoneInput(); });
    }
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
  }

  global.NSUI74 = {
    openRemind: openRemindDialog,
    openSOS: openSOSPanel,
    openPhone: openPhoneInput,
    close: close,
    getPhone: getPhone,
    setPhone: setPhone
  };

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
  } catch (e) {}
})(window);
