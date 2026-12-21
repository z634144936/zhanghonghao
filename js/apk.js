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

/* ---------- 本地通知（系统级闹钟：App 被杀/锁屏/待机也能响） ----------
   v78 关键设计（吸取 v76 装上闪退教训，读插件源码实测非猜测）：
   1) Capacitor 5 插件从不挂到 window 全局，global.LocalNotifications 恒 undefined
      → 必须用原生桥 nativePromise 按插件名直调（voice.js 早已验证此方案可靠）。
   2) v76 闪退真凶：把 capacitor.config 的 smallIcon 设成 ic_transparent（全透明
      vector），插件 load() 启动即建通知渠道，国产 ROM 对全透明通知图标极敏感而崩。
      v78 原生配置保持 v77 不崩状态（smallIcon=ic_stat_notify→插件 fallback 系统安全图标）。
   3) 最关键：v76 在 init() 启动路径就调 requestPermissions，是"装上就闪退"的触发点。
      v78 把一切通知原生调用从启动路径彻底移除，改为仅在用户保存提醒时按需调用
      （见 scheduleReminders / requestNotifyPermission），启动零原生通知行为 → 不闪退。
   4) 闹钟走系统 AlarmManager（setExact RTC_WAKEUP + 系统广播唤醒），App 退出照样响。 */
const LN='LocalNotifications';
function lnCall(method,options){
  const C=global.Capacitor;
  if(!C || typeof C.nativePromise!=='function') return null;
  return C.nativePromise(LN,method,options||{});
}
function lnReady(){
  return inCapacitor() && !!(global.Capacitor && typeof global.Capacitor.nativePromise==='function');
}
async function requestNotifyPermission(){
  if(!lnReady()) return false;
  try{
    const r=await lnCall('requestPermissions',{});
    if(r){ if(r.display) return r.display==='granted'; if(typeof r.granted==='boolean') return r.granted; }
    return false;
  }catch(e){ return false; }
}
/* 按 S.reminders 安排未来 7 天的重复系统闹钟（仅在用户保存提醒时调用，不进启动路径） */
async function scheduleReminders(reminders){
  if(!lnReady()) return false;
  try{
    // 按需申请通知权限（Android 13+ 首次会弹一次授权，之后静默）
    await requestNotifyPermission();
    await lnCall('cancel',{ids:(reminders||[]).map((r,i)=>1000+i)});
    const now=new Date(); const items=[];
    reminders.forEach((r,i)=>{
      if(r.done) return;
      const [hh,mm]=String(r.time||'08:00').split(':').map(Number);
      for(let d=0;d<7;d++){
        const at=new Date(now.getFullYear(),now.getMonth(),now.getDate()+d,hh||0,mm||0,0);
        if(at<=now) continue;
        items.push({
          id:1000+i,
          title:'暖孙娃提醒：'+r.title,
          body:'该'+r.title+'啦，点开看看～',
          schedule:{at:at.toISOString(),repeats:true,every:'day'}
        });
        break; // 用 repeats 只需排第一条，系统闹钟每天自动复发
      }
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

global.APK={inCapacitor,pushScreen,handleBack,scheduleReminders,currentLocation,sosWithLocation,checkSilence,init,requestNotifyPermission};
})(window);
