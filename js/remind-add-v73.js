/* remind-add-v73.js —— 独立自包含「新增提醒」模块（修复真机上点新增没反应）
 *
 * 根因：老人端 #remind-add 的绑定在超长 app.js（2125 行）的第 1329 行，位置很靠后。
 * 真机上 app.js 一旦中途某处报错（Capacitor 插件/云同步/语音等真机特有环节），
 * 靠后的绑定就全部丢失 —— 与历史上 SOS、聊天称谓坏掉是同一顽疾。
 * 本地 headless 无报错、点击正常，正是「本地好、真机坏」的特征。
 *
 * 对策：完全独立于 app.js 的捕获阶段拦截模块：
 *   - 捕获阶段拦截 #remind-add，stopImmediatePropagation 防止与 app.js 重复触发。
 *   - 自己弹新增表单（不依赖 app.js 的 modal/toast/closeModal）。
 *   - 状态读写：优先用 window.__NSW__.getS()（与 app.js 共享同一对象），
 *     否则从 localStorage.nuanSunWa 读；写入后同步回 localStorage。
 *   - 自己渲染提醒列表（相同 DOM 结构/class），并调 APK.scheduleReminders 排通知。
 *   - 即使 app.js 中途报错，本模块也照常工作。
 *
 * 降级：找不到按钮 / 非提醒页 → 静默 no-op。
 */
