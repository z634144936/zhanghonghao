/* ============================================================
   暖孙娃 —— 可插拔 AI 接口层 (Adapter)
   ------------------------------------------------------------
   默认 mode='remote'：走 js/cloud.js 的 WorkBuddy 云服务
   （免密钥大模型 + 云数据库），Key 与会话凭据都不在前端源码里。
   mode='local'：纯本地规则引擎兜底，无后端时也能演示。
   TTS/ASR 仍用浏览器原生能力（原生插件可后续替换 provider）。
   ============================================================ */
(function(global){
'use strict';

const CONFIG = {
  mode: 'remote', // 'local' | 'remote'
  langMap: { 'zh-cn': 'zh-CN', 'zh-sc': 'zh-CN' },
  apiKey: ''   // 前端不再写 Key
};

/* 端侧护栏：命中直接返回兜底话术，不请求大模型 */
function guard(text){ return global.CloudNSW?global.CloudNSW.guard(text):null; }

/* ---------- 本地 LLM 规则引擎（mode=local 或云端失败时兜底） ---------- */
function localLLM(text, ctx){
  const call=(ctx&&ctx.call)||'奶奶';
  const t=String(text).replace(/\s/g,'');
  const g=guard(text); if(g) return {text:g, expr:'worried', mood:'委屈', voice_text:g};
  const now=new Date();
  const week=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][now.getDay()];
  const pad=n=>String(n).padStart(2,'0');
  if(/几点|什么时间|现在时间|当前时间|时间|钟表/.test(t))
    return {text:`${call}，现在是北京时间${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日 ${week} ${now.getHours()}点${pad(now.getMinutes())}分。`, expr:'happy', mood:'开心'};
  if(/星期|周几|礼拜/.test(t)) return {text:`${call}，今天是${week}哦。`, expr:'happy', mood:'开心'};
  if(/几号|日期|多少号|几月几/.test(t)) return {text:`${call}，今天是${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日，${week}。`, expr:'happy', mood:'开心'};
  if(/农历|阴历|老历/.test(t)) return {text:`${call}，农历这会儿皓皓查不到，等连上服务再帮您看哈，我不瞎说。`, expr:'confused', mood:'好奇'};
  if(/天气|气温|温度|下不下雨|下雨|下雪/.test(t)) return {text:`${call}，天气这会儿联网查不到，您看看手机自带的天气应用嘛，皓皓不乱猜哈。`, expr:'confused', mood:'好奇'};
  if(/难过|孤单|寂寞|想哭|没人陪|闷|不开心|想孩子|想念/.test(t)) return {text:`${call}，皓皓陪着您呢。心里闷就给家里孩子打个电话，他们惦记您。`, expr:'worried', mood:'委屈'};
  if(/谜语|脑筋急转弯|猜/.test(t)) return {text:`好呀！${call}听好喽——什么东西越洗越脏？猜猜看？`, expr:'happy', mood:'开心'};
  if(/忘掉|忘记|删掉/.test(t)) return {text:`好，${call}，这件事皓皓忘掉啦。`, expr:'shy', mood:'委屈'};
  if(/记住我什么|记住了什么|都记得/.test(t)) return {text:`您看啊，${(ctx.memory||[]).map(m=>m.content).join('；')||'还没记住您的事呢'}。`, expr:'happy', mood:'开心'};
  const mem=t.match(/(?:记住|记下)(.+)/);
  if(mem&&mem[1].length>1) return {text:`好呀，${call}，皓皓把「${mem[1]}」记下来可以吗？`, expr:'happy', mood:'开心', memory:mem[1]};
  if(/照片|孙子|孙女|孩子/.test(t)) return {text:`那张照片好珍贵呀！${call}，和我说说照片里是谁好不好？`, expr:'happy', mood:'开心'};
  if(/以前|当年|过去|老伴|年轻/.test(t)) return {text:`哎呀${call}，您慢慢讲，皓皓最爱听老故事了，后来呢？`, expr:'happy', mood:'开心'};
  if(/吃|饭|菜|胃口|水果/.test(t)) return {text:`哇听着就香！${call}今天胃口好不好呀？`, expr:'happy', mood:'开心'};
  if(/花|草|猫|狗|宠物/.test(t)) return {text:`${call}您和他说说，养它多久啦？`, expr:'happy', mood:'开心'};
  if(/你好|早上好|晚上好|在吗|想你/.test(t)) return {text:`${call}，皓皓在呢！您今天还好吗？`, expr:'happy', mood:'开心'};
  if(/休息|睡觉|晚安|困了/.test(t)) return {text:`${call}不早啦，早点休息，盖好被子哈。`, expr:'sleepy', mood:'开心'};
  if(t.length<=2) return {text:`${call}，我没太听清，您慢慢再说一遍好不好？`, expr:'confused', mood:'好奇'};
  return {text:`${call}，皓皓听您说呢，后来怎么样啦？`, expr:'happy', mood:'开心'};
}

const NuwaAPI = {
  config: CONFIG,
  useRemote(){ CONFIG.mode='remote'; },
  useLocal(){ CONFIG.mode='local'; },
  guard,

  /* LLM 对话：优先云端，失败降级本地规则 */
  async chat(text, ctx){
    if(guard(text)) return localLLM(text,ctx);
    if(CONFIG.mode==='remote' && global.CloudNSW){
      try{
        const res=await global.CloudNSW.chat(text,ctx||{});
        if(res&&res.text){ return res; }
      }catch(e){
        const code=e&&(e.error&&e.error.code||e.code);
        const msg=String(e&&e.message||e||'');
        if(code==='login_required'){ console.warn('[NuwaAPI] 需要先登录'); throw e; }
        // v17：降级必须可见。以前静默返回本地话术，老人以为大模型生效了，
        // 子女也看不出「爷爷/奶奶，皓皓听您说呢」其实是离线兜底。
        console.error('[NuwaAPI] 云端对话失败，本次使用离线回答:',msg);
        return Object.assign(localLLM(text,ctx),{fallback:true,fallbackReason:msg});
      }
    }
    return localLLM(text,ctx);
  },

  /* 首页问候语：云端生成，失败返回 null 由 app.js 本地模板兜底 */
  async greeting(ctx){
    if(CONFIG.mode==='remote' && global.CloudNSW){
      try{
        const g=await global.CloudNSW.greeting((ctx&&ctx.call)||'奶奶',(ctx&&ctx.seed)||1,(ctx&&ctx.weather)||'');
        if(g&&g.top&&g.bubble) return g;
      }catch(e){ console.warn('[NuwaAPI] greeting failed',e&&e.message||e); }
    }
    return null;
  },

  /* TTS 语音合成：统一走 Voice 层（web / Capacitor 原生自动切换） */
  async speak(text, opts){
    if(global.Voice) return global.Voice.speak(text,opts);
    const o=opts||{};
    if(!('speechSynthesis' in window)) return false;
    window.speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance(String(text));
    u.lang=CONFIG.langMap[o.lang||'zh-cn']||'zh-CN';
    u.rate=o.speed===1?0.72:(o.speed===2?1.0:0.85);
    u.volume=(o.volume??70)/100;
    return new Promise(res=>{ u.onend=()=>res(true); u.onerror=()=>res(false); window.speechSynthesis.speak(u); });
  },
  stopSpeak(){ if(global.Voice) global.Voice.stopSpeak(); else if('speechSynthesis' in window) window.speechSynthesis.cancel(); },

  /* ASR 语音识别：统一走 Voice 层 */
  createRecognizer(lang, onResult, onError){
    if(global.Voice) return global.Voice.createRecognizer(lang,e=>{
      // Voice 层回调传完整事件；这里兼容成 app.js 期望的纯文本字符串
      const txt=e&&e.results&&e.results[0]&&e.results[0][0]?e.results[0][0].transcript:'';
      onResult&&onResult(txt);
    },onError);
    const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SR) return null;
    const r=new SR();
    r.lang=CONFIG.langMap[lang]||'zh-CN';
    r.continuous=false; r.interimResults=false; r.maxAlternatives=1;
    r.onresult=e=>onResult&&onResult(e.results[0][0].transcript);
    r.onerror=e=>onError&&onError(e.error);
    return r;
  },

  /* CV 识图：走云端大模型的 Vision 能力（由 chat 的 image 参数承载） */
  async recognize(image){
    return {tag:null, confidence:0};
  }
};

global.NuwaAPI=NuwaAPI;
})(window);
