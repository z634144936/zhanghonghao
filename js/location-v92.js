/* ============================================================
   暖孙娃 · 位置查询与发送面板（v92，自包含模块）
   ------------------------------------------------------------
   在设置页新增「📍 我的位置」入口，提供：
     1) 查询当前具体位置（省市区街道中文地址 + GCJ-02 经纬度 + 精度/来源/时间）
     2) 打开腾讯地图查看精确点位（合规地图源，与小程序 wx.openLocation 同源）
     3) 复制位置文字（含地图链接）
     4) 把位置发送给子女（走 __NSW__.sendFamilyMessage，消息文本保留标准「（📍 位置：纬度 x，经度 y，点开地图：腾讯URI）」串，
        因此 APK app.js 的地图卡片与小程序 chat.js 的位置卡片都能继续正确解析）
   依赖 window.APK.getLocationFix（v92 已增强逆地理编码），失败自动降级，不阻断原有 SOS。
   本脚本先于 app.js 加载，独立管理 DOM，不依赖 app.js 的 modal。
   ============================================================ */
(function(global){
'use strict';
if(global.LocationV92) return;

const $=(s,r=document)=>r.querySelector(s);
let layer=null, lastFix=null, querying=false, injected=false;

function toast(msg){
  try{ if(typeof global.toast==='function'){ global.toast(msg); return; } }catch(e){}
  let t=$('#ns-loc-toast');
  if(!t){
    t=document.createElement('div'); t.id='ns-loc-toast';
    t.style.cssText='position:fixed;left:50%;bottom:96px;transform:translateX(-50%);background:rgba(50,35,20,.9);color:#fff;padding:10px 18px;border-radius:14px;font-size:15px;font-weight:700;z-index:200;max-width:86%;text-align:center';
    document.body.appendChild(t);
  }
  t.textContent=msg; t.style.display='block';
  clearTimeout(t._timer); t._timer=setTimeout(()=>{ t.style.display='none'; },2200);
}

function msgText(f){
  const addr=f.address?`我在这里：${f.address}${f.coarse?'（网络大致位置）':''}`:'我需要帮助';
  return `${addr}（📍 位置：纬度 ${Number(f.lat).toFixed(6)}，经度 ${Number(f.lon).toFixed(6)}，点开地图：${f.mapUrl}）`;
}

function fmtTime(t){
  if(!t||t<1000000000000) return '刚刚';
  try{ return new Date(t).toLocaleString('zh-CN',{hour12:false}); }catch(e){ return '刚刚'; }
}

function buildLayer(){
  if(layer) return layer;
  layer=document.createElement('div');
  layer.id='ns-loc-layer';
  layer.style.cssText='position:fixed;inset:0;background:rgba(50,35,20,.55);display:none;align-items:center;justify-content:center;z-index:130;padding:18px';
  layer.innerHTML=
    '<div id="ns-loc-card" style="width:100%;max-width:360px;max-height:86vh;overflow:auto;background:#fff;border-radius:22px;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,.3);text-align:center;box-sizing:border-box">'+
      '<div style="font-size:46px;line-height:1;margin-bottom:6px">📍</div>'+
      '<h3 style="font-size:21px;margin:0 0 14px;color:#4a3220">我的具体位置</h3>'+
      '<div id="ns-loc-body" style="text-align:left"></div>'+
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:16px">'+
        '<button id="ns-loc-refresh" style="padding:12px 6px;border:1px solid #f0b878;background:#fff5e8;color:#c05a12;border-radius:12px;font-size:15px;font-weight:800">🔄 重新查询</button>'+
        '<button id="ns-loc-map" style="padding:12px 6px;border:1px solid #f0b878;background:#fff5e8;color:#c05a12;border-radius:12px;font-size:15px;font-weight:800">🗺 打开地图</button>'+
        '<button id="ns-loc-copy" style="padding:12px 6px;border:1px solid #e6d4bf;background:#fff;color:#7a5434;border-radius:12px;font-size:15px;font-weight:800">📋 复制位置</button>'+
        '<button id="ns-loc-send" style="padding:12px 6px;border:0;background:linear-gradient(135deg,#F7A45C,#EE8434);color:#fff;border-radius:12px;font-size:15px;font-weight:800">💌 发给子女</button>'+
      '</div>'+
      '<button id="ns-loc-settings" style="display:none;width:100%;margin-top:10px;padding:11px;border:1px solid #f0b878;background:#fff5e8;color:#c05a12;border-radius:12px;font-size:15px;font-weight:800">⚙️ 打开暖孙娃权限设置</button>'+
      '<button id="ns-loc-close" style="width:100%;margin-top:10px;padding:11px;border:0;background:#f5efe7;color:#7a5434;border-radius:12px;font-size:15px;font-weight:700">关闭</button>'+
    '</div>';
  document.body.appendChild(layer);
  layer.addEventListener('click',e=>{ if(e.target===layer) close(); });
  $('#ns-loc-settings',layer).addEventListener('click',async()=>{
    try{ if(global.APK&&global.APK.openLocationSettings) await global.APK.openLocationSettings(); }
    catch(e){ toast('请从手机下拉菜单打开「位置信息」'); }
  });
  $('#ns-loc-close',layer).addEventListener('click',close);
  $('#ns-loc-refresh',layer).addEventListener('click',()=>query(true));
  $('#ns-loc-map',layer).addEventListener('click',openMap);
  $('#ns-loc-copy',layer).addEventListener('click',copyLoc);
  $('#ns-loc-send',layer).addEventListener('click',sendLoc);
  return layer;
}

function renderLoading(){
  $('#ns-loc-body').innerHTML='<div style="padding:26px 8px;text-align:center;color:#9a7a5c;font-size:16px">正在定位并查询详细地址…<br><span style="font-size:13px;color:#b59a80">首次使用请在系统弹窗点「允许」</span></div>';
}

function renderFix(f){
  const body=$('#ns-loc-body');
  const settingsBtn=$('#ns-loc-settings',layer);
  if(!f||!f.ok){
    const reason=f&&f.reason;
    let hint='暂时没取到位置。<br>请点下方「打开暖孙娃权限设置」，把「位置信息」设为「仅使用期间允许」，再点「重新查询」。';
    if(reason==='no_permission') hint='暖孙娃还没拿到定位权限。<br>请在系统弹窗点「允许」，或点下方「打开暖孙娃权限设置」，进「权限 → 位置信息」选「仅使用期间允许」后重新查询。';
    else if(f&&(f.gpsEnabled===false||f.netEnabled===false)) hint='手机的定位开关没打开。<br>可从手机顶部下拉菜单打开「位置信息」，再点「重新查询」。';
    if(settingsBtn) settingsBtn.style.display='block';
    body.innerHTML='<div style="padding:18px 10px;background:#fff3ee;border:1px solid #f3c3ae;border-radius:12px;color:#b2462b;font-size:15px;line-height:1.6">'+
      hint+'</div>';
    return;
  }
  if(settingsBtn) settingsBtn.style.display=(f.coarse?'block':'none');
  const addr=f.address||'暂未取到文字地址，可点「打开地图」查看点位';
  const acc=f.accuracy?('约 '+Math.round(f.accuracy)+' 米'):'—';
  const src=({LocationFix:'手机GPS/网络',Geolocation:'浏览器定位',savedGeo:'上次记录',ip:'手机网络（大致）'})[f.source]||f.source||'手机定位';
  const coarseTip=f.coarse
    ? '<div style="margin-top:10px;padding:10px;background:#fff5e8;border-radius:10px;font-size:13px;color:#b05510;line-height:1.5">当前是网络大致位置（到城市）。打开手机定位开关并允许权限后，可查到更准的位置。</div>'
    : '<div style="margin-top:10px;font-size:12px;color:#a58a6e;line-height:1.5">坐标已转为腾讯地图 GCJ-02，打开地图就是准确位置。</div>';
  body.innerHTML=
    '<div style="background:#fff8ef;border:1px solid #f0c48a;border-radius:14px;padding:14px;margin-bottom:10px">'+
      '<div style="font-size:12px;color:#b07a3c;font-weight:800;margin-bottom:5px">'+(f.coarse?'大致位置':'具体地址')+'</div>'+
      '<div style="font-size:18px;line-height:1.5;font-weight:900;color:#4a3220;word-break:break-all">'+esc(addr)+'</div>'+
    '</div>'+
    '<div style="display:grid;grid-template-columns:auto 1fr;gap:6px 10px;font-size:14px;color:#7a5434;padding:2px 4px">'+
      '<span>经纬度</span><b style="color:#4a3220">'+Number(f.lat).toFixed(6)+'，'+Number(f.lon).toFixed(6)+'</b>'+
      '<span>定位精度</span><b style="color:#4a3220">'+esc(acc)+'</b>'+
      '<span>定位方式</span><b style="color:#4a3220">'+esc(src)+'</b>'+
      '<span>查询时间</span><b style="color:#4a3220">'+esc(fmtTime(f.time||Date.now()))+'</b>'+
    '</div>'+coarseTip;
}

function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function query(force){
  if(querying) return;
  querying=true;
  buildLayer(); renderLoading();
  try{
    const APK=global.APK;
    if(!APK||typeof APK.getLocationFix!=='function') { renderFix({ok:false}); return; }
    const f=await APK.getLocationFix({forceAddress:!!force});
    lastFix=f;
    renderFix(f);
  }catch(e){ renderFix({ok:false}); }
  finally{ querying=false; }
}

function open(){ buildLayer(); layer.style.display='flex'; query(false); }
function close(){ if(layer) layer.style.display='none'; }

function openMap(){
  const f=lastFix;
  if(!f||!f.ok||!f.mapUrl){ toast('先查到位置才能打开地图'); return; }
  try{ global.open(f.mapUrl,'_system'); }
  catch(e){ try{ global.location.href=f.mapUrl; }catch(e2){ toast('无法打开地图'); } }
}

async function copyLoc(){
  const f=lastFix;
  if(!f||!f.ok){ toast('先查到位置才能复制'); return; }
  const txt=msgText(f);
  try{
    if(global.navigator&&navigator.clipboard&&navigator.clipboard.writeText){
      await navigator.clipboard.writeText(txt); toast('位置已复制'); return;
    }
  }catch(e){}
  try{
    const ta=document.createElement('textarea'); ta.value=txt;
    ta.style.cssText='position:fixed;left:-9999px'; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
    toast('位置已复制');
  }catch(e){ toast('复制失败，可长按文字复制'); }
}

function sendLoc(){
  const f=lastFix;
  if(!f||!f.ok){ toast('先查到位置才能发送'); return; }
  const NSW=global.__NSW__;
  if(!NSW||typeof NSW.sendFamilyMessage!=='function'){ toast('家人消息暂不可用'); return; }
  try{
    NSW.sendFamilyMessage('elder',{type:'text',text:msgText(f)});
    toast('已把具体位置和地图发给子女');
    close();
  }catch(e){ toast('发送失败，请重试'); }
}

/* 设置页注入入口（幂等；HTML 已存在，同时用 MutationObserver 兜底动态重建） */
function injectEntry(){
  if(injected) return;
  const entry=$('#settings-entry');
  if(!entry||$('#ns-loc-entry')) return;
  const btn=document.createElement('button');
  btn.className='set-item'; btn.id='ns-loc-entry';
  btn.innerHTML='<span>📍 我的位置</span><b>查询 / 发给子女 ›</b>';
  const sos=$('#sos-contact');
  if(sos&&sos.parentNode===entry) entry.insertBefore(btn,sos.nextSibling);
  else entry.appendChild(btn);
  btn.addEventListener('click',open);
  injected=true;
}

function boot(){
  injectEntry();
  if(!injected){
    const mo=new MutationObserver(()=>{ injectEntry(); if(injected) mo.disconnect(); });
    mo.observe(document.body,{childList:true,subtree:true});
  }
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',boot);
else boot();

global.LocationV92={open,close,query,msgText,reverseGeocode:()=>global.APK&&global.APK.reverseGeocode};
})(window);
