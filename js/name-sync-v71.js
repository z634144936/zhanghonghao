/* name-sync-v71.js —— 聊天开场白称谓跟随「人物设定」（设置页选的称呼）
 *
 * 根因（v70 实测）：
 *   index.html:387 把聊天开场白写死成「奶奶，您今天想和皓皓聊点什么呀？」；
 *   js/app.js:788 虽有一句动态替换（用 S.call），但位置在超长 IIFE 靠后处，
 *   一旦 app.js 中途报错（历史上多次发生，SOS 就是这么坏的），这句不执行，
 *   开场白就永远是写死的「奶奶」。而用户在设置里选的称呼（爷爷/外婆/自定义）
 *   存在 localStorage.nuanSunWa.call，进聊天页时 showScreen('el-chat') 只滚屏、不刷新称谓。
 *   → 用户看到「称谓和人物设定不一致」。
 *
 * v71 对策（自包含，独立于 app.js，app.js 报错也能工作）：
 *   1) 从 localStorage.nuanSunWa 读 call / babyName 作为权威来源；
 *   2) 每次「进入聊天页(#el-chat 变 active)」时刷新 #chat-init 文本；
 *   3) 三重触发：DOMContentLoaded 立即刷新 + MutationObserver 监听屏幕 class 切换
 *      + 捕获阶段点击 [data-go=el-chat] 兜底，覆盖各种进入路径；
 *   4) 只改文本、不动 app.js 内部变量，绝不影响其它功能；
 *   5) 非原生/H5 同样生效（纯前端逻辑）。
 */
(function (global) {
  'use strict';

  var LS_KEY = 'nuanSunWa';
  var DEFAULT_CALL = '奶奶';
  var DEFAULT_BABY = '皓皓';

  function readState() {
    try {
      var d = JSON.parse(global.localStorage.getItem(LS_KEY) || 'null');
      return (d && typeof d === 'object') ? d : {};
    } catch (e) { return {}; }
  }

  function refresh() {
    try {
      var el = document.getElementById('chat-init');
      if (!el) return;
      var s = readState();
      var call = (typeof s.call === 'string' && s.call.trim()) ? s.call.trim() : DEFAULT_CALL;
      var baby = (typeof s.babyName === 'string' && s.babyName.trim()) ? s.babyName.trim() : DEFAULT_BABY;
      var want = call + '，您今天想和' + baby + '聊点什么呀？';
      if (el.textContent !== want) el.textContent = want;
    } catch (e) {}
  }

  function chatActive() {
    var el = document.getElementById('el-chat');
    return !!el && el.classList && el.classList.contains('active');
  }

  function boot() {
    refresh();

    // 屏幕切换：app.js 用 classList.toggle('active', ...) 切换 .screen
    if (global.MutationObserver) {
      try {
        var mo = new global.MutationObserver(function (muts) {
          for (var i = 0; i < muts.length; i++) {
            if (muts[i].type === 'attributes' && muts[i].attributeName === 'class' && chatActive()) {
              refresh();
              break;
            }
          }
        });
        var screens = document.querySelectorAll('.screen');
        for (var j = 0; j < screens.length; j++) {
          mo.observe(screens[j], { attributes: true, attributeFilter: ['class'] });
        }
      } catch (e) {}
    }

    // 捕获阶段点击兜底：点进聊天页后延迟刷新（覆盖 showScreen 未触发 observer 的情况）
    document.addEventListener('click', function (e) {
      var t = e.target;
      var go = t && t.closest && t.closest('[data-go="el-chat"]');
      if (go) {
        setTimeout(refresh, 0);
        setTimeout(refresh, 150);
      }
    }, true);
  }

  global.NSync = { refresh: refresh, readState: readState };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
