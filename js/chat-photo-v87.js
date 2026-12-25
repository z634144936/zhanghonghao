/* ============================================================
   暖孙娃 v87 · 聊天问答「真实照片」引擎（替代 v86 手绘插画）
   ------------------------------------------------------------
   实测证据：
   1) 云端 16 个模型全是文本/识图模型，/.cloud/images/generations 返回 404，
      没有文生图能力；
   2) 百度图片搜索 image.baidu.com/search/acjson 可返回真实照片直链，
      但 CORS 只允许 baidu 域，WebView 内 fetch 被拦 → 新增原生 ImageSearch 插件代取；
   3) 百度图片 CDN(img*.baidu.com) 实测无防盗链，任意 Referer 均 200 image/jpeg。
   方案：先显示本地内置真实照片（assets/real-photos，离线秒出），
         再异步用原生 ImageSearch 按模型给的 photo_query 搜更贴题的真实照片自动升级；
         点图可全屏放大/保存到手机，点「换一张」可切换候选。闲聊不硬塞图。
   ============================================================ */
(function (global) {
  'use strict';

  var RE_SUGGEST = /【配图(?:建议|关键词)[:：]([^】]+)】/g;
  var PHOTO_DIR = 'assets/real-photos/';

  /* 17 类高频问答：分类名与 cloud.js ILLUSTRATION_KEYS 一一对应 */
  var LIB = {
    cooking:      { name: '家常炒菜',   query: '番茄炒蛋 家常菜 成品', words: ['番茄炒蛋', '西红柿炒蛋', '炒菜', '做菜', '菜谱', '鸡蛋', '炒', '煎', '回锅肉', '红烧', '锅', '厨房', '下饭', '做法', '烹饪', '调料', '葱花', '鱼香', '宫保'] },
    soup:         { name: '汤羹粥品',   query: '番茄蛋汤 家常汤 煲汤', words: ['汤', '粥', '煲', '羹', '蛋花', '排骨', '银耳', '八宝粥', '小米粥'] },
    health_bp:    { name: '血压用药',   query: '电子血压计 测量血压', words: ['血压', '高压', '低压', '降压', '药', '吃药', '血压计', '测量', '心率', '头晕'] },
    health_cold:  { name: '感冒姜汤',   query: '生姜红糖水 姜汤', words: ['感冒', '发烧', '咳嗽', '姜汤', '生姜', '红糖', '喉咙', '流鼻涕', '发汗'] },
    health_food:  { name: '清淡饮食',   query: '清淡饮食 健康饭菜 杂粮', words: ['清淡', '饮食', '少盐', '少油', '健康', '蔬菜', '杂粮', '粗粮', '营养', '消化'] },
    health_walk:  { name: '散步锻炼',   query: '老年人 公园 散步 锻炼', words: ['散步', '锻炼', '运动', '太极', '走路', '公园', '健身', '活动', '晒太阳'] },
    weather_sunny:{ name: '晴天阳光',   query: '晴天 蓝天 阳光 风景', words: ['晴天', '太阳', '阳光', '蓝天', '气温', '热', '出门', '天气好'] },
    weather_rain: { name: '雨天降温',   query: '下雨 雨伞 街道', words: ['下雨', '雨天', '雨伞', '带伞', '降温', '寒潮', '冷', '打雷', '预报'] },
    festival_dragon:{ name: '端午',     query: '端午节 粽子 实拍 照片', words: ['端午', '粽子', '艾草', '龙舟', '雄黄', '菖蒲', '五月初五'] },
    festival_spring:{ name: '春节',     query: '春节 年夜饭 红灯笼', words: ['春节', '过年', '年夜饭', '红包', '灯笼', '春联', '饺子', '团圆饭', '正月'] },
    festival_midautumn:{ name: '中秋',  query: '中秋节 月饼 赏月', words: ['中秋', '月饼', '赏月', '月亮', '八月十五', '桂花'] },
    safety_scam:  { name: '防诈骗',     query: '民警 反诈骗 宣传 现场 照片', words: ['诈骗', '防骗', '反诈', '骗子', '中奖', '转账', '验证码', '冒充', '保健品', '电话'] },
    safety_home:  { name: '居家安全',   query: '居家安全 厨房 燃气灶', words: ['燃气', '煤气', '厨房', '用火', '防火', '插座', '滑倒', '安全', '热水器', '开关'] },
    plant:        { name: '花草园艺',   query: '阳台 盆栽 花草 养护', words: ['花', '草', '盆栽', '种花', '种菜', '浇水', '植物', '叶子', '盆景', '养花', '发芽'] },
    animal:       { name: '猫狗宠物',   query: '小猫 小狗 宠物 可爱', words: ['猫', '狗', '宠物', '小狗', '小猫', '养狗', '养猫', '喂食'] },
    family:       { name: '家人团圆',   query: '一家人 团圆 合影 温馨', words: ['家人', '儿女', '孙子', '孙女', '团圆', '合影', '全家', '团聚', '想念'] },
    general:      { name: '知识讲解',   query: '图书馆 书架 读书 实拍', words: ['为什么', '啥子意思', '知识', '科普', '历史', '读书', '书', '百科', '常识', '原理'] }
  };

  var BAD_TITLE = ['海报', '卡通', '动漫', '漫画', '插画', '手绘', '表情包', '设计', '模板', '素材', '封面', '壁纸', '图集', '视频', '直播', '新闻', '价格', '多少钱', '刺客', '广告', '微商', 'ai生成', 'psd', 'png素材'];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function stripSuggestion(text) {
    var s = String(text || ''), cap = '', m;
    RE_SUGGEST.lastIndex = 0;
    while ((m = RE_SUGGEST.exec(s)) !== null) { if (!cap) cap = m[1].trim(); }
    return { text: s.replace(RE_SUGGEST, '').replace(/\n{3,}/g, '\n\n').trim(), caption: cap };
  }
  function score(key, text) {
    var s = String(text || ''), n = 0;
    var words = LIB[key].words.slice().sort(function (a, b) { return b.length - a.length; });
    var used = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w || s.indexOf(w) < 0) continue;
      var covered = false;
      for (var j = 0; j < used.length; j++) { if (used[j].indexOf(w) >= 0) { covered = true; break; } }
      if (covered) continue;
      used.push(w);
      n += (w.length >= 3 ? 3 : 2);
    }
    return n;
  }
  function pick(hintKey, caption, question, reply) {
    hintKey = String(hintKey || '').trim();
    if (LIB[hintKey]) return hintKey;
    var cap = String(caption || ''), q = String(question || ''), r = String(reply || '');
    var best = '', bestScore = 0;
    for (var k in LIB) {
      if (!Object.prototype.hasOwnProperty.call(LIB, k)) continue;
      var v = score(k, cap) * 4 + score(k, q) * 3 + score(k, r) * 1.5;
      if (v > bestScore) { bestScore = v; best = k; }
    }
    return best;
  }
  function isInformative(hasCaption, hasQuery, question, reply) {
    if (hasCaption || hasQuery) return true;
    var r = String(reply || ''), q = String(question || '');
    if (r.length < 120 && /(查不到|没查到|查不得|不晓得|不知道|不清楚|看窗外|看哈窗外)/.test(r)) return false;
    if (r.length >= 110 && /(：|:|\n\s*\d+[.、]|第一|首先|其次|注意|建议|可以|要|莫|不要)/.test(r)) return true;
    if (/(咋个做|怎么做|怎么办|咋个办|是什么|啥子意思|为什么|为啥|注意|讲究|多少|能不能|可不可以|能不能吃|血压|感冒|天气|端午|春节|中秋|诈骗|中奖)/.test(q)) return true;
    return false;
  }
  function cleanQuery(s) {
    return String(s || '').replace(/[【】\[\]"',，。！？!?.：:；;]/g, ' ')
      .replace(/(一张|一张图|适合|展示|讲解|真实|照片|图片|插画|示意图|的)/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 28);
  }
  function buildQuery(photoQuery, caption, question, key) {
    var pq = cleanQuery(photoQuery);
    if (pq.length >= 2) return pq;
    var cq = cleanQuery(caption);
    if (cq.length >= 2) return cq.slice(0, 24);
    return LIB[key] ? LIB[key].query : '生活常识 实拍';
  }
  function shortCap(query, title) {
    var t = String(title || '').replace(/<[^>]+>/g, '').replace(/[【】\[\]"']/g, '').trim();
    if (t.length > 26 || BAD_TITLE.some(function (b) { return t.indexOf(b) >= 0; })) t = '';
    return t ? t.slice(0, 26) : ('真实配图 · ' + String(query || '').slice(0, 18));
  }

  /* ---------- 原生实时搜图（仅 APK 可用；H5/旧包自动降级本地照片） ---------- */
  var cache = {};
  function nativeSearch(query) {
    return new Promise(function (resolve) {
      var C = global.Capacitor;
      if (!C || typeof C.nativePromise !== 'function') { resolve(null); return; }
      try {
        Promise.resolve(C.nativePromise('ImageSearch', 'search', { query: query, limit: 8 }))
          .then(function (r) { resolve(r && r.ok && Array.isArray(r.items) ? r.items : null); })
          .catch(function () { resolve(null); });
      } catch (e) { resolve(null); }
    });
  }
  function rankItems(items, query) {
    var terms = String(query || '').split(/\s+/).filter(function (t) { return t.length >= 2; });
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !/^https?:\/\//i.test(String(it.url || ''))) continue;
      var low = String(it.url).toLowerCase(), title = String(it.title || '');
      if (low.indexOf('.svg') >= 0 || low.indexOf('.gif') >= 0 || low.indexOf('f=gif') >= 0) continue;
      if (BAD_TITLE.some(function (b) { return title.toLowerCase().indexOf(b) >= 0; })) continue;
      var s = 10 - i;
      for (var j = 0; j < terms.length; j++) { if (title.indexOf(terms[j]) >= 0) s += 5; }
      if (low.indexOf('f=jpeg') >= 0) s += 2;
      out.push({ s: s, url: it.url, title: title });
    }
    out.sort(function (a, b) { return b.s - a.s; });
    var seen = {}, uniq = [];
    for (var k = 0; k < out.length && uniq.length < 4; k++) {
      if (seen[out[k].url]) continue;
      seen[out[k].url] = 1;
      uniq.push(out[k]);
    }
    return uniq;
  }
  function upgrade(card, query, key) {
    if (!card || !query) return;
    var run = function (items) {
      var list = rankItems(items || [], query);
      if (!list.length) return;
      var imgs = card.querySelectorAll('img.ns-real-photo-img');
      var img = imgs && imgs[0];
      if (!img) return;
      var urls = list.map(function (x) { return x.url; });
      var cap = shortCap(query, list[0].title);
      card.setAttribute('data-photo-list', JSON.stringify(urls));
      card.setAttribute('data-photo-cap', cap);
      card.setAttribute('data-photo-idx', '0');
      img.setAttribute('data-fallback', img.getAttribute('src'));
      img.src = urls[0];
      img.setAttribute('data-cap', cap);
      img.setAttribute('alt', cap);
      var capEl = card.querySelector('.ns-real-photo-cap-text');
      if (capEl) capEl.textContent = cap;
      var next = card.querySelector('.ns-real-photo-next');
      if (next && urls.length > 1) next.style.display = 'inline-block';
      if (typeof global.__NSW_LAST_PHOTO_QUERY__ === 'undefined') global.__NSW_LAST_PHOTO_QUERY__ = [];
      global.__NSW_LAST_PHOTO_QUERY__.push({ query: query, key: key, count: urls.length, first: urls[0] });
    };
    if (cache[query] !== undefined) {
      if (cache[query]) run(cache[query]);
      return;
    }
    nativeSearch(query).then(function (items) {
      // 只在成功时缓存：偶发网络失败不写死缓存，下次问同类问题还能重试
      if (items) { cache[query] = items; run(items); }
    });
  }

  /* ---------- 渲染气泡图文卡：先本地真实照片，再异步升级实时照片 ---------- */
  function render(reply, hintKey, question, photoQuery) {
    var parsed = stripSuggestion(reply);
    var informative = isInformative(!!parsed.caption, !!photoQuery, question, parsed.text);
    var key = informative ? pick(hintKey, parsed.caption, question, parsed.text) : '';
    if (!key || !LIB[key]) return { text: parsed.text, html: '' };
    var query = buildQuery(photoQuery, parsed.caption, question, key);
    var cap = '真实配图 · ' + query.slice(0, 18);
    var local = PHOTO_DIR + key + '-1.jpg';
    var local2 = PHOTO_DIR + key + '-2.jpg';
    var cardId = 'nsrp' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    var html = '<div class="ns-real-photo-card" id="' + cardId + '" data-photo-key="' + key + '" ' +
      'data-photo-query="' + esc(query) + '" style="margin-top:12px;padding-top:11px;border-top:1px dashed rgba(168,113,75,.35)">' +
      '<img class="ns-real-photo-img" data-zoom="1" src="' + local + '" data-fallback="' + local2 + '" ' +
        'alt="' + esc(cap) + '" data-cap="' + esc(cap) + '" ' +
        'style="display:block;width:100%;max-width:320px;height:auto;border-radius:14px;border:2px solid #FFF7EC;' +
        'box-shadow:0 4px 14px rgba(90,60,30,.16);cursor:pointer;-webkit-tap-highlight-color:transparent;background:#F2E6D8">' +
      '<div class="ns-real-photo-foot" style="margin-top:8px;font-size:13px;line-height:1.5;color:#A9714B;font-weight:700;' +
        'display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span class="ns-real-photo-badge" style="display:inline-block;background:#FFF0D9;color:#B96A2E;border-radius:10px;' +
          'padding:2px 7px;font-size:12px;font-weight:800;flex-shrink:0">📷 真实照片</span>' +
        '<span class="ns-real-photo-cap-text">' + esc(cap) + '</span>' +
        '<button type="button" class="ns-real-photo-next" style="display:none;border:0;background:#F6E6D2;color:#9A5B2E;' +
          'border-radius:12px;padding:2px 9px;font-size:12px;font-weight:700;cursor:pointer">换一张</button>' +
      '</div></div>';
    setTimeout(function () {
      var card = document.getElementById(cardId);
      upgrade(card, query, key);
    }, 60);
    return { text: parsed.text, html: html, key: key, caption: cap, query: query };
  }

  /* 图片加载失败：自动换下一张候选，全失败回退本地真实照片 */
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || !img.classList || !img.classList.contains('ns-real-photo-img')) return;
    var card = img.closest ? img.closest('.ns-real-photo-card') : null;
    var list = [];
    try { list = JSON.parse(card && card.getAttribute('data-photo-list') || '[]'); } catch (err) {}
    var idx = parseInt(card && card.getAttribute('data-photo-idx') || '0', 10);
    if (idx + 1 < list.length) {
      idx += 1;
      card.setAttribute('data-photo-idx', String(idx));
      img.src = list[idx];
      return;
    }
    var fb = img.getAttribute('data-fallback');
    if (fb && img.src !== fb) img.src = fb;
  }, true);

  /* 「换一张」：轮换真实照片候选 */
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('.ns-real-photo-next') : null;
    if (!btn) return;
    var card = btn.closest('.ns-real-photo-card');
    if (!card) return;
    var list = [];
    try { list = JSON.parse(card.getAttribute('data-photo-list') || '[]'); } catch (err) {}
    if (list.length < 2) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var idx = (parseInt(card.getAttribute('data-photo-idx') || '0', 10) + 1) % list.length;
    card.setAttribute('data-photo-idx', String(idx));
    var img = card.querySelector('img.ns-real-photo-img');
    if (img) img.src = list[idx];
    var cap = shortCap(card.getAttribute('data-photo-query'), '');
    var capEl = card.querySelector('.ns-real-photo-cap-text');
    if (capEl) capEl.textContent = cap + ' (' + (idx + 1) + '/' + list.length + ')';
    if (img) img.setAttribute('data-cap', cap);
  }, true);

  global.ChatPhoto87 = {
    LIB: LIB,
    keys: Object.keys(LIB),
    stripSuggestion: stripSuggestion,
    pick: pick,
    isInformative: isInformative,
    buildQuery: buildQuery,
    rankItems: rankItems,
    render: render,
    upgrade: upgrade
  };
})(window);
