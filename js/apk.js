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

/* ---------- 定位：查询 + 具体地址 + 发送位置（v85 原生 LocationFix / v92 增强具体地址） ----------
   v85：APK 未打包 @capacitor/geolocation 的 web 绑定，global.Geolocation 恒 undefined，
   旧 currentLocation() 永远返回 null，导致所有 SOS 消息都没有位置。
   改走 Capacitor.nativePromise('LocationFix','getLocation')，与 ReminderAlarm 同源。
   v92：原生返回 GCJ-02（腾讯地图/小程序坐标系），新增 gcj02→wgs84 反算 +
   免 Key 逆地理编码（BigDataCloud，CORS:*，中文省市区街道），让「查询位置 / 发位置给子女」
   除了经纬度与地图链接外，还能给出看得懂的具体地址；失败时降级为纯经纬度，绝不影响 SOS。 */
function mapUrlFor(lat,lon,title){
  // 腾讯地图 URI（合规地图源，GCJ-02 坐标，与小程序 wx.openLocation 一致）
  return `https://apis.map.qq.com/uri/v1/marker?marker=coord:${lat},${lon};title:${encodeURIComponent(title||'老人求助位置')}`;
}
function readSavedGeo(){
  try{
    const raw=global.localStorage&&localStorage.getItem('nuanSunWa');
    if(raw){
      const st=JSON.parse(raw);
      if(st&&st.geo&&typeof st.geo.lat==='number'&&typeof st.geo.lon==='number') return st.geo;
    }
  }catch(e){}
  return null;
}
/* GCJ-02 偏移量的两份变换函数（与 LocationFix.java 完全对称） */
function _gcjTransformLat(x,y){
  let ret=-100.0+2.0*x+3.0*y+0.2*y*y+0.1*x*y+0.2*Math.sqrt(Math.abs(x));
  ret+=(20.0*Math.sin(6.0*x*Math.PI)+20.0*Math.sin(2.0*x*Math.PI))*2.0/3.0;
  ret+=(20.0*Math.sin(y*Math.PI)+40.0*Math.sin(y/3.0*Math.PI))*2.0/3.0;
  ret+=(160.0*Math.sin(y/12.0*Math.PI)+320*Math.sin(y*Math.PI/30.0))*2.0/3.0;
  return ret;
}
function _gcjTransformLon(x,y){
  let ret=300.0+x+2.0*y+0.1*x*x+0.1*x*y+0.1*Math.sqrt(Math.abs(x));
  ret+=(20.0*Math.sin(6.0*x*Math.PI)+20.0*Math.sin(2.0*x*Math.PI))*2.0/3.0;
  ret+=(20.0*Math.sin(x*Math.PI)+40.0*Math.sin(x/3.0*Math.PI))*2.0/3.0;
  ret+=(150.0*Math.sin(x/12.0*Math.PI)+300.0*Math.sin(x/30.0*Math.PI))*2.0/3.0;
  return ret;
}
function _gcjDelta(lat,lon){
  const a=6378245.0, ee=0.00669342162296594323;
  let dLat=_gcjTransformLat(lon-105.0,lat-35.0), dLon=_gcjTransformLon(lon-105.0,lat-35.0);
  const radLat=lat/180.0*Math.PI;
  let magic=Math.sin(radLat); magic=1-ee*magic*magic;
  const sqrtMagic=Math.sqrt(magic);
  dLat=(dLat*180.0)/((a*(1-ee))/(magic*sqrtMagic)*Math.PI);
  dLon=(dLon*180.0)/(a/sqrtMagic*Math.cos(radLat)*Math.PI);
  return [dLat,dLon];
}
function gcj02ToWgs84(lat,lon){
  // 中国境内迭代反算，境外直接返回
  if(lon<72.004||lon>137.8347||lat<0.8293||lat>55.8271) return [lat,lon];
  let wLat=lat,wLon=lon;
  for(let i=0;i<6;i++){
    const d=_gcjDelta(wLat,wLon);
    wLat=lat-d[0]; wLon=lon-d[1];
  }
  return [wLat,wLon];
}
function wgs84ToGcj02(lat,lon){
  // IP 定位返回 WGS-84，需正变换成 GCJ-02 才能给腾讯地图 / 小程序用
  if(lon<72.004||lon>137.8347||lat<0.8293||lat>55.8271) return [lat,lon];
  const d=_gcjDelta(lat,lon);
  return [lat+d[0],lon+d[1]];
}
const _GEO_ADDR_CACHE={};
function _simp(s){
  return String(s||'').replace(/區/g,'区').replace(/縣/g,'县').replace(/鄉/g,'乡')
    .replace(/鎮/g,'镇').replace(/街道的/g,'街道').trim();
}
function _formatAddress(d){
  if(!d||typeof d!=='object') return '';
  const parts=[];
  const add=s=>{ s=_simp(s); if(s&&!/^[\x00-\x7F]+$/.test(s)&&!parts.includes(s)) parts.push(s); };
  // 行政层级 4省 5市 6区县 7开发区/街道 8乡镇，优先用结构化层级拼出可读地址
  const adm=(d.localityInfo&&Array.isArray(d.localityInfo.administrative))?d.localityInfo.administrative:[];
  [4,5,6,7,8].forEach(lv=>{
    adm.forEach(a=>{ if(Number(a.adminLevel)===lv && a.name) add(a.name); });
  });
  if(!parts.length){
    add(d.principalSubdivision); add(d.city); add(d.locality); add(d.postcode);
  }
  return parts.join('');
}
/* 逆地理编码：输入 GCJ-02，内部转 WGS-84 查询免 Key 中文地址服务；6 秒超时，失败返回 '' */
async function reverseGeocode(lat,lon,force){
  const [wLat,wLon]=gcj02ToWgs84(Number(lat),Number(lon));
  if(!isFinite(wLat)||!isFinite(wLon)) return '';
  const key=wLat.toFixed(4)+','+wLon.toFixed(4);
  if(!force&&Object.prototype.hasOwnProperty.call(_GEO_ADDR_CACHE,key)) return _GEO_ADDR_CACHE[key];
  try{
    if(typeof global.fetch!=='function') return '';
    const url=`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${wLat.toFixed(6)}&longitude=${wLon.toFixed(6)}&localityLanguage=zh`;
    const ctrl=new AbortController();
    const t=setTimeout(()=>{ try{ctrl.abort();}catch(e){} },6000);
    let r;
    try{ r=await global.fetch(url,{signal:ctrl.signal}); }
    finally{ clearTimeout(t); }
    if(!r||!r.ok) return '';
    const addr=_formatAddress(await r.json());
    if(addr) _GEO_ADDR_CACHE[key]=addr;
    return addr;
  }catch(e){ return ''; }
}
/* 免 Key IP 定位兜底（ipwho.is，CORS:*，中文省/市 + WGS-84 经纬度）。
   真机 GPS/网络定位都失败时（室内、定位开关没开、权限没给、国产 ROM），
   至少能给出城市级大致位置 + 地图链接，绝不让 SOS 变成"完全没位置"。 */
