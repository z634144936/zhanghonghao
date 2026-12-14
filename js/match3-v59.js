/* 暖孙娃 · 开心消消乐风格三消闯关引擎（独立模块 window.M3） */
(function () {
  'use strict';

  var ROWS = 8, COLS = 8;
  var ANIMALS = ['🐻', '🦊', '🐼', '🐸', '🐷', '🐰'];
  var FX_ICON = { h: '↔', v: '↕', bomb: '💥', bird: '🌈' };
  var SAVE_KEY = 'nuanSunWa.m3';
  var MAX_LEVEL = 500;
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ---------- 音效（GameAudio 缺失时静默降级，不影响游戏） ---------- */
  function sfx(name, arg) {
    try { if (window.GameAudio) window.GameAudio.play(name, arg); } catch (e) {}
  }
  function showCombo(n) {
    var board = document.getElementById('m3-board');
    if (!board || n < 2) return;
    var old = board.querySelector('.m3-combo'); if (old) old.parentNode.removeChild(old);
    var el = document.createElement('div');
    el.className = 'm3-combo';
    el.textContent = '连消 ×' + n + '！';
    board.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 950);
  }

  /* ---------- 存档 ---------- */
  function loadSave() {
    try {
      var s = JSON.parse(localStorage.getItem(SAVE_KEY) || '{}');
      return { unlocked: s.unlocked || 1, stars: s.stars || {} };
    } catch (e) { return { unlocked: 1, stars: {} }; }
  }
  var save = loadSave();
  function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {} }

  /* ---------- 500 关程序化生成（难度随关卡持续递增） ---------- */
  /* 难度分六段递进，越往后：颜色越多、步数越少、目标越大、障碍越多越硬 */
  var TIER_ENDS = [20, 60, 120, 200, 320, 500];
  function stageOf(i) {
    if (i <= 20) return { name: '新手村', tier: 0 };
    if (i <= 60) return { name: '认识新朋友', tier: 1 };
    if (i <= 120) return { name: '冰雪森林', tier: 2 };
    if (i <= 200) return { name: '毒液沼泽', tier: 3 };
    if (i <= 320) return { name: '藤蔓迷城', tier: 4 };
    return { name: '巅峰挑战', tier: 5 };
  }
  function tierEnd(tier) { return TIER_ENDS[tier] || MAX_LEVEL; }
  function makeLevels() {
    var L = [];
    for (var i = 1; i <= MAX_LEVEL; i++) {
      var d = (i - 1) / (MAX_LEVEL - 1);          // 0 → 1 难度进度
      var st = stageOf(i);
      var lv = {
        id: i, colors: 4, moves: 24, goal: {},
        ice: 0, venom: 0, vine: 0, bean: 0,
        title: st.name, tier: st.tier, stageName: st.name, iceHard: false
      };

      /* 颜色：4 → 5 → 6 种（动物上限 6 种） */
      lv.colors = i < 8 ? 4 : (i < 45 ? 5 : 6);

      /* 步数：26 → 13，分阶段收紧；Boss 关（每 50 关）再少 2 步 */
      lv.moves = Math.max(13, Math.round(26 - 13 * d));
      if (i % 50 === 0) lv.moves = Math.max(11, lv.moves - 2);

      /* 目标强度：随进度放大 */
      var t = (i - 1) % 5;
      if (i <= 4) {
        lv.goal = { type: 'collect', color: (i - 1) % 4, count: 8 + i };
        lv.title = '新手教学';
      } else if (t === 0) {
        lv.goal = { type: 'collect', color: (i * 7 + 3) % lv.colors, count: Math.round(10 + 26 * d) };
        lv.title = '收集小动物';
      } else if (t === 1) {
        lv.goal = { type: 'score', count: Math.round(1500 + 8500 * d) };
        lv.title = '冲高分';
      } else if (t === 2) {
        lv.ice = Math.round(4 + 26 * d);
        lv.goal = { type: 'ice', count: Math.round(lv.ice * (1 + d * 0.6)) };
        lv.title = '敲碎冰块';
        lv.iceHard = i > 120;                     // 后期冰块双层
      } else if (t === 3) {
        lv.venom = Math.round(4 + 18 * d);
        lv.goal = { type: 'venom', count: lv.venom };
        lv.title = '清除毒液';
      } else {
        lv.bean = Math.round(1 + 5 * d);
        lv.goal = { type: 'bean', count: lv.bean };
        lv.title = '收集金豆荚';
      }

      /* 藤蔓：第 45 关后出现，数量随进度增加 */
      if (i >= 45) lv.vine = Math.min(8, Math.round((i - 44) / 60));

      /* 后期所有关卡额外铺少量冰块，增加清场难度 */
      if (i > 200 && t !== 2) lv.ice += Math.min(6, Math.round((i - 200) / 55));

      /* Boss 关（每 50 关）障碍加倍 */
      if (i % 50 === 0) {
        if (lv.goal.type === 'collect' || lv.goal.type === 'score') lv.ice += 6;
        else lv[lv.goal.type] = Math.round((lv[lv.goal.type] || 0) * 1.25);
        if (lv.goal.type === 'ice') lv.goal.count = Math.round(lv.ice * 1.6);
        lv.title = 'Boss 关 · ' + st.name;
      }

      /* 障碍总量保护：棋盘 64 格，最多占 30 格，留出消除空间 */
      var total = lv.ice + lv.venom + lv.vine + lv.bean;
      if (total > 30) {
        var over = total - 30;
        lv.venom = Math.max(0, lv.venom - Math.ceil(over / 2));
        lv.ice = Math.max(0, lv.ice - Math.floor(over / 2));
        total = lv.ice + lv.venom + lv.vine + lv.bean;
        if (total > 30) lv.vine = Math.max(0, lv.vine - (total - 30));
      }

      /* v51 死局修复：目标必须能在「步数」「场上资源」内达成。
         之前目标按难度系数放大，后期出现「要敲8块冰但只有7块」「要1万分但13步顶多几千」
         这类无论如何都过不了的关。这里按实际资源与步数封顶，保证每关可通关。 */
      if (lv.goal.type === 'ice') {
        lv.ice = Math.max(3, lv.ice);
        lv.goal.count = Math.max(1, Math.min(lv.goal.count, lv.ice));
      } else if (lv.goal.type === 'venom') {
        lv.venom = Math.max(3, lv.venom);
        lv.goal.count = Math.max(1, Math.min(lv.goal.count, lv.venom));
      } else if (lv.goal.type === 'bean') {
        lv.goal.count = Math.max(1, Math.min(lv.goal.count, lv.bean));
      } else if (lv.goal.type === 'collect') {
        lv.goal.count = Math.max(6, Math.min(lv.goal.count, lv.moves));
      } else if (lv.goal.type === 'score') {
        lv.goal.count = Math.min(lv.goal.count, Math.round(lv.moves * 260));
      }
      L.push(lv);
    }
    return L;
  }
  var LEVELS = makeLevels();

  /* ---------- 状态 ---------- */
  var state = {
    grid: [], sel: null, hintCells: [], level: null, moves: 0, score: 0,
    progress: 0, busy: false, over: false, combo: 0, stepNo: 0, fast: false
  };

  function mkCell(c) { return { c: c, sp: null, ice: 0, vine: false, venom: false, bean: false, clearing: false }; }
  function isAnimal(cell) { return !!cell && cell.c >= 0; }

  /* ---------- 匹配检测 ---------- */
  function findMatches(g) {
    g = g || state.grid;
    var groups = [];
    var r, c, len, k, cells;
    for (r = 0; r < ROWS; r++) {
      c = 0;
      while (c < COLS) {
        var h = g[r][c];
        if (!isAnimal(h)) { c++; continue; }
        len = 1;
        while (c + len < COLS && isAnimal(g[r][c + len]) && g[r][c + len].c === h.c) len++;
        if (len >= 3) {
          cells = [];
          for (k = 0; k < len; k++) cells.push({ r: r, c: c + k });
          groups.push({ cells: cells, dir: 'h', len: len, color: h.c });
        }
        c += len;
      }
    }
    for (c = 0; c < COLS; c++) {
      r = 0;
      while (r < ROWS) {
        var v = g[r][c];
        if (!isAnimal(v)) { r++; continue; }
        len = 1;
        while (r + len < ROWS && isAnimal(g[r + len][c]) && g[r + len][c].c === v.c) len++;
        if (len >= 3) {
          cells = [];
          for (k = 0; k < len; k++) cells.push({ r: r + k, c: c });
          groups.push({ cells: cells, dir: 'v', len: len, color: v.c });
        }
        r += len;
      }
    }
    return mergeGroups(groups);
  }

  function mergeGroups(groups) {
    var used = new Array(groups.length).fill(false);
    var out = [];
    for (var i = 0; i < groups.length; i++) {
      if (used[i]) continue;
      var merged = false;
      for (var j = i + 1; j < groups.length; j++) {
        if (used[j] || groups[i].dir === groups[j].dir || groups[i].color !== groups[j].color) continue;
        var shared = null;
        groups[i].cells.forEach(function (a) {
          groups[j].cells.forEach(function (b) { if (a.r === b.r && a.c === b.c) shared = a; });
        });
        if (shared) {
          used[i] = used[j] = true;
          var cells = groups[i].cells.concat(groups[j].cells.filter(function (x) {
            return !(x.r === shared.r && x.c === shared.c);
          }));
          out.push({
            cells: cells, dir: 'L', len: Math.max(groups[i].len, groups[j].len),
            isL: true, center: [shared.r, shared.c], color: groups[i].color
          });
          merged = true;
          break;
        }
      }
      if (!merged) out.push(groups[i]);
    }
    return out;
  }

  function addClear(r, c, q, toClear) {
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
    if (toClear.some(function (x) { return x.r === r && x.c === c; })) return;
    var p = { r: r, c: c };
    toClear.push(p);
    if (q) q.push(p);
  }

  function expandSpecial(p, type, q, toClear) {
    var r = p.r, c = p.c, x, y;
    if (type === 'h') { for (x = 0; x < COLS; x++) addClear(r, x, q, toClear); }
    else if (type === 'v') { for (y = 0; y < ROWS; y++) addClear(y, c, q, toClear); }
    else if (type === 'bomb') {
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) addClear(r + dy, c + dx, q, toClear);
    } else if (type === 'bird') {
      var col = state.grid[r][c].c;
      if (col < 0) col = Math.floor(Math.random() * state.level.colors);
      for (y = 0; y < ROWS; y++) for (x = 0; x < COLS; x++) {
        if (isAnimal(state.grid[y][x]) && state.grid[y][x].c === col) addClear(y, x, q, toClear);
      }
    }
  }

  /* ---------- 棋盘生成 ---------- */
  function wouldMatch(g, r, c, color) {
    if (c >= 2 && g[r][c - 1] && g[r][c - 1].c === color && g[r][c - 2] && g[r][c - 2].c === color) return true;
    if (r >= 2 && g[r - 1][c] && g[r - 1][c].c === color && g[r - 2][c] && g[r - 2][c].c === color) return true;
    return false;
  }

  function genGrid(lv) {
    var g = [], r, c, x;
    for (r = 0; r < ROWS; r++) {
      g[r] = [];
      for (c = 0; c < COLS; c++) {
        do { x = Math.floor(Math.random() * lv.colors); } while (wouldMatch(g, r, c, x));
        g[r][c] = mkCell(x);
      }
    }
    // 放置障碍
    var spots = [];
    for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) spots.push([r, c]);
    spots.sort(function () { return Math.random() - 0.5; });
    var idx = 0;
    for (var i = 0; i < lv.ice && idx < spots.length; i++, idx++) {
      var p = spots[idx]; g[p[0]][p[1]].ice = (lv.iceHard && i % 2 === 0) ? 2 : 1;
    }
    for (var j = 0; j < lv.venom && idx < spots.length; j++, idx++) {
      var q = spots[idx]; g[q[0]][q[1]].venom = true;
    }
    for (var k = 0; k < lv.vine && idx < spots.length; k++, idx++) {
      var s = spots[idx]; g[s[0]][s[1]].vine = true;
    }
    for (var b = 0; b < lv.bean && idx < spots.length; b++, idx++) {
      var t = spots[idx]; g[t[0]][t[1]] = mkCell(-2); g[t[0]][t[1]].bean = true;
    }
    // 确保有可行交换
    var guard = 0;
    while (!hasPossibleMove(g) && guard++ < 30) reshuffle(g, lv, true);
    return g;
  }

  function hasPossibleMove(g) {
    var r, c, d, found = false;
    var dirs = [[0, 1], [1, 0]];
    for (r = 0; r < ROWS && !found; r++) for (c = 0; c < COLS && !found; c++) {
      var cell = g[r][c];
      if (!isAnimal(cell) || cell.vine) continue;
      for (var i = 0; i < 2 && !found; i++) {
        d = dirs[i];
        var nr = r + d[0], nc = c + d[1];
        if (nr >= ROWS || nc >= COLS) continue;
        var other = g[nr][nc];
        if (!isAnimal(other) || other.vine) continue;
        g[r][c] = other; g[nr][nc] = cell;
        if (findMatches(g).length) found = true;
        g[r][c] = cell; g[nr][nc] = other;
      }
    }
    return found;
  }

  function reshuffle(g, lv, keepObstacles) {
    var cells = [], r, c;
    for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
      var cell = g[r][c];
      if (isAnimal(cell) && !cell.vine) cells.push(cell.c);
    }
    cells.sort(function () { return Math.random() - 0.5; });
    var i = 0;
    for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
      var cell2 = g[r][c];
      if (isAnimal(cell2) && !cell2.vine) cell2.c = cells[i++ % cells.length];
    }
    if (findMatches(g).length || !hasPossibleMove(g)) {
      for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
        if (isAnimal(g[r][c]) && !g[r][c].vine) g[r][c].c = Math.floor(Math.random() * lv.colors);
      }
    }
  }

  /* ---------- 重力与补充 ---------- */
  function gravity(lv) {
    var c, r, write;
    for (c = 0; c < COLS; c++) {
      write = ROWS - 1;
      for (r = ROWS - 1; r >= 0; r--) {
        var cell = state.grid[r][c];
        if (cell && (cell.c !== -1 || cell.bean)) {
          if (write !== r) { state.grid[write][c] = cell; state.grid[r][c] = mkCell(-1); }
          write--;
        }
      }
      for (r = write; r >= 0; r--) state.grid[r][c] = mkCell(Math.floor(Math.random() * lv.colors));
    }
  }

  function collectBeans() {
    var got = 0;
    for (var c = 0; c < COLS; c++) {
      var cell = state.grid[ROWS - 1][c];
      if (cell && cell.bean) {
        cell.c = -1; cell.bean = false; got++;
        if (state.level.goal.type === 'bean') state.progress++;
        state.score += 200;
      }
    }
    return got;
  }

  /* ---------- 消除执行 ---------- */
  function clearSet(toClear, comboNum, specials) {
    var lv = state.level;
    var hasIce = false, hasVenom = false;
    var iceLeft = [];   // v59：双层冰要留到同格第二次消除，不能一消就全没
    toClear.forEach(function (p) {
      var cell = state.grid[p.r][p.c];
      if (cell) {
        cell.clearing = true;
        if (cell.ice > 0) hasIce = true;
        if (cell.venom) hasVenom = true;
      }
    });
    sfx('match', comboNum);            // 消除音：连消越高音调越高
    if (hasIce) sfx('ice');            // 敲冰碎裂音
    if (hasVenom) sfx('venom');        // 毒液清除音（复用 nope 轻音）
    render();
    return sleep(state.fast ? 0 : 220).then(function () {
      toClear.forEach(function (p) {
        var cell = state.grid[p.r][p.c];
        if (!cell) return;
        if (cell.c >= 0) {
          if (lv.goal.type === 'collect' && cell.c === lv.goal.color) state.progress++;
          state.score += 10 * comboNum;
        }
        if (cell.ice > 0) {
          cell.ice--;
          // 只在冰层真正归零时记一次进度，双层冰需要敲两次才算一块
          if (cell.ice <= 0 && lv.goal.type === 'ice') state.progress++;
          if (cell.ice > 0) iceLeft.push({ r: p.r, c: p.c, n: cell.ice });
          state.score += 30;
        }
        if (cell.venom) {
          cell.venom = false;
          if (lv.goal.type === 'venom') state.progress++;
          state.score += 50;
        }
        if (cell.vine) cell.vine = false;
        state.grid[p.r][p.c] = mkCell(-1);
      });
      (specials || []).forEach(function (s) {
        var cell = state.grid[s.r][s.c];
        if (!cell) return;
        cell.c = s.color >= 0 ? s.color : Math.floor(Math.random() * lv.colors);
        cell.sp = s.type;
      });
      gravity(lv);
      // 冰属于"格子"，不属于某个动物；补齐后新落下来的动物仍在冰里
      iceLeft.forEach(function (x) {
        var nc = state.grid[x.r] && state.grid[x.r][x.c];
        if (nc) nc.ice = Math.max(nc.ice || 0, x.n);
      });
      var got = collectBeans();
      if (got) gravity(lv);
      render();
      updateHUD();
      return sleep(state.fast ? 0 : 180);
    });
  }

  /* ---------- 级联消除 ---------- */
  async function resolve(firstMatches) {
    var matches = firstMatches, comboNum = 0, guard = 0;
    while (matches && matches.length && guard++ < 40) {
      comboNum++;
      state.combo = comboNum;
      var toClear = [], specials = [];
      matches.forEach(function (grp) {
        var mid = grp.center ? { r: grp.center[0], c: grp.center[1] }
          : grp.cells[Math.floor(grp.cells.length / 2)];
        if (grp.len >= 5) { specials.push({ r: mid.r, c: mid.c, type: 'bird', color: grp.color }); sfx('special'); }
        else if (grp.isL) { specials.push({ r: mid.r, c: mid.c, type: 'bomb', color: grp.color }); sfx('special'); }
        else if (grp.len === 4) { specials.push({ r: mid.r, c: mid.c, type: grp.dir === 'h' ? 'h' : 'v', color: grp.color }); sfx('special'); }
        grp.cells.forEach(function (p) { addClear(p.r, p.c, null, toClear); });
      });
      var q = toClear.slice();
      while (q.length) {
        var p = q.shift();
        var cell = state.grid[p.r][p.c];
        if (cell && cell.sp) expandSpecial(p, cell.sp, q, toClear);
      }
      await clearSet(toClear, comboNum, specials);
      if (comboNum > 1) { state.score += comboNum * 50; updateHUD(); }
      matches = findMatches();
    }
    state.combo = 0;
    if (comboNum > 1) { showCombo(comboNum); if (M3.onCombo) M3.onCombo(comboNum); }
  }

  /* ---------- 交换 ---------- */
  async function swap(a, b) {
    if (state.busy || state.over) return;
    if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) {
      state.sel = b; state.hintCells = []; render(); return;
    }
    var ca = state.grid[a.r][a.c], cb = state.grid[b.r][b.c];
    if (!isAnimal(ca) || !isAnimal(cb) || ca.vine || cb.vine) {
      if (M3.onToast) M3.onToast('这个被锁住啦，试试别的');
      return;
    }
    state.busy = true; state.sel = null; state.hintCells = [];
    sfx('swap');                      // 交换音
    state.grid[a.r][a.c] = cb; state.grid[b.r][b.c] = ca;
    render(); await sleep(state.fast ? 0 : 130);

    var matches = findMatches();
    if (!matches.length) {
      if (ca.sp || cb.sp) {
        var toClear = [], q = [];
        addClear(a.r, a.c, q, toClear); addClear(b.r, b.c, q, toClear);
        var qq = q.slice();
        while (qq.length) {
          var pp = qq.shift();
          var cell = state.grid[pp.r][pp.c];
          if (cell && cell.sp) expandSpecial(pp, cell.sp, qq, toClear);
        }
        await clearSet(toClear, 1, []);
        await resolve(findMatches());
      } else {
        state.grid[a.r][a.c] = ca; state.grid[b.r][b.c] = cb;
        render(); await sleep(state.fast ? 0 : 130);
        state.busy = false;
        sfx('nope');                  // 换不掉：轻轻的提示音
        if (M3.onToast) M3.onToast('这样换消不掉，换相邻的试试～');
        return;
      }
    } else {
      await resolve(matches);
    }

    state.moves--; state.stepNo++;
    // 毒液蔓延（每 3 步）
    if (state.level.venom > 0 && state.stepNo % 3 === 0) spreadVenom();
    // v51 死局修复：消除后若已无可交换的一步，自动重排，避免老人卡住不知怎么办
    if (!hasPossibleMove(state.grid)) {
      reshuffle(state.grid, state.level, true);
      state.sel = null; state.hintCells = [];
      if (M3.onToast) M3.onToast('没有能消的啦，已自动帮你重新排好～');
    }
    state.busy = false;
    updateHUD();
    checkEnd();
  }

  function spreadVenom() {
    var venomCells = [], r, c;
    for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) if (state.grid[r][c].venom) venomCells.push([r, c]);
    if (!venomCells.length) return;
    var src = venomCells[Math.floor(Math.random() * venomCells.length)];
    var dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    dirs.sort(function () { return Math.random() - 0.5; });
    for (var i = 0; i < dirs.length; i++) {
      var nr = src[0] + dirs[i][0], nc = src[1] + dirs[i][1];
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
      var cell = state.grid[nr][nc];
      if (isAnimal(cell) && !cell.venom) { cell.venom = true; break; }
    }
  }

  /* ---------- 目标与结算 ---------- */
  function goalProgress() {
    var g = state.level.goal;
    if (g.type === 'score') return Math.min(state.score, g.count);
    return Math.min(state.progress, g.count);
  }
  function goalMet() {
    var g = state.level.goal;
    return g.type === 'score' ? state.score >= g.count : state.progress >= g.count;
  }
  function calcStars() {
    if (!goalMet()) return 0;
    if (state.moves >= 10 || state.score >= state.level.goal.count * 2) return 3;
    if (state.moves >= 5 || state.score >= state.level.goal.count * 1.5) return 2;
    return 1;
  }
  function checkEnd() {
    if (goalMet()) {
      state.over = true;
      var stars = calcStars();
      var id = state.level.id;
      save.stars[id] = Math.max(save.stars[id] || 0, stars);
      if (id >= save.unlocked) save.unlocked = Math.min(MAX_LEVEL, id + 1);
      persist();
      sfx('win');                     // 通关欢快音
      if (M3.onWin) M3.onWin(id, stars, state.score, state.moves);
      return;
    }
    if (state.moves <= 0) {
      state.over = true;
      sfx('lose');                    // 失败音
      if (M3.onLose) M3.onLose(state.level.id, state.score);
    }
  }

  /* ---------- 渲染 ---------- */
  /* v59：障碍不再依赖"绝对定位覆盖层 + inset"。真机旧 WebView 可能不画这层节点，
     所以直接把冰/毒/藤画在 .m3cell 自身：背景、边框、图标、数字全写成格子本体行内样式。
     即使外部 CSS 被 WebView 强缓存，inline style 仍然生效；老人一眼就能看到是哪一格。 */
  function cellHTML(cell, r, c) {
    var cls = 'm3cell';
    var face = '';
    if (cell.bean) { cls += ' bean'; face = '🫘'; }
    else if (cell.c >= 0) {
      cls += ' a' + cell.c;
      face = ANIMALS[cell.c];
      if (cell.sp) { face = '<b class="fx">' + FX_ICON[cell.sp] + '</b>' + face; cls += ' sp'; }
    } else cls += ' empty';
    if (cell.bean) cls += ' bean-cell';

    var inner = face;
    var cellStyle = '';

    // 冰：整格深蓝 + 左上❄ + 右上红色层数徽章，动物保留但压暗作底
    if (cell.ice > 0) {
      cls += ' v59-ice-cell';
      var iceBg = cell.ice > 1
        ? 'linear-gradient(135deg,#3aa6e8,#1565a8 50%,#0d4d85)'
        : 'linear-gradient(135deg,#5ec8f5,#2b93d6 45%,#1a78b8)';
      cellStyle += 'background:' + iceBg + '!important;'
        + 'box-shadow:inset 0 0 0 3px #eaf8ff,inset 0 0 0 6px rgba(26,120,184,.75),inset 0 -6px 12px rgba(0,60,110,.55)!important;'
        + 'position:relative!important;';
      inner = '<span class="v59-ob v59-ice-ob" style="position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;box-sizing:border-box;z-index:3">'
        + '<span style="font-size:.78em;opacity:.62;filter:grayscale(.35)">' + inner + '</span>'
        + '<b class="v59-ice-icon" style="position:absolute;left:3px;top:1px;font-size:.72em;line-height:1;color:#fff;text-shadow:0 0 4px #0a5a90,0 1px 2px rgba(0,50,90,.85);z-index:4">❄</b>'
        + '<b class="v59-ice-num" style="position:absolute;right:-2px;top:-3px;font-size:14px;font-weight:900;color:#fff;background:#E53935;border:2px solid #fff;border-radius:50%;width:24px;height:24px;line-height:20px;text-align:center;z-index:7;box-shadow:0 2px 5px rgba(0,0,0,.45)">' + cell.ice + '</b>'
        + '</span>';
    }

    // 毒液：整格紫红 + 中央🦠
    if (cell.venom) {
      cls += ' v59-venom-cell';
      cellStyle += 'background:radial-gradient(circle at 34% 28%,#c257db,#7a1ea6)!important;'
        + 'box-shadow:inset 0 0 0 3px #e9a6ff,inset 0 0 10px rgba(60,10,90,.6)!important;'
        + 'position:relative!important;';
      inner = '<span class="v59-ob v59-venom-ob" style="position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;box-sizing:border-box;z-index:3">'
        + '<span style="font-size:.74em;opacity:.5">' + inner + '</span>'
        + '<b style="position:absolute;left:50%;top:47%;transform:translate(-50%,-50%);font-size:.95em;color:#fff;text-shadow:0 1px 3px rgba(40,0,60,.85);z-index:4">🦠</b>'
        + '</span>';
    }

    // 藤蔓：深绿粗框 + 右下🔒
    if (cell.vine) {
      cls += ' v59-vine-cell';
      cellStyle += 'box-shadow:inset 0 0 0 5px #2e8b1f,inset 0 0 0 8px rgba(46,139,31,.55)!important;'
        + 'background:repeating-linear-gradient(45deg,transparent 0 9px,rgba(46,139,31,.24) 9px 13px)!important;'
        + 'position:relative!important;';
      inner = '<span class="v59-ob v59-vine-ob" style="position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;box-sizing:border-box;z-index:3">'
        + inner
        + '<b style="position:absolute;right:1px;bottom:0;font-size:.62em;z-index:4">🔒</b>'
        + '</span>';
    }

    // 敲碎瞬间：冰渣飞散（显式 top/left/width/height，不用 inset）
    if (cell.clearing && cell.ice > 0) {
      cls += ' shattering';
      inner += '<span class="shards" style="position:absolute;top:0;left:0;width:100%;height:100%;z-index:5;pointer-events:none">'
        + '<i class="shard s1"></i><i class="shard s2"></i><i class="shard s3"></i>'
        + '<i class="shard s4"></i><i class="shard s5"></i><i class="shard s6"></i></span>';
    }
    if (cell.clearing && cell.venom) cls += ' ven-pop';
    if (cell.clearing) cls += ' clearing';
    if (state.sel && state.sel.r === r && state.sel.c === c) cls += ' sel';
    if (state.hintCells.some(function (p) { return p.r === r && p.c === c; })) cls += ' hint';
    var styleAttr = cellStyle ? ' style="' + cellStyle + '"' : '';
    return '<div class="' + cls + '" data-r="' + r + '" data-c="' + c + '"' + styleAttr + '>' + inner + '</div>';
  }

  function render() {
    var board = document.getElementById('m3-board');
    if (!board) return;
    var html = '';
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
      html += cellHTML(state.grid[r][c], r, c);
    }
    board.innerHTML = html;
  }

  function goalText() {
    var g = state.level.goal;
    if (g.type === 'collect') return '收集 ' + ANIMALS[g.color] + ' ×' + g.count;
    if (g.type === 'score') return '得分 ' + g.count;
    if (g.type === 'ice') return '敲碎冰块 ×' + g.count;
    if (g.type === 'venom') return '清除毒液 ×' + g.count;
    if (g.type === 'bean') return '收集金豆荚 ×' + g.count;
    return '';
  }

  function updateHUD() {
    var q = function (s) { return document.querySelector(s); };
    var title = q('#m3-level-title'); if (title) title.textContent = '第 ' + state.level.id + ' 关 · ' + state.level.title;
    var goal = q('#m3-goal-text'); if (goal) goal.textContent = goalText();
    var prog = q('#m3-goal-progress'); if (prog) {
      var g = state.level.goal;
      prog.textContent = g.type === 'score' ? (state.score + ' / ' + g.count) : (goalProgress() + ' / ' + g.count);
    }
    var moves = q('#m3-moves'); if (moves) moves.textContent = state.moves;
    var score = q('#m3-score'); if (score) score.textContent = state.score + ' 分';
    var star = q('#m3-star-live'); if (star) {
      var cs = calcStars();
      star.textContent = '★'.repeat(cs) + '☆'.repeat(3 - cs);
    }
    var cheer = q('#m3-cheer-text'); if (cheer && state.combo > 1) cheer.textContent = '连消 ×' + state.combo + '！太厉害啦～';
  }

  /* ---------- 道具 ---------- */
  function findHint() {
    var g = state.grid, dirs = [[0, 1], [1, 0]];
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
      var cell = g[r][c];
      if (!isAnimal(cell) || cell.vine) continue;
      for (var i = 0; i < 2; i++) {
        var d = dirs[i], nr = r + d[0], nc = c + d[1];
        if (nr >= ROWS || nc >= COLS) continue;
        var other = g[nr][nc];
        if (!isAnimal(other) || other.vine) continue;
        g[r][c] = other; g[nr][nc] = cell;
        var ok = findMatches(g).length > 0;
        g[r][c] = cell; g[nr][nc] = other;
        if (ok) return [{ r: r, c: c }, { r: nr, c: nc }];
      }
    }
    return null;
  }

  /* ---------- 对外 API ---------- */
  var M3 = {
    LEVELS: LEVELS,
    onToast: null, onWin: null, onLose: null, onCombo: null,
    getSave: function () { return save; },
    fast: false,

    init: function () {
      var board = document.getElementById('m3-board');
      if (board) {
        var clickLockedUntil = 0;   // 滑动后短暂锁住 click，避免合成点击误选中
        var tStart = null;          // 触摸起点 { x, y, cell }
        function cellFromPoint(x, y) {
          var el = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
          var node = el && el.closest ? el.closest('.m3cell') : null;
          if (node && board.contains(node)) return node;
          return null;
        }
        board.addEventListener('click', function (e) {
          try { if (window.GameAudio) { window.GameAudio.unlock(); window.GameAudio.bgmStart(); } } catch (er) {}
          if (Date.now() < clickLockedUntil) return;   // 滑动产生的合成点击，忽略
          var el = e.target.closest('.m3cell');
          if (!el) return;
          var a = { r: +el.dataset.r, c: +el.dataset.c };
          if (!state.sel) { state.sel = a; state.hintCells = []; render(); return; }
          if (state.sel.r === a.r && state.sel.c === a.c) { state.sel = null; render(); return; }
          swap(state.sel, a);
        });
        // 手指滑动：从一个格子滑向相邻格即交换，四方向都支持
        board.addEventListener('touchstart', function (e) {
          if (state.busy || state.over || !e.touches || e.touches.length !== 1) { tStart = null; return; }
          var t = e.touches[0];
          var node = cellFromPoint(t.clientX, t.clientY) ||
                     (e.target.closest ? e.target.closest('.m3cell') : null);
          if (!node) { tStart = null; return; }
          tStart = { x: t.clientX, y: t.clientY, node: node };
        }, { passive: true });
        board.addEventListener('touchmove', function (e) {
          // 棋盘内滑动阻止页面滚动，避免滑到一半页面跟着动
          if (tStart && e.cancelable) e.preventDefault();
        }, { passive: false });
        board.addEventListener('touchend', function (e) {
          if (!tStart) return;
          var s = tStart; tStart = null;
          var t = (e.changedTouches && e.changedTouches[0]) || null;
          if (!t) return;
          var dx = t.clientX - s.x, dy = t.clientY - s.y;
          var dist = Math.sqrt(dx * dx + dy * dy);
          // 位移太小当轻点处理，交回 click 逻辑
          var cellEl = s.node;
          var cellW = cellEl && cellEl.getBoundingClientRect ? cellEl.getBoundingClientRect().width : 44;
          var TH = Math.max(18, (cellW || 44) * 0.35);
          if (dist < TH) return;
          // 认定是滑动：锁住随后的合成点击
          clickLockedUntil = Date.now() + 500;
          var a = { r: +cellEl.dataset.r, c: +cellEl.dataset.c };
          var b = { r: a.r, c: a.c };
          if (Math.abs(dx) >= Math.abs(dy)) b.c += dx > 0 ? 1 : -1;
          else b.r += dy > 0 ? 1 : -1;
          // 滑出边界则忽略
          if (b.r < 0 || b.r >= ROWS || b.c < 0 || b.c >= COLS) return;
          state.sel = null; state.hintCells = [];
          swap(a, b);
        }, { passive: true });
        board.addEventListener('touchcancel', function () { tStart = null; });
      }
      var q = function (s) { return document.querySelector(s); };
      // 音效开关按钮（若存在）
      var au = q('#m3-audio-toggle');
      if (au) {
        function paintAudioBtn() {
          var on = window.GameAudio && window.GameAudio.enabled;
          au.textContent = on ? '🔊 音效' : '🔇 静音';
          if (au.classList) au.classList.toggle('off', !on);
        }
        paintAudioBtn();
        au.addEventListener('click', function () {
          if (window.GameAudio) { window.GameAudio.unlock(); var on = window.GameAudio.toggle(); if (on) window.GameAudio.bgmStart(); }
          paintAudioBtn();
        });
      }
      if (q('#m3-hint')) q('#m3-hint').addEventListener('click', function () {
        sfx('click');
        if (state.busy || state.over) return;
        var h = findHint();
        if (!h) { if (M3.onToast) M3.onToast('现在没有能消的，重排一下吧'); return; }
        state.hintCells = h; state.sel = null; render();
        setTimeout(function () { state.hintCells = []; render(); }, 2600);
      });
      if (q('#m3-shuffle')) q('#m3-shuffle').addEventListener('click', function () {
        sfx('click');
        if (state.busy || state.over) return;
        reshuffle(state.grid, state.level, true);
        state.sel = null; state.hintCells = []; render();
        if (M3.onToast) M3.onToast('重新排好啦～');
      });
      if (q('#m3-addmove')) q('#m3-addmove').addEventListener('click', function () {
        sfx('click');
        if (state.busy || state.over) return;
        state.moves += 5; updateHUD();
        if (M3.onToast) M3.onToast('加 5 步，加油！');
      });
    },

    start: function (levelId) {
      state.fast = this.fast;
      // 进入游戏即尝试开启背景音乐（WebAudio 需用户手势解锁，未解锁时静默等待首次点击）
      try { if (window.GameAudio) window.GameAudio.bgmStart(); } catch (e) {}
      var lv = LEVELS[levelId - 1];
      if (!lv) return;
      state.level = lv;
      state.grid = genGrid(lv);
      state.moves = lv.moves; state.score = 0; state.progress = 0;
      state.sel = null; state.hintCells = []; state.busy = false; state.over = false;
      state.combo = 0; state.stepNo = 0;
      render(); updateHUD();
      var cheer = document.querySelector('#m3-cheer-text');
      if (cheer) cheer.textContent = '点两个挨着的，三个一样就能消～';
    },

    restart: function () { if (state.level) M3.start(state.level.id); },

    renderLevels: function (container) {
      if (!container) return;
      var html = '<div class="m3-levels-quick">'
        + '<button class="m3-quick-btn" data-jump="' + save.unlocked + '">⚡ 直接玩第 ' + save.unlocked + ' 关</button>'
        + '<span class="m3-levels-progress">已解锁 ' + save.unlocked + ' / ' + MAX_LEVEL + ' 关</span></div>';
      html += '<div class="m3-levels-grid">';
      var lastTier = -1;
      for (var i = 1; i <= MAX_LEVEL; i++) {
        var lv = LEVELS[i - 1];
        if (lv.tier !== lastTier) {
          lastTier = lv.tier;
          html += '<div class="m3-tier-title">—— ' + lv.stageName + ' · ' + (i) + '-' + (tierEnd(lv.tier)) + ' 关 ——</div>';
        }
        var unlocked = i <= save.unlocked;
        var st = save.stars[i] || 0;
        var isBoss = i % 50 === 0;
        html += '<button class="m3-level-btn' + (unlocked ? '' : ' locked') + (isBoss ? ' boss' : '') + '" data-lv="' + i + '"' + (unlocked ? '' : ' disabled') + '>'
          + '<b>' + i + '</b><span>' + (isBoss ? '👑' : (unlocked ? ('★'.repeat(st) + '☆'.repeat(3 - st)) : '🔒')) + '</span></button>';
      }
      html += '</div>';
      container.innerHTML = html;
      var jump = container.querySelector('.m3-quick-btn');
      if (jump) jump.addEventListener('click', function () {
        if (M3.onSelectLevel) M3.onSelectLevel(+jump.dataset.jump);
      });
      container.querySelectorAll('.m3-level-btn:not(.locked)').forEach(function (btn) {
        btn.addEventListener('click', function () { if (M3.onSelectLevel) M3.onSelectLevel(+btn.dataset.lv); });
      });
    },

    getState: function () {
      return {
        level: state.level && state.level.id, moves: state.moves, score: state.score,
        progress: state.progress, goal: state.level && state.level.goal,
        busy: state.busy, over: state.over, unlocked: save.unlocked, stars: save.stars
      };
    },
    getGrid: function () { return state.grid.map(function (row) { return row.map(function (x) { return x.c; }); }); },
    // v59 自检用：真机控制台可直接看第8关是否真的有4块冰
    getObstacleStats: function () {
      var ice = 0, venom = 0, vine = 0, bean = 0;
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
        var x = state.grid[r][c];
        if (x.ice > 0) ice++;
        if (x.venom) venom++;
        if (x.vine) vine++;
        if (x.bean) bean++;
      }
      return { ice: ice, venom: venom, vine: vine, bean: bean, goal: state.level && state.level.goal };
    },
    MAX_LEVEL: MAX_LEVEL,
    findHint: findHint,
    doSwap: function (r1, c1, r2, c2) { return swap({ r: r1, c: c1 }, { r: r2, c: c2 }); },
    resetSave: function () { save = { unlocked: 1, stars: {} }; persist(); }
  };

  window.M3 = M3;
})();
