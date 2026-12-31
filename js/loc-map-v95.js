/* ============================================================
   暖孙娃 · 微信风格「地图缩略图 + 详细地址」位置卡片（v95）
   ------------------------------------------------------------
   合规地图源：高德 Web 瓦片（GCJ-02，与腾讯地图 URI、小程序
   wx.openLocation 坐标系一致），纯 <img> 绝对定位拼接，无需 Key、
   不依赖 canvas，无跨域读像素问题；瓦片层以容器中心为原点，
   无论卡片宽度如何变化，定位点始终精确对准坐标。
   兼容：沿用 v85+ 消息正文里的标准位置串
   「（📍 位置：纬度 x，经度 y，点开地图：腾讯URI）」，
   不改动消息协议与云端存储，APK 与小程序两端历史消息都能渲染。
   ============================================================ */
(function(global){
'use strict';
if(global.LocMapV95) return;

const LOC_RE=/（📍\s*位置(?:（[^）]*）)?：纬度\s*([\d.]+)[，,]\s*经度\s*([\d.]+)[，,]\s*点开地图：(https:\/\/apis\.map\.qq\.com\/uri\/v1\/marker\?[^）]*)\）/;

function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function parseLocText(text){
  const raw=String(text||'');
  const m=raw.match(LOC_RE);
  if(!m) return null;
  const lat=parseFloat(m[1]), lon=parseFloat(m[2]);
  if(!isFinite(lat)||!isFinite(lon)) return null;
  const mapUrl=String(m[3]).replace(/&amp;/g,'&');
  const head=raw.slice(0,m.index).trim();
  const coarse=/（网络大致位置）|（大致位置）/.test(head);
  let address=head.replace(/^我在这里[:：]\s*/,'').replace(/（网络大致位置）|（大致位置）/g,'').trim();
  if(!address||address==='我需要帮助') address='';
  // 若正文除位置外还有别的话（非「我在这里：地址」/「我需要帮助」），保留正文
  let rest='';
  if(address && !/^我在这里[:：]/.test(head)){
    rest=head;
    address='';
  }
  return {lat,lon,mapUrl,address,coarse,rest};
}

/* 生成 3x3 高德合规瓦片拼图，中心精确对准 (lat,lon) */
function staticMapHtml(lat,lon){
  const z=15,T=256,n=Math.pow(2,z);
  const rad=lat*Math.PI/180;
  const px=(lon+180)/360*T*n;
  const py=(1-Math.log(Math.tan(rad)+1/Math.cos(rad))/Math.PI)/2*T*n;
  const tx=Math.floor(px/T), ty=Math.floor(py/T);
  const ox=px-tx*T, oy=py-ty*T; // 中心点在中心瓦片内的像素偏移
  let tiles='';
  for(let dx=-1;dx<=1;dx++){
    for(let dy=-1;dy<=1;dy++){
      const x=tx+dx, y=ty+dy;
      const sub=(((x+y)%4)+4)%4+1;
      const src='https://webrd0'+sub+'.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x='+x+'&y='+y+'&z='+z;
      tiles+='<img class="fam-loc-tile" src="'+src+'" style="left:'+(dx*T)+'px;top:'+(dy*T)+'px" alt="" decoding="async">';
    }
  }
  const pin='<svg class="fam-loc-pin" viewBox="0 0 28 40" width="28" height="40" xmlns="http://www.w3.org/2000/svg">'+
    '<path d="M14 1C6.8 1 1 6.8 1 14c0 9.2 13 25 13 25s13-15.8 13-25C27 6.8 21.2 1 14 1z" fill="#E8453C" stroke="#fff" stroke-width="2"/>'+
    '<circle cx="14" cy="14" r="5" fill="#fff"/></svg>';
  return '<div class="fam-loc-map">'+
      '<div class="fam-loc-tiles" style="left:calc(50% - '+ox.toFixed(1)+'px);top:calc(50% - '+oy.toFixed(1)+'px)">'+tiles+'</div>'+
      '<div class="fam-loc-pin-wrap">'+pin+'</div>'+
      '<div class="fam-loc-map-badge">📍 老人位置 · 点开地图</div>'+
    '</div>';
}

/* 返回 {card, rest}；card 为卡片 HTML，rest 为卡片外需保留的正文
   v96：不再用 <a target="_system"> 打开 https 地图网页（会弹浏览器选择器），
   改为可点击区域 + 原生 openMap 直接唤起腾讯/高德/百度地图 App（微信/QQ 同款）。 */
function render(text){
  const loc=parseLocText(text);
  if(!loc) return null;
  const addr=loc.address||'老人发来的位置';
  const coord='纬度 '+loc.lat.toFixed(6)+' · 经度 '+loc.lon.toFixed(6);
  const card='<div class="fam-loc-card" data-loc-card="1" data-lat="'+loc.lat.toFixed(6)+'" data-lon="'+loc.lon.toFixed(6)+'" data-addr="'+esc(addr)+'" data-url="'+esc(loc.mapUrl)+'">'+
      '<div class="fam-loc-tap" data-loc-mode="view">'+staticMapHtml(loc.lat,loc.lon)+'</div>'+
      '<div class="fam-loc-info">'+
        '<div class="fam-loc-addr">'+esc(addr)+(loc.coarse?'<span class="fam-loc-coarse">大致位置</span>':'')+'</div>'+
        '<div class="fam-loc-coord">'+coord+'</div>'+
        '<div class="fam-loc-actions">'+
          '<button type="button" class="fam-loc-act" data-loc-mode="view">🗺 查看地图</button>'+
          '<button type="button" class="fam-loc-act fam-loc-act-go" data-loc-mode="navi">🧭 一键导航 ›</button>'+
        '</div>'+
      '</div>'+
    '</div>';
  return {card,rest:loc.rest||''};
}

function _closest(el,attr){
  while(el&&el.getAttribute){
    if(el.hasAttribute&&el.hasAttribute(attr)) return el;
    el=el.parentElement;
  }
  return null;
}
/* 文档级事件委托，动态渲染的卡片也能生效，无需 app.js 逐个绑定 */
let _bound=false;
function bind(){
  if(_bound||typeof document==='undefined') return;
  _bound=true;
  document.addEventListener('click',function(e){
    const modeEl=_closest(e.target,'data-loc-mode');
    if(!modeEl) return;
    const card=_closest(e.target,'data-loc-card');
    if(!card) return;
    e.preventDefault(); e.stopPropagation();
    const lat=Number(card.getAttribute('data-lat')), lon=Number(card.getAttribute('data-lon'));
    const addr=card.getAttribute('data-addr')||'老人位置';
    const url=card.getAttribute('data-url')||'';
    const mode=modeEl.getAttribute('data-loc-mode')==='navi'?'navi':'view';
    let done=false;
    if(global.APK&&typeof global.APK.openMap==='function'){
      done=global.APK.openMap({lat,lon,title:'老人位置',address:addr,mode});
      if(done&&typeof done.then==='function') done.catch(function(){});
      done=true;
    }
    if(!done&&url){ try{ global.open(url,'_blank'); }catch(err){} }
  },false);
}
bind();

global.LocMapV95={parseLocText,staticMapHtml,render,bind};
})(window);
