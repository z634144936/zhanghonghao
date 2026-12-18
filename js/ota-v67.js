/* ota-v67.js —— 暖孙娃在线更新模块（Capgo 开源插件 + 自建更新源，零费用）
 *
 * 架构：
 *  1) 版本检查：fetch 仓库里的 ota/version.json（raw 直链，带 CORS，已实测）。
 *     对比 localStorage 记录的本地版本，判断是否要更新。
 *  2) 下载切换：用 Capacitor 原生桥 nativePromise 直调 @capgo/capacitor-updater：
 *     download(url,version) 下载整包 zip → next() 暂存为下次启动生效（不打断老人当前操作）。
 *  3) 启动握手：每次启动调 notifyAppReady()，告诉插件"当前包健康"，避免被误判回滚（关键）。
 *
 * 为什么不用 Capgo 的 getLatest/updateUrl：它发 POST 到 updateUrl，而 GitHub 静态文件只支持 GET，
 * 所以版本判断自己做（fetch），插件只管下载/切换，这样完全自托管、零费用、不连 Capgo 云。
 *
 * 降级：非 Capacitor 环境 / 插件不存在 / 任何异常，全部静默 no-op，绝不影响 App 正常使用。
 * 说明：此模块必须在 app.js 之前加载。
 */
(function (global) {
  'use strict';

  var PLUGIN = 'CapacitorUpdater';
  var VERSION_URL = 'https://raw.githubusercontent.com/z634144936/zhanghonghao/main/ota/version.json?t=';
  var LS_KEY = 'ns_ota_version';
  var _bridge = null;

  function bridge() {
    if (_bridge) return _bridge;
    var C = global.Capacitor;
    if (!C || typeof C.nativePromise !== 'function') return null;
    _bridge = function (method, args) { return C.nativePromise(PLUGIN, method, args || {}); };
    return _bridge;
  }

  function isNative() { return !!bridge(); }

  function call(method, args) {
    var b = bridge();
    if (!b) return Promise.reject(new Error('no-capacitor-bridge'));
    try { return Promise.resolve(b(method, args || {})); }
    catch (e) { return Promise.reject(e); }
  }

  function notifyReady() { return call('notifyAppReady').catch(function () {}); }

  /* 版本比较：a > b 返回 1，相等 0，小于 -1。支持 "1.72.0" 数字段 */
  function cmp(a, b) {
    var A = String(a || '0').split('.'), B = String(b || '0').split('.');
    var n = Math.max(A.length, B.length);
    for (var i = 0; i < n; i++) {
      var x = parseInt(A[i] || '0', 10) || 0, y = parseInt(B[i] || '0', 10) || 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  }

  function baseVersion() { return (global.__OTA_BASE__ || '1.0.0'); }
  function getLocalVersion() { try { return localStorage.getItem(LS_KEY) || baseVersion(); } catch (e) { return baseVersion(); } }
  function setLocalVersion(v) { try { localStorage.setItem(LS_KEY, v); } catch (e) {} }

  /* 读版本清单（fetch，有 CORS）。返回 {hasUpdate, version, url, message} */
  function check() {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') return resolve({ hasUpdate: false, reason: 'no_fetch' });
      var timer = setTimeout(function () { resolve({ hasUpdate: false, reason: 'timeout' }); }, 8000);
      fetch(VERSION_URL + Date.now(), { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('http_' + r.status); return r.json(); })
        .then(function (j) {
          clearTimeout(timer);
          j = j || {};
          if (!j.version || !j.url) return resolve({ hasUpdate: false, reason: 'bad_manifest' });
          if (cmp(j.version, getLocalVersion()) > 0) {
            return resolve({ hasUpdate: true, version: j.version, url: j.url, message: j.message || '' });
          }
          return resolve({ hasUpdate: false, reason: 'up_to_date', version: j.version });
        })
        .catch(function (e) {
          clearTimeout(timer);
          resolve({ hasUpdate: false, reason: 'error', error: String(e && e.message || e) });
        });
    });
  }

  /* 下载并暂存，下次启动生效 */
  function downloadAndStage(info) {
    if (!info || !info.url) return Promise.resolve({ ok: false, reason: 'no_url' });
    var ver = info.version || ('ota-' + Date.now());
    return call('download', { url: info.url, version: ver }).then(function (bundle) {
      var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
      return call('next', { id: id }).then(function () {
        setLocalVersion(ver);
        return { ok: true, version: ver, pending: true };
      }).catch(function () {
        setLocalVersion(ver);
        return { ok: true, version: ver, pending: false };
      });
    }).catch(function (e) {
      return { ok: false, reason: String(e && e.message || e) };
    });
  }

  /* 立即应用（会 reload WebView） */
  function applyNow(info) {
    if (!info || !info.url) return Promise.resolve({ ok: false, reason: 'no_url' });
    var ver = info.version || ('ota-' + Date.now());
    return call('download', { url: info.url, version: ver }).then(function (bundle) {
      var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
      setLocalVersion(ver);
      return call('set', { id: id }).then(function () { return { ok: true, version: ver }; });
    }).catch(function (e) {
      return { ok: false, reason: String(e && e.message || e) };
    });
  }

  global.OTA = {
    isNative: isNative, notifyReady: notifyReady, check: check,
    downloadAndStage: downloadAndStage, applyNow: applyNow,
    getLocalVersion: getLocalVersion, _cmp: cmp
  };

  /* 轻量提示条（自包含，不依赖 app.js） */
  function tip(msg, ms) {
    try {
      var el = document.getElementById('ota-tip');
      if (!el) {
        el = document.createElement('div');
        el.id = 'ota-tip';
        el.style.cssText = 'position:fixed;left:50%;bottom:100px;transform:translateX(-50%);' +
          'max-width:86%;padding:12px 18px;background:#FFF3E0;color:#8A4B08;' +
          'border:2px solid #F5C896;border-radius:14px;font-size:16px;line-height:1.5;' +
          'text-align:center;z-index:99999;box-shadow:0 4px 16px rgba(0,0,0,.15);';
        document.body.appendChild(el);
      }
      el.textContent = msg; el.style.display = 'block';
      if (el._t) clearTimeout(el._t);
      el._t = setTimeout(function () { el.style.display = 'none'; }, ms || 4000);
    } catch (e) {}
  }

  /* 手动"检查更新"按钮：捕获阶段监听，先于任何按钮绑定 */
  function bindButton() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      var btn = t && t.closest && t.closest('#ota-check-btn');
      if (!btn) return;
      e.stopImmediatePropagation(); e.preventDefault();
      var val = document.getElementById('ota-check-val');
      if (!isNative()) { tip('当前是网页版，更新功能只在安装版里可用'); return; }
      if (val) val.textContent = '检查中…';
      check().then(function (info) {
        if (!info.hasUpdate) {
          if (val) val.textContent = '已是最新 ›';
          tip(info.reason === 'error' || info.reason === 'timeout' ? '检查失败，请检查网络后重试' : '已是最新版本');
          return;
        }
        if (val) val.textContent = '发现新版 v' + info.version;
        tip('发现新版本 v' + info.version + '，正在下载，下次打开自动更新', 5000);
        downloadAndStage(info).then(function (r) {
          tip(r.ok ? '新版已下载，下次打开皓皓就会更新' : '下载失败，请检查网络后重试', 5000);
        });
      });
    }, true);
  }

  try {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindButton);
    else bindButton();
  } catch (e) {}

  /* 加载即握手 + 延迟静默检查更新 */
  try {
    if (isNative()) {
      notifyReady();
      setTimeout(function () {
        check().then(function (info) { if (info && info.hasUpdate) downloadAndStage(info); }).catch(function () {});
      }, 5000);
    }
  } catch (e) {}
})(window);
