/* ota-v69.js —— 暖孙娃在线更新（修复「网络好却总提示下载失败」）
 *
 * 根因（v67 实测）：
 *   check() 读 raw.githubusercontent.com 成功 → 所以能发现新版本；
 *   但 zip 的 url 是 releases/latest/download/...，会 302 跳到
 *   release-assets.githubusercontent.com（GitHub 的 CDN 域名），国内直连经常失败。
 *   Capgo 原生下载 (Java URLConnection) 走的正是这个域名 → 下载失败。
 *
 * v69 对策：
 *   1) 更新包同时放两处，version.json 提供 urls 数组做「多源自动降级」：
 *        A. raw.githubusercontent.com 仓库内 ota/nuansunwa-web.zip —— 与 version.json 同域，已实测可达
 *        B. releases/latest/download/nuansunwa-web.zip —— 备用
 *      任一源下载成功即生效，全部失败才报错。
 *   2) 错误提示具体化：区分「检查失败 / 下载失败 / 无网络 / 已是最新」，不再一律「请检查网络」。
 *   3) 下载中给出明确进度文案，避免老人以为卡死。
 *   4) 兼容旧字段 url（单源），兼容 window.OTA 全部旧方法签名。
 *
 * 降级：非 Capacitor / 插件缺失 / 任何异常 → 静默 no-op，绝不影响 App 正常使用。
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

  /* 版本清单：兼容 urls 数组 + 旧 url 单字段 */
  function check() {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') return resolve({ hasUpdate: false, reason: 'no_fetch' });
      var timer = setTimeout(function () { resolve({ hasUpdate: false, reason: 'timeout' }); }, 8000);
      fetch(VERSION_URL + Date.now(), { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('http_' + r.status); return r.json(); })
        .then(function (j) {
          clearTimeout(timer);
          j = j || {};
          if (!j.version) return resolve({ hasUpdate: false, reason: 'bad_manifest' });
          var urls = [];
          if (Array.isArray(j.urls) && j.urls.length) urls = j.urls.slice();
          else if (j.url) urls = [j.url];
          if (!urls.length) return resolve({ hasUpdate: false, reason: 'bad_manifest' });
          if (cmp(j.version, getLocalVersion()) > 0) {
            return resolve({ hasUpdate: true, version: j.version, urls: urls, url: urls[0], message: j.message || '' });
          }
          return resolve({ hasUpdate: false, reason: 'up_to_date', version: j.version });
        })
        .catch(function (e) {
          clearTimeout(timer);
          resolve({ hasUpdate: false, reason: 'error', error: String(e && e.message || e) });
        });
    });
  }

  function errText(e) {
    var s = String(e && e.message || e || '');
    if (!s) return '未知错误';
    return s.length > 120 ? s.slice(0, 120) : s;
  }

  /* 下载并暂存：逐个源尝试，任一成功即生效 */
  function downloadAndStage(info) {
    if (!info) return Promise.resolve({ ok: false, reason: 'no_info' });
    var urls = (info.urls && info.urls.length) ? info.urls.slice() : (info.url ? [info.url] : []);
    if (!urls.length) return Promise.resolve({ ok: false, reason: 'no_url' });
    var ver = info.version || ('ota-' + Date.now());
    var lastErr = '';
    var i = 0;

    function nextSource() {
      if (i >= urls.length) {
        return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' });
      }
      var url = urls[i++];
      tip('正在下载更新包（约 34MB），请稍候…', 12000);
      return call('download', { url: url, version: ver }).then(function (bundle) {
        var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
        return call('next', { id: id }).then(function () {
          setLocalVersion(ver);
          return { ok: true, version: ver, pending: true, source: url };
        }).catch(function () {
          setLocalVersion(ver);
          return { ok: true, version: ver, pending: false, source: url };
        });
      }).catch(function (e) {
        lastErr = errText(e);
        // 该源失败，尝试下一个源
        return nextSource();
      });
    }
    return nextSource();
  }

  /* 立即应用 */
  function applyNow(info) {
    if (!info) return Promise.resolve({ ok: false, reason: 'no_info' });
    var urls = (info.urls && info.urls.length) ? info.urls.slice() : (info.url ? [info.url] : []);
    var ver = info.version || ('ota-' + Date.now());
    var lastErr = '', i = 0;
    function nextSource() {
      if (i >= urls.length) return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' });
      var url = urls[i++];
      return call('download', { url: url, version: ver }).then(function (bundle) {
        var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
        setLocalVersion(ver);
        return call('set', { id: id }).then(function () { return { ok: true, version: ver, source: url }; });
      }).catch(function (e) { lastErr = errText(e); return nextSource(); });
    }
    return nextSource();
  }

  global.OTA = {
    isNative: isNative, notifyReady: notifyReady, check: check,
    downloadAndStage: downloadAndStage, applyNow: applyNow,
    getLocalVersion: getLocalVersion, _cmp: cmp
  };

  /* 轻量提示条 */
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
  global.OTA.tip = tip;

  /* 手动「检查更新」按钮：捕获阶段监听 */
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
          if (val) val.textContent = (info.reason === 'up_to_date') ? '已是最新 ›' : '检查失败，点此重试';
          if (info.reason === 'error' || info.reason === 'timeout') {
            tip('检查失败：连不上更新服务器，请检查网络后重试', 5000);
          } else if (info.reason === 'up_to_date') {
            tip('已是最新版本');
          } else {
            tip('暂时无法检查更新，请稍后重试', 5000);
          }
          return;
        }
        if (val) val.textContent = '发现新版 v' + info.version;
        tip('发现新版本 v' + info.version + '，正在下载，下次打开自动生效', 5000);
        downloadAndStage(info).then(function (r) {
          if (r.ok) {
            tip('新版已下载，下次打开皓皓就会更新', 5000);
            if (val) val.textContent = '已下载 v' + r.version;
          } else {
            if (val) val.textContent = '下载失败，点此重试';
            tip('下载失败：' + (r.reason || '未知原因') + '。请稍后重试', 7000);
          }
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
