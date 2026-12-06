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
function isLoggedIn(){ return loggedIn; }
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
      const x=Object.assign({},m); if(x.image){ x.image='[照片]'; } return x;
    });
  }catch(e){}
  return d;
}

/* 上传状态（防抖，由 app.js 的 save() 调用） */
function schedulePush(S){
  if(!loggedIn) return;
  clearTimeout(pushTimer);
  pushTimer=setTimeout(()=>pushNow(S).catch(e=>console.warn('[sync] push',e&&e.message||e)),1500);
}
async function pushNow(S){
  if(!loggedIn||pulling) return;
  await CloudNSW.saveFamily(FAMILY_CODE,slim(S));
  console.log('[sync] 状态已上云', new Date().toLocaleTimeString('zh-CN'));
}

/* 拉取云端状态，返回精简对象或 null */
async function pull(){
  if(!loggedIn) return null;
  try{
    pulling=true;
    const data=await CloudNSW.loadFamily(FAMILY_CODE);
    return data&&typeof data==='object'?data:null;
  }finally{ pulling=false; }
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

global.CloudSync={init,isLoggedIn,getUser,getFamilyCode,sendCode,verifyCode,schedulePush,pushNow,pull,signOut,slim,FAMILY_CODE,exportBindCode,importBindCode,SESSION_KEY};
})(window);
