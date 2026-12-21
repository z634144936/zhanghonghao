/* ============================================================
   暖孙娃 · APK 原生能力适配层 apk.js
   ------------------------------------------------------------
   集中处理 Capacitor 环境特有能力，H5/PWA 下自动静默降级：
   - 返回键：逐级返回上一屏，首页再按才退出
   - 本地通知：吃药/喝水等提醒到点弹系统通知（关页面也响）
   - 定位共享：一键求助附带当前位置
   - 未互动预警：定时检测，超时给子女端提示
   依赖 Capacitor 插件：@capacitor/app / local-notifications / geolocation
   ============================================================ */
(function(global){
'use strict';

const $=(s,r=document)=>r.querySelector(s);
const inCapacitor=()=>!!(global.Capacitor&&global.Capacitor.isNativePlatform&&global.Capacitor.isNativePlatform());

/* ---------- 返回键：逐级返回 ---------- */
const BACK_STACK=[]; // 由 app.js 的 showScreen push
function pushScreen(id){
  const last=BACK_STACK[BACK_STACK.length-1];
  if(last!==id) BACK_STACK.push(id);
  if(BACK_STACK.length>40) BACK_STACK.shift();
}
let _backBusy=0; // v44：原生onBackPressed与Capacitor事件可能都触发，防重复返回
async function handleBack(){
  const now=Date.now();
  if(now-_backBusy<350) return; // 350ms 内只处理一次
  // 有弹窗先关弹窗
  const layer=$('#modal-layer');
  if(layer&&!layer.classList.contains('hidden')){ _backBusy=now; layer.classList.add('hidden'); return; }
  // 键盘/打字框
  const typeRow=$('#type-row');
  if(typeRow&&!typeRow.classList.contains('hidden')){ _backBusy=now; typeRow.classList.add('hidden'); return; }
  if(BACK_STACK.length>1){
    _backBusy=now;
    BACK_STACK.pop();
    const prev=BACK_STACK[BACK_STACK.length-1];
    if(global.__NSW__&&global.__NSW__.showScreen) global.__NSW__.showScreen(prev);
    return;
  }
  // 首页再按：Capacitor 退后台，H5 无动作
  _backBusy=now;
  const app=(global.Capacitor&&global.Capacitor.Plugins&&global.Capacitor.Plugins.App)||global.App;
  if(app&&app.exitApp){ try{ await app.exitApp(); }catch(e){} }
}
async function initBack(){
  // v44：Capacitor 5 的 App 插件在 Capacitor.Plugins.App，不是 window.App
  const app=(global.Capacitor&&global.Capacitor.Plugins&&global.Capacitor.Plugins.App)||global.App;
  if(!app||!app.addListener) return;
  try{ await app.addListener('backButton',handleBack); }catch(e){}
}
// v44：给原生 onBackPressed 调的入口（不依赖 Capacitor 插件注册是否成功）
global.__nswBack=function(){ try{ return handleBack(); }catch(e){} };

/* ---------- 系统闹钟（App 被杀/锁屏/待机也响） ----------
   v80 根治：彻底弃用 @capacitor/local-notifications（真机实测：只要 nativePromise 调它
   就闪退，与时机/图标无关；而同通路的 NativeVoice/PhotoSaver 一直正常 → 桥没坏，是这
   个第三方插件本身崩）。改用自写原生插件 ReminderAlarm（AlarmManager + 静态广播接收器，
   全程 try/catch，最坏只是闹钟不响，绝不崩 App）。
   1) Capacitor 插件从不挂 window 全局 → 用原生桥 nativePromise 按插件名直调。
   2) 只在用户保存/删除/打卡提醒时调用；启动路径零原生通知行为（v77 不闪退状态）。
   3) 插件内部在 schedule 时自行申请通知权限（用户交互上下文，安全）。 */
const LN='ReminderAlarm';
function lnCall(method,options){
  const C=global.Capacitor;
  if(!C || typeof C.nativePromise!=='function') return null;
  return C.nativePromise(LN,method,options||{});
}
function lnReady(){
  return inCapacitor() && !!(global.Capacitor && typeof global.Capacitor.nativePromise==='function');
}
/* 按 S.reminders 安排系统闹钟（仅在用户保存提醒时调用，不进启动路径）。
   新插件的 schedule 内部会申请通知权限并自动排每天循环，接口：{notifications:[{id,title,body,schedule:{at}}]} */
async function scheduleReminders(reminders){
  if(!lnReady()) return false;
  try{
    await lnCall('cancel',{ids:(reminders||[]).map((r,i)=>1000+i)});
    const now=new Date(); const items=[];
    reminders.forEach((r,i)=>{
      if(r.done) return;
      const [hh,mm]=String(r.time||'08:00').split(':').map(Number);
      let at=new Date(now.getFullYear(),now.getMonth(),now.getDate(),hh||0,mm||0,0);
      if(at<=now) at=new Date(at.getTime()+24*3600*1000); // 今天过了就排明天
      items.push({
        id:1000+i,
        title:'暖孙娃提醒：'+r.title,
        body:'该'+r.title+'啦，点开看看～',
        schedule:{at:at.toISOString()}
      });
    });
    if(items.length) await lnCall('schedule',{notifications:items});
    console.log('[apk] 已排系统闹钟 '+items.length+' 条（App 退出也会响）');
    return true;
  }catch(e){ console.warn('[apk] schedule reminders',e); return false; }
}

/* ---------- 定位：一键求助附带当前位置 ---------- */
async function currentLocation(){
  if(!inCapacitor()||!global.Geolocation) return null;
  try{
    const p=await global.Geolocation.getCurrentPosition({enableHighAccuracy:false,timeout:8000});
    return {lat:p.coords.latitude,lon:p.coords.longitude};
  }catch(e){ return null; }
}
async function sosWithLocation(){
  const loc=await currentLocation();
  if(!loc) return '';
  return `（我的位置：https://uri.amap.com/marker?position=${loc.lon},${loc.lat}）`;
}

/* ---------- 未互动预警：超过 N 小时无互动，给子女端标记 ---------- */
function checkSilence(state,hours){
  hours=hours||48;
  const last=state.lastInteractionAt||state.firstDay;
  if(!last) return false;
  const ms=Date.now()-new Date(last).getTime();
  return ms>hours*3600*1000;
}

/* ---------- 全屏铺满：给老 WebView 兜底真实视口尺寸 ---------- */
function fitScreen(){
  try{
    // v22：高度彻底交给 CSS 100%（html/body.native-full=100%），JS 不再写入 --app-h。
    // 原因：v21 取 visualViewport/innerHeight/clientHeight 最小值，真机上某个源（常见是
    // visualViewport.height 在工程机/键盘场景偏小）会把 --app-h 压成半屏 → 容器被 CSS 的
    // height:var(--app-h)!important 压成半屏 → 内容浮空、下半屏空白（用户截图症状）。
    // 现在 CSS 用 100% 跟随布局视口，键盘弹起由 manifest 的 adjustResize 收缩视口，
    // 控制区自然贴键盘上沿（QQ 同款），不需要任何 JS 像素计算。
    const root=document.documentElement;
    const w=Math.round(window.innerWidth||document.documentElement.clientWidth||390);
    root.style.setProperty('--app-w',w+'px');
  }catch(e){}
}
function initFitScreen(){
  fitScreen();
  window.addEventListener('resize',fitScreen,false);
  window.addEventListener('orientationchange',function(){ setTimeout(fitScreen,120); setTimeout(fitScreen,500); },false);
  if(window.visualViewport){
    window.visualViewport.addEventListener('resize',fitScreen,false);
    window.visualViewport.addEventListener('scroll',fitScreen,false);
  }
}

/* ---------- 初始化 ---------- */
async function init(){
  initFitScreen();
  await initBack();
  // v78：绝不在启动路径碰任何通知原生调用（v76 装上闪退的根因触发点）。
  // 系统闹钟权限申请 + 排程全部推迟到用户真正保存提醒时，按需触发。
  if(inCapacitor()){
    console.log('[apk] Capacitor 原生环境已就绪');
  }
}

global.APK={inCapacitor,pushScreen,handleBack,scheduleReminders,currentLocation,sosWithLocation,checkSilence,init};
})(window);
