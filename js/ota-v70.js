/* ota-v70.js —— 暖孙娃在线更新：修复「检查更新连不上服务器」
 *
 * 根因（v69 实测）：
 *   check() 只 fetch raw.githubusercontent.com 一个源。
 *   147 字节的小清单在国内移动网络下经常连不上（HTTP 000），
 *   于是还没到下载阶段就报「连不上更新服务器」。
 *   用户其实已是最新版本（云端 1.76.0 == APK 基线 1.76.0），
 *   却因为单源失败被误报成故障。
 *
 * v70 对策：
 *   1) check 多源竞速：raw / api.github.com / github.com-raw / jsdelivr
 *      任一源成功即用它；api.github.com 返回 base64 content，需解码。
 *   2) 记录「上次成功读到的云端版本」到 localStorage。
 *      若所有源都失败且本地版本 >= 上次云端版本，判为「已是最新（离线）」，
 *      不再吓唬老人说「连不上服务器」。
 *   3) 下载仍走 urls 多源降级（jsdelivr → raw → release）。
 *   4) 全程兼容 window.OTA 旧方法签名与旧字段 url。
 *
 * 降级：非 Capacitor / 插件缺失 / 任何异常 → 静默 no-op，绝不影响 App 正常使用。
 */
(function (global) {
  'use strict';

  var PLUGIN = 'CapacitorUpdater';
  var REPO = 'z634144936/zhanghonghao';
  var LS_KEY = 'ns_ota_version';
  var CLOUD_KEY = 'ns_ota_cloudver';
  var _bridge = null;

  var CHECK_SOURCES = [
    {
      name: 'api',
      url: 'https://api.github.com/repos/' + REPO + '/contents/ota/version.json',
      decode: function (r) { return r.json().then(function (j) { return decodeApiContent(j); }); }
    },
    {
      name: 'raw',
      url: 'https://raw.githubusercontent.com/' + REPO + '/main/ota/version.json',
      decode: function (r) { return r.json(); }
    },
    {
      name: 'github-raw',
      url: 'https://github.com/' + REPO + '/raw/main/ota/version.json',
      decode: function (r) { return r.json(); }
    },
    {
      name: 'jsdelivr',
      url: 'https://cdn.jsdelivr.net/gh/' + REPO + '@main/ota/version.json',
      decode: function (r) { return r.json(); }
    }
  ];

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

  function decodeApiContent(j) {
    if (!j || !j.content || j.encoding !== 'base64') throw new Error('bad-api-content');
    var b64 = String(j.content).replace(/\s+/g, '');
    // atob 得到 latin1 字节串，再按 UTF-8 解码（version.json 含中文 message）
    var bin = global.atob ? global.atob(b64) : '';
    if (!bin) throw new Error('no-atob');
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
    var text;
    if (global.TextDecoder) text = new global.TextDecoder('utf-8').decode(bytes);
    else {
      var s = '';
      for (var k = 0; k < bytes.length; k++) s += String.fromCharCode(bytes[k]);
      text = s;
    }
    return JSON.parse(text);
  }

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
  function getCloudVersion() { try { return localStorage.getItem(CLOUD_KEY) || baseVersion(); } catch (e) { return baseVersion(); } }
  function setCloudVersion(v) { try { localStorage.setItem(CLOUD_KEY, v); } catch (e) {} }

  function manifestToInfo(j) {
    j = j || {};
    if (!j.version) return { hasUpdate: false, reason: 'bad_manifest' };
    setCloudVersion(j.version);
    var urls = [];
    if (Array.isArray(j.urls) && j.urls.length) urls = j.urls.slice();
    else if (j.url) urls = [j.url];
    if (!urls.length) return { hasUpdate: false, reason: 'bad_manifest' };
    if (cmp(j.version, getLocalVersion()) > 0) {
      return { hasUpdate: true, version: j.version, urls: urls, url: urls[0], message: j.message || '' };
    }
    return { hasUpdate: false, reason: 'up_to_date', version: j.version };
  }

  /* check：多源竞速，任一成功即 resolve */
  function check() {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') return resolve({ hasUpdate: false, reason: 'error', error: 'no_fetch' });
      var done = false;
      var errors = [];
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        resolve(offlineResult('timeout'));
      }, 10000);

      function finish(info) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(info);
      }
      function offlineResult(reason) {
        // 所有源都失败：若本地版本已不低于上次云端版本，判为「离线已是最新」
        var local = getLocalVersion(), cloud = getCloudVersion();
        if (cmp(local, cloud) >= 0) {
          return { hasUpdate: false, reason: 'offline_latest', version: local };
        }
        return { hasUpdate: false, reason: reason || 'error', error: errors.join(' | '), version: local };
      }

      CHECK_SOURCES.forEach(function (src) {
        var url = src.url + (src.url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
        var t = setTimeout(function () {
          if (done) return;
          errors.push(src.name + ':timeout');
        }, 8000);
        fetch(url, { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('http_' + r.status); return src.decode(r); })
          .then(function (j) { clearTimeout(t); finish(manifestToInfo(j)); })
          .catch(function (e) {
            clearTimeout(t);
            errors.push(src.name + ':' + String(e && e.message || e));
            if (errors.length >= CHECK_SOURCES.length) {
              clearTimeout(timer);
              finish(offlineResult('error'));
            }
          });
      });
    });
  }

  function errText(e) {
    var s = String(e && e.message || e || '');
    return s.length > 120 ? s.slice(0, 120) : s;
  }

  /* 下载并暂存：逐个源尝试，任一成功即生效 */
  function downloadAndStage(info) {
    if (!info) return Promise.resolve({ ok: false, reason: 'no_info' });
    var urls = (info.urls && info.urls.length) ? info.urls.slice() : (info.url ? [info.url] : []);
    if (!urls.length) return Promise.resolve({ ok: false, reason: 'no_url' });
    var ver = info.version || ('ota-' + Date.now());
    var lastErr = '', i = 0;
    function nextSource() {
      if (i >= urls.length) return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' });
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
      }).catch(function (e) { lastErr = errText(e); return nextSource(); });
    }
    return nextSource();
  }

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
          if (info.reason === 'offline_latest') {
            if (val) val.textContent = '已是最新 ›';
            tip('当前已是最新版本（v' + info.version + '），暂时连不上服务器也不影响使用', 5000);
          } else if (info.reason === 'up_to_date') {
            if (val) val.textContent = '已是最新 ›';
            tip('已是最新版本');
          } else {
            if (val) val.textContent = '检查失败，点此重试';
            tip('暂时连不上更新服务器（当前 v' + getLocalVersion() + '），不影响使用，请稍后重试', 5000);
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
