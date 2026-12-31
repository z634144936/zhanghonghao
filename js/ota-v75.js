/* ota-v75.js —— 暖孙娃在线更新：精简代码包 + assets 本地补齐（根治 34MB 断流）
 *
 * 根因（实测铁证，用户截图）：
 *   更新包 34MB 中 33MB 是 assets（皓皓动画视频/口型/图片），这些从 APK 出厂就内置、
 *   OTA 从不修改；真正每次更新的只有 index.html/js/css ≈ 656KB。
 *   在移动网络连续传 34MB → 必然中途断流：
 *     "download error: unexpected end of stream on com.android.okhttp.Address@..."
 *   v69/v72 的换源、超时、进度条都只是打补丁，无法根治。
 *
 * v75 根治方案：
 *   1) 网络只下发精简代码包 liteUrl（~650KB，秒级、极难断流），带真实进度。
 *   2) Capgo download({url:file://本地zip}) 从本地解压进 bundle 目录（本地操作，瞬间）。
 *   3) 原生插件 LiteInstaller.prepareBundle({id}) 把 APK 内置 assets/public/assets
 *      递归复制到 bundle 目录（本地复制，毫秒级）—— assets 永远用 APK 内置的正确版本。
 *   4) Capgo next({id}) 切换，下次启动生效。
 *
 * 兼容：
 *   - 云端清单无 liteUrl（旧版清单）→ 回退完整包下载（v72 逻辑）。
 *   - 插件缺失（LiteInstaller 不可用）→ 回退完整包下载（assets 已在完整包里）。
 *   - 非 Capacitor / 任何异常 → 静默 no-op，不影响使用。
 */
