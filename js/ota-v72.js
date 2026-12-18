/* ota-v72.js —— 暖孙娃在线更新：真实下载进度 + 超时 + 多源降级
 *
 * 根因（实测铁证）：
 *   1) @capgo/capacitor-updater@5.5.1 官方包把 notifyDownload/notifyListeners
 *      写成空方法（return;），原生下载进度事件全被吞。JS 监听不到任何进度，
 *      只能显示一句 12 秒就消失的静态 toast ——「看不到进度」。
 *   2) Capgo 原生 downloadFile 用 URLConnection，不设 connect/read 超时，
 *      卡在慢源上会无限挂起、也不切源 ——「感觉没在下载，很久不出」。
 *   3) 更新包 34MB（assets 占 35M），GitHub 系源国内 18~25KB/s，要二三十分钟。
 *
 * v72 对策：
 *   - 新增原生插件 OtaDownloader：自己带超时下载 zip 到本地，进度 0-100 回传 JS。
 *   - 前端显示真实进度面板（百分比 + 已下 MB + 速度），常驻直到完成/失败。
 *   - 下载成功后把 file:// 本地路径交给 Capgo download()（本地读，瞬间），
 *     复用其解压/bundle/next 逻辑，不再让 Capgo 走网络。
 *   - 单个源失败/超时自动换下一个源；每个源有独立超时硬上限。
 *   - check 仍沿用 v70 多源竞速（raw/api/github-raw/jsdelivr），api 源 base64 解码。
 *
 * 降级：非 Capacitor / 插件缺失 / 任何异常 → 尽量回退到 Capgo 原生下载或静默 no-op。
 */
(function (global) {
  'use strict';

  var PLUGIN = 'CapacitorUpdater';
  var DL_PLUGIN = 'OtaDownloader';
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
  function dlCall(method, args) {
    var C = global.Capacitor;
    if (!C || typeof C.nativePromise !== 'function') return Promise.reject(new Error('no-capacitor-bridge'));
    try { return Promise.resolve(C.nativePromise(DL_PLUGIN, method, args || {})); }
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
    return s.length > 120 ? s.slice(0, 120) : s;
  }

  /* ---------- 进度面板 ---------- */
  function fmtMB(n) {
    n = Number(n) || 0;
    return (n / 1048576).toFixed(1) + ' MB';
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
      if (total && total > 0) detail += '  ' + fmtMB(loaded) + ' / ' + fmtMB(total);
      else if (loaded) detail += '  已下载 ' + fmtMB(loaded);
      if (speed && speed > 0) detail += '  ·  ' + fmtMB(speed) + '/s';
      document.getElementById('op-detail').textContent = detail;
    } catch (e) {}
  }
  function hidePanel() {
    try { var el = document.getElementById('ota-progress'); if (el) el.style.display = 'none'; } catch (e) {}
  }

  /* ---------- 进度事件监听（OtaDownloader → JS） ---------- */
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

  /* ---------- 下载：OtaDownloader 带进度 → Capgo 从本地安装 ---------- */
  function downloadOne(url, ver, idx) {
    var taskId = 'v' + String(ver).replace(/[^A-Za-z0-9._-]/g, '_') + '_' + idx + '_' + Date.now();
    _lastBytes = 0; _lastTs = 0;
    showPanel('正在下载更新包（第 ' + (idx + 1) + ' 个线路）…');
    // 单源硬超时 9 分钟，超时则 cancel 并判失败换源
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        dlCall('cancel', { taskId: taskId }).catch(function () {});
        resolve({ ok: false, reason: '线路超时' });
      }, 9 * 60 * 1000);
      dlCall('download', { url: url, name: taskId }).then(function (local) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        var path = local && (local.path || local.file || local.uri);
        if (!path) return resolve({ ok: false, reason: '本地路径为空' });
        var fileUrl = path.indexOf('file://') === 0 ? path : ('file://' + path);
        document.getElementById('op-title') && (document.getElementById('op-title').textContent = '正在安装更新…');
        // 交给 Capgo 从本地文件安装（本地读，瞬间；复用其解压/bundle/next）
        return installFromLocal(fileUrl, ver).then(function (r) {
          hidePanel();
          resolve(r);
        }).catch(function (e) {
          resolve({ ok: false, reason: '安装失败：' + errText(e) });
        });
      }).catch(function (e) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({ ok: false, reason: errText(e) });
      });
    });
  }

  function installFromLocal(fileUrl, ver) {
    return call('download', { url: fileUrl, version: ver }).then(function (bundle) {
      var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
      return call('next', { id: id }).then(function () {
        setLocalVersion(ver);
        return { ok: true, version: ver, pending: true };
      }).catch(function () {
        setLocalVersion(ver);
        return { ok: true, version: ver, pending: false };
      });
    });
  }

  /* 旧版 Capgo 原生下载的降级路径（OtaDownloader 不可用时） */
  function downloadViaCapgo(urls, ver) {
    var i = 0, lastErr = '';
    function nextSource() {
      if (i >= urls.length) return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' });
      var url = urls[i++];
      showPanel('正在下载更新包（兼容模式，无进度）…');
      return call('download', { url: url, version: ver }).then(function (bundle) {
        var id = (bundle && (bundle.id || bundle.bundleId)) || ver;
        return call('next', { id: id }).then(function () { hidePanel(); setLocalVersion(ver); return { ok: true, version: ver, pending: true }; },
          function () { hidePanel(); setLocalVersion(ver); return { ok: true, version: ver, pending: false }; });
      }).catch(function (e) { lastErr = errText(e); return nextSource(); });
    }
    return nextSource();
  }

  /* 下载并暂存：OtaDownloader 带进度，多源降级；不可用时回退 Capgo */
  function downloadAndStage(info) {
    if (!info) return Promise.resolve({ ok: false, reason: 'no_info' });
    var urls = (info.urls && info.urls.length) ? info.urls.slice() : (info.url ? [info.url] : []);
    if (!urls.length) return Promise.resolve({ ok: false, reason: 'no_url' });
    var ver = info.version || ('ota-' + Date.now());
    if (!pluginAvailable(DL_PLUGIN)) return downloadViaCapgo(urls, ver);
    bindProgress();
    var i = 0, lastErr = '';
    function nextSource() {
      if (i >= urls.length) { hidePanel(); return Promise.resolve({ ok: false, reason: lastErr || '所有下载源均失败' }); }
      var thisIdx = i;
      var url = urls[i++];
      return downloadOne(url, ver, thisIdx).then(function (r) {
        if (r.ok) return r;
        lastErr = r.reason;
        return nextSource();
      });
    }
    return nextSource();
  }

  function applyNow(info) {
    // 立即生效：与暂存同流程，成功后 reload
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
        tip('发现新版本 v' + info.version + '，正在下载', 3000);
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
