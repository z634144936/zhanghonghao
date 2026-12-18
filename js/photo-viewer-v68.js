/* ============================================================
   暖孙娃 v68 · 家人/回忆墙照片查看器（自包含，不依赖 app.js）
   ------------------------------------------------------------
   问题背景：原图片放大绑在 app.js 那个 2125 行超长 IIFE 里，
   真机老 WebView 中途报错就会整段失效；且根本没有"保存到手机"。
   方案：document 捕获阶段拦截点击 -> 自建全屏查看器 + 原生存图。
   - 捕获阶段 stopImmediatePropagation，阻止 app.js 的旧 modal 重复弹
   - 保存：原生走 PhotoSaver.saveImage（MediaStore 存相册）；H5 降级 <a download>
   - 回忆墙图片（#wall-photo-grid）同样可点开放大/保存
   - 弹层全部行内样式，规避真机 WebView 外链 CSS 强缓存
   ============================================================ */
(function (global) {
  'use strict';

  var LAYER_ID = 'ns-photo-viewer';
  var currentSrc = '';
  var currentCap = '';

  function isDataUrl(s) { return /^data:image\//i.test(String(s || '')); }
  function isHttpUrl(s) { return /^https?:\/\//i.test(String(s || '')); }

  function isNative() {
    var C = global.Capacitor;
    return !!(C && typeof C.nativePromise === 'function' &&
      ((typeof C.isNativePlatform === 'function' && C.isNativePlatform()) || global.androidBridge));
  }

  /* ---------- 原生桥直调（与 voice.js 同款，最可靠） ---------- */
  function nativeSave(dataUrl) {
    return new Promise(function (resolve, reject) {
      var C = global.Capacitor;
      if (!C || typeof C.nativePromise !== 'function') { reject(new Error('no bridge')); return; }
      try {
        var p = C.nativePromise('PhotoSaver', 'saveImage', { data: dataUrl });
        Promise.resolve(p).then(function (r) {
          if (r && (r.ok || r.uri)) resolve(r);
          else reject(new Error('save returned false'));
        }).catch(reject);
      } catch (e) { reject(e); }
    });
  }

  /* ---------- H5 降级：触发下载 ---------- */
  function downloadFallback(dataUrl) {
    try {
      var a = document.createElement('a');
      a.href = dataUrl;
      a.download = '暖孙娃照片_' + Date.now() + '.jpg';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { a.remove(); } catch (e) {} }, 1500);
      return true;
    } catch (e) { return false; }
  }

  function tip(msg) {
    // 优先用 app.js 的 toast（若在），否则自建提示
    try {
      if (global.__NSW__ && typeof global.__NSW__.toast === 'function') { global.__NSW__.toast(msg); return; }
    } catch (e) {}
    var t = document.getElementById('toast');
    if (t) {
      t.textContent = msg; t.classList.add('show');
      clearTimeout(t._pvTimer);
      t._pvTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
      return;
    }
    try { alert(msg); } catch (e) {}
  }

  /* ---------- 提取图片源与说明 ---------- */
  function imgSource(el) {
    var src = el.getAttribute('src') || el.src || '';
    // 回忆墙缩略图可能没有 data-zoom，直接从 img 取
    return src;
  }

  function openViewer(src, cap) {
    if (!(isDataUrl(src) || isHttpUrl(src))) {
      tip('这张照片暂时看不了，可能是旧格式');
      return;
    }
    currentSrc = src;
    currentCap = cap || '';

    var layer = document.getElementById(LAYER_ID);
    if (!layer) {
      layer = document.createElement('div');
      layer.id = LAYER_ID;
      layer.style.cssText = 'position:fixed;inset:0;left:0;top:0;right:0;bottom:0;width:100vw;height:100vh;' +
        'background:rgba(0,0,0,.94);z-index:9999;display:flex;flex-direction:column;' +
        'align-items:center;justify-content:center;touch-action:none;-webkit-user-select:none;user-select:none;';
      layer.innerHTML =
        '<div id="pv-cap" style="color:#fff;font-size:16px;margin:0 18px 12px;text-align:center;opacity:.85;max-width:92vw;"></div>' +
        '<img id="pv-img" alt="照片大图" style="max-width:96vw;max-height:72vh;width:auto;height:auto;' +
          'object-fit:contain;border-radius:10px;box-shadow:0 6px 40px rgba(0,0,0,.6);transition:transform .18s;" >' +
        '<div style="display:flex;gap:14px;margin-top:22px;align-items:center;justify-content:center;flex-wrap:wrap;">' +
          '<button id="pv-save" style="font-size:18px;padding:12px 22px;border:0;border-radius:24px;' +
            'background:#F08A3C;color:#fff;font-weight:bold;">💾 保存到手机</button>' +
          '<button id="pv-close" style="font-size:18px;padding:12px 22px;border:1px solid rgba(255,255,255,.5);' +
            'border-radius:24px;background:rgba(255,255,255,.12);color:#fff;">关闭</button>' +
        '</div>' +
        '<div style="color:rgba(255,255,255,.55);font-size:13px;margin-top:14px;">点图片放大/还原 · 点空白处关闭</div>';
      document.body.appendChild(layer);

      // 关闭
      document.getElementById('pv-close').addEventListener('click', function (e) {
        e.stopPropagation(); closeViewer();
      });
      // 保存
      document.getElementById('pv-save').addEventListener('click', function (e) {
        e.stopPropagation(); saveCurrent();
      });
      // 图片点击：放大/还原切换
      var img = document.getElementById('pv-img');
      var zoomed = false;
      img.addEventListener('click', function (e) {
        e.stopPropagation();
        zoomed = !zoomed;
        img.style.transform = zoomed ? 'scale(2)' : 'scale(1)';
      });
      // 点空白关闭
      layer.addEventListener('click', function (e) { if (e.target === layer) closeViewer(); });
    }
    var capEl = document.getElementById('pv-cap');
    var imgEl = document.getElementById('pv-img');
    if (capEl) capEl.textContent = currentCap;
    if (imgEl) { imgEl.src = src; imgEl.style.transform = 'scale(1)'; }
    layer.classList.remove('hidden');
    layer.style.display = 'flex';
  }

  function closeViewer() {
    var layer = document.getElementById(LAYER_ID);
    if (layer) { layer.classList.add('hidden'); layer.style.display = 'none'; }
    currentSrc = ''; currentCap = '';
  }

  function saveCurrent() {
    if (!currentSrc) { tip('没有可保存的照片'); return; }
    var btn = document.getElementById('pv-save');
    var old = btn ? btn.textContent : '';
    if (btn) { btn.textContent = '保存中…'; btn.disabled = true; }
    function done(ok, msg) {
      if (btn) { btn.textContent = old; btn.disabled = false; }
      tip(msg || (ok ? '已保存到手机相册' : '保存失败，请重试'));
    }
    if (isNative()) {
      nativeSave(currentSrc).then(function () {
        done(true, '已保存到手机相册～');
      }).catch(function () {
        // 原生失败兜底：H5 下载
        var ok = downloadFallback(currentSrc);
        done(ok, ok ? '已开始下载照片' : '保存失败，请长按图片试试');
      });
    } else {
      var ok2 = downloadFallback(currentSrc);
      done(ok2, ok2 ? '已开始下载照片' : '保存失败，请长按图片试试');
    }
  }

  /* ---------- 捕获阶段拦截：家人消息 + 回忆墙 ---------- */
  function findPhoto(target) {
    if (!target || !target.closest) return null;
    // 家人消息图片（带 data-zoom 或 fam-photo 类）
    var z = target.closest('[data-zoom], img.fam-photo');
    if (z && z.tagName === 'IMG') return z;
    // 回忆墙图片网格里的图片
    var w = target.closest('#wall-photo-grid img');
    if (w) return w;
    return null;
  }

  document.addEventListener('click', function (e) {
    var img = findPhoto(e.target);
    if (!img) return;
    // 只拦截可见区域内的图片，避免误伤
    var src = imgSource(img);
    if (!(isDataUrl(src) || isHttpUrl(src))) return; // 交给原逻辑
    e.preventDefault();
    e.stopImmediatePropagation();
    var cap = img.getAttribute('alt') || img.parentElement && (img.parentElement.textContent || '').trim().slice(0, 24) || '';
    openViewer(src, cap);
  }, true); // capture

  // 返回键关闭查看器（原生 onBackPressed 会调 __nswBack；这里也监听）
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var layer = document.getElementById(LAYER_ID);
      if (layer && layer.style.display !== 'none') closeViewer();
    }
  });

  global.__nswPhotoClose = closeViewer;

  global.PhotoViewer68 = {
    open: openViewer,
    close: closeViewer,
    save: saveCurrent,
    isNative: isNative
  };
})(window);
