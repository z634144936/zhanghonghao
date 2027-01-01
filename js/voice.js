/* ============================================================
   暖孙娃 · 语音能力抽象层 voice.js
   ------------------------------------------------------------
   统一 TTS(朗读) / ASR(识别) 接口，支持多 provider：
   - 'web'       ：浏览器原生 Web Speech API（H5/PWA 默认）
   - 'native'    ：Capacitor 原生插件（APK 里识别率/音色更好），
                   通过 Capacitor 原生桥拿到 NativeVoice 插件代理。
   v26 关键修复：旧版依赖 window.NativeVoice，但 Capacitor 插件
   永远不会自动挂到 window；必须从 Capacitor.registerPlugin /
   Capacitor.Plugins 惰性获取代理，否则真机上语音永远不可用。
   App 层只调 Voice.speak() / Voice.createRecognizer()，不感知底层。
   ============================================================ */
(function(global){
'use strict';

const langMap={'zh-cn':'zh-CN','zh-sc':'zh-CN'};
let provider='web';
let _cachedNative=undefined; // undefined=未探测；null=无原生桥；对象=插件代理

/* 从 Capacitor 原生桥惰性获取 NativeVoice 插件代理。
   v31 终局修复：不再依赖 Capacitor.Plugins.NativeVoice 这个"注入对象"（真机上可能
   未注入），而是用 Capacitor 原生桥最底层的 nativePromise 直接按插件名/方法名调用。
   只要原生桥存在（nativePromise 一定在），就能调到 NativeVoice，绕过所有注入时序问题。
   nativePromise 是 native-bridge.js 无条件定义的核心 API，比注入对象可靠得多。 */
function _directPlugin(C){
  // 用 nativePromise 直调，构造与插件代理等价的对象；不依赖 Plugins 注入
  if(!C || typeof C.nativePromise!=='function') return null;
  const isNative=(typeof C.isNativePlatform==='function'&&C.isNativePlatform())
    || !!(global.androidBridge)
    || (typeof C.getPlatform==='function'&&C.getPlatform()==='android')
    || true; // nativePromise 存在本身就意味着原生桥已注入
  if(!isNative) return null;
  const call=(m,o)=>C.nativePromise('NativeVoice',m,o||{});
  return {
    speak:o=>call('speak',o),
    recognize:o=>call('recognize',o),
    stop:o=>call('stop',o),
    checkAsr:o=>call('checkAsr',o),
    // v38：Capacitor 插件事件带插件名前缀；两种写法都试，确保原生进度能推到面板
    addListener:(event,cb)=>{
      if(!C || typeof C.addListener!=='function') throw new Error('no-add-listener');
      try{ return C.addListener('NativeVoice:'+event,cb); }
      catch(e){ return C.addListener(event,cb); }
    }
  };
}
function getNativePlugin(){
  if(_cachedNative!==undefined && _cachedNative!==null) return _cachedNative;
  try{
    const C=global.Capacitor;
    let p=null;
    // 1) 首选：nativePromise 直调（最底层，最可靠，不依赖注入对象）
    p=_directPlugin(C);
    // 2) 次选：原生注入的插件对象
    if(!p && C && C.Plugins && C.Plugins.NativeVoice &&
       typeof C.Plugins.NativeVoice.recognize==='function'){
      p=C.Plugins.NativeVoice;
    }
    // 3) registerPlugin 兜底
    if(!p && C && typeof C.registerPlugin==='function'){
      try{ p=C.registerPlugin('NativeVoice'); }catch(e){}
    }
    if(!p) p=global.NativeVoice||null;
    _cachedNative=(p && typeof p.speak==='function' && typeof p.recognize==='function')?p:null;
  }catch(e){
    _cachedNative=null;
  }
  return _cachedNative;
}

/* Capacitor 原生桥接是否就绪 */
function nativeReady(){ return !!getNativePlugin(); }
function currentProvider(){ return nativeReady()?'native':provider; }
function setProvider(p){ if(['web','native'].indexOf(p)>=0) provider=p; }

/* ============================================================
   v50：四川话用词转换（川普版，不依赖方言音库授权）
   ------------------------------------------------------------
   仅在用户选择"四川话"(zh-sc)时，把【朗读出去的文本】转成四川口语
   用词，再交给讯飞普通话音色朗读；界面气泡仍显示原文，老人看得懂。
   规则：长词优先、只替换口语高频词、避开固定搭配/人名，保证通顺。
   ============================================================ */
/* 严格按"长词/特殊搭配在前"排序，避免短词抢先替换破坏语义（如 很好吃→好得很吃）。 */
/* v99：在已授权讯飞「川妹子」四川话真人音库基础上，把朗读文本进一步润成地道川话口语。
   长词/固定搭配在前，只替换日常高频口语，避开人名、地址与严肃医嘱，保证通顺自然。 */
const SC_WORDS=[
  // —— 先保护带"很好/非常"的特殊搭配与整句（最长优先）——
  ['非常好吃','巴适惨了'],['很好吃','好吃惨了'],['非常好玩','好耍惨了'],['很好玩','好耍惨了'],
  ['非常好','巴适得很'],['太好了','巴适惨了'],['好极了','巴适惨了'],['特别好','巴适得很'],
  ['不知怎么','不晓得咋个'],['为什么呢','为啥子喃'],['怎么回事','咋个回事'],
  ['吃过饭了吗','吃过饭没得'],['吃饭了吗','吃饭没得'],['吃了饭没有','吃过饭没得'],
  ['注意身体哦','保重身体哦'],['注意身体','保重身体哦'],['保重身体','保重身体'],['多穿点衣服','多穿点衣裳哦'],
  ['不着急','莫慌嘛'],['别担心','莫担心噻'],['没关系','莫得事'],['没问题','莫得问题'],
  // —— 疑问/指代 ——
  ['干什么','做啥子'],['怎么样','咋个样'],['为什么','为啥子'],['在哪里','在哪儿'],
  ['多少钱','好多钱'],['现在','这会儿'],['怎么','咋个'],['什么','啥子'],['干嘛','做啥'],
  ['这里','这儿'],['那里','那儿'],['多少','好多'],
  // —— 否定/判断 ——
  ['不知道','不晓得'],['不可以','要不得'],['没有','没得'],['知道','晓得'],
  ['不行','要不得'],['没事','莫得事'],
  // —— 状态/评价 ——
  ['漂亮','巴适'],['好看','安逸'],['可爱','乖'],['很好','好得很'],['不错','巴适'],
  ['舒服','安逸'],['高兴','开心'],['谢谢','多谢'],['麻烦你','麻烦你哦'],
  // —— 日常动作/称呼/语气 ——
  ['出去玩','出去耍'],['摆龙门阵','摆龙门阵'],['玩耍','耍'],['聊天','摆龙门阵'],
  ['散步','遛弯'],['孙子','孙娃儿'],['孩子','娃儿'],['小孩','娃儿'],
  ['快点','搞快点'],['慢点','慢些'],['记得','记到'],['别忘了','莫忘到'],
  ['一起','一路'],['等一下','等一哈'],['稍微','稍微'],['自己','自家']
];
function toSichuanDialect(text){
  let s=String(text==null?'':text);
  // 保护：纯数字/不含中文的直接返回，避免误伤坐标、号码等
  if(!/[\u4e00-\u9fa5]/.test(s)) return s;
  for(let i=0;i<SC_WORDS.length;i++){
    const p=SC_WORDS[i];
    if(p[0]===p[1]) continue;           // 相同词跳过（占位/保护项）
    if(s.indexOf(p[0])>=0) s=s.split(p[0]).join(p[1]);
  }
  return s;
}
/* 供 App 层复用（口型按原文即可，这里导出便于诊断） */
function dialectText(text,lang){ return lang==='zh-sc'?toSichuanDialect(text):String(text==null?'':text); }

/* ============================================================
   v100：情感韵律分析 —— "根据文字有感情地读"
   ------------------------------------------------------------
   讯飞标准 /v2/tts 无独立 emotion 字段，但 speed/pitch/volume
   实测均真实生效（不同值音频哈希与时长不同）。这里按标点切句，
   再按语义情绪（祝福/夸赞/关切/安慰/疑问/亲昵）给每句分配语速、
   音高、音量与句间停顿，交给原生逐句合成拼接，形成抑扬顿挫。
   ============================================================ */
const EMOTION_RULES=[
  {id:'bless',  re:/(新年|生日|恭喜|祝你|快乐|吉祥|安康|万事如意|身体健康)/,
                d:{speed:+3,pitch:+8,volume:+6},pause:240},
  {id:'praise', re:/(巴适|安逸|好吃惨了|好耍惨了|太好了|好极了|真棒|厉害|漂亮|乖惨|[！!])/,
                d:{speed:+5,pitch:+10,volume:+6},pause:230},
  {id:'care',   re:/(保重|注意身体|多穿|多喝|别担心|莫担心|别着急|莫慌|慢慢|小心|早点休息|吃饭没得|吃过饭|吃饭了吗|照顾好)/,
                d:{speed:-9,pitch:-4,volume:-3},pause:220},
  {id:'comfort',re:/(没事|莫得事|没关系|别怕|莫怕|不要紧|放心)/,
                d:{speed:-6,pitch:-2,volume:-2},pause:200},
  {id:'ask',    re:/([？?])|([吗呢][，。！!]?$)|^(啥子|咋个|为什么|为啥子|在哪|有没有|是不是)/,
                d:{speed:-2,pitch:+7,volume:+2},pause:250},
  {id:'dear',   re:/(孙娃儿|乖孙|想你|亲亲|宝贝|娃儿|爷爷|奶奶|外公|外婆)/,
                d:{speed:-3,pitch:+5,volume:+1},pause:180}
];
function emoClamp(v,lo,hi){ return v<lo?lo:(v>hi?hi:Math.round(v)); }
function emotionOf(s){
  for(let i=0;i<EMOTION_RULES.length;i++) if(EMOTION_RULES[i].re.test(s)) return EMOTION_RULES[i];
  return null;
}
function analyzeEmotion(text,baseSpeed){
  const src=String(text==null?'':text).trim();
  if(!src) return [];
  const base=(typeof baseSpeed==='number'&&isFinite(baseSpeed))?baseSpeed:49;
  let parts=src.match(/[^。！？!?；;…]+[。！？!?；;…]*/g);
  if(!parts||!parts.length) parts=[src];
  // 单句过长时在逗号处轻拆，最多 4 段，平衡情感起伏与合成延迟
  if(parts.length===1&&parts[0].length>24){
    const c=parts[0].replace(/([，,])/g,'$1\n').split('\n').map(x=>x.trim()).filter(Boolean);
    if(c.length>=2&&c.length<=4) parts=c;
  }
  parts=parts.slice(0,4);
  const out=[];
  for(let i=0;i<parts.length;i++){
    const t=parts[i].trim();
    if(!t) continue;
    const emo=emotionOf(t);
    const d=emo?emo.d:{speed:0,pitch:0,volume:0};
    // 疑问/感叹句尾略扬，陈述句尾微收，读出轻重起伏
    const tail=/[？?！!]$/.test(t)?4:(/[。；;]$/.test(t)?-3:0);
    out.push({
      text:t,
      speed:emoClamp(base+(d.speed||0),18,85),
      // v101：默认男孩音色用青年男声「许久」，音高基准略抬到 54 让听感更清亮少年
      pitch:emoClamp(54+(d.pitch||0)+tail,22,80),
      volume:emoClamp(50+(d.volume||0),22,80),
      pauseMs:emo?emo.pause:(/[，,]$/.test(t)?130:180),
      emo:emo?emo.id:'plain'
    });
  }
  return out;
}

/* TTS 朗读：返回 Promise<boolean> */
async function speak(text,opts){
  opts=opts||{};
  const spoken=dialectText(text,opts.lang||'zh-cn'); // v50：川普用词（仅朗读，不改界面）
  const nv=getNativePlugin();
  if(nv){
    try{
      // v100：默认男孩音色(voice:'boy') + 逐句情感韵律分段(segments)，
      //       原生据此合成带语气起伏的音频；仍透传原始 lang 保留扩展能力。
      const rate=opts.speed===1?0.72:(opts.speed===2?1.0:0.85);
      const baseSpeed=emoClamp(Math.round((rate-0.72)/0.28*34)+33,18,85);
      const segments=analyzeEmotion(spoken,baseSpeed);
      await nv.speak({
        text:spoken, lang:opts.lang||'zh-cn',
        voice:opts.voice||'boy',
        segments:segments.length?segments:undefined,
        rate:rate,
        volume:(opts.volume??70)/100
      });
      return true;
    }catch(e){ console.warn('[voice] native speak failed, fallback web',e); }
  }
  if(!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(spoken);
  u.lang=langMap[opts.lang||'zh-cn']||'zh-CN';
  u.rate=opts.speed===1?0.72:(opts.speed===2?1.0:0.85);
  u.pitch=1.05; u.volume=(opts.volume??70)/100;
  const voices=window.speechSynthesis.getVoices();
  const v=voices.find(x=>/zh[-_]?CN|Chinese|中文/i.test(x.lang+' '+x.name));
  if(v) u.voice=v;
  return new Promise(res=>{ u.onend=()=>res(true); u.onerror=()=>res(false); window.speechSynthesis.speak(u); });
}
function stopSpeak(){
  const nv=getNativePlugin();
  if(nv&&typeof nv.stop==='function'){ try{ nv.stop(); }catch(e){} }
  if('speechSynthesis' in window) window.speechSynthesis.cancel();
}

/* Web Speech API 识别器（浏览器/系统 WebView 自带，无需原生插件） */
function makeWebRecognizer(lang,onResult,onError){
  const SR=global.SpeechRecognition||global.webkitSpeechRecognition;
  if(!SR) return null;
  try{
    const r=new SR();
    r.lang=langMap[lang]||'zh-CN';
    r.continuous=false; r.interimResults=false; r.maxAlternatives=1;
    r.onresult=e=>onResult&&onResult(e);
    // v29：统一传 {error:string} 对象，避免 app 层按对象取值时得到 unknown
    r.onerror=e=>onError&&onError({error:(e&&e.error)||'web-asr-error'});
    return r;
  }catch(e){ return null; }
}

/* ASR 语音识别：返回与 Web Speech Recognition 兼容的对象（start/stop/onresult/onerror）
   v28 关键修复：国产 ROM 常无系统语音识别服务，原生 RecognizerIntent 会 reject
   （表现为"没听清"）。这里在原生识别失败时自动降级到 Web Speech API，
   不让一次失败就断掉整条语音链路。 */
function createRecognizer(lang,onResult,onError){
  const nv=getNativePlugin();
  if(nv){
    // v31：原生通道可用就只走原生，真实错误码直接上报，绝不再用 Web Speech 覆盖真相。
    // （前六版正是"原生失败→降级Web Speech→not-allowed"把真实原因藏了起来。）
    let settled=false;   // 是否已出最终结果（成功或失败）
    let stopped=false;   // 用户是否已松手（仅用于防止 stop 前的误触发，不阻止结果）
    const normErr=e=>(typeof e==='string'?e:((e&&(e.error||e.message))||'native-asr-fail'));
    const rec={
      _id:null,
      start(){
        settled=false; stopped=false;
        let guardTimer=null;
        // 20 秒兜底：讯飞 VAD 静默2秒自动结束；若一直无结果给明确超时
        guardTimer=setTimeout(()=>{
          if(settled) return;
          settled=true;
          if(onError) onError({error:'native-timeout'});
        },20000);
        try{
          nv.recognize({lang:langMap[lang]||'zh-CN'})
            .then(ret=>{
              // v34：只要 recognize Promise resolve 就处理结果，不受 stop 影响
              if(settled) return;
              settled=true; clearTimeout(guardTimer);
              const txt=(ret&&typeof ret==='object'&&ret.text)||(typeof ret==='string'?ret:'');
              if(txt&&txt.trim()){ if(onResult) onResult({results:[[{transcript:txt}]]}); }
              else if(onError) onError({error:'native-empty'});
            })
            .catch(err=>{
              if(settled) return;
              settled=true; clearTimeout(guardTimer);
              const em=normErr(err);
              console.warn('[voice] native ASR error',em);
              if(onError) onError({error:em}); // 真实码透传
            });
        }catch(e){
          settled=true; clearTimeout(guardTimer);
          if(onError) onError({error:'native-call-failed'});
        }
      },
      stop(){
        // v34：松手只通知原生"数据传完了"，绝不阻止 recognize 的结果回调
        stopped=true;
        if(typeof nv.stop==='function'){try{nv.stop();}catch(e){}}
      }
    };
    return rec;
  }
  // 无原生桥（纯 H5 站点）才用 Web Speech
  return makeWebRecognizer(lang,onResult,onError);
}

/* app.js 里 onresult 用的是 e.results[0][0].transcript；原生分支上面已包装成同结构 */
global.Voice={speak,stopSpeak,createRecognizer,currentProvider,setProvider,nativeReady,getNativePlugin,toSichuanDialect,dialectText,analyzeEmotion,emotionOf};
})(window);
