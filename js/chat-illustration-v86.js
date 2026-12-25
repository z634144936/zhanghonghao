/* ============================================================
   暖孙娃 v86 · 聊天问答「图文并茂」插画引擎（自包含，零外部依赖）
   ------------------------------------------------------------
   背景：云端实测皓皓回答里已有【配图建议：...】，但前端只把那行
         技术字样原样打在气泡里，从没真正给老人配图。云端网关
         (/.cloud/llm/models) 实测 16 个模型全是文本/识图模型，
         没有文生图路由(/images/generations 返回 404)。
   方案：内置 17 套温暖手绘风 SVG 插画（离线秒出、体积仅几十 KB、
         放大不糊），结合模型 illustration 分类 +【配图建议】+
         提问/回答文本关键词打分选图，气泡内展示「插画 + 图注」，
         点图可全屏放大。闲聊不硬塞图，避免图不对文。
   ============================================================ */
(function (global) {
  'use strict';

  var W = 480, H = 300;

  /* ---------- 公共画布：暖色渐变 + 柔光 + 圆角边框 ---------- */
  function frame(id, top, bot, inner) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" width="480" height="300">' +
      '<defs>' +
        '<linearGradient id="bg' + id + '" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="' + top + '"/><stop offset="1" stop-color="' + bot + '"/>' +
        '</linearGradient>' +
        '<radialGradient id="glow' + id + '" cx="50%" cy="38%" r="62%">' +
          '<stop offset="0" stop-color="#fff" stop-opacity=".72"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>' +
        '</radialGradient>' +
        '<linearGradient id="wood' + id + '" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#E8B98C"/><stop offset="1" stop-color="#C98C5C"/>' +
        '</linearGradient>' +
        '<filter id="sh' + id + '" x="-20%" y="-20%" width="140%" height="140%">' +
          '<feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#7A4A26" flood-opacity=".18"/>' +
        '</filter>' +
      '</defs>' +
      '<rect width="480" height="300" rx="18" fill="url(#bg' + id + ')"/>' +
      '<rect width="480" height="300" rx="18" fill="url(#glow' + id + ')"/>' +
      inner +
      '<rect x="1" y="1" width="478" height="298" rx="17" fill="none" stroke="#FFFFFF" stroke-opacity=".65" stroke-width="2"/>' +
    '</svg>';
  }
  function table(y, id) {
    return '<rect x="0" y="' + y + '" width="480" height="' + (300 - y) + '" fill="url(#wood' + id + ')"/>' +
      '<rect x="0" y="' + y + '" width="480" height="5" fill="#F4CFA8" opacity=".75"/>';
  }
  function spark(x, y, s, c) {
    c = c || '#F7B955';
    return '<path d="M' + x + ' ' + (y - s) + ' Q' + x + ' ' + y + ' ' + (x + s) + ' ' + y +
      ' Q' + x + ' ' + y + ' ' + x + ' ' + (y + s) + ' Q' + x + ' ' + y + ' ' + (x - s) + ' ' + y +
      ' Q' + x + ' ' + y + ' ' + x + ' ' + (y - s) + 'Z" fill="' + c + '" opacity=".85"/>';
  }
  function cloud(x, y, s) {
    return '<g transform="translate(' + x + ',' + y + ') scale(' + s + ')" fill="#FFF" opacity=".92">' +
      '<ellipse cx="0" cy="0" rx="34" ry="17"/><ellipse cx="-22" cy="5" rx="20" ry="13"/>' +
      '<ellipse cx="22" cy="4" rx="22" ry="14"/></g>';
  }
  function steam(x, y) {
    return '<g fill="none" stroke="#FFF" stroke-width="4" stroke-linecap="round" opacity=".8">' +
      '<path d="M' + x + ' ' + y + ' q-9 -13 0 -26 q9 -13 0 -26"/>' +
      '<path d="M' + (x + 18) + ' ' + (y + 3) + ' q-9 -13 0 -26 q9 -13 0 -26"/>' +
      '<path d="M' + (x + 36) + ' ' + y + ' q-9 -13 0 -26 q9 -13 0 -26"/></g>';
  }
  function leaf(x, y, r, rot, c) {
    return '<ellipse cx="' + x + '" cy="' + y + '" rx="' + r + '" ry="' + (r * 0.48) +
      '" transform="rotate(' + rot + ' ' + x + ' ' + y + ')" fill="' + (c || '#6DB56A') + '"/>';
  }
  function tag(text, color) {
    return '<g><rect x="18" y="16" width="' + (32 + text.length * 16) + '" height="30" rx="15" fill="' +
      (color || '#FFF7EC') + '" opacity=".94"/><text x="34" y="36" font-size="14" font-weight="bold" fill="#9A5B2E" ' +
      'font-family="sans-serif">' + text + '</text></g>';
  }
  function elder(x, y, s, shirt) {
    return '<g transform="translate(' + x + ',' + y + ') scale(' + s + ')">' +
      '<path d="M-24 62 Q-28 18 0 14 Q28 18 24 62Z" fill="' + (shirt || '#E88A66') + '"/>' +
      '<circle cx="0" cy="-8" r="24" fill="#F6D3B4"/>' +
      '<path d="M-24 -10 Q-25 -36 0 -36 Q25 -36 24 -10 Q16 -22 0 -22 Q-16 -22 -24 -10Z" fill="#EDE9E5"/>' +
      '<circle cx="-24" cy="-10" r="7" fill="#EDE9E5"/><circle cx="24" cy="-10" r="7" fill="#EDE9E5"/>' +
      '<circle cx="-8" cy="-6" r="2.3" fill="#5A3B2E"/><circle cx="8" cy="-6" r="2.3" fill="#5A3B2E"/>' +
      '<path d="M-8 6 Q0 13 8 6" fill="none" stroke="#B96A55" stroke-width="2.4" stroke-linecap="round"/>' +
      '<ellipse cx="-15" cy="2" rx="4" ry="2.5" fill="#F2A79B" opacity=".65"/>' +
      '<ellipse cx="15" cy="2" rx="4" ry="2.5" fill="#F2A79B" opacity=".65"/>' +
    '</g>';
  }

  /* ---------- 17 套手绘风插画（按老人高频提问主题） ---------- */
  var LIB = {
    cooking: {
      name: '家常炒菜',
      words: ['番茄炒蛋', '西红柿炒蛋', '炒菜', '做菜', '菜谱', '鸡蛋', '炒', '煎', '回锅肉', '红烧', '锅', '厨房', '下饭', '做法', '烹饪', '调料', '葱花', '鱼香', '宫保'],
      svg: function () {
        var i = 'ck';
        return frame(i, '#FFF3DE', '#FDE4C4',
          cloud(392, 62, 0.75) + spark(84, 54, 9) + spark(410, 128, 6) +
          table(212, i) +
          // 盘子
          '<ellipse cx="240" cy="215" rx="132" ry="20" fill="#7A4A26" opacity=".16"/>' +
          '<ellipse cx="240" cy="202" rx="128" ry="42" fill="#F9F7F2" stroke="#E8DFD2" stroke-width="3"/>' +
          '<ellipse cx="240" cy="199" rx="108" ry="32" fill="#FFFDF8"/>' +
          // 番茄炒蛋：金黄蛋块 + 红番茄块
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M166 196 q18 -22 44 -12 q8 16 -14 24 q-28 8 -30 -12Z" fill="#F6C24B"/>' +
          '<path d="M226 182 q24 -20 48 -6 q4 18 -20 24 q-28 6 -28 -18Z" fill="#F8CE62"/>' +
          '<path d="M278 196 q20 -18 42 -6 q2 16 -20 23 q-24 6 -22 -17Z" fill="#F2B83C"/>' +
          '<path d="M196 208 q22 -16 44 -6 q2 16 -20 20 q-24 2 -24 -14Z" fill="#FAD475"/>' +
          '<path d="M246 205 q22 -16 44 -4 q2 16 -20 21 q-26 2 -24 -17Z" fill="#F6C34C"/>' +
          '<path d="M176 188 q14 -16 32 -6 q2 14 -16 18 q-18 2 -16 -12Z" fill="#E65D45"/>' +
          '<path d="M222 210 q18 -16 36 -6 q2 14 -16 18 q-20 2 -20 -12Z" fill="#DE4E3A"/>' +
          '<path d="M282 184 q16 -14 32 -4 q2 14 -14 17 q-18 2 -18 -13Z" fill="#E25942"/>' +
          '<path d="M254 188 q14 -14 30 -4 q2 12 -14 16 q-18 2 -16 -12Z" fill="#EC6B50"/>' +
          '</g>' +
          // 葱花
          '<g fill="#5FA85C">' +
          '<ellipse cx="205" cy="192" rx="4" ry="2.5" transform="rotate(20 205 192)"/>' +
          '<ellipse cx="238" cy="198" rx="4" ry="2.5" transform="rotate(-30 238 198)"/>' +
          '<ellipse cx="272" cy="192" rx="4" ry="2.5" transform="rotate(35 272 192)"/>' +
          '<ellipse cx="296" cy="204" rx="4" ry="2.5" transform="rotate(-15 296 204)"/>' +
          '<ellipse cx="186" cy="205" rx="4" ry="2.5" transform="rotate(45 186 205)"/>' +
          '</g>' +
          // 备料：番茄 + 鸡蛋
          '<g filter="url(#sh' + i + ')">' +
          '<circle cx="88" cy="244" r="24" fill="#E65D45"/><path d="M88 220 l-5 -8 M88 220 l6 -8 M88 220 l0 -10" stroke="#4F9A4E" stroke-width="3" stroke-linecap="round"/>' +
          '<ellipse cx="108" cy="256" rx="19" ry="14" fill="#F6EAD8" stroke="#DFC9AE" stroke-width="2"/>' +
          '<ellipse cx="108" cy="256" rx="9" ry="7" fill="#F6C24B"/>' +
          '<ellipse cx="392" cy="248" rx="20" ry="15" fill="#F6EAD8" stroke="#DFC9AE" stroke-width="2"/>' +
          '<ellipse cx="392" cy="248" rx="9" ry="7" fill="#F6C24B"/>' +
          '</g>' +
          tag('家常菜', '#FFF8ED')
        );
      }
    },

    soup: {
      name: '汤羹粥品',
      words: ['汤', '粥', '稀饭', '炖', '煲', '姜汤', '银耳', '绿豆', '排骨', '老火', '养胃', '小米', '八宝'],
      svg: function () {
        var i = 'sp';
        return frame(i, '#FFF6E9', '#FCE8D2',
          cloud(390, 60, 0.7) + spark(80, 62, 8) +
          table(214, i) +
          steam(210, 152) +
          // 砂锅
          '<ellipse cx="240" cy="246" rx="95" ry="16" fill="#7A4A26" opacity=".16"/>' +
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M156 166 q0 76 84 76 q84 0 84 -76Z" fill="#B96B49"/>' +
          '<path d="M156 166 q84 20 168 0" fill="none" stroke="#8E4B32" stroke-width="5"/>' +
          '<ellipse cx="240" cy="166" rx="84" ry="24" fill="#D98C63"/>' +
          '<ellipse cx="240" cy="166" rx="74" ry="18" fill="#F4C77A"/>' +
          '<rect x="142" y="168" width="22" height="12" rx="6" fill="#8E4B32"/>' +
          '<rect x="316" y="168" width="22" height="12" rx="6" fill="#8E4B32"/>' +
          '<ellipse cx="240" cy="242" rx="52" ry="8" fill="#8E4B32" opacity=".45"/>' +
          '</g>' +
          // 汤里的料：红枣/枸杞/姜片/葱
          '<ellipse cx="210" cy="164" rx="8" ry="5" fill="#C84B3A"/><ellipse cx="268" cy="168" rx="8" ry="5" fill="#C84B3A"/>' +
          '<ellipse cx="240" cy="160" rx="10" ry="5" fill="#F5DFA6"/><ellipse cx="288" cy="160" rx="6" ry="4" fill="#D9643E"/>' +
          leaf(196, 170, 7, -20, '#63A85E') + leaf(278, 175, 7, 25, '#63A85E') +
          // 勺子
          '<path d="M324 150 l52 -52" stroke="#E9D8C0" stroke-width="9" stroke-linecap="round"/>' +
          '<ellipse cx="382" cy="92" rx="16" ry="11" transform="rotate(-45 382 92)" fill="#F2E3CC" stroke="#D9BFA0" stroke-width="2"/>' +
          tag('暖心汤羹', '#FFF8ED')
        );
      }
    },

    health_bp: {
      name: '血压与用药',
      words: ['血压', '高血压', '降压', '吃药', '药盒', '服药', '头晕', '心脑血管', '心率', '复诊', '计量', '剂量', '低压', '高压'],
      svg: function () {
        var i = 'bp';
        return frame(i, '#EAF6F2', '#D5ECE6',
          cloud(386, 58, 0.65) + spark(84, 62, 8, '#79C4B0') +
          table(216, i) +
          // 血压计
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="92" y="108" width="152" height="112" rx="18" fill="#FFFFFF" stroke="#CFE3DC" stroke-width="3"/>' +
          '<rect x="108" y="124" width="120" height="54" rx="9" fill="#DFF2EC"/>' +
          '<text x="168" y="158" text-anchor="middle" font-size="30" font-weight="bold" fill="#3B8A78" font-family="sans-serif">120/80</text>' +
          '<circle cx="126" cy="196" r="10" fill="#63B8A4"/><circle cx="168" cy="196" r="10" fill="#F0A35E"/>' +
          '<rect x="196" y="190" width="34" height="12" rx="6" fill="#9BD3C4"/>' +
          // 袖带
          '<path d="M244 156 q34 -6 44 22 q10 28 -14 46" fill="none" stroke="#6BAFA0" stroke-width="22" stroke-linecap="round"/>' +
          '<path d="M244 156 q34 -6 44 22 q10 28 -14 46" fill="none" stroke="#A8DCCF" stroke-width="8" stroke-linecap="round"/>' +
          // 药盒
          '<rect x="302" y="164" width="116" height="56" rx="12" fill="#FFF7EC" stroke="#E4C6A4" stroke-width="3"/>' +
          '<rect x="302" y="164" width="116" height="18" rx="8" fill="#F29B63"/>' +
          '<rect x="318" y="190" width="22" height="18" rx="5" fill="#F6C86E"/>' +
          '<rect x="349" y="190" width="22" height="18" rx="5" fill="#8FCEB9"/>' +
          '<rect x="380" y="190" width="22" height="18" rx="5" fill="#EFA28E"/>' +
          '</g>' +
          // 爱心
          '<path d="M398 86 c-9 -14 -30 -6 -30 10 c0 12 20 24 30 30 c10 -6 30 -18 30 -30 c0 -16 -21 -24 -30 -10Z" fill="#E56E62"/>' +
          '<path d="M386 92 q8 -6 14 0" fill="none" stroke="#FFF" stroke-width="3" stroke-linecap="round" opacity=".8"/>' +
          tag('血压用药', '#F0FBF7')
        );
      }
    },

    health_cold: {
      name: '感冒修养',
      words: ['感冒', '发烧', '咳嗽', '流鼻涕', '喉咙痛', '姜汤', '体温', '吃药', '休息', '保暖', '开窗', '鼻塞', '打喷嚏'],
      svg: function () {
        var i = 'cd';
        return frame(i, '#FFF5E8', '#FAE3CC',
          // 窗户
          '<rect x="290" y="34" width="148" height="150" rx="12" fill="#DCEEF7" stroke="#E2C7A8" stroke-width="8"/>' +
          '<path d="M364 34 v150 M290 108 h148" stroke="#E2C7A8" stroke-width="6"/>' +
          cloud(326, 70, 0.5) + cloud(406, 88, 0.42) +
          '<circle cx="408" cy="62" r="17" fill="#F9CA6B"/>' +
          table(214, i) +
          elder(154, 152, 1.25, '#E58A68') +
          // 被子/毯子
          '<path d="M88 224 q66 -18 132 0 l0 30 q-66 12 -132 0Z" fill="#F3B678"/>' +
          // 热姜汤杯
          steam(246, 174) +
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M226 182 h60 l-7 46 q-2 8 -12 8 h-22 q-10 0 -12 -8Z" fill="#FFFDF8" stroke="#E3CBB0" stroke-width="3"/>' +
          '<ellipse cx="256" cy="182" rx="30" ry="8" fill="#D98B4A"/>' +
          '<path d="M286 192 q18 0 16 14 q-2 12 -18 10" fill="none" stroke="#E3CBB0" stroke-width="6" stroke-linecap="round"/>' +
          '</g>' +
          // 体温计 + 纸巾
          '<rect x="336" y="232" width="76" height="34" rx="7" fill="#FFFDF8" stroke="#E3CBB0" stroke-width="2"/>' +
          '<path d="M352 238 q12 10 22 0 q10 -10 20 0" fill="none" stroke="#E5C9A8" stroke-width="3"/>' +
          '<rect x="418" y="218" width="16" height="48" rx="8" fill="#FFF" stroke="#DCC7AC" stroke-width="2"/>' +
          '<circle cx="426" cy="258" r="4" fill="#E46456"/>' +
          tag('安心养病', '#FFF8ED')
        );
      }
    },

    health_food: {
      name: '清淡饮食',
      words: ['少盐', '清淡', '蔬菜', '水果', '粗粮', '营养', '忌口', '少吃', '盐', '油腻', '血糖', '血脂', '膳食纤维', '吃饭'],
      svg: function () {
        var i = 'fd';
        return frame(i, '#F1F9E8', '#DFF0D2',
          spark(76, 58, 8, '#89C46A') + spark(410, 80, 7, '#F4C05E') +
          table(214, i) +
          '<ellipse cx="240" cy="246" rx="126" ry="17" fill="#7A4A26" opacity=".15"/>' +
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="240" cy="206" rx="124" ry="42" fill="#FFFDF8" stroke="#E4DDD0" stroke-width="3"/>' +
          '<ellipse cx="240" cy="203" rx="104" ry="32" fill="#F8F6EE"/>' +
          // 西兰花/青菜
          '<circle cx="184" cy="196" r="18" fill="#64AE5E"/><circle cx="198" cy="188" r="15" fill="#79C36F"/>' +
          '<circle cx="176" cy="186" r="13" fill="#7DC772"/><rect x="187" y="206" width="9" height="15" rx="3" fill="#A9D28A"/>' +
          // 胡萝卜片
          '<circle cx="242" cy="198" r="16" fill="#F28C46"/><circle cx="242" cy="198" r="9" fill="#F9B679"/>' +
          '<circle cx="268" cy="210" r="13" fill="#F28C46"/><circle cx="268" cy="210" r="7" fill="#F9B679"/>' +
          // 番茄
          '<circle cx="306" cy="196" r="17" fill="#E45D47"/><path d="M306 179 l-4 -7 M306 179 l4 -7" stroke="#5BA356" stroke-width="3" stroke-linecap="round"/>' +
          // 杂粮饭
          '<path d="M214 212 q20 -16 40 0 q-4 16 -20 16 q-16 0 -20 -16Z" fill="#EFE0BE"/>' +
          '</g>' +
          // 苹果 + 香蕉
          '<circle cx="88" cy="248" r="20" fill="#E35E4C"/><path d="M88 228 q2 -8 8 -10" stroke="#6C9F55" stroke-width="3" fill="none"/>' +
          '<path d="M372 250 q20 -30 44 -12 q-8 30 -44 12Z" fill="#F6CB5C"/>' +
          tag('清淡饮食', '#F5FCED')
        );
      }
    },

    health_walk: {
      name: '散步锻炼',
      words: ['散步', '运动', '太极', '锻炼', '走路', '活动', '健身', '甩手', '广场舞', '晒太阳', '慢走'],
      svg: function () {
        var i = 'wk';
        return frame(i, '#E9F6FB', '#D3EBF7',
          '<circle cx="396" cy="70" r="30" fill="#FAD17A"/>' + cloud(96, 64, 0.72) +
          // 远山与树
          '<path d="M0 216 Q90 154 190 206 Q290 150 480 214 L480 216Z" fill="#B7DCBE"/>' +
          '<path d="M0 232 Q140 190 260 224 Q370 186 480 226 L480 240 L0 240Z" fill="#8FC99A"/>' +
          '<rect x="0" y="232" width="480" height="68" fill="#E8D9B5"/>' +
          '<path d="M20 258 q100 -10 200 0 q100 10 240 -2" fill="none" stroke="#F7ECD4" stroke-width="8" stroke-linecap="round"/>' +
          // 树
          '<rect x="404" y="176" width="12" height="62" rx="5" fill="#A9784E"/>' +
          '<circle cx="410" cy="162" r="34" fill="#75BA78"/><circle cx="388" cy="176" r="22" fill="#89C98A"/>' +
          '<circle cx="432" cy="176" r="20" fill="#63AC69"/>' +
          // 散步的老人（简化温暖剪影）
          elder(176, 164, 1.05, '#E9966C') +
          '<path d="M162 224 l-12 34 M190 224 l14 34" stroke="#6C5B52" stroke-width="10" stroke-linecap="round"/>' +
          '<path d="M154 178 l-16 22 M198 178 l18 18" stroke="#E9966C" stroke-width="9" stroke-linecap="round"/>' +
          // 小鸟
          '<path d="M286 92 q8 -8 16 0 q8 -8 16 0" fill="none" stroke="#7B9EA8" stroke-width="3" stroke-linecap="round"/>' +
          '<path d="M322 70 q6 -6 12 0 q6 -6 12 0" fill="none" stroke="#7B9EA8" stroke-width="2.5" stroke-linecap="round"/>' +
          tag('散步锻炼', '#F1FAFF')
        );
      }
    },

    weather_sunny: {
      name: '晴朗天气',
      words: ['晴', '太阳', '天气', '气温', '热', '晒被子', '晒太阳', '空气', '预报', '今天', '明天'],
      svg: function () {
        var i = 'su';
        return frame(i, '#CDEEFF', '#FFF3D6',
          // 太阳
          '<circle cx="360" cy="92" r="42" fill="#FBC85E"/>' +
          '<circle cx="360" cy="92" r="32" fill="#FFE08A"/>' +
          '<g stroke="#F7B94B" stroke-width="5" stroke-linecap="round">' +
          '<path d="M360 34 v-14 M360 164 v14 M302 92 h-14 M432 92 h14 M318 50 l-10 -10 M402 134 l10 10 M402 50 l10 -10 M318 134 l-10 10"/>' +
          '</g>' +
          cloud(112, 88, 0.9) + cloud(220, 58, 0.55) +
          // 草地
          '<path d="M0 214 Q120 184 240 210 Q360 184 480 212 L480 300 L0 300Z" fill="#9BD08B"/>' +
          '<path d="M0 240 Q160 218 300 238 Q400 224 480 238 L480 300 L0 300Z" fill="#7FBE76"/>' +
          // 花
          '<g><circle cx="98" cy="248" r="8" fill="#F48F8F"/><circle cx="98" cy="248" r="3" fill="#FFE08A"/>' +
          '<circle cx="388" cy="258" r="8" fill="#FFF"/><circle cx="388" cy="258" r="3" fill="#F8C15A"/>' +
          '<circle cx="286" cy="270" r="7" fill="#F6A9C6"/><circle cx="286" cy="270" r="3" fill="#FFE08A"/></g>' +
          spark(196, 152, 7, '#FFF7D6') +
          tag('晴朗好天气', '#FFFDF2')
        );
      }
    },

    weather_rain: {
      name: '雨天添衣',
      words: ['下雨', '雨', '伞', '阴天', '降温', '雪', '带伞', '湿', '雷', '天气转', '预报'],
      svg: function () {
        var i = 'rn';
        return frame(i, '#C9DAEA', '#E4EDF4',
          cloud(140, 74, 1.05) + cloud(320, 60, 0.9) + cloud(240, 100, 0.7) +
          '<g stroke="#7FB4D9" stroke-width="3" stroke-linecap="round" opacity=".8">' +
          '<path d="M118 124 l-8 18 M154 132 l-8 18 M198 140 l-8 18 M244 130 l-8 18 M290 142 l-8 18 M336 126 l-8 18 M374 138 l-8 18"/>' +
          '</g>' +
          '<path d="M0 248 Q120 226 240 246 Q360 226 480 244 L480 300 L0 300Z" fill="#9AB8C8"/>' +
          // 雨伞
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M158 206 q82 -118 164 0 q-41 -16 -82 0 q-41 -16 -82 0Z" fill="#E97762"/>' +
          '<path d="M158 206 q41 -16 82 0 q41 -16 82 0" fill="none" stroke="#C95B49" stroke-width="3"/>' +
          '<path d="M240 148 v104 q0 14 14 14 q12 0 12 -12" fill="none" stroke="#8A6349" stroke-width="6" stroke-linecap="round"/>' +
          '</g>' +
          // 雨滴落在伞上
          '<circle cx="212" cy="128" r="3" fill="#FFF" opacity=".8"/><circle cx="276" cy="116" r="3" fill="#FFF" opacity=".8"/>' +
          tag('记得带伞', '#F0F7FC')
        );
      }
    },

    festival_dragon: {
      name: '端午粽香',
      words: ['端午', '粽子', '艾草', '菖蒲', '龙舟', '香囊', '雄黄', '屈原', '五彩绳'],
      svg: function () {
        var i = 'dw';
        return frame(i, '#EAF7E8', '#D8EED4',
          cloud(396, 60, 0.6) + spark(76, 62, 7) +
          // 门框 + 艾草
          '<rect x="34" y="30" width="22" height="230" rx="6" fill="#C5885B"/>' +
          '<rect x="424" y="30" width="22" height="230" rx="6" fill="#C5885B"/>' +
          '<path d="M46 60 l-14 56 M46 60 l16 54 M46 60 l2 60 M46 60 l-20 34" stroke="#5FA35B" stroke-width="6" stroke-linecap="round"/>' +
          leaf(24, 102, 13, -38, '#6FB568') + leaf(60, 98, 13, 38, '#6FB568') +
          leaf(36, 118, 11, -20, '#83C77B') + '<path d="M424 60 l-12 46 M424 60 l10 44" stroke="#5FA35B" stroke-width="5" stroke-linecap="round"/>' +
          table(218, i) +
          // 盘子与粽子（带十字捆绳和粽叶脉纹）
          '<ellipse cx="240" cy="242" rx="112" ry="16" fill="#FFFDF8" stroke="#E4DDD0" stroke-width="3"/>' +
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M168 226 l44 -68 l44 68 q-44 18 -88 0Z" fill="#6DAE66"/>' +
          '<path d="M212 158 v72 M168 226 q44 16 88 0" fill="none" stroke="#4E8D4B" stroke-width="3"/>' +
          '<path d="M184 210 l56 -32 M240 210 l-56 -32" fill="none" stroke="#8CCB82" stroke-width="2.5" opacity=".75"/>' +
          '<path d="M190 196 q22 12 44 0 M194 214 q18 9 36 0" fill="none" stroke="#F4E1A6" stroke-width="4"/>' +
          '<path d="M246 228 l38 -58 l38 58 q-38 16 -76 0Z" fill="#7BC172"/>' +
          '<path d="M284 170 v58 M246 228 q38 16 76 0" fill="none" stroke="#57964F" stroke-width="3"/>' +
          '<path d="M260 214 q24 10 48 0" fill="none" stroke="#F4E1A6" stroke-width="4"/>' +
          '</g>' +
          // 香囊与流苏
          '<g filter="url(#sh' + i + ')">' +
          '<circle cx="402" cy="206" r="22" fill="#E66C5A"/>' +
          '<path d="M402 184 l0 -16" stroke="#F4C05E" stroke-width="3"/>' +
          '<path d="M390 206 q12 8 24 0" fill="none" stroke="#F9D68A" stroke-width="3"/>' +
          '<path d="M402 228 v14 M396 228 l-4 12 M408 228 l4 12" stroke="#F4C05E" stroke-width="2.5" stroke-linecap="round"/>' +
          '</g>' +
          tag('端午安康', '#F3FBEF')
        );
      }
    },

    festival_spring: {
      name: '春节团圆',
      words: ['春节', '过年', '新年', '年夜饭', '红包', '灯笼', '春联', '爆竹', '团圆饭', '拜年', '元宵'],
      svg: function () {
        var i = 'sp2';
        return frame(i, '#FCE3DC', '#F8C9B8',
          // 灯笼
          '<path d="M96 20 v28 M384 20 v28" stroke="#C85B44" stroke-width="3"/>' +
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="96" cy="68" rx="28" ry="34" fill="#E44F3E"/>' +
          '<ellipse cx="384" cy="68" rx="28" ry="34" fill="#E44F3E"/>' +
          '<rect x="82" y="34" width="28" height="8" rx="3" fill="#F4C05E"/><rect x="370" y="34" width="28" height="8" rx="3" fill="#F4C05E"/>' +
          '<rect x="82" y="100" width="28" height="8" rx="3" fill="#F4C05E"/><rect x="370" y="100" width="28" height="8" rx="3" fill="#F4C05E"/>' +
          '<path d="M96 108 v22 M384 108 v22" stroke="#F4C05E" stroke-width="4"/>' +
          '</g>' +
          spark(240, 56, 10, '#F4C05E') + spark(312, 88, 6, '#F4C05E') +
          table(210, i) +
          // 圆桌年夜饭：鱼（年年有余）+ 饺子 + 青菜
          '<ellipse cx="240" cy="222" rx="128" ry="38" fill="#FFF7E8" stroke="#E4C6A4" stroke-width="3"/>' +
          '<ellipse cx="240" cy="220" rx="104" ry="28" fill="#FBE8CF"/>' +
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="204" cy="214" rx="38" ry="17" fill="#D96E4A"/>' +
          '<path d="M166 214 l-18 -12 l4 12 l-4 12Z" fill="#C85B3B"/>' +
          '<path d="M188 202 q14 12 28 0 M188 226 q14 -12 28 0" fill="none" stroke="#F5B88A" stroke-width="2.5"/>' +
          '<circle cx="230" cy="210" r="2.6" fill="#5A3B2E"/>' +
          '<ellipse cx="286" cy="220" rx="30" ry="15" fill="#FFFDF8" stroke="#E7D5BC" stroke-width="2"/>' +
          '<path d="M268 218 q6 -10 12 0 q6 -10 12 0 q6 -10 12 0" fill="none" stroke="#E8CFA8" stroke-width="2.5"/>' +
          '<circle cx="240" cy="234" r="12" fill="#7DBA6E"/><circle cx="254" cy="236" r="10" fill="#94CC84"/>' +
          '</g>' +
          // 红包
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="330" y="236" width="54" height="38" rx="5" fill="#E44F3E"/>' +
          '<path d="M330 244 q27 14 54 0" fill="none" stroke="#F6C766" stroke-width="3"/>' +
          '<circle cx="357" cy="256" r="8" fill="#F6C766"/>' +
          '</g>' +
          tag('新春团圆', '#FFF5EF')
        );
      }
    },

    festival_midautumn: {
      name: '中秋赏月',
      words: ['中秋', '月饼', '赏月', '月亮', '桂花', '团圆', '嫦娥'],
      svg: function () {
        var i = 'ma';
        return frame(i, '#31466B', '#5B6E93',
          '<circle cx="348" cy="84" r="46" fill="#FFF2C4"/>' +
          '<circle cx="332" cy="72" r="11" fill="#F5E1A8" opacity=".7"/>' +
          '<circle cx="364" cy="98" r="8" fill="#F5E1A8" opacity=".6"/>' +
          spark(120, 60, 6, '#FFF0B8') + spark(220, 96, 5, '#FFF0B8') + spark(424, 148, 5, '#FFF0B8') +
          // 远山
          '<path d="M0 224 Q110 168 220 214 Q340 162 480 216 L480 300 L0 300Z" fill="#3F5478"/>' +
          table(228, 'mt' + i).replace('url(#woodmt' + i + ')', '#8A5D44') +
          // 月饼
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="176" cy="246" rx="46" ry="20" fill="#D9994F"/>' +
          '<ellipse cx="176" cy="238" rx="46" ry="20" fill="#F0B96B"/>' +
          '<ellipse cx="176" cy="238" rx="32" ry="13" fill="none" stroke="#C9863E" stroke-width="2"/>' +
          '<text x="176" y="243" text-anchor="middle" font-size="13" font-weight="bold" fill="#A86B2E" font-family="sans-serif">团圆</text>' +
          '<ellipse cx="284" cy="250" rx="42" ry="18" fill="#E8AC5D"/>' +
          '</g>' +
          // 桂花枝
          '<path d="M32 210 q40 -44 96 -64" fill="none" stroke="#6C523F" stroke-width="5" stroke-linecap="round"/>' +
          '<g fill="#F6CA6B"><circle cx="70" cy="174" r="4"/><circle cx="88" cy="160" r="4"/><circle cx="108" cy="152" r="4"/><circle cx="96" cy="180" r="4"/></g>' +
          tag('中秋月圆', '#FFF8E8')
        );
      }
    },

    safety_scam: {
      name: '防骗提醒',
      words: ['诈骗', '骗子', '中奖', '转账', '验证码', '冒充', '链接', '不要信', '骗钱', '银行卡', '安全', '公安', '反诈'],
      svg: function () {
        var i = 'sc';
        return frame(i, '#FFF1E6', '#FCE0CE',
          spark(82, 62, 8, '#EF8F5A') + spark(408, 112, 6, '#EF8F5A') +
          // 手机
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="156" y="52" width="168" height="214" rx="24" fill="#4B5A70"/>' +
          '<rect x="168" y="66" width="144" height="184" rx="14" fill="#FFFDF8"/>' +
          '<circle cx="240" cy="256" r="5" fill="#9AA6B8"/>' +
          '</g>' +
          // 伪装的来电/中奖气泡
          '<rect x="184" y="90" width="112" height="30" rx="12" fill="#F6D5C4"/>' +
          '<text x="240" y="110" text-anchor="middle" font-size="13" font-weight="bold" fill="#A84E33" font-family="sans-serif">恭喜您中奖啦</text>' +
          '<rect x="184" y="132" width="112" height="30" rx="12" fill="#F6D5C4"/>' +
          '<text x="240" y="152" text-anchor="middle" font-size="13" font-weight="bold" fill="#A84E33" font-family="sans-serif">请先交手续费</text>' +
          // 红色禁止盾牌
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M350 140 l52 -20 l52 20 v46 q0 48 -52 70 q-52 -22 -52 -70Z" fill="#E05B4B"/>' +
          '<path d="M350 140 l52 -20 l52 20 v46 q0 48 -52 70 q-52 -22 -52 -70Z" fill="none" stroke="#FFF" stroke-width="4" opacity=".7"/>' +
          '<path d="M376 164 l52 56 M428 164 l-52 56" stroke="#FFF" stroke-width="9" stroke-linecap="round"/>' +
          '</g>' +
          // 盾牌上的勾/警示
          '<text x="112" y="188" text-anchor="middle" font-size="44" font-family="sans-serif">⚠️</text>' +
          tag('防骗要记牢', '#FFF7F2')
        );
      }
    },

    safety_home: {
      name: '居家安全',
      words: ['煤气', '燃气', '用火', '关火', '插座', '用电', '防滑', '摔倒', '烫伤', '安全', '厨房', '防火', '热水'],
      svg: function () {
        var i = 'hm';
        return frame(i, '#FFF4E6', '#FBE3C8',
          cloud(388, 58, 0.6) +
          table(216, i) +
          // 燃气灶 + 锅
          '<rect x="72" y="192" width="164" height="42" rx="10" fill="#D9DDE2" stroke="#B7BFC8" stroke-width="3"/>' +
          '<circle cx="154" cy="192" r="34" fill="#4D5765"/>' +
          '<path d="M112 174 q42 -14 84 0 l-8 -24 q-34 -10 -68 0Z" fill="#8B96A4"/>' +
          // 火焰（已关小火苗示意）
          '<path d="M154 186 q-12 -16 0 -30 q12 14 0 30Z" fill="#F29B4B"/>' +
          // 水龙头 + 水滴
          '<path d="M332 106 h48 v18 q0 14 -14 14 h-20" fill="none" stroke="#8CAEC4" stroke-width="10" stroke-linecap="round"/>' +
          '<path d="M346 144 q-6 14 0 20 q6 -6 0 -20Z" fill="#69B5DE"/>' +
          // 安全提示牌
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="294" y="182" width="128" height="70" rx="14" fill="#FFFDF8" stroke="#E6C8A8" stroke-width="3"/>' +
          '<circle cx="326" cy="217" r="19" fill="#F4C05E"/>' +
          '<text x="326" y="225" text-anchor="middle" font-size="22" font-weight="bold" fill="#8A5A28" font-family="sans-serif">!</text>' +
          '<text x="356" y="214" font-size="14" font-weight="bold" fill="#9A5B2E" font-family="sans-serif">人走关火</text>' +
          '<text x="356" y="234" font-size="14" font-weight="bold" fill="#9A5B2E" font-family="sans-serif">关电关气</text>' +
          '</g>' +
          tag('居家安全', '#FFF8ED')
        );
      }
    },

    plant: {
      name: '花草园艺',
      words: ['花', '草', '盆栽', '种花', '种菜', '浇水', '植物', '叶子', '盆景', '养花', '发芽'],
      svg: function () {
        var i = 'pl';
        return frame(i, '#EDF8E6', '#D8EFCB',
          '<circle cx="396" cy="68" r="28" fill="#FAD584" opacity=".9"/>' + cloud(96, 62, 0.65) +
          table(222, i) +
          // 花盆
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M184 206 h112 l-14 60 h-84Z" fill="#D8895E"/>' +
          '<rect x="176" y="196" width="128" height="16" rx="6" fill="#E89F71"/>' +
          // 枝干与叶
          '<path d="M240 196 q-8 -62 -34 -96 M240 196 q10 -70 40 -106 M240 196 l2 -120" fill="none" stroke="#5F9B56" stroke-width="6" stroke-linecap="round"/>' +
          leaf(200, 128, 26, -30, '#6FB668') + leaf(278, 116, 28, 30, '#7DC474') +
          leaf(212, 160, 22, -15, '#86CA7A') + leaf(268, 158, 22, 18, '#6DB365') +
          leaf(242, 96, 22, -75, '#8BD07E') +
          // 花朵
          '<g><circle cx="204" cy="100" r="12" fill="#F28EA4"/><circle cx="204" cy="100" r="5" fill="#FFE08A"/>' +
          '<circle cx="282" cy="88" r="13" fill="#F6B35E"/><circle cx="282" cy="88" r="5" fill="#FFF0B8"/>' +
          '<circle cx="242" cy="70" r="11" fill="#F28EA4"/><circle cx="242" cy="70" r="4" fill="#FFE08A"/></g>' +
          '</g>' +
          // 洒水壶
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="356" y="204" width="56" height="44" rx="10" fill="#79B7D4"/>' +
          '<path d="M356 216 l-26 -16" stroke="#79B7D4" stroke-width="8" stroke-linecap="round"/>' +
          '<path d="M412 214 q22 0 18 22" fill="none" stroke="#79B7D4" stroke-width="7" stroke-linecap="round"/>' +
          '</g>' +
          tag('花草园艺', '#F4FCEE')
        );
      }
    },

    animal: {
      name: '小猫小狗',
      words: ['猫', '狗', '宠物', '小狗', '小猫', '鸟', '动物', '养狗', '养猫', '喂养', '兔子'],
      svg: function () {
        var i = 'an';
        return frame(i, '#FFF5E8', '#FCE4CE',
          spark(86, 60, 8) + spark(410, 82, 6) +
          table(224, i) +
          // 小猫
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="162" cy="212" rx="48" ry="40" fill="#F2B36B"/>' +
          '<circle cx="162" cy="158" r="38" fill="#F7C684"/>' +
          '<path d="M132 136 l-6 -32 l26 16Z M192 136 l6 -32 l-26 16Z" fill="#F2B36B"/>' +
          '<circle cx="148" cy="156" r="3.5" fill="#5A3B2E"/><circle cx="176" cy="156" r="3.5" fill="#5A3B2E"/>' +
          '<path d="M156 168 l6 5 l6 -5" fill="none" stroke="#C8735B" stroke-width="2.5" stroke-linecap="round"/>' +
          '<path d="M212 206 q40 -20 34 -54" fill="none" stroke="#F2B36B" stroke-width="14" stroke-linecap="round"/>' +
          '</g>' +
          // 小狗
          '<g filter="url(#sh' + i + ')">' +
          '<ellipse cx="328" cy="214" rx="52" ry="38" fill="#E6C8A2"/>' +
          '<circle cx="328" cy="158" r="36" fill="#F0D8B6"/>' +
          '<ellipse cx="296" cy="160" rx="13" ry="24" transform="rotate(-18 296 160)" fill="#C49568"/>' +
          '<ellipse cx="360" cy="160" rx="13" ry="24" transform="rotate(18 360 160)" fill="#C49568"/>' +
          '<circle cx="316" cy="156" r="3.5" fill="#5A3B2E"/><circle cx="340" cy="156" r="3.5" fill="#5A3B2E"/>' +
          '<ellipse cx="328" cy="170" rx="6" ry="4" fill="#5A3B2E"/>' +
          '<path d="M322 179 q6 6 12 0" fill="none" stroke="#B9705B" stroke-width="2.5" stroke-linecap="round"/>' +
          '</g>' +
          tag('萌宠相伴', '#FFF8ED')
        );
      }
    },

    family: {
      name: '家人团圆',
      words: ['家人', '孙子', '孙女', '儿女', '儿子', '女儿', '想念', '团圆', '生日', '家庭', '老伴', '照片', '祝福'],
      svg: function () {
        var i = 'fm';
        return frame(i, '#FFF0E2', '#FADCC8',
          '<circle cx="240" cy="104" r="64" fill="#FFE4C4" opacity=".75"/>' + spark(88, 68, 8) + spark(396, 70, 8) +
          // 相框
          '<g filter="url(#sh' + i + ')">' +
          '<rect x="126" y="48" width="228" height="186" rx="16" fill="#FFFDF8" stroke="#E4B98F" stroke-width="8"/>' +
          '<rect x="146" y="68" width="188" height="146" rx="8" fill="#FFF4E6"/>' +
          '</g>' +
          // 相框里的祖孙三人
          elder(192, 148, 0.82, '#E58A68') +
          elder(288, 148, 0.82, '#7DB4C9') +
          '<g transform="translate(240,172) scale(0.62)">' +
          '<path d="M-22 62 Q-26 18 0 14 Q26 18 22 62Z" fill="#F3B95E"/>' +
          '<circle cx="0" cy="-8" r="24" fill="#F6D3B4"/>' +
          '<path d="M-22 -12 Q-18 -34 0 -34 Q20 -34 22 -12 Q10 -20 0 -20 Q-12 -20 -22 -12Z" fill="#5A3B2E"/>' +
          '<circle cx="-8" cy="-6" r="2.5" fill="#5A3B2E"/><circle cx="8" cy="-6" r="2.5" fill="#5A3B2E"/>' +
          '<path d="M-7 6 Q0 13 7 6" fill="none" stroke="#B96A55" stroke-width="2.4" stroke-linecap="round"/>' +
          '</g>' +
          // 爱心
          '<path d="M400 208 c-7 -11 -23 -5 -23 8 c0 9 15 18 23 23 c8 -5 23 -14 23 -23 c0 -13 -16 -19 -23 -8Z" fill="#E97A72"/>' +
          tag('一家团圆', '#FFF7EF')
        );
      }
    },

    general: {
      name: '知识讲解',
      words: ['为什么', '怎么', '啥子', '意思', '知识', '常识', '科普', '历史', '地理', '是什么', '了解', '讲究'],
      svg: function () {
        var i = 'gn';
        return frame(i, '#F1F4FF', '#E0E8FB',
          cloud(400, 64, 0.65) + spark(80, 58, 8, '#8AA8E8') + spark(378, 152, 6, '#F4C05E') +
          table(222, i) +
          // 打开的书
          '<g filter="url(#sh' + i + ')">' +
          '<path d="M100 202 q70 -30 140 -6 q70 -24 140 6 l-12 38 q-64 -22 -128 0 q-64 -22 -128 0Z" fill="#FFFDF8" stroke="#C9D5EE" stroke-width="3"/>' +
          '<path d="M240 196 v44" stroke="#C9D5EE" stroke-width="3"/>' +
          '<g stroke="#DDE4F4" stroke-width="3" stroke-linecap="round">' +
          '<path d="M126 208 h80 M126 220 h70 M274 208 h80 M274 220 h70"/></g>' +
          // 灯泡
          '<circle cx="240" cy="112" r="38" fill="#FFE08A"/>' +
          '<path d="M222 142 h36 l-4 14 h-28Z" fill="#E7B663"/>' +
          '<rect x="228" y="158" width="24" height="8" rx="4" fill="#C99A4E"/>' +
          '<path d="M226 108 q6 -18 22 -14" fill="none" stroke="#FFF" stroke-width="5" stroke-linecap="round" opacity=".8"/>' +
          '<g stroke="#F4C05E" stroke-width="4" stroke-linecap="round">' +
          '<path d="M240 58 v-12 M192 78 l-10 -10 M288 78 l10 -10 M182 112 h-12 M298 112 h12"/></g>' +
          '</g>' +
          // 放大镜
          '<g filter="url(#sh' + i + ')">' +
          '<circle cx="368" cy="192" r="28" fill="#DCEBFF" fill-opacity=".7" stroke="#7E9DD8" stroke-width="7"/>' +
          '<path d="M388 212 l28 28" stroke="#7E9DD8" stroke-width="10" stroke-linecap="round"/>' +
          '</g>' +
          tag('皓皓讲知识', '#F6F8FF')
        );
      }
    }
  };

  /* ---------- 把 SVG 转成安全 data URL（本地零网络） ---------- */
  var CACHE = {};
  function dataUrl(key) {
    if (!LIB[key]) return '';
    if (!CACHE[key]) {
      try { CACHE[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(LIB[key].svg()); }
      catch (e) { return ''; }
    }
    return CACHE[key];
  }

  /* ---------- 解析并剥离【配图建议：...】 ---------- */
  var RE_SUGGEST = /【配图建议[:：]\s*([^】]{2,160})】\s*/g;
  function stripSuggestion(text) {
    var s = String(text || '');
    var cap = '', m;
    RE_SUGGEST.lastIndex = 0;
    while ((m = RE_SUGGEST.exec(s)) !== null) { if (!cap) cap = m[1].trim(); }
    return { text: s.replace(RE_SUGGEST, '').replace(/\n{3,}/g, '\n\n').trim(), caption: cap };
  }

  /* ---------- 关键词打分选图（长词优先，避免「姜汤」+「汤」重复计分误判成汤羹） ---------- */
  function score(key, text) {
    var s = String(text || ''), n = 0, words = LIB[key].words.slice().sort(function (a, b) { return b.length - a.length; });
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

  /* 判断是不是「认真回答」而非闲聊（避免闲聊硬塞图） */
  function isInformative(hasCaption, question, reply) {
    if (hasCaption) return true;
    var r = String(reply || ''), q = String(question || '');
    // 明确表达「没查到/不晓得」的短答不硬塞图（比如查不到天气却配晴天图，属于图不对文）
    if (r.length < 120 && /(查不到|没查到|查不得|不晓得|不知道|不清楚|看窗外|看哈窗外)/.test(r)) return false;
    if (r.length >= 110 && /(：|:|\n\s*\d+[.、]|第一|首先|其次|注意|建议|可以|要|莫|不要)/.test(r)) return true;
    if (/(咋个做|怎么做|怎么办|咋个办|是什么|啥子意思|为什么|为啥|注意|讲究|多少|能不能|可不可以|能不能吃|血压|感冒|天气|端午|春节|中秋|诈骗|中奖)/.test(q)) return true;
    return false;
  }

  /* ---------- 生成气泡内的图文卡片 HTML ---------- */
  function render(reply, hintKey, question) {
    var parsed = stripSuggestion(reply);
    var informative = isInformative(!!parsed.caption, question, parsed.text);
    var key = informative ? pick(hintKey, parsed.caption, question, parsed.text) : '';
    if (!key || !LIB[key]) return { text: parsed.text, html: '' };
    var cap = parsed.caption || (LIB[key].name + '示意图');
    if (cap.length > 68) cap = cap.slice(0, 66) + '…';
    var src = dataUrl(key);
    if (!src) return { text: parsed.text, html: '' };
    var html = '<div class="ns-illu-card" data-illu-key="' + key + '" style="margin-top:12px;padding-top:11px;border-top:1px dashed rgba(168,113,75,.35)">' +
      '<img class="ns-illu-img" data-illu="1" src="' + src + '" alt="' + esc(cap) + '" data-cap="' + esc(cap) + '" ' +
        'style="display:block;width:100%;max-width:320px;height:auto;border-radius:14px;border:2px solid #FFF7EC;' +
        'box-shadow:0 4px 14px rgba(90,60,30,.16);cursor:pointer;-webkit-tap-highlight-color:transparent">' +
      '<div class="ns-illu-cap" style="margin-top:8px;font-size:13px;line-height:1.5;color:#A9714B;font-weight:700;' +
        'display:flex;align-items:flex-start;gap:6px;flex-wrap:wrap">' +
        '<span class="ns-illu-badge" style="display:inline-block;background:#FFF0D9;color:#B96A2E;border-radius:10px;' +
        'padding:2px 7px;font-size:12px;font-weight:800;flex-shrink:0">🖼️ 图文讲解</span>' + esc(cap) + '</div>' +
      '</div>';
    return { text: parsed.text, html: html, key: key, caption: cap };
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  /* ---------- 点击插图：全屏放大（不提供保存 SVG，避免相册存不下） ---------- */
  var box = null;
  function closeBox() { if (box) { box.style.display = 'none'; } }
  function openBox(src, cap) {
    if (!box) {
      box = document.createElement('div');
      box.id = 'ns-illu-lightbox';
      box.style.cssText = 'position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,.9);display:none;' +
        'flex-direction:column;align-items:center;justify-content:center;padding:18px;';
      box.innerHTML = '<div id="ns-illu-lb-cap" style="color:#fff;font-size:15px;line-height:1.5;text-align:center;' +
        'margin-bottom:14px;max-width:92vw;"></div>' +
        '<img id="ns-illu-lb-img" alt="讲解配图" style="max-width:94vw;max-height:72vh;border-radius:14px;' +
        'box-shadow:0 8px 36px rgba(0,0,0,.5);">' +
        '<div style="color:rgba(255,255,255,.65);font-size:13px;margin-top:16px;">点空白处关闭</div>';
      document.body.appendChild(box);
      box.addEventListener('click', function (e) { if (e.target === box) closeBox(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeBox(); });
    }
    var img = document.getElementById('ns-illu-lb-img');
    var capEl = document.getElementById('ns-illu-lb-cap');
    if (img) img.src = src;
    if (capEl) capEl.textContent = cap || '';
    box.style.display = 'flex';
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var img = t.closest('img[data-illu="1"]');
    if (!img) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openBox(img.getAttribute('src'), img.getAttribute('data-cap') || '');
  }, true);

  global.ChatIllustration = {
    LIB: LIB,
    keys: Object.keys(LIB),
    dataUrl: dataUrl,
    stripSuggestion: stripSuggestion,
    pick: pick,
    render: render,
    open: openBox,
    close: closeBox
  };
})(window);
