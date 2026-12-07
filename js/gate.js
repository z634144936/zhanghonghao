/* ============================================================
   暖孙娃 · 启动登录门禁 gate.js
   ------------------------------------------------------------
   v9：
   - 冷启动强制显示门禁；放行必须同时满足「本次会话已验证」+「有效 session」。
   - 残留的 localStorage 旧 session 不再能让门禁跳过（修复真机覆盖安装后直接进首页的问题）。
   - 已登录用户门禁页提供「进入暖孙娃」按钮，一键进入，不用重输验证码。
   - 所有按钮用内联 onclick 分发（不依赖 addEventListener），杜绝绑定失效。
   ============================================================ */
(function(global){
'use strict';
var BUILD='v9 · 2026-12-07';
var SESSION_KEY='workbuddy-cloud.session.'+((global.CloudNSW&&global.CloudNSW.PUB&&global.CloudNSW.PUB.publishableKey)||'wbpk_lZjvbISp0dat9BRz364tgY_Yljl7Nd5aSCpTWCGpnQYu5cSktNaYu3f');
var VERIFIED_KEY='ns_gate_verified_v9';

function $(s){ return document.querySelector(s); }
function hint(m){ var h=$('#lg-hint'); if(h) h.textContent=m||''; }
function readRealSession(){
  try{
    var raw=localStorage.getItem(SESSION_KEY);
    if(!raw) return null;
    var s=JSON.parse(raw);
    return (s && s.accessToken && s.user) ? s : null;
  }catch(e){ return null; }
}
function readVerified(){ try{ return sessionStorage.getItem(VERIFIED_KEY)==='1'; }catch(e){ return false; } }
function markVerified(){ try{ sessionStorage.setItem(VERIFIED_KEY,'1'); }catch(e){} }
function withTimeout(p,ms,label){
  return Promise.race([
    Promise.resolve(p),
    new Promise(function(_,rej){ setTimeout(function(){ rej(new Error((label||'操作')+'超时，请检查网络后重试')); },ms); })
  ]);
}

/* 动作表：按钮 id -> 处理函数。每次渲染时注册，dispatch 统一调用。 */
var actions={};
function reg(id,fn){ actions[id]=fn; }
function click(id){ return 'window.__GATE__.dispatch(\''+id+'\')'; }

function showGate(){ var g=$('#login-gate'); if(g) g.classList.remove('hidden'); renderReset(); }
function hideGate(){ var g=$('#login-gate'); if(g) g.classList.add('hidden'); }

function baby(){ return '<div class="lg-baby"><img src="assets/background/welcome_haohao.png" alt="皓皓"></div>'; }
function foot(){ return '<div class="lg-hint" id="lg-hint"></div><div class="lg-build">版本 '+BUILD+'</div>'; }
function setCard(html){ var c=$('.lg-card'); if(c) c.innerHTML=html; }

function renderReset(){
  var s=readRealSession();
  if(s && s.user){
    var who=s.user.phone||s.user.email||'家庭账号';
    setCard(baby()+
      '<h2>欢迎回来</h2>'+
      '<p>检测到已登录的家庭账号<br><b>'+who+'</b><br>点下方按钮，继续陪皓皓。</p>'+
      '<div class="lg-steps">'+
        '<button class="btn btn-primary btn-huge" id="lg-enter" onclick="'+click('lg-enter')+'">进入暖孙娃</button>'+
        '<button class="btn btn-ghost btn-huge" id="lg-phone" onclick="'+click('lg-phone')+'">换账号登录</button>'+
        '<button class="btn btn-ghost btn-huge" id="lg-code" onclick="'+click('lg-code')+'">用家庭码连接</button>'+
      '</div>'+foot());
    reg('lg-enter',quickEnter);
    reg('lg-phone',renderPhone);
    reg('lg-code',renderByCode);
  }else{
    setCard(baby()+
      '<h2>先登录家庭账号</h2>'+
      '<p>登录一次，皓皓就能联网陪您聊天、记住全家的事。<br>以后打开不用再登录。</p>'+
      '<div class="lg-steps">'+
        '<button class="btn btn-primary btn-huge" id="lg-phone" onclick="'+click('lg-phone')+'">用手机号登录</button>'+
        '<button class="btn btn-ghost btn-huge" id="lg-code" onclick="'+click('lg-code')+'">孩子已登录？用家庭码连接</button>'+
      '</div>'+foot());
    reg('lg-phone',renderPhone);
    reg('lg-code',renderByCode);
  }
}
function quickEnter(){
  hint('正在进入…');
  var p=(global.CloudNSW&&CloudNSW.getSession)?Promise.resolve(CloudNSW.getSession()):Promise.resolve(null);
  withTimeout(p,12000,'确认账号').then(function(r){
    var live=(r&&(r.session||r))||null;
    if(live&&live.user&&live.accessToken) afterLogin();
    else if(readRealSession()) afterLogin();
    else { hint('登录已过期，请用家庭码连接或换账号登录'); renderPhone(); }
  }).catch(function(){
    // 网络不通也允许进入，离线时本地功能照常使用
    if(readRealSession()) afterLogin();
    else hint('网络不通，请检查网络后再试');
  });
}
function renderPhone(){
  setCard(baby()+
    '<h2>登录家庭账号</h2><p>输入家里孩子的手机号，验证码登录一次，以后都不用再登录。</p>'+
    '<input class="big-input" id="g-phone" type="tel" inputmode="numeric" placeholder="11位手机号" maxlength="11">'+
    '<div class="lg-steps">'+
      '<button class="btn btn-primary btn-huge" id="g-send" onclick="'+click('g-send')+'">获取验证码</button>'+
      '<button class="btn btn-ghost btn-huge" id="g-back" onclick="'+click('g-back')+'">返回</button>'+
    '</div>'+foot());
  reg('g-back',renderReset);
  reg('g-send',function(){
    var phone=($('#g-phone').value||'').trim();
    if(!/^1\d{10}$/.test(phone)){ hint('请输入正确的11位手机号'); return; }
    hint('验证码发送中…');
    var btn=$('#g-send'); if(btn){ btn.disabled=true; btn.textContent='发送中…'; }
    var p=(global.CloudNSW&&CloudNSW.sendCode)?CloudNSW.sendCode(phone):Promise.reject(new Error('云模块未加载'));
    withTimeout(p,20000,'发送验证码').then(function(ch){
      global.__gPhone=phone; global.__gCh=ch; renderCode();
    }).catch(function(e){
      hint('发送失败：'+(e&&e.message||'检查网络'));
      if(btn){ btn.disabled=false; btn.textContent='获取验证码'; }
    });
  });
}
function renderCode(){
  var ph=global.__gPhone||'';
  setCard(baby()+
    '<h2>输入验证码</h2><p>短信已发到 '+ph.slice(0,3)+'****'+ph.slice(-4)+'</p>'+
    '<input class="big-input" id="g-code" type="tel" inputmode="numeric" placeholder="6位验证码" maxlength="6">'+
    '<div class="lg-steps">'+
      '<button class="btn btn-primary btn-huge" id="g-login" onclick="'+click('g-login')+'">登录</button>'+
      '<button class="btn btn-ghost btn-huge" id="g-back" onclick="'+click('g-back')+'">返回</button>'+
    '</div>'+foot());
  reg('g-back',renderPhone);
  reg('g-login',function(){
    var code=($('#g-code').value||'').trim();
    if(!code){ hint('请输入验证码'); return; }
    hint('登录中…');
    var p=(global.CloudSync)?Promise.resolve(CloudSync.verifyCode(global.__gPhone,global.__gCh,code)).then(function(ok){
      return !!ok && !!readRealSession();
    }):Promise.resolve(false);
    withTimeout(p,25000,'登录').then(function(ok){
      if(!ok) throw new Error('登录未成功，请重试');
      afterLogin();
    }).catch(function(e){ hint('验证码不对或已过期：'+(e&&e.message||'')); });
  });
}
function renderByCode(){
  setCard(baby()+
    '<h2>用家庭码连接</h2><p>让子女在小程序「我的」页复制家庭码，发给您粘贴到这里，不用记手机号。</p>'+
    '<textarea class="big-input" id="g-bind" rows="3" placeholder="粘贴 NSW1. 开头的家庭码"></textarea>'+
    '<div class="lg-steps">'+
      '<button class="btn btn-primary btn-huge" id="g-bind-ok" onclick="'+click('g-bind-ok')+'">连接</button>'+
      '<button class="btn btn-ghost btn-huge" id="g-back" onclick="'+click('g-back')+'">返回</button>'+
    '</div>'+foot());
  reg('g-back',renderReset);
  reg('g-bind-ok',function(){
    var code=($('#g-bind').value||'').trim();
    if(!code){ hint('请先粘贴家庭码'); return; }
    hint('连接中…');
    var p=(global.CloudSync)?Promise.resolve().then(function(){ return CloudSync.importBindCode(code); }):Promise.resolve(false);
    withTimeout(p,15000,'连接').then(function(ok){
      if(!ok) throw new Error('连接失败');
      afterLogin();
    }).catch(function(e){ hint('家庭码无效：'+(e&&e.message||'')); });
  });
}
function afterLogin(){
  markVerified();
  hideGate();
  try{ if(global.__NSW__ && global.__NSW__.gateDone){ global.__NSW__.gateDone(); return; } }catch(e){}
  try{ if(global.__NSW__ && global.__NSW__.showScreen){ global.__NSW__.showScreen('el-home'); } }catch(e){}
}

global.__GATE__={
  BUILD:BUILD,
  show:showGate,
  hide:hideGate,
  hasRealSession:readRealSession,
  hasVerified:readVerified,
  dispatch:function(id){ var fn=actions[id]; if(fn){ fn(); return true; } return false; },
  init:function(){
    // 冷启动：sessionStorage 为空 -> 必定显示门禁，残留旧 session 无法跳过。
    if(readVerified() && readRealSession()) hideGate();
    else showGate();
  }
};
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',global.__GATE__.init);
else global.__GATE__.init();
})(window);
