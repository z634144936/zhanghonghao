/* ============================================================
   暖孙娃 v91 · 聊天问答「画面级核验真实照片」引擎
   ------------------------------------------------------------
   v90 真机实测暴露的根本问题：
   只按「标题与查询词的相关性」过滤，挡不住搜索引擎本身混入的错图：
   - 问「血压高咋个办」→ 配出「鱼跃血压计 阿里巴巴电商广告图」；
   - 问「燃气灶安全」→ 配出「摄图网正版图片 水印素材图」；
   - 问「端午吃啥子」→ 配出「包粽子活动合影 / AI创作图」。
   标题词对得上 ≠ 画面内容对得上，纯文本规则永远补不完黑名单词。
   v91 根治：原生双源搜图 + 标题粗筛后，把候选照片 URL 直接交给云端
   多模态模型「看画面」逐张核验（CloudNSW.verifyPhotos），只放行
   「画面主体实物与回答核心完全一致 + 真实生活实拍 + 无广告/水印/AI/
   截图/合影」的照片；核验失败或一张都不通过，就完全不配图。
   同时保留 v90 的 MutationObserver + mountSlots 时序修复。
   ============================================================ */
(function (global) {
  'use strict';

  var RE_SUGGEST = /【配图(?:建议|关键词)[:：]([^】]+)】/g;
  var PHOTO_DIR = 'assets/real-photos/';

  /* 分类仅用于判断「是否值得配图」及精确兜底，绝不抢先显示错图 */
  var LIB = {
    cooking:      { name: '家常炒菜',   query: '番茄炒蛋 家常菜 成品', exact: ['番茄炒蛋', '西红柿炒蛋', '回锅肉', '宫保鸡丁', '鱼香肉丝'], words: ['番茄炒蛋', '西红柿炒蛋', '炒菜', '做菜', '菜谱', '鸡蛋', '炒', '煎', '回锅肉', '红烧', '锅', '厨房', '下饭', '做法', '烹饪', '调料', '葱花', '鱼香', '宫保'] },
    soup:         { name: '汤羹粥品',   query: '番茄蛋汤 家常汤 煲汤', exact: ['番茄蛋汤', '蛋花汤', '排骨汤', '银耳汤', '八宝粥', '小米粥'], words: ['汤', '粥', '煲', '羹', '蛋花', '排骨', '银耳', '八宝粥', '小米粥'] },
    health_bp:    { name: '血压用药',   query: '电子血压计 测量血压', exact: ['血压计', '电子血压计', '测血压'], words: ['血压', '高压', '低压', '降压', '药', '吃药', '血压计', '测量', '心率', '头晕'] },
    health_cold:  { name: '感冒姜汤',   query: '生姜红糖水 姜汤', exact: ['姜汤', '生姜红糖水', '红糖水'], words: ['感冒', '发烧', '咳嗽', '姜汤', '生姜', '红糖', '喉咙', '流鼻涕', '发汗'] },
    health_food:  { name: '清淡饮食',   query: '清淡饮食 健康饭菜 杂粮', exact: ['清淡饮食', '杂粮饭', '粗粮'], words: ['清淡', '饮食', '少盐', '少油', '健康', '蔬菜', '杂粮', '粗粮', '营养', '消化'] },
    health_walk:  { name: '散步锻炼',   query: '老年人 公园 散步 锻炼', exact: ['公园散步', '老年人散步', '打太极'], words: ['散步', '锻炼', '运动', '太极', '走路', '公园', '健身', '活动', '晒太阳'] },
    weather_sunny:{ name: '晴天阳光',   query: '晴天 蓝天 阳光 风景', exact: ['晴天', '蓝天阳光'], words: ['晴天', '太阳', '阳光', '蓝天', '气温', '热', '出门', '天气好'] },
    weather_rain: { name: '雨天降温',   query: '下雨 雨伞 街道', exact: ['雨伞', '下雨天'], words: ['下雨', '雨天', '雨伞', '带伞', '降温', '寒潮', '冷', '打雷', '预报'] },
    festival_dragon:{ name: '端午',     query: '端午节 粽子 实拍 照片', exact: ['粽子', '包粽子', '艾草'], words: ['端午', '粽子', '艾草', '龙舟', '雄黄', '菖蒲', '五月初五'] },
    festival_spring:{ name: '春节',     query: '春节 年夜饭 红灯笼', exact: ['年夜饭', '红灯笼', '春联', '饺子'], words: ['春节', '过年', '年夜饭', '红包', '灯笼', '春联', '饺子', '团圆饭', '正月'] },
    festival_midautumn:{ name: '中秋',  query: '中秋节 月饼 赏月', exact: ['月饼', '赏月'], words: ['中秋', '月饼', '赏月', '月亮', '八月十五', '桂花'] },
    safety_scam:  { name: '防诈骗',     query: '民警 反诈骗宣传 现场 照片', exact: ['反诈骗宣传', '防诈骗'], words: ['诈骗', '防骗', '反诈', '骗子', '中奖', '转账', '验证码', '冒充', '保健品', '电话'] },
    safety_home:  { name: '居家安全',   query: '居家安全 厨房 燃气灶', exact: ['燃气灶', '煤气灶'], words: ['燃气', '煤气', '厨房', '用火', '防火', '插座', '滑倒', '安全', '热水器', '开关'] },
    plant:        { name: '花草园艺',   query: '阳台 盆栽 花草 养护', exact: ['盆栽', '阳台花草', '养花'], words: ['花', '草', '盆栽', '种花', '种菜', '浇水', '植物', '叶子', '盆景', '养花', '发芽'] },
    animal:       { name: '猫狗宠物',   query: '小猫 小狗 宠物 可爱', exact: ['小猫', '小狗', '宠物'], words: ['猫', '狗', '宠物', '小狗', '小猫', '养狗', '养猫', '喂食'] },
    family:       { name: '家人团圆',   query: '一家人 团圆 合影 温馨', exact: ['全家福', '团圆饭'], words: ['家人', '儿女', '孙子', '孙女', '团圆', '合影', '全家', '团聚', '想念'] },
    general:      { name: '知识讲解',   query: '图书馆 书架 读书 实拍', exact: ['图书馆', '书架'], words: ['为什么', '啥子意思', '知识', '科普', '历史', '读书', '书', '百科', '常识', '原理'] }
  };

  /* 营销号 / 标题党 / 八卦 / 抽象鸡汤：一律不得配进长辈聊天 */
  var BAD_TITLE = [
    '海报', '卡通', '动漫', '漫画', '插画', '手绘', '表情包', '设计', '模板', '素材', '封面', '壁纸', '图集', '视频', '直播', '广告', '微商', 'ai生成', 'psd', 'png素材',
    '医生发现', '研究发现', '医生研究', '用不了多久', '建议中老年人', '建议老年人', '多吃', '少吃', '谨记', '千万', '不看后悔', '转给', '赶紧看', '涨知识',
    '美篇', '分享图片', '今日份感动', '今日份', '婆婆', '儿媳', '老公', '老婆', '媳妇', '离婚', '退婚', '守寡', '搭伴', '偏心', '扬言', '喜出望外', '八卦', '明星', '网红',
    ' dollar', '优惠券', '包邮', '价格', '多少钱', '促销', '特价', '招聘',
    '百度知道', '什么值得买', '旗舰店', '天猫', '京东', '淘宝', '说明书', '测评', '好不好', '怎么调', '怎么设置',
    '集体照', '活动合影', '包装盒', '药盒',
    /* v91：实测真机错配来源（电商商品图 / 版权水印素材 / AI创作图 / 企业宣传） */
    '阿里巴巴', '1688', '摄图网', '设图网', '昵图网', '昵享网', '千图', '千库', '包图网', '视觉中国',
    'ai创作', 'ai智能', 'ai生成', 'ai绘画', '正版图片', '水印', '摄影图库', '设计图库',
    '高清图片下载', '图片下载', 'jpg下载', '摄影jpg', '图库', '有限公司', '实业', '电商', '商品宣传', '厂家直销',
    '全家福', '活动】'
  ];
  /* 非菜谱类问答：教程/测评/对比/服务宣传/商品页一律不算实拍照片 */
  var SOFT_BAD = ['教程', '怎么', '步骤', '设置', '功能详解', '图解', '详情页', '包装', '推荐', '手机截图', '截屏',
    '测评', '评测', '优缺点', '对比', '哪种', '更准确', '热门', '排行', '几款', '四种', '三款', '服务', '标记', '守护'];
  var FOOD_HINT = /(菜|汤|粥|饭|炒|炖|蒸|煮|面|饼|肉|蛋|鱼|豆腐|粽|饺|糕|早餐|晚餐|午餐|做法|烹饪|食材)/;
  var STOP = ['的', '了', '和', '与', '及', '一张', '一个', '适合', '展示', '讲解', '真实', '照片', '图片', '实拍', '画面', '示意', '特写', '高清', '素材', '药品', '东西'];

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
      .replace(/(一张|一张图|适合|展示|讲解|真实|照片|图片|插画|示意图|高清|特写|的)/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 28);
  }
  function buildQuery(photoQuery, caption, question, key) {
    var pq = cleanQuery(photoQuery);
    if (pq.length >= 2) return pq;
    var cq = cleanQuery(caption);
    if (cq.length >= 2) return cq.slice(0, 24);
    return LIB[key] ? LIB[key].query : '';
  }
  function termsOf(query) {
    var raw = String(query || '').split(/[\s,，、/]+/);
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var t = raw[i].trim();
      if (t.length < 2) continue;
      var skip = false;
      for (var j = 0; j < STOP.length; j++) { if (t === STOP[j]) { skip = true; break; } }
      if (!skip) out.push(t);
    }
    return out;
  }
  function cleanTitle(t) {
    return String(t || '').replace(/<[^>]+>/g, '').replace(/[【】\[\]"'']/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isBad(title, query) {
    var low = title.toLowerCase();
    for (var i = 0; i < BAD_TITLE.length; i++) { if (low.indexOf(BAD_TITLE[i]) >= 0) return true; }
    // 非菜谱类问答里的教程/商品页，不是实拍照片
    if (!FOOD_HINT.test(String(query || ''))) {
      for (var j = 0; j < SOFT_BAD.length; j++) { if (low.indexOf(SOFT_BAD[j]) >= 0) return true; }
    }
    return false;
  }
  function bigrams(s) {
    var t = String(s || '').replace(/\s+/g, ''), out = [];
    for (var i = 0; i + 1 < t.length; i++) out.push(t.slice(i, i + 2));
    return out;
  }
  function biRatio(term, title) {
    if (title.indexOf(term) >= 0) return 1;
    var bg = bigrams(term);
    if (!bg.length) return 0;
    var hit = 0;
    for (var i = 0; i < bg.length; i++) { if (title.indexOf(bg[i]) >= 0) hit++; }
    return hit / bg.length;
  }
  /* 严格相关性：核心实物词大字组必须高度命中，教程/商品/标题党一律淘汰 */
  function relevance(item, query) {
    var title = cleanTitle(item && item.title);
    if (!title || isBad(title, query)) return -999;
    var terms = termsOf(query);
    if (!terms.length) return -999;
    var hit = 0, hitChars = 0, hitRatio = 0, detail = [];
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i], r = biRatio(t, title);
      if (r >= 0.5) {
        hit++;
        hitChars += t.length;
        hitRatio += r;
        detail.push(t);
      }
    }
    // 硬门槛：至少一个 3 字以上具体词几乎完整命中(r>=0.8)，或两个词命中且总字数>=4
    var strong = false;
    for (var k = 0; k < terms.length; k++) {
      if (terms[k].length >= 3 && biRatio(terms[k], title) >= 0.8) { strong = true; break; }
    }
    // 视觉核验兜底后，标题门槛只需保证「候选确实是相关实物」，不再因短语细微差异全灭
    if (!strong && !(hit >= 2 && hitChars >= 4) && !(hit >= 1 && (hitChars >= 3 || terms.length <= 2))) return -999;
    var s = hit * 5 + hitChars + hitRatio * 10;
    if (item.source === 'bing') s += 3;
    if (title.length >= 6 && title.length <= 42) s += 2;
    return { score: s, title: title, hits: detail };
  }
  function rankItems(items, query) {
    var out = [], seen = {};
    var list = Array.isArray(items) ? items : [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !/^https?:\/\//i.test(String(it.url || ''))) continue;
      var low = String(it.url).toLowerCase();
      if (low.indexOf('.svg') >= 0 || low.indexOf('.gif') >= 0 || low.indexOf('f=gif') >= 0) continue;
      var rel = relevance(it, query);
      if (typeof rel !== 'object') continue;
      if (seen[it.url]) continue;
      seen[it.url] = 1;
      out.push({ score: rel.score - i * 0.2, url: it.url, alt: it.alt || '', title: rel.title, hits: rel.hits, source: it.source || '' });
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, 4);
  }
  function shortCap(query, title, subject) {
    var t = cleanTitle(subject || title);
    if (t.length >= 4 && t.length <= 32 && !isBad(t)) return t.slice(0, 32);
    return '真实照片 · ' + String(query || '').slice(0, 18);
  }

  /* 仅当查询词与本地照片的具体实物精确对应，才允许离线兜底 */
  function exactLocal(key, query) {
    if (!key || !LIB[key]) return '';
    var q = cleanQuery(query);
    var exact = LIB[key].exact || [];
    for (var i = 0; i < exact.length; i++) {
      if (q.indexOf(exact[i]) >= 0) return PHOTO_DIR + key + '-1.jpg';
    }
    return '';
  }

  /* ---------- 原生双源搜图（仅 APK 可用；失败就不配图，绝不硬塞错图） ---------- */
  var cache = {};
  function nativeSearch(query) {
    return new Promise(function (resolve) {
      var C = global.Capacitor;
      if (!C || typeof C.nativePromise !== 'function') { resolve(null); return; }
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, 14000);
      try {
        Promise.resolve(C.nativePromise('ImageSearch', 'search', { query: query, limit: 8 }))
          .then(function (r) {
            if (done) return;
            done = true; clearTimeout(timer);
            resolve(r && r.ok && Array.isArray(r.items) ? r.items : null);
          })
          .catch(function () {
            if (done) return;
            done = true; clearTimeout(timer);
            resolve(null);
          });
      } catch (e) {
        if (!done) { done = true; clearTimeout(timer); resolve(null); }
      }
    });
  }
  function buildCardHTML(list, query, localFallback) {
    var urls = list.map(function (x) { return x.url; });
    var subjects = list.map(function (x) { return shortCap(query, x.title, x.subject); });
    var cap = subjects[0];
    var id = 'nsrp' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    var html = '<div class="ns-real-photo-card" id="' + id + '" data-photo-key="' + esc(query) + '" ' +
      'data-photo-query="' + esc(query) + '" data-photo-list="' + esc(JSON.stringify(urls)) + '" ' +
      'data-photo-subjects="' + esc(JSON.stringify(subjects)) + '" ' +
      'data-photo-cap="' + esc(cap) + '" data-photo-idx="0" style="margin-top:12px;padding-top:11px;border-top:1px dashed rgba(168,113,75,.35)">' +
      '<img class="ns-real-photo-img" data-zoom="1" src="' + esc(urls[0]) + '" ' +
        (localFallback ? 'data-fallback="' + esc(localFallback) + '" ' : '') +
        'alt="' + esc(cap) + '" data-cap="' + esc(cap) + '" ' +
        'style="display:block;width:100%;max-width:320px;height:auto;border-radius:14px;border:2px solid #FFF7EC;' +
        'box-shadow:0 4px 14px rgba(90,60,30,.16);cursor:pointer;-webkit-tap-highlight-color:transparent;background:#F2E6D8">' +
      '<div class="ns-real-photo-foot" style="margin-top:8px;font-size:13px;line-height:1.5;color:#A9714B;font-weight:700;' +
        'display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span class="ns-real-photo-badge" style="display:inline-block;background:#FFF0D9;color:#B96A2E;border-radius:10px;' +
          'padding:2px 7px;font-size:12px;font-weight:800;flex-shrink:0">📷 真实照片</span>' +
        '<span class="ns-real-photo-cap-text">' + esc(cap) + '</span>' +
        (urls.length > 1 ? '<button type="button" class="ns-real-photo-next" style="display:inline-block;border:0;background:#F6E6D2;color:#9A5B2E;' +
          'border-radius:12px;padding:2px 9px;font-size:12px;font-weight:700;cursor:pointer">换一张</button>' : '') +
      '</div></div>';
    return html;
  }
  /* v91：视觉核验是唯一放行关口。
     不再用本地粗分类照片兜底（那正是 v87 错配的根源），也不再「只看标题就出图」；
     核验返回空 / 超时 / 无 verifyPhotos 接口 → 一律无图，宁可无图不可错图。 */
  function mount(slot, query, key) {
    if (!slot || !query) return;
    var C = global.CloudNSW;
    if (!C || typeof C.verifyPhotos !== 'function') return;
    var run = function (items) {
      var list = rankItems(items, query).slice(0, 4);
      if (!list.length) return;
      var urls = list.map(function (x) { return x.url; });
      C.verifyPhotos(query, urls).then(function (verified) {
        if (!Array.isArray(verified) || !verified.length) return;
        var passed = [];
        for (var i = 0; i < verified.length; i++) {
          var v = verified[i], base = list[v.idx - 1];
          if (!base) continue;
          passed.push({ url: base.url, title: v.subject || base.title, subject: v.subject || '' });
        }
        if (!passed.length) return;
        slot.innerHTML = buildCardHTML(passed, query, '');
      }).catch(function () {});
    };
    if (cache[query] !== undefined) { if (cache[query]) run(cache[query]); return; }
    nativeSearch(query).then(function (items) {
      if (items) { cache[query] = items; run(items); }
    });
  }
  /* 沿用 v90 时序修复：app.js 是 450ms 后才把气泡插入 DOM，
     render 登记待挂载任务，由 MutationObserver + app.js 显式 mountSlots 双保险触发。 */
  var pending = {};
  function mountSlots(root) {
    var scope = root || document;
    if (!scope || !scope.querySelectorAll) return;
    var slots = scope.querySelectorAll('.ns-photo-slot');
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      if (slot.getAttribute('data-mounted') === '1') continue;
      var task = pending[slot.id] || null;
      var query = task ? task.query : slot.getAttribute('data-photo-query');
      var key = task ? task.key : slot.getAttribute('data-photo-key');
      if (!query) continue;
      slot.setAttribute('data-mounted', '1');
      mount(slot, query, key);
    }
  }
  function observeSlots() {
    if (document.body && typeof MutationObserver === 'function') {
      try {
        new MutationObserver(function () { mountSlots(document.body); })
          .observe(document.body, { childList: true, subtree: true });
      } catch (e) {}
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', observeSlots);
  } else observeSlots();

  function render(reply, hintKey, question, photoQuery) {
    var parsed = stripSuggestion(reply);
    var informative = isInformative(!!parsed.caption, !!photoQuery, question, parsed.text);
    var key = informative ? pick(hintKey, parsed.caption, question, parsed.text) : '';
    if (!informative || !key) return { text: parsed.text, html: '' };
    var query = buildQuery(photoQuery, parsed.caption, question, key);
    if (!query || query.length < 2) return { text: parsed.text, html: '' };
    var slotId = 'nsps' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    pending[slotId] = { query: query, key: key };
    var html = '<div class="ns-photo-slot" id="' + slotId + '" data-photo-query="' + esc(query) +
      '" data-photo-key="' + esc(key) + '"></div>';
    // 兼容同步插入 DOM 的调用方；真实 app.js 延迟插入由 MutationObserver / mountSlots 接管
    setTimeout(function () { mountSlots(document); }, 30);
    return { text: parsed.text, html: html, key: key, query: query };
  }

  /* 图片加载失败：换下一张已通过相关性校验的候选，全失败才回退精确本地图 */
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

  /* 「换一张」：轮换已通过相关性校验的候选 */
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
    var subs = [];
    try { subs = JSON.parse(card.getAttribute('data-photo-subjects') || '[]'); } catch (err) {}
    var cap = subs[idx] || shortCap(card.getAttribute('data-photo-query'), '');
    var capEl = card.querySelector('.ns-real-photo-cap-text');
    if (capEl) capEl.textContent = cap + ' (' + (idx + 1) + '/' + list.length + ')';
    if (img) img.setAttribute('data-cap', cap);
  }, true);

  global.ChatPhoto91 = {
    LIB: LIB,
    keys: Object.keys(LIB),
    stripSuggestion: stripSuggestion,
    pick: pick,
    isInformative: isInformative,
    buildQuery: buildQuery,
    termsOf: termsOf,
    relevance: relevance,
    rankItems: rankItems,
    exactLocal: exactLocal,
    mount: mount,
    mountSlots: mountSlots,
    render: render
  };
})(window);
