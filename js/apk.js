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
async function handleBack(){
  // 有弹窗先关弹窗
  const layer=$('#modal-layer');
  if(layer&&!layer.classList.contains('hidden')){ layer.classList.add('hidden'); return; }
  // 键盘/打字框
  const typeRow=$('#type-row');
  if(typeRow&&!typeRow.classList.contains('hidden')){ typeRow.classList.add('hidden'); return; }
  if(BACK_STACK.length>1){
    BACK_STACK.pop();
    const prev=BACK_STACK[BACK_STACK.length-1];
    if(global.__NSW__&&global.__NSW__.showScreen) global.__NSW__.showScreen(prev);
    return;
  }
  // 首页再按：Capacitor 退后台，H5 无动作
  if(global.App&&global.App.exitApp){ try{ await global.App.exitApp(); }catch(e){} }
}
async function initBack(){
  if(!inCapacitor()||!global.App||!global.App.addListener) return;
  await global.App.addListener('backButton',handleBack);
}

/* ---------- 本地通知（提醒到点弹系统通知） ---------- */
async function requestNotifyPermission(){
  if(!inCapacitor()||!global.LocalNotifications) return false;
  try{ const r=await global.LocalNotifications.requestPermissions(); return r&&r.display==='granted'; }
  catch(e){ return false; }
}
/* 按 S.reminders 安排未来 7 天的重复提醒 */
async function scheduleReminders(reminders){
  if(!inCapacitor()||!global.LocalNotifications) return false;
  try{
    await global.LocalNotifications.cancel({ids:reminders.map((r,i)=>1000+i)});
    const now=new Date(); const items=[];
    reminders.forEach((r,i)=>{
      if(r.done) return;
      const [hh,mm]=String(r.time||'08:00').split(':').map(Number);
      // 未来 7 天，每天同一时间
      for(let d=0;d<7;d++){
        const at=new Date(now.getFullYear(),now.getMonth(),now.getDate()+d,hh||0,mm||0,0);
        if(at<=now) continue;
        items.push({
          id:1000+i, // 每天复用 id，上面 cancel 后重排
          title:'暖孙娃提醒：'+r.title,
          body:'该'+r.title+'啦，点开看看～',
          schedule:{at:at.toISOString(),repeats:true,every:'day'}
        });
        break; // 用 repeats 只需排第一条
      }
    });
    if(items.length) await global.LocalNotifications.schedule({notifications:items});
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
    // v21：键盘弹起时，不同 WebView 只有部分尺寸源会收缩，取最小值作为可视高度，
    // 让应用（含贴底控制区）压到键盘上沿，而不是浮在半空、下方留白。
    const vv=window.visualViewport;
    const hs=[vv&&vv.height,window.innerHeight,document.documentElement.clientHeight].filter(x=>x>0);
    const ws=[vv&&vv.width,window.innerWidth,document.documentElement.clientWidth].filter(x=>x>0);
    const h=Math.round(hs.length?Math.min.apply(null,hs):752);
    const w=Math.round(ws.length?Math.min.apply(null,ws):390);
    const root=document.documentElement;
    root.style.setProperty('--app-h',h+'px');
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
  if(inCapacitor()){
    await requestNotifyPermission();
    console.log('[apk] Capacitor 原生环境已就绪');
  }
}

global.APK={inCapacitor,pushScreen,handleBack,scheduleReminders,currentLocation,sosWithLocation,checkSilence,init,requestNotifyPermission};
})(window);