(function (global) {
  'use strict';

  var PLUGIN = 'CapacitorUpdater';
  var DL_PLUGIN = 'OtaDownloader';
  var LITE_PLUGIN = 'LiteInstaller';
  var REPO = 'z634144936/zhanghonghao';
  var LS_KEY = 'ns_ota_version';
  var CLOUD_KEY = 'ns_ota_cloudver';
  var _bridge = null;

  var CHECK_SOURCES = [
    { name: 'api', url: 'https://api.github.com/repos/' + REPO + '/contents/ota/version.json',
      decode: function (r) { return r.json().then(decodeApiContent); } },
    { name: 'raw', url: 'https://raw.githubusercontent.com/' + REPO + '/main/ota/version.json',
      decode: function (r) { return r.json(); } },
    { name: 'github-raw', url: 'https://github.com/' + REPO + '/raw/main/ota/version.json',
      decode: function (r) { return r.json(); } },
    { name: 'jsdelivr', url: 'https://cdn.jsdelivr.net/gh/' + REPO + '@main/ota/version.json',
      decode: function (r) { return r.json(); } }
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
  function pluginCall(name, method, args) {
    var C = global.Capacitor;
    if (!C || typeof C.nativePromise !== 'function') return Promise.reject(new Error('no-capacitor-bridge'));
    try { return Promise.resolve(C.nativePromise(name, method, args || {})); }
    catch (e) { return Promise.reject(e); }
  }
  function pluginAvailable(name) {
    try {
      var C = global.Capacitor;
      return !!(C && typeof C.isPluginAvailable === 'function' && C.isPluginAvailable(name));
    } catch (e) { return false; }
  }
  function notifyReady() { return call('notifyAppReady').catch(function () {}); }

  function decodeApiContent(j) {
    if (!j || !j.content || j.encoding !== 'base64') throw new Error('bad-api-content');
    var b64 = String(j.content).replace(/\s+/g, '');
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
    var liteUrls = (Array.isArray(j.liteUrls) && j.liteUrls.length) ? j.liteUrls.slice()
      : (j.liteUrl ? [j.liteUrl] : []);
    var fullUrls = (Array.isArray(j.urls) && j.urls.length) ? j.urls.slice()
      : (j.url ? [j.url] : []);
    if (!liteUrls.length && !fullUrls.length) return { hasUpdate: false, reason: 'bad_manifest' };
    if (cmp(j.version, getLocalVersion()) > 0) {
      return {
        hasUpdate: true, version: j.version,
        liteUrls: liteUrls, liteUrl: liteUrls[0] || '',
        urls: fullUrls, url: fullUrls[0] || '',
        message: j.message || ''
      };
    }
    return { hasUpdate: false, reason: 'up_to_date', version: j.version };
  }

  /* check：多源竞速，任一成功即 resolve */
  function check() {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') return resolve({ hasUpdate: false, reason: 'error', error: 'no_fetch' });
      var done = false, errors = [];
      var timer = setTimeout(function () { if (!done) { done = true; resolve(offlineResult('timeout')); } }, 10000);
      function finish(info) { if (done) return; done = true; clearTimeout(timer); resolve(info); }
      function offlineResult(reason) {
        var local = getLocalVersion(), cloud = getCloudVersion();
        if (cmp(local, cloud) >= 0) return { hasUpdate: false, reason: 'offline_latest', version: local };
        return { hasUpdate: false, reason: reason || 'error', error: errors.join(' | '), version: local };
      }
      CHECK_SOURCES.forEach(function (src) {
        var url = src.url + (src.url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
        var t = setTimeout(function () { if (!done) errors.push(src.name + ':timeout'); }, 8000);
        fetch(url, { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('http_' + r.status); return src.decode(r); })
          .then(function (j) { clearTimeout(t); finish(manifestToInfo(j)); })
          .catch(function (e) {
            clearTimeout(t);
            errors.push(src.name + ':' + String(e && e.message || e));
            if (errors.length >= CHECK_SOURCES.length) { clearTimeout(timer); finish(offlineResult('error')); }
          });
      });
    });
  }

  function errText(e) {
    var s = String(e && e.message || e || '');
    return s.length > 140 ? s.slice(0, 140) : s;
  }

  /* ---------- 进度面板 ---------- */
  function fmtKB(n) {
    n = Number(n) || 0;
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function panel() {
    var el = document.getElementById('ota-progress');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ota-progress';
      el.style.cssText = 'position:fixed;left:50%;bottom:88px;transform:translateX(-50%);' +
        'width:82%;max-width:340px;padding:16px 18px;background:#FFF8EA;' +
        'border:2px solid #F0B86A;border-radius:16px;z-index:99998;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.2);font-size:15px;color:#6B4410;' +
        'line-height:1.5;text-align:center;display:none;';
      el.innerHTML =
        '<div id="op-title" style="font-weight:bold;font-size:16px;margin-bottom:8px;"></div>' +
        '<div style="width:100%;height:14px;background:#F6E3C4;border-radius:8px;overflow:hidden;margin:6px 0 8px;">' +
          '<div id="op-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#FFB74D,#FF8A3D);' +
          'border-radius:8px;transition:width .25s;"></div></div>' +
        '<div id="op-detail" style="font-size:14px;"></div>';
      document.body.appendChild(el);
    }
    return el;
  }
  function showPanel(title) {
    try {
      var el = panel();
      document.getElementById('op-title').textContent = title || '正在下载更新包…';
      document.getElementById('op-bar').style.width = '0%';
      document.getElementById('op-detail').textContent = '准备中…';
      el.style.display = 'block';
    } catch (e) {}
  }
  function updatePanel(percent, loaded, total, speed) {
    try {
      var el = panel();
      if (el.style.display === 'none') el.style.display = 'block';
      var pct = (typeof percent === 'number' && percent >= 0) ? Math.min(100, percent) : 0;
      document.getElementById('op-bar').style.width = pct + '%';
      var detail = pct + '%';
      if (total && total > 0) detail += '  ' + fmtKB(loaded) + ' / ' + fmtKB(total);
      else if (loaded) detail += '  已下载 ' + fmtKB(loaded);
      if (speed && speed > 0) detail += '  ·  ' + fmtKB(speed) + '/s';
      document.getElementById('op-detail').textContent = detail;
    } catch (e) {}
  }
  function setPanelTitle(t) { try { var e = document.getElementById('op-title'); if (e) e.textContent = t; } catch (x) {} }
  function hidePanel() {
    try { var el = document.getElementById('ota-progress'); if (el) el.style.display = 'none'; } catch (e) {}
  }

  var _progressBound = false;
  var _lastBytes = 0, _lastTs = 0;
  function bindProgress() {
    if (_progressBound) return;
    _progressBound = true;
    try {
      var C = global.Capacitor;
      if (!C || typeof C.addListener !== 'function') return;
      C.addListener(DL_PLUGIN, 'progress', function (ev) {
        ev = ev || {};
        var loaded = Number(ev.loaded) || 0;
        var now = Date.now();
        var speed = 0;
        if (_lastTs && now > _lastTs) speed = (loaded - _lastBytes) * 1000 / (now - _lastTs);
        _lastBytes = loaded; _lastTs = now;
        updatePanel(Number(ev.percent), loaded, Number(ev.total), speed);
      });
    } catch (e) {}
  }

  /* ---------- 下载精简代码包（带进度，多源降级） ---------- */
  function downloadLite(url, ver, idx) {
    var taskId = 'lite' + String(ver).replace(/[^A-Za-z0-9._-]/g, '_') + '_' + idx + '_' + Date.now();
    _lastBytes = 0; _lastTs = 0;
    showPanel('正在下载更新（第 ' + (idx + 1) + ' 个线路）…');
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        pluginCall(DL_PLUGIN, 'cancel', { taskId: taskId }).catch(function () {});
        resolve({ ok: false, reason: '线路超时' });
      }, 3 * 60 * 1000); // 精简包只有650KB，3分钟足够
      pluginCall(DL_PLUGIN, 'download', { url: url, name: taskId }).then(function (local) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        var path = local && (local.path || local.file || local.uri);
        if (!path) return resolve({ ok: false, reason: '本地路径为空' });
        var fileUrl = path.indexOf('file://') === 0 ? path : ('file://' + path);
        resolve({ ok: true, fileUrl: fileUrl });
      }).catch(function (e) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({ ok: false, reason: errText(e) });
      });
    });
  }

  /* 下载精简包 → Capgo 本地解压 → 补 assets → next */
  function installLite(urls, ver) {
    var i = 0, lastErr = '';
    function nextSource() {
      if (i >= urls.length) return Promise.resolve({ ok: false, reason: lastErr || '所有线路均失败' });
      var url = urls[i++];
      return downloadLite(url, ver, i - 1).then(function (r) {
        if (!r.ok) { lastErr = r.reason; return nextSource(); }
        setPanelTitle('正在安装更新…');
        // 1) Capgo 从 file:// 解压精简代码包到 bundle 目录
        return call('download', { url: r.fileUrl, version: ver }).then(function (bundle) {
          var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
          // 2) 从 APK 内置 assets 补齐到 bundle 目录
          setPanelTitle('正在准备画面资源…');
          return pluginCall(LITE_PLUGIN, 'prepareBundle', { id: id }).then(function (prepared) {
            // 3) 切换到新 bundle：next 必须真的成功才算安装成功，
            //    绝不能在失败时也 setLocalVersion（否则会误报"已是最新"永远卡在旧代码）
            return call('next', { id: id }).then(function () {
              hidePanel(); setLocalVersion(ver);
              return { ok: true, version: ver, pending: true, filesCopied: prepared && prepared.filesCopied };
            }, function (e) {
              hidePanel();
              return { ok: false, reason: '切换新版本失败：' + errText(e) };
            });
          }).catch(function (e) {
            hidePanel();
            return { ok: false, reason: '资源准备失败：' + errText(e) };
          });
        }).catch(function (e) {
          lastErr = '解压失败：' + errText(e);
          return nextSource();
        });
      });
    }
    return nextSource();
  }

  /* 旧路径兜底：完整包下载（旧清单 / LiteInstaller 缺失时） */
  function installFull(urls, ver) {
    var i = 0, lastErr = '';
    function nextSource() {
      if (i >= urls.length) return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' });
      var url = urls[i++];
      showPanel('正在下载更新包（兼容模式…）…');
      return pluginCall(DL_PLUGIN, 'download', { url: url, name: 'full' + ver + '_' + i + '_' + Date.now() })
        .then(function (local) {
          var path = local && (local.path || local.file || local.uri);
          if (!path) { lastErr = '本地路径为空'; return nextSource(); }
          var fileUrl = path.indexOf('file://') === 0 ? path : ('file://' + path);
          return call('download', { url: fileUrl, version: ver }).then(function (bundle) {
            var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
            return call('next', { id: id }).then(function () { hidePanel(); setLocalVersion(ver); return { ok: true, version: ver, pending: true }; },
              function (e) { hidePanel(); return { ok: false, reason: '切换新版本失败：' + errText(e) }; });
          }).catch(function (e) { lastErr = errText(e); return nextSource(); });
        }).catch(function (e) { lastErr = errText(e); return nextSource(); });
    }
    return nextSource();
  }

  function downloadAndStage(info) {
    if (!info) return Promise.resolve({ ok: false, reason: 'no_info' });
    var ver = info.version || ('ota-' + Date.now());
    var hasLite = pluginAvailable(DL_PLUGIN) && pluginAvailable(LITE_PLUGIN)
      && info.liteUrls && info.liteUrls.length;
    if (hasLite) {
      bindProgress();
      return installLite(info.liteUrls, ver);
    }
    // 完整包兜底
    var urls = (info.urls && info.urls.length) ? info.urls.slice() : (info.url ? [info.url] : []);
    if (!urls.length) return Promise.resolve({ ok: false, reason: 'no_url' });
    if (!pluginAvailable(DL_PLUGIN)) {
      // 最终兜底：直接让 Capgo 走网络（老逻辑）
      var i = 0;
      function viaCapgo() {
        if (i >= urls.length) return Promise.resolve({ ok: false, reason: '所有源失败' });
        showPanel('正在下载更新包（兼容模式…）…');
        return call('download', { url: urls[i++], version: ver }).then(function (bundle) {
          var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
          return call('next', { id: id }).then(function () { hidePanel(); setLocalVersion(ver); return { ok: true, version: ver, pending: true }; },
            function (e) { hidePanel(); return { ok: false, reason: '切换新版本失败：' + errText(e) }; });
        }).catch(function (e) { lastErrVia = errText(e); return viaCapgo(); });
      }
      var lastErrVia = '';
      return viaCapgo();
    }
    bindProgress();
    return installFull(urls, ver);
  }

  function applyNow(info) {
    return downloadAndStage(info).then(function (r) {
      if (!r.ok) return r;
      return call('reload').catch(function () {}).then(function () { return r; });
    });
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
        el.style.cssText = 'position:fixed;left:50%;bottom:180px;transform:translateX(-50%);' +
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
        tip('发现新版本 v' + info.version + '，正在下载', 3000);
        downloadAndStage(info).then(function (r) {
          if (r.ok) {
            tip('新版已下载，正在重启让新功能生效…', 5000);
            if (val) val.textContent = '已安装 v' + r.version;
            // v98：Capgo next() 只是标记下次启动生效，必须主动 reload 才会真正加载新 bundle，
            // 否则用户看到"下载成功"但当前一直在旧代码里，误以为没更新进去。
            setTimeout(function () { call('reload').catch(function () {}); }, 600);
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

  try {
    if (isNative()) {
      notifyReady();
      setTimeout(function () {
        check().then(function (info) {
          if (info && info.hasUpdate) {
            bindProgress();
            downloadAndStage(info);
          }
        }).catch(function () {});
      }, 5000);
    }
  } catch (e) {}
})(window);