(function (global) {
  'use strict';

  var LS_KEY = 'nuanSunWa';
  var _bound = false;

  function $(s, r) { return (r || document).querySelector(s); }

  /* 取状态对象：优先复用 app.js 的 S，保证数据一致；否则从 localStorage 读 */
  function getState() {
    try {
      if (global.__NSW__ && typeof global.__NSW__.getS === 'function') {
        var s = global.__NSW__.getS();
        if (s && Array.isArray(s.reminders)) return s;
      }
    } catch (e) {}
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) {}
    if (!raw || typeof raw !== 'object') raw = { reminders: [] };
    if (!Array.isArray(raw.reminders)) raw.reminders = [];
    return raw;
  }
  function persist(state) {
    try {
      // 若 app.js 的 S 在用，它本身已在内存；这里只把 localStorage 同步一份
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch (e) {}
  }
  function notifySystem(reminders) {
    try { if (global.APK && typeof global.APK.scheduleReminders === 'function') global.APK.scheduleReminders(reminders); }
    catch (e) {}
  }
  function refreshCompanions() {
    try {
      if (global.__NSW__) {
        if (typeof global.__NSW__.renderDailyRemind === 'function') global.__NSW__.renderDailyRemind();
      }
    } catch (e) {}
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* 自己渲染提醒列表（与 app.js renderReminders 同结构） */
  function renderList(state) {
    var list = $('#remind-list');
    if (!list) return;
    var rs = state.reminders || [];
    if (!rs.length) {
      list.innerHTML = '<div class="hint">还没有提醒，点右上角新增一个吧</div>';
      return;
    }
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
      // 删除
      var del = d.querySelector('.remind-del');
      if (del) del.addEventListener('click', function (e) {
        e.stopPropagation();
        state.reminders = state.reminders.filter(function (x) { return x.id !== r.id; });
        persist(state); renderList(state); notifySystem(state.reminders); refreshCompanions();
      });
      // 打卡
      var chk = d.querySelector('.remind-check');
      if (chk) chk.addEventListener('click', function (e) {
        e.stopPropagation();
        r.checkedToday = true; r.done = true;
        r.checkedAt = new Date().toTimeString().slice(0, 5);
        persist(state); renderList(state); refreshCompanions();
      });
      // 整条点切换完成
      d.addEventListener('click', function (e) {
        if (e.target.closest('.remind-del') || e.target.closest('.remind-check')) return;
        r.done = !r.done; persist(state); renderList(state);
      });
      list.appendChild(d);
    });
  }

  /* 自建弹窗（不依赖 app.js 的 modal/toast/closeModal） */
  function closeDialog() {
    var l = $('#ns-remind-layer');
    if (l) l.remove();
  }
  function showDialog() {
    closeDialog();
    var layer = document.createElement('div');
    layer.id = 'ns-remind-layer';
    layer.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99997;' +
      'display:flex;align-items:center;justify-content:center;padding:20px;';
    layer.innerHTML =
      '<div style="width:100%;max-width:340px;background:#FFFDF7;border:2px solid #F0B86A;' +
      'border-radius:18px;padding:22px;box-shadow:0 10px 36px rgba(0,0,0,.3);text-align:center;">' +
      '<div style="font-size:34px;">⏰</div>' +
      '<h3 style="margin:6px 0 14px;font-size:20px;color:#5A3410;">新增提醒</h3>' +
      '<input id="ns-rm-title" class="big-input" placeholder="提醒事项，如：吃降压药" value="吃降压药" ' +
      'style="width:100%;box-sizing:border-box;margin-bottom:10px;padding:12px;font-size:17px;' +
      'border:2px solid #F0B86A;border-radius:12px;">' +
      '<input id="ns-rm-time" class="big-input" placeholder="时间，如 08:00" value="08:00" ' +
      'style="width:100%;box-sizing:border-box;margin-bottom:16px;padding:12px;font-size:17px;' +
      'border:2px solid #F0B86A;border-radius:12px;">' +
      '<div style="display:flex;gap:10px;">' +
      '<button id="ns-rm-cancel" style="flex:1;padding:12px;font-size:16px;border:2px solid #E0C9A0;' +
      'background:#FFF;border-radius:12px;color:#8A6A45;">取消</button>' +
      '<button id="ns-rm-save" style="flex:1;padding:12px;font-size:16px;border:none;' +
      'background:#FF8A3D;color:#fff;border-radius:12px;font-weight:bold;">保存</button>' +
      '</div></div>';
    document.body.appendChild(layer);
    $('#ns-rm-cancel').addEventListener('click', closeDialog);
    layer.addEventListener('click', function (e) { if (e.target === layer) closeDialog(); });
    $('#ns-rm-save').addEventListener('click', function () {
      var titleEl = $('#ns-rm-title'), timeEl = $('#ns-rm-time');
      var title = (titleEl && titleEl.value || '').trim();
      var time = (timeEl && timeEl.value || '').trim() || '08:00';
      if (!title) {
        if (titleEl) { titleEl.style.borderColor = '#E53935'; titleEl.focus(); }
        return;
      }
      // 简单校验时间 HH:MM
      if (!/^\d{1,2}:\d{2}$/.test(time)) time = '08:00';
      var state = getState();
      if (!Array.isArray(state.reminders)) state.reminders = [];
      state.reminders.push({
        id: Date.now(), title: title, time: time,
        repeat: '每天', done: false, source: '长辈'
      });
      persist(state);
      closeDialog();
      renderList(state);
      notifySystem(state.reminders);
      refreshCompanions();
      nsToast('提醒设好啦，到点皓皓会叫您');
    });
    if (titleElFocusSafe()) { try { $('#ns-rm-title').focus(); } catch (e) {} }
  }
  function titleElFocusSafe() { return true; }

  /* 自建轻提示 */
  function nsToast(msg) {
    var t = $('#ns-remind-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'ns-remind-toast';
      t.style.cssText = 'position:fixed;left:50%;top:24px;transform:translateX(-50%);' +
        'background:#5A3410;color:#fff;padding:12px 20px;border-radius:24px;font-size:16px;' +
        'z-index:99999;box-shadow:0 4px 16px rgba(0,0,0,.25);max-width:86%;text-align:center;';
      document.body.appendChild(t);
    }
    t.textContent = msg; t.style.display = 'block';
    if (t._t) clearTimeout(t._t);
    t._t = setTimeout(function () { t.style.display = 'none'; }, 2400);
  }

  /* 捕获阶段拦截：先于 app.js 的冒泡绑定，阻止其重复执行 */
  function bind() {
    if (_bound) return;
    _bound = true;
    document.addEventListener('click', function (e) {
      var t = e.target;
      var btn = t && t.closest && (t.closest('#remind-add'));
      if (!btn) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      showDialog();
    }, true);
  }

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
  } catch (e) {}

  // 暴露给诊断/手动调用
  global.__NSRemindAdd = { open: showDialog, render: function () { renderList(getState()); } };
})(window);
