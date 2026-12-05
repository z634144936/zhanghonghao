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

global.CloudSync={init,isLoggedIn,getUser,getFamilyCode,sendCode,verifyCode,schedulePush,pushNow,pull,signOut,slim,FAMILY_CODE};
})(window);
