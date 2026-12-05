/* ============================================================
   音素级口型绑定引擎 (viseme lip-sync)
   ------------------------------------------------------------
   原理：文本 -> 逐字拼音口型码 -> 时间轴 -> 切换口型图。
   口型图来自同一男孩基准图派生的 8 张图（仅嘴部不同），
   所以切换时身体姿势一致、只有嘴在动，实现"口型对准发音"。
   依赖：js/viseme-map.js (window.VISEME_MAP)
   ============================================================ */
(function(global){
'use strict';

const IMG = {
  M:'assets/viseme/viseme_M.png',   // 闭唇 b/p/m
  f:'assets/viseme/viseme_f.png',   // 咬唇 f
  b:'assets/viseme/viseme_big.png', // 大张 a/ang/ao
  a:'assets/viseme/viseme_a.png',   // 啊 a
  e:'assets/viseme/viseme_e.png',   // 扁嘴 e
  i:'assets/viseme/viseme_i.png',   // 展唇 i
  o:'assets/viseme/viseme_o.png',   // 圆唇 o
  u:'assets/viseme/viseme_u.png'    // 噘嘴 u
};
// 标点停顿
const PAUSE = {'，':260,'。':380,'？':380,'！':380,'、':180,'；':300,'：':240,'\n':300,',':220,'.':340,'?':340,'!':340};
const isPunct = ch => /[，。？！、；：,.\?!\s\n]/.test(ch);

let timer=null, raf=null, running=false, seq=[], idx=0, onDone=null;

// 生成时间轴：[{code, dur}, ...]
function buildTimeline(text, speed){
  // speed: 1慢 2正常；每字基准时长(ms)
  const perChar = speed===1?300:210;
  const map = global.VISEME_MAP;
  const out=[{code:'M',dur:160}]; // 起手闭唇
  for(const ch of String(text||'')){
    if(isPunct(ch)){
      out.push({code:'M', dur: PAUSE[ch]||220});
      continue;
    }
    let code=null;
    if(map && typeof map.get==='function') code=map.get(ch);
    if(!code){
      // 数字/字母/未知：用中性口型
      if(/[0-9a-zA-Z]/.test(ch)) code='e';
      else code='M';
    }
    // 合并连续相同口型，避免抽搐；但每 3 字强制一个闭唇过渡更自然
    const last=out[out.length-1];
    if(last.code===code) last.dur+=perChar;
    else out.push({code, dur:perChar});
  }
  out.push({code:'M', dur:220}); // 收尾闭唇
  return out;
}

function step(){
  if(!running) return;
  if(idx>=seq.length){
    running=false; timer=null;
    if(onDone){ const cb=onDone; onDone=null; cb(); }
    return;
  }
  const node=seq[idx++];
  const img=document.getElementById('baby-expression');
  if(img){ img.src=IMG[node.code]||IMG.M; }
  timer=setTimeout(step, node.dur);
}

const VisemeTalk={
  // 预加载口型图，避免首帧闪烁
  preload(){
    Object.values(IMG).forEach(src=>{ const im=new Image(); im.src=src; });
  },
  // 开始口型动画；opts:{speed, onDone}
  start(text, opts){
    opts=opts||{};
    this.stop();
    seq=buildTimeline(text, opts.speed||2);
    idx=0; running=true; onDone=opts.onDone||null;
    // 立刻显示第一帧
    const img=document.getElementById('baby-expression');
    if(img){ img.classList.remove('hidden'); img.src=IMG[seq[0].code]; }
    step();
  },
  stop(){
    running=false;
    if(timer){ clearTimeout(timer); timer=null; }
    onDone=null;
  },
  isRunning(){ return running; }
};

global.VisemeTalk=VisemeTalk;
})(window);