async function ipLocation(){
  try{
    if(typeof global.fetch!=='function') return null;
    const ctrl=new AbortController();
    const t=setTimeout(()=>{ try{ctrl.abort();}catch(e){} },7000);
    let r;
    try{ r=await global.fetch('https://ipwho.is/?lang=zh-CN',{signal:ctrl.signal}); }
    finally{ clearTimeout(t); }
    if(!r||!r.ok) return null;
    const d=await r.json();
    if(!d||d.success===false||typeof d.latitude!=='number'||typeof d.longitude!=='number') return null;
    const [gcjLat,gcjLon]=wgs84ToGcj02(d.latitude,d.longitude);
    const addr=_simp([d.region,d.city].filter(Boolean).join(''));
    return {
      lat:gcjLat, lon:gcjLon, address:addr, accuracy:50000, provider:'ip',
      source:'ip', coarse:true, time:Date.now(),
      diag:'gps_unavailable'
    };
  }catch(e){ return null; }
}
/* 打开系统定位设置页（原生 openSettings） */
async function openLocationSettings(){
  if(!inCapacitor()||!global.Capacitor||typeof global.Capacitor.nativePromise!=='function') return false;
  try{ const r=await global.Capacitor.nativePromise('LocationFix','openSettings',{}); return !!(r&&r.ok); }
  catch(e){ return false; }
}
/* v96/v97：像微信/QQ 一样直接唤起导航地图 App（腾讯→高德→百度），
   不再走 target=_system 打开 https 触发「使用以下方式打开」浏览器选择器。
   opts:{lat,lon,title,address,mode:'view'|'navi'}
   返回 {ok,by,mode,reason}：ok=false 时由前端打开内置全屏地图页兜底，
   绝不静默 window.open（Capacitor WebView 会吞掉 _blank，表现为"点开没反应"）。 */
