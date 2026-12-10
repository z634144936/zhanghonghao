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
   v27 关键修正：Capacitor 5 Android 由 JSInjector 在 <head> 后自动注入完整桥，
   其中 pluginJS 把每个原生插件方法直接挂到 window.Capacitor.Plugins.<Id>。
   因此 [C.Plugins.NativeVoice] 就是原生插件本体（方法内部走 nativePromise），
   必须优先使用它。绝不再内联浏览器版 capacitor.js（会覆盖原生桥）。 */
function getNativePlugin(){
  if(_cachedNative!==undefined && _cachedNative!==null) return _cachedNative;
  // _cachedNative===null 时允许重试：首次探测可能早于原生桥注入
  try{
    const C=global.Capacitor;
    let p=null;
    if(C){
      // 1) 首选原生注入的插件对象：它存在本身就证明原生桥+插件已就绪
      if(C.Plugins && C.Plugins.NativeVoice &&
         typeof C.Plugins.NativeVoice.recognize==='function'){
        p=C.Plugins.NativeVoice;
      }
      // 2) 兜底：registerPlugin（某些打包方式下插件未预注入）
      if(!p && typeof C.registerPlugin==='function'){
        try{
          const isNative=(typeof C.isNativePlatform==='function'&&C.isNativePlatform())
            || !!(global.androidBridge)
            || (typeof C.getPlatform==='function'&&C.getPlatform()==='android');
          if(isNative) p=C.registerPlugin('NativeVoice');
        }catch(e){ /* 忽略 */ }
      }
    }
    if(!p) p=global.NativeVoice||null; // 兼容历史直接注入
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

/* TTS 朗读：返回 Promise<boolean> */
async function speak(text,opts){
  opts=opts||{};
  const nv=getNativePlugin();
  if(nv){
    try{
      await nv.speak({
        text:String(text), lang:langMap[opts.lang||'zh-cn']||'zh-CN',
        rate:opts.speed===1?0.72:(opts.speed===2?1.0:0.85),
        volume:(opts.volume??70)/100
      });
      return true;
    }catch(e){ console.warn('[voice] native speak failed, fallback web',e); }
  }
  if(!('speechSynthesis' in window)) return false;
  window.speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(String(text));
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
    let stopped=false;
    let fellBack=false;
    let webRec=null;
    let nativeErr=''; // v29：保存原生真实错误码，兜底失败时一并上报
    const normErr=e=>(typeof e==='string'?e:((e&&(e.error||e.message))||''));
    const startWeb=()=>{
      if(fellBack||stopped) return;
      fellBack=true;
      webRec=makeWebRecognizer(lang,onResult,e=>{
        if(!stopped&&onError) onError({error:normErr(e)||('web-fail'+(nativeErr?'/'+nativeErr:''))});
      });
      if(webRec){ try{ webRec.start(); return; }catch(e){} }
      // 原生、Web 都不可用 → 带原生错误码明确上报
      if(!stopped&&onError) onError({error:'no-asr-available'+(nativeErr?'/'+nativeErr:'')});
    };
    const rec={
      _id:null,
      start(){
        stopped=false; fellBack=false; nativeErr='';
        nv.recognize({lang:langMap[lang]||'zh-CN'})
          .then(ret=>{
            // 插件 resolve({text})；兼容旧版直接 resolve 字符串
            const txt=(ret&&typeof ret==='object'&&ret.text)||(typeof ret==='string'?ret:'');
            if(!stopped&&onResult) onResult({results:[[{transcript:txt||''}]]});
          })
          .catch(err=>{
            if(stopped) return;
            nativeErr=normErr(err);
            console.warn('[voice] native ASR failed, fallback to Web Speech',nativeErr);
            // 原生明确报"无权限"时，Web 兜底也必然失败，直接上报，避免绕圈
            if(/no-permission/.test(nativeErr)){
              if(!stopped&&onError) onError({error:nativeErr});
              return;
            }
            startWeb();
          });
      },
      stop(){
        stopped=true;
        if(webRec){ try{ webRec.stop(); }catch(e){} }
        if(typeof nv.stop==='function'){try{nv.stop();}catch(e){}}
      }
    };
    return rec;
  }
  return makeWebRecognizer(lang,onResult,onError);
}

/* app.js 里 onresult 用的是 e.results[0][0].transcript；原生分支上面已包装成同结构 */
global.Voice={speak,stopSpeak,createRecognizer,currentProvider,setProvider,nativeReady,getNativePlugin};
})(window);
