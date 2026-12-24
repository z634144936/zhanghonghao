/* ============================================================
   暖孙娃 · 家庭数据云同步 sync.js
   ------------------------------------------------------------
   全家共用一个家庭账号 → 同一 owner_id → 云数据库 ns_family 单行共享。
   职责：① 手机号验证码登录 ② 本地状态精简上云 ③ 启动时拉取云端状态
   大图（照片 data URL）不入库，仅保留文本；本地 localStorage 仍留存。
   ============================================================ */
(function(global){
'use strict';

const FAMILY_CODE = 'nuan-family';   // 单家庭内测：固定家庭键；账号 owner 隔离由 RLS 保证
let loggedIn=false, session=null, pushTimer=null, pulling=false;

/* 从账号 uid 生成 6 位家庭码（给子女看、口述给老人确认用） */
function familyCode(uid){
  let h=0, s=String(uid||'nuan');
  for(let i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))>>>0;
  return String(h%1000000).padStart(6,'0');
}

async function init(){
  if(!global.CloudNSW) return false;
  try{
    const r=await CloudNSW.getSession();
    session=r.session||null; loggedIn=!!session;
    return loggedIn;
  }catch(e){ loggedIn=false; return false; }
}
/* v61：登录态自愈。
   老逻辑只在页面加载时 bootCloud 调一次 init()；若用户走「欢迎回来→进入」
   路径（gate.js quickEnter 只调 CloudNSW.getSession，不刷新 CloudSync），
   loggedIn 会卡在 false —— 于是 save() 不上传、pull() 直接 return，双向消息全断。
   这里让 isLoggedIn 以 localStorage 里的真实 session 为准，并在 pull/pushNow
   内部按需自动 init，任何进入路径都能自愈。 */
function _storedSession(){
  try{
    var raw=localStorage.getItem(SESSION_KEY);
    if(!raw) return null;
    var s=JSON.parse(raw);
    return (s&&s.accessToken&&s.user)?s:null;
  }catch(e){ return null; }
}
function isLoggedIn(){ return loggedIn || !!_storedSession(); }
async function ensureReady(){
  if(loggedIn) return true;
  try{ await init(); }catch(e){}
  return !!loggedIn;
}
function getUser(){ return session&&session.user; }
function getFamilyCode(){ return familyCode(session&&session.user&&session.user.id); }

/* 登录：发送验证码 */
async function sendCode(phone){
  const r=await CloudNSW.sendCode(phone);
  if(r&&r.error) throw r.error;
  return r&&r.data;
}
/* 登录：校验验证码并建会话 */
async function verifyCode(phone,challenge,token){
  const r=await CloudNSW.verifyCode(phone,challenge.verificationId,challenge.isExistingUser,token);
  if(r&&r.error) throw r.error;
  session=(r&&r.data&&r.data.session)||null;
  // verifyOtp 后可能直接建立会话，刷新一次确认
  try{ const s=await CloudNSW.getSession(); session=s.session||session; }catch(e){}
  loggedIn=!!session;
  return loggedIn;
}

/* 精简状态：去掉大图 data URL，避免撑爆 JSONB */
function slim(S){
  const d=JSON.parse(JSON.stringify(S));
  try{
    if(Array.isArray(d.chat)) d.chat=d.chat.map(m=>{
      const x=Object.assign({},m); if(x.photoData){ x.photoData='[照片]'; x.photo=true; } return x;
    });
    if(Array.isArray(d.familyChat)) d.familyChat=d.familyChat.map(m=>{
      const x=Object.assign({},m);
      if(x.type==='video'&&(x.videoPath||x.video)){ x.image='[视频]'; if(x.video) x.video='[视频]'; }
      else if(x.image){ x.image='[照片]'; }
      return x;
    });
  }catch(e){}
  return d;
}

/* v60：按消息 id 合并两端 familyChat。
   根因修复：APK 每次 save() 都整包 upsert 云端，本地旧消息会把小程序刚发的消息抹掉。
   合并时以云端为底、本地补新；同一条消息优先保留真实图片 data URL，照片只保留一份。
   两端 id 都是 "<毫秒时间戳>-<随机数>"，可直接按时间戳排序。 */
function msgKey(m){ return m&&m.id!=null?String(m.id):''; }
function msgSeq(m){
  var k=msgKey(m).split('-')[0], n=Number(k);
  return isFinite(n)?n:0;
}
function mergeFamilyChat(a,b){
  var map=new Map();
  function put(m){
    if(!m||typeof m!=='object') return;
    var k=msgKey(m)||('x'+Date.now()+'-'+Math.random());
    var prev=map.get(k);
    if(!prev){ map.set(k,Object.assign({},m)); return; }
    var out=Object.assign({},prev,m);
    if(prev.image&&prev.image!=='[照片]'&&(!m.image||m.image==='[照片]')) out.image=prev.image;
    if(m.image&&m.image!=='[照片]'&&(!prev.image||prev.image==='[照片]')) out.image=m.image;
    if(prev.imagePath&&!m.imagePath) out.imagePath=prev.imagePath;
    if(m.imagePath&&!prev.imagePath) out.imagePath=m.imagePath;
    // v81/v83：视频路径与内联视频同样合并，避免整包 upsert 把对方发的视频抹掉
    if(prev.videoPath&&!m.videoPath) out.videoPath=prev.videoPath;
    if(m.videoPath&&!prev.videoPath) out.videoPath=m.videoPath;
    if(prev.video&&(!m.video||m.video==='[视频]')) out.video=prev.video;
    if(m.video&&m.video!=='[视频]'&&(!prev.video||prev.video==='[视频]')) out.video=m.video;
    map.set(k,out);
  }
  (Array.isArray(a)?a:[]).forEach(put);
  (Array.isArray(b)?b:[]).forEach(put);
  return Array.from(map.values()).sort(function(x,y){ return msgSeq(x)-msgSeq(y); }).slice(-60);
}

/* 上传状态（防抖，由 app.js 的 save() 调用） */
function schedulePush(S){
  if(!isLoggedIn()) return;
  clearTimeout(pushTimer);
  pushTimer=setTimeout(()=>pushNow(S).catch(e=>console.warn('[sync] push',e&&e.message||e)),1500);
}
let pushing=false;
async function pushNow(S){
  if(!await ensureReady()||pushing) return;
  pushing=true;
  try{
    const payload=slim(S);
    // 上传前先读一次云端并把 familyChat 合并进来，绝不用本地旧列表覆盖小程序新消息
    try{
      const remote=await CloudNSW.loadFamily(FAMILY_CODE);
      if(remote&&Array.isArray(remote.familyChat)) payload.familyChat=mergeFamilyChat(remote.familyChat,payload.familyChat);
    }catch(e){ console.warn('[sync] 合并云端消息失败，按本地上传',e&&e.message||e); }
    await CloudNSW.saveFamily(FAMILY_CODE,payload);
    console.log('[sync] 状态已上云', new Date().toLocaleTimeString('zh-CN'));
  }finally{ pushing=false; }
}

/* v62：单条消息追加到云端（匿名 RPC，不依赖登录 token）。
   发送走这条路径，即使 accessToken 过期也能把 elder 消息送上云。 */
async function pushChatMsg(msg){
  if(!(global.CloudNSW&&CloudNSW.chatAppend)) return false;
  try{
    await CloudNSW.chatAppend(FAMILY_CODE,msg);
    return true;
  }catch(e){ console.warn('[sync] 消息上云失败',e&&e.message||e); return false; }
}

/* v62：从匿名 RPC 拉取云端 familyChat（不依赖登录 token）。 */
async function pullChat(){
  if(!(global.CloudNSW&&CloudNSW.chatLoad)) return null;
  try{
    const arr=await CloudNSW.chatLoad(FAMILY_CODE);
    return Array.isArray(arr)?arr:null;
  }catch(e){ console.warn('[sync] 消息拉取失败',e&&e.message||e); return null; }
}

/* 拉取云端状态，返回精简对象或 null。
   v62：即使登录态失效，也用匿名 RPC 补齐 familyChat，保证家人消息永不掉线。 */
async function pull(){
  let data=null;
  try{
    if(await ensureReady()) data=await CloudNSW.loadFamily(FAMILY_CODE);
  }catch(e){ console.warn('[sync] loadFamily',e&&e.message||e); }
  const chat=await pullChat();
  if(Array.isArray(chat)){
    if(!data||typeof data!=='object') data={};
    data.familyChat=mergeFamilyChat(chat,data.familyChat||[]);
  }
  return data&&typeof data==='object'?data:null;
}

/* 退出登录 */
async function signOut(){
  try{ await CloudNSW.signOut(); }catch(e){}
  loggedIn=false; session=null;
}

/* ---------- 家庭码绑定：把登录态从子女端传给长辈端 ----------
   会话存在 localStorage 的 workbuddy-cloud.session.<publishableKey>。
   子女端导出成一段可复制的码；长辈端粘贴后写入本地并刷新 SDK。
   只在家庭内部传递，不经过任何第三方服务器。 */
const SESSION_KEY='workbuddy-cloud.session.'+(window.CloudNSW&&CloudNSW.PUB&&CloudNSW.PUB.publishableKey||'wbpk_lZjvbISp0dat9BRz364tgY_Yljl7Nd5aSCpTWCGpnQYu5cSktNaYu3f');
function b64encode(str){
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function b64decode(str){
  str=String(str).trim().replace(/-/g,'+').replace(/_/g,'/');
  while(str.length%4) str+='=';
  return decodeURIComponent(escape(atob(str)));
}
/* 导出：返回 'NSW1.<base64>' 形式的家庭绑定码 */
function exportBindCode(){
  const raw=localStorage.getItem(SESSION_KEY);
  if(!raw) throw new Error('请先登录家庭账号');
  const s=JSON.parse(raw);
  if(!s||!s.accessToken||!s.refreshToken) throw new Error('登录态不完整，请重新登录');
  return 'NSW1.'+b64encode(JSON.stringify({a:s.accessToken,r:s.refreshToken,e:s.expiresAt,u:s.user}));
}
/* 导入：校验码 → 写入 localStorage → 重建 SDK 会话 */
async function importBindCode(code){
  code=String(code||'').trim();
  if(!code.startsWith('NSW1.')) throw new Error('家庭码格式不对，应 NSW1. 开头');
  let obj;
  try{ obj=JSON.parse(b64decode(code.slice(5))); }catch(e){ throw new Error('家庭码已损坏，请重新复制'); }
  if(!obj||!obj.a||!obj.r||!obj.e||!obj.u) throw new Error('家庭码内容不完整');
  const session={accessToken:obj.a,refreshToken:obj.r,expiresAt:obj.e,user:obj.u};
  localStorage.setItem(SESSION_KEY,JSON.stringify(session));
  // 重建 SDK 实例，让它读到新写入的会话
  session=session; loggedIn=true;
  try{ const r=await CloudNSW.getSession(); if(r&&r.session) session=r.session; loggedIn=!!session; }catch(e){}
  return loggedIn;
}

global.CloudSync={init,isLoggedIn,getUser,getFamilyCode,sendCode,verifyCode,schedulePush,pushNow,pull,pushChatMsg,pullChat,signOut,slim,mergeFamilyChat,FAMILY_CODE,exportBindCode,importBindCode,SESSION_KEY};
})(window);