async function openMap(opts){
  opts=opts||{};
  const lat=Number(opts.lat), lon=Number(opts.lon);
  if(!isFinite(lat)||!isFinite(lon)) return {ok:false,reason:'bad_coord'};
  const payload={
    lat, lon,
    title:String(opts.title||'老人位置').slice(0,60),
    address:String(opts.address||'').slice(0,120),
    mode:opts.mode==='navi'?'navi':'view'
  };
  if(inCapacitor()&&global.Capacitor&&typeof global.Capacitor.nativePromise==='function'){
    try{
      const r=await global.Capacitor.nativePromise('LocationFix','openMap',payload);
      if(r&&r.ok) return {ok:true,by:r.by||'',mode:payload.mode};
      return {ok:false,reason:(r&&r.reason)||'native_failed',mode:payload.mode};
    }catch(e){ return {ok:false,reason:'bridge_error',mode:payload.mode}; }
  }
  return {ok:false,reason:'not_native',mode:payload.mode};
}
/* 统一位置结果：{ok,lat,lon,address,accuracy,provider,source,time,mapUrl,text,coarse,reason,gpsEnabled,netEnabled,hasPermission}
   兜底顺序：原生 LocationFix → WebView Geolocation → 上次保存 → IP 定位。
   text 保留「（📍 位置：纬度 x，经度 y，点开地图：腾讯URI）」标准串，
   确保 APK app.js 地图卡片正则与小程序 chat.js 位置卡片正则继续命中。 */
async function getLocationFix(opts){
  opts=opts||{};
  let fix=null, source='native', nativeDiag=null;
  if(inCapacitor()&&global.Capacitor&&typeof global.Capacitor.nativePromise==='function'){
    try{
      const r=await global.Capacitor.nativePromise('LocationFix','getLocation',{});
      if(r&&r.ok&&typeof r.lat==='number'&&typeof r.lon==='number'){
        fix={lat:r.lat,lon:r.lon,accuracy:r.accuracy,provider:r.provider,source:'LocationFix',time:r.time,
             geoAddress:_simp(r.address||''),latWgs:r.latWgs,lonWgs:r.lonWgs};
      }else{
        nativeDiag=r||null;
      }
    }catch(e){ nativeDiag={reason:'bridge_error'}; }
  }
  if(!fix&&inCapacitor()&&global.Geolocation&&typeof global.Geolocation.getCurrentPosition==='function'){
    try{
      const p=await global.Geolocation.getCurrentPosition({enableHighAccuracy:false,timeout:8000});
      if(p&&p.coords) fix={lat:p.coords.latitude,lon:p.coords.longitude,source:'Geolocation',time:Date.now()};
    }catch(e){}
  }
  if(!fix){
    const g=readSavedGeo();
    if(g){ fix={lat:g.lat,lon:g.lon,accuracy:0,provider:'saved',source:'savedGeo',time:g.time||0}; source='saved'; }
  }
  if(!fix && !opts.noIpFallback){
    const ip=await ipLocation();
    if(ip) fix=ip;
  }
  if(!fix){
    const reason=(nativeDiag&&nativeDiag.reason)||'position_unavailable';
    return {ok:false,address:'',reason,
      gpsEnabled:!!(nativeDiag&&nativeDiag.gpsEnabled),
      netEnabled:!!(nativeDiag&&nativeDiag.netEnabled),
      hasPermission: nativeDiag?!!nativeDiag.hasPermission:true,
      text:'（📍 暂未获取到位置，请立即拨打电话核实）',mapUrl:''};
  }
  const lat=Number(fix.lat).toFixed(6), lon=Number(fix.lon).toFixed(6);
  const mapUrl=mapUrlFor(lat,lon);
  let address=fix.geoAddress||fix.address||'';
  if(!address && !opts.noAddress && !fix.coarse){
    address=await reverseGeocode(lat,lon,!!opts.forceAddress);
  }
  const coarse=!!fix.coarse;
  const prefix=address?`我在这里：${address}${coarse?'（网络大致位置）':''}`:'';
  return {
    ok:true, lat:Number(lat), lon:Number(lon), address, accuracy:fix.accuracy||0,
    provider:fix.provider||'', source:fix.source||source, time:fix.time||0, mapUrl, coarse,
    reason:coarse?'gps_unavailable':'ok',
    gpsEnabled:nativeDiag?!!nativeDiag.gpsEnabled:undefined,
    netEnabled:nativeDiag?!!nativeDiag.netEnabled:undefined,
    hasPermission:nativeDiag?!!nativeDiag.hasPermission:undefined,
    // 标准串一字不改，保证 APK/小程序位置卡片正则继续命中
    text:`${prefix}（📍 位置：纬度 ${lat}，经度 ${lon}，点开地图：${mapUrl}）`
  };
}
async function currentLocation(){
  const f=await getLocationFix({noAddress:true});
  return f.ok?{lat:f.lat,lon:f.lon,accuracy:f.accuracy,provider:f.provider,source:f.source}:null;
}
async function sosWithLocation(){
  const f=await getLocationFix();
  return f.text||'';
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

global.APK={inCapacitor,pushScreen,handleBack,scheduleReminders,currentLocation,getLocationFix,sosWithLocation,reverseGeocode,gcj02ToWgs84,wgs84ToGcj02,ipLocation,openLocationSettings,openMap,mapUrlFor,checkSilence,init};
})(window);
