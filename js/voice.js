/* ============================================================
   暖孙娃 · 语音能力抽象层 voice.js
   ------------------------------------------------------------
   统一 TTS(朗读) / ASR(识别) 接口，支持多 provider：
   - 'web'       ：浏览器原生 Web Speech API（H5/PWA 默认）
   - 'native'    ：Capacitor 原生插件（APK 里识别率/音色更好），
                   通过 window.NativeVoice 桥接，插件就绪后自动启用。
   App 层只调 Voice.speak() / Voice.createRecognizer()，不感知底层。
   ============================================================ */
(function(global){
'use strict';

const langMap={'zh-cn':'zh-CN','zh-sc':'zh-CN'};
let provider='web';

/* Capacitor 原生桥接是否就绪（由原生插件注入 window.NativeVoice） */
function nativeReady(){
  return !!(global.NativeVoice &&
    typeof global.NativeVoice.speak==='function' &&
    typeof global.NativeVoice.recognize==='function');
}
function currentProvider(){ return nativeReady()?'native':provider; }
function setProvider(p){ if(['web','native'].indexOf(p)>=0) provider=p; }

/* TTS 朗读：返回 Promise<boolean> */
async function speak(text,opts){
  opts=opts||{};
  if(nativeReady()){
    try{
      await global.NativeVoice.speak({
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
  if(nativeReady()&&typeof global.NativeVoice.stop==='function'){ try{ global.NativeVoice.stop(); }catch(e){} }
  if('speechSynthesis' in window) window.speechSynthesis.cancel();
}

/* ASR 语音识别：返回与 Web Speech Recognition 兼容的对象（start/stop/onresult/onerror） */
function createRecognizer(lang,onResult,onError){
  if(nativeReady()){
    // 原生插件：一次识别，回调兼容
    let stopped=false;
    const rec={
      _id:null,
      start(){
        stopped=false;
        global.NativeVoice.recognize({lang:langMap[lang]||'zh-CN'})
          .then(ret=>{
            // 插件 resolve({text})；兼容旧版直接 resolve 字符串
            const txt=(ret&&typeof ret==='object'&&ret.text)||(typeof ret==='string'?ret:'');
            if(!stopped&&onResult) onResult({results:[[{transcript:txt||''}]]});
          })
          .catch(err=>{ if(!stopped&&onError) onError({error:String(err&&err.message||err)}); });
      },
      stop(){ stopped=true; if(typeof global.NativeVoice.stop==='function'){try{global.NativeVoice.stop();}catch(e){}} }
    };
    return rec;
  }
  const SR=global.SpeechRecognition||global.webkitSpeechRecognition;
  if(!SR) return null;
  const r=new SR();
  r.lang=langMap[lang]||'zh-CN';
  r.continuous=false; r.interimResults=false; r.maxAlternatives=1;
  r.onresult=e=>onResult&&onResult(e);
  r.onerror=e=>onError&&onError(e.error);
  return r;
}

/* app.js 里 onresult 用的是 e.results[0][0].transcript；原生分支上面已包装成同结构 */
global.Voice={speak,stopSpeak,createRecognizer,currentProvider,setProvider,nativeReady};
})(window);
