/* ============================================================
   暖孙娃 · 一键求助（独立自包含模块 window.SOS69）
   ------------------------------------------------------------
   v69 修复「点一下就弹输入框、什么都没有」：
     根因：v66 里没设号码时，点求助直接弹出「设置紧急联系人」输入框，
           并自动 input.focus() 弹软键盘——用户要的是求助，却看到输入框。
     v69 对策：
       1) 点求助永远先弹出「求助面板」，第一屏就是可点的求助动作，
          绝不因为「没设号码」而只弹一个输入框。
       2) 三个求助动作全部可用、都不依赖是否设置号码：
            · 发求助+位置给子女（走家庭消息 + 上云）
            · 一键拨打紧急联系人（没设则当场引导设置，不误弹空键盘）
            · 设置/修改紧急联系人
       3) 去掉自动 focus，避免软键盘抢焦点盖住面板。
       4) 完全自包含：capture 阶段拦截，不依赖 app.js 任何内部函数。
   ============================================================ */
(function () {
  'use strict';

  var STORE_KEY = 'nuanSunWa';
  var ui = null;

  function $(s, r) { return (r || document).querySelector(s); }
  function rand() { return Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
  function nowHM() { return new Date().toTimeString().slice(0, 5); }

  function readStore() {
    try {
      var d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return (d && typeof d === 'object') ? d : {};
    } catch (e) { return {}; }
  }
  function writeStore(o) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function getPhone() {
    var p = readStore().sosContact;
    return (typeof p === 'string') ? p.trim() : '';
  }
  function setPhone(p) {
    var o = readStore();
    o.sosContact = String(p || '').trim();
    writeStore(o);
    try {
      var v = $('#sos-contact-val');
      if (v) v.textContent = o.sosContact ? (o.sosContact + '  ›') : '点此设置 ›';
    } catch (e) {}
  }

  function buzz() {
    try { if (navigator.vibrate) navigator.vibrate([40, 60, 40]); } catch (e) {}
  }

  function closeUI() {
    if (ui && ui.parentNode) { try { ui.parentNode.removeChild(ui); } catch (e) {} }
    ui = null;
  }

  function makeBtn(label, primary, onClick) {
    var b = document.createElement('button');
    b.textContent = label;
    b.setAttribute('type', 'button');
    b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:15px 12px;border:0;border-radius:14px;'
      + 'font-size:18px;font-weight:800;cursor:pointer;-webkit-tap-highlight-color:transparent;'
      + (primary
        ? 'background:linear-gradient(135deg,#F7613B,#E8432A);color:#fff;box-shadow:0 6px 16px rgba(232,67,42,.35);'
        : 'background:#FFF1E2;color:#B06A2E;');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      onClick && onClick();
    });
    return b;
  }

  function openUI(opts) {
    closeUI();
    var layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;background:rgba(46,32,18,.58);display:flex;align-items:center;'
      + 'justify-content:center;padding:20px;box-sizing:border-box;z-index:400;-webkit-tap-highlight-color:transparent;';
    layer.addEventListener('click', function (e) { if (e.target === layer) closeUI(); });

    var card = document.createElement('div');
    card.style.cssText = 'width:100%;max-width:360px;background:#fff;border-radius:24px;padding:24px 20px;'
      + 'text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.3);box-sizing:border-box;max-height:92%;overflow-y:auto;'
      + '-webkit-overflow-scrolling:touch;';

    var icon = document.createElement('div');
    icon.textContent = opts.icon || '🆘';
    icon.style.cssText = 'font-size:46px;line-height:1;margin-bottom:8px;';
    card.appendChild(icon);

    var title = document.createElement('div');
    title.textContent = opts.title || '';
    title.style.cssText = 'font-size:23px;font-weight:900;color:#5B4830;margin-bottom:8px;';
    card.appendChild(title);

    var text = document.createElement('div');
    text.textContent = opts.text || '';
    text.style.cssText = 'font-size:16px;color:#8A7255;line-height:1.7;margin-bottom:14px;'
      + 'white-space:pre-wrap;word-break:break-all;';
    card.appendChild(text);

    if (opts.extra) card.appendChild(opts.extra);

    (opts.buttons || []).forEach(function (b) {
      card.appendChild(makeBtn(b.label, !!b.primary, b.action));
    });

    layer.appendChild(card);
    document.body.appendChild(layer);
    ui = layer;
    return layer;
  }

  function toast(msg) {
    try {
      var t = document.createElement('div');
      t.textContent = msg;
      t.style.cssText = 'position:fixed;bottom:70px;left:50%;transform:translateX(-50%);'
        + 'background:rgba(60,45,30,.94);color:#fff;padding:12px 22px;border-radius:24px;'
        + 'font-size:16px;font-weight:700;z-index:500;max-width:90%;text-align:center;'
        + 'pointer-events:none;transition:opacity .25s;';
      document.body.appendChild(t);
      setTimeout(function () { t.style.opacity = '0'; }, 1800);
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2200);
    } catch (e) {}
  }

  /* ---------- 拨号：Capacitor 原生 + 多重降级 ---------- */
  function dial(phone) {
    var url = 'tel:' + phone;
    buzz();
    try {
      var Cap = window.Capacitor;
      if (Cap && Cap.Plugins && Cap.Plugins.App && typeof Cap.Plugins.App.openUrl === 'function') {
        Cap.Plugins.App.openUrl({ url: url }).catch(function () { fallbackDial(url); });
        toast('正在打开拨号…');
        return;
      }
    } catch (e) {}
    try {
      var w = window.open(url, '_system');
      if (w) { toast('正在打开拨号…'); return; }
    } catch (e) {}
    fallbackDial(url);
  }

  function fallbackDial(url) {
    try {
      var a = document.createElement('a');
      a.href = url;
      a.style.cssText = 'display:none;';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
      toast('正在打开拨号…');
      return;
    } catch (e) {}
    try { window.location.href = url; } catch (e) { toast('拨号失败，请手动拨打'); }
  }

  /* ---------- 发位置 + 求助消息给子女 ---------- */
  async function sendHelp() {
    var loc = '';
    try {
      if (window.APK && typeof window.APK.sosWithLocation === 'function') {
        loc = await window.APK.sosWithLocation() || '';
      }
    } catch (e) {}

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

    try {
      if (window.CloudSync && typeof window.CloudSync.pushChatMsg === 'function') {
        window.CloudSync.pushChatMsg(msg);
      }
    } catch (e) {}

    buzz();
    closeUI();
    toast('已把求助和位置发给子女 ❤️');
  }

  /* ---------- 设置紧急联系人（输入面板，不自动 focus） ---------- */
  function openPhoneInput() {
    var phone = getPhone();
    var input = document.createElement('input');
    input.id = 'sos69-phone-input';
    input.type = 'tel';
    input.setAttribute('inputmode', 'tel');
    input.value = phone;
    input.placeholder = '例如 13800138000';
    input.style.cssText = 'width:100%;box-sizing:border-box;padding:13px 15px;border:2px solid #E8D5BC;'
      + 'border-radius:14px;font-size:18px;background:#fff;margin:4px 0 2px;color:#5B4830;text-align:center;';
    openUI({
      icon: '📞',
      title: '紧急联系人',
      text: '填孩子的电话号码，遇到急事点「拨打」就能打过去。',
      extra: input,
      buttons: [
        { label: '取消', action: function () { openHelpPanel(); } },
        { label: '保存号码', primary: true, action: function () {
          var val = (input.value || '').trim();
          if (!val) { toast('请输入电话号码'); return; }
          if (!/^\+?[\d\s-]{5,20}$/.test(val)) { toast('号码格式好像不对，请检查'); return; }
          setPhone(val);
          openHelpPanel();
          toast('紧急联系人已保存 ✓');
        } }
      ]
    });
    // 关键修复：不自动 focus，避免软键盘抢占焦点把面板顶没
  }

  /* ---------- 求助主面板：永远先给可点的求助动作 ---------- */
  function openHelpPanel() {
    var phone = getPhone();
    var buttons = [
      { label: '🆘 发求助和位置给子女', primary: true, action: function () { sendHelp(); } }
    ];
    if (phone) {
      buttons.push({ label: '📞 拨打 ' + phone, action: function () { closeUI(); dial(phone); } });
    } else {
      buttons.push({ label: '📞 拨打紧急联系人', action: function () { openPhoneInput(); } });
    }
    buttons.push({ label: '⚙️ ' + (phone ? '修改号码' : '设置紧急联系人号码'), action: function () { openPhoneInput(); } });
    buttons.push({ label: '取消' });

    openUI({
      icon: '🆘',
      title: '一键求助',
      text: phone
        ? '遇到急事，先给子女发位置和求助消息，或直接打电话。'
        : '遇到急事，先把求助和位置发给子女；打电话可先设个号码。',
      buttons: buttons
    });
  }

  /* ---------- 捕获阶段拦截：确保点击一定有反应，且只弹一次 ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var hit = t.closest('#sos-btn, #sos-contact');
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    buzz();
    openHelpPanel(); // 两个入口统一进求助面板，第一屏就有可点动作
  }, true);

  window.SOS69 = { open: openHelpPanel, getPhone: getPhone, setPhone: setPhone, close: closeUI };
})();
