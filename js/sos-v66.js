/* ============================================================
   暖孙娃 · 一键求助（独立自包含模块 window.SOS66）
   ------------------------------------------------------------
   v66：彻底修复"求助点了没反应"。
   历史根因：
     1) 旧实现把绑定写在 app.js（2000+ 行的超长 IIFE）靠后位置，
        真机老 WebView 里前面任何一行抛错，后面的 SOS 绑定就全丢了。
     2) 拨号用 location.href='tel:'，Capacitor WebView 里不唤起系统拨号。
   本模块对策：
     - 完全自包含：不调用 app.js 的任何内部函数/状态，自己读写 localStorage。
     - 在 document 捕获阶段拦截点击，先于任何按钮绑定执行，确保一定有反应，
       并阻止 app.js 旧绑定重复弹窗。
     - 拨号走 Capacitor 原生通道 + 多重降级，真机可真正唤起拨号盘。
     - 发位置写入 familyChat 并上云，家人端能收到。
   ============================================================ */
(function () {
  'use strict';

  var STORE_KEY = 'nuanSunWa';
  var ui = null; // 当前弹窗节点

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
    // 同步设置页显示，不依赖 app.js
    try {
      var v = $('#sos-contact-val');
      if (v) v.textContent = o.sosContact ? (o.sosContact + '  ›') : '点此设置 ›';
    } catch (e) {}
  }

  function buzz() {
    try { if (navigator.vibrate) navigator.vibrate([40, 60, 40]); } catch (e) {}
  }

  /* ---------- 自包含弹窗（行内样式，不依赖外部 CSS/强缓存） ---------- */
  function closeUI() {
    if (ui && ui.parentNode) { try { ui.parentNode.removeChild(ui); } catch (e) {} }
    ui = null;
  }

  function makeBtn(label, primary, onClick) {
    var b = document.createElement('button');
    b.textContent = label;
    b.setAttribute('type', 'button');
    b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:15px 12px;border:0;border-radius:14px;'
      + 'font-size:18px;font-weight:800;cursor:pointer;'
      + (primary
        ? 'background:linear-gradient(135deg,#F7A45C,#EE8434);color:#fff;'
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
    layer.style.cssText = 'position:fixed;inset:0;background:rgba(50,35,20,.55);display:flex;align-items:center;'
      + 'justify-content:center;padding:20px;box-sizing:border-box;z-index:400;-webkit-tap-highlight-color:transparent;';
    layer.addEventListener('click', function (e) { if (e.target === layer) closeUI(); });

    var card = document.createElement('div');
    card.style.cssText = 'width:100%;max-width:360px;background:#fff;border-radius:24px;padding:26px 22px;'
      + 'text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.3);box-sizing:border-box;max-height:92%;overflow-y:auto;';

    var icon = document.createElement('div');
    icon.textContent = opts.icon || '🆘';
    icon.style.cssText = 'font-size:44px;line-height:1;margin-bottom:8px;';
    card.appendChild(icon);

    var title = document.createElement('div');
    title.textContent = opts.title || '';
    title.style.cssText = 'font-size:23px;font-weight:900;color:#5B4830;margin-bottom:10px;';
    card.appendChild(title);

    var text = document.createElement('div');
    text.textContent = opts.text || '';
    text.style.cssText = 'font-size:16px;color:#8A7255;line-height:1.7;margin-bottom:18px;'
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
      t.style.cssText = 'position:fixed;bottom:60px;left:50%;transform:translateX(-50%);'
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

    // 通道1：Capacitor App 插件（真机最可靠）
    try {
      var Cap = window.Capacitor;
      if (Cap && Cap.Plugins && Cap.Plugins.App && typeof Cap.Plugins.App.openUrl === 'function') {
        Cap.Plugins.App.openUrl({ url: url }).catch(function () { fallbackDial(url); });
        toast('正在打开拨号…');
        return;
      }
    } catch (e) {}

    // 通道2：window.open _system（Capacitor WebView 约定，唤起系统应用）
    try {
      var w = window.open(url, '_system');
      if (w) { toast('正在打开拨号…'); return; }
    } catch (e) {}

    fallbackDial(url);
  }

  function fallbackDial(url) {
    // 通道3：隐藏 <a> 触发（需用户手势内同步执行）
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

    // 通道4：兜底 location.href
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
      id: rand(),
      from: 'elder',
      type: 'text',
      text: '🆘 我需要帮助！' + loc,
      image: '',
      time: nowHM(),
      read: false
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

    // 上云（家人端小程序靠匿名 RPC 读）
    try {
      if (window.CloudSync && typeof window.CloudSync.pushChatMsg === 'function') {
        window.CloudSync.pushChatMsg(msg);
      }
    } catch (e) {}

    buzz();
    closeUI();
    toast('已把求助和位置发给子女 ❤️');
  }

  /* ---------- 主入口 ---------- */
  function openSOS66() {
    buzz();
    var phone = getPhone();
    if (!phone) {
      // 设置紧急联系人
      var input = document.createElement('input');
      input.id = 'sos66-phone-input';
      input.type = 'tel';
      input.setAttribute('inputmode', 'tel');
      input.placeholder = '例如 13800138000';
      input.style.cssText = 'width:100%;box-sizing:border-box;padding:13px 15px;border:2px solid #E8D5BC;'
        + 'border-radius:14px;font-size:18px;background:#fff;margin-bottom:6px;color:#5B4830;';
      openUI({
        icon: '🆘',
        title: '设置紧急联系人',
        text: '填一个孩子的电话号码，遇到急事点一下求助就能打过去。',
        extra: input,
        buttons: [
          { label: '取消' },
          { label: '保存', primary: true, action: function () {
            var val = (input.value || '').trim();
            if (!val) { toast('请输入电话号码'); return; }
            if (!/^\+?[\d\s-]{5,20}$/.test(val)) { toast('号码格式好像不对，请检查'); return; }
            setPhone(val);
            closeUI();
            toast('紧急联系人已保存 ✓');
          } }
        ]
      });
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 100);
      return;
    }

    // 已设号码：一键求助面板
    openUI({
      icon: '📞',
      title: '一键求助',
      text: '立即拨打：' + phone + '\n孩子接到会马上赶来。',
      buttons: [
        { label: '🚨 立即拨打', primary: true, action: function () { closeUI(); dial(phone); } },
        { label: '📍 发位置给子女', action: function () { sendHelp(); } },
        { label: '改号码', action: function () { setPhone(''); openSOS66(); } }
      ]
    });
  }

  /* ---------- 捕获阶段拦截：确保点击一定有反应，且只弹一次 ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var hit = t.closest('#sos-btn, #sos-contact');
    if (!hit) return;
    // 阻止 app.js 里绑在按钮上的旧 openSOS 重复执行
    e.preventDefault();
    e.stopImmediatePropagation();
    openSOS66();
  }, true); // capture=true：先于目标按钮的 bubble 监听

  window.SOS66 = { open: openSOS66, getPhone: getPhone, setPhone: setPhone, close: closeUI };
})();
