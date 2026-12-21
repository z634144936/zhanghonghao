/* ============================================================
   暖孙娃 v81 · 家人消息「发视频」+ 云端图片/视频播放（自包含）
   ------------------------------------------------------------
   背景：家人消息只支持文字/语音/照片。视频文件几 MB~几十 MB，
   绝不能 base64 塞进消息体（localStorage 5MB / JSONB / 匿名RPC 都会爆）。
   方案：视频文件传云端对象存储(cloud.storage)，消息体只存 videoPath 字符串；
   渲染时把云端路径换成签名 URL，用 <video controls> 播放。
   同时补上历史缺口：子女端小程序发的云端图片(imagePath)，APK 端以前
   只显示「（已存云端）」占位文字，这里一并换成真图。
   实现：document 捕获阶段拦截 + MutationObserver 渲染增强，
   不依赖 app.js 那个 2125 行超长 IIFE 的靠后绑定（老 WebView 易失效）。
   ============================================================ */
(function (global) {
  'use strict';

  var CFG = {
    elder:  { body:'#family-chat-body', btn:'#family-video-btn', input:'#family-video-input' },
    family: { body:'#fam-chat-body',    btn:'#fam-video-btn',    input:'#fam-video-input' }
  };
  // v82：网关单文件上限实测 100MB 可过 / 110MB 返回 413，放宽到 100MB
  var MAX_BYTES = 100 * 1024 * 1024;
  var enhancing = { elder:false, family:false };
  var cache = { map:{}, ts:0 };

  function $(s){ return document.querySelector(s); }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function toast(m){
    try{ if(global.__NSW__&&typeof global.__NSW__.toast==='function'){ global.__NSW__.toast(m); return; } }catch(e){}
    var t=$('#toast'); if(t){ t.textContent=m; t.classList.add('show');
      clearTimeout(t._vt); t._vt=setTimeout(function(){ t.classList.remove('show'); },2800); return; }
    try{ alert(m); }catch(e){}
  }
  /* 上传进度条：直接操作 #toast，不自动消失；done 后交回普通 toast 计时消失 */
  function progress(m){
    var t=$('#toast');
    if(t){ clearTimeout(t._vt); t.textContent=m; t.classList.add('show'); return true; }
    return false;
  }
  function clearProgress(){ var t=$('#toast'); if(t){ clearTimeout(t._vt); t.classList.remove('show'); } }
  function uid(){
    try{ var u=(global.CloudSync&&CloudSync.getUser&&CloudSync.getUser()); return (u&&u.id)||'u'; }
    catch(e){ return 'u'; }
  }

  /* ---------- 发送视频 ---------- */
  function pickVideo(side){
    var inp=$(CFG[side].input); if(!inp){ toast('这个页面暂时发不了视频'); return; }
    inp.value=''; inp.click();
  }
  function onVideoChosen(side){
    return async function(e){
      var f=e.target.files&&e.target.files[0]; e.target.value='';
      if(!f) return;
      if(!/^video\//.test(f.type)){ toast('请选一个视频文件'); return; }
      if(f.size>MAX_BYTES){ toast('视频太大啦（云端上限约100MB），换个短一点的'); return; }
      progress('视频收到啦，正在上传 0%…');
      var lastPct=-1;
      try{
        if(!(global.CloudNSW&&CloudNSW.storageUploadRaw)) throw new Error('云端没连上，请检查网络');
        var ext=((f.name.match(/\.(mp4|webm|mov|m4v|3gp)$/i)||[])[1]||'mp4').toLowerCase();
        var ct={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime','3gp':'video/3gpp'}[ext]||'video/mp4';
        var key=CloudNSW.storageUserPath(uid(),'family/video-'+Date.now()+'-'+Math.floor(Math.random()*10000)+'.'+ext);
        // v82：直接把 File 交给 XHR 流式上传，不读进内存（100MB 视频读 ArrayBuffer 会让老手机 OOM 闪退）
        await CloudNSW.storageUploadRaw(key,f,ct,function(pct){
          if(pct!==lastPct && (pct%10===0||pct===99)){ lastPct=pct; progress('视频上传中 '+pct+'%…'); }
        });
        clearProgress();
        // 复用 app.js 的发送函数：统一存本地 + 匿名RPC上云 + 未读计数 + 渲染
        global.__NSW__.sendFamilyMessage(side,{type:'video',videoPath:key,image:'[视频]',text:'[视频]'});
        toast('视频发出去啦，家人打开就能看');
      }catch(err){
        clearProgress(); console.warn('[fam video]',err);
        var m=(err&&err.message)||'请重试';
        if(err&&err.code==='login_required') toast(m);
        else toast('视频发送失败：'+m);
      }
    };
  }

  /* ---------- 渲染增强：云端路径 -> 签名URL -> <img>/<video> ---------- */
  async function getSigned(paths){
    if(!paths.length) return {};
    var fresh = (Date.now()-cache.ts<30000) && paths.every(function(p){ return !!cache.map[p]; });
    if(fresh) return cache.map;
    var map = await CloudNSW.storageSignedUrls(paths,3600);
    cache = { map:map||{}, ts:Date.now() };
    return cache.map;
  }
  function swapMedia(row,type,url){
    var old=row.querySelector('.fam-bubble');
    var media=document.createElement(type);
    media.setAttribute('data-nsw-media','1');
    if(type==='video'){
      media.src=url; media.controls=true; media.playsInline=true; media.preload='metadata';
      media.className='fam-video';
      media.style.cssText='max-width:100%;max-height:56vh;border-radius:10px;display:block;background:#000;';
      media.addEventListener('click',function(e){
        e.stopPropagation();
        try{ if(media.requestFullscreen) media.requestFullscreen(); }catch(err){}
      });
    }else{
      media.src=url; media.className='fam-photo'; media.setAttribute('data-zoom','1');
      media.style.cssText='max-width:100%;max-height:56vh;border-radius:10px;display:block;';
    }
    if(old&&old.parentNode) old.parentNode.replaceChild(media,old);
    else row.appendChild(media);
  }
  async function enhance(side){
    if(enhancing[side]) return; enhancing[side]=true;
    try{
      if(!(global.CloudNSW&&CloudNSW.storageSignedUrls)) return;
      var body=$(CFG[side].body); if(!body) return;
      var rows=body.querySelectorAll('.fam-chat-row');
      var chat=(global.__NSW__&&__NSW__.getFamilyChat&&__NSW__.getFamilyChat())||[];
      var paths=[];
      chat.forEach(function(m){ if(m&&m.videoPath)paths.push(m.videoPath); if(m&&m.imagePath)paths.push(m.imagePath); });
      if(!paths.length) return;
      var map=await getSigned(paths);
      rows.forEach(function(row,i){
        if(row.getAttribute('data-nsw-done')) return;
        var m=chat[i]; if(!m) return;
        if(m.type==='video'&&m.videoPath){
          if(map[m.videoPath]){ swapMedia(row,'video',map[m.videoPath]); row.setAttribute('data-nsw-done','1'); }
          else if(row.querySelector('.fam-bubble')) row.querySelector('.fam-bubble').textContent='🎬 视频（点开时加载失败，请检查网络）';
        }else if(m.imagePath&&m.image==='[照片]'){
          if(map[m.imagePath]){ swapMedia(row,'img',map[m.imagePath]); row.setAttribute('data-nsw-done','1'); }
        }
      });
    }catch(e){ console.warn('[fam media enhance]',e&&e.message||e); }
    finally{ enhancing[side]=false; }
  }
  function watch(side){
    var body=$(CFG[side].body); if(!body) return;
    var timer=null;
    var mo=new MutationObserver(function(){
      if(enhancing[side]) return;
      clearTimeout(timer); timer=setTimeout(function(){ enhance(side); },200);
    });
    mo.observe(body,{childList:true,subtree:true});
  }

  function init(){
    ['elder','family'].forEach(function(side){
      var cfg=CFG[side], btn=$(cfg.btn), inp=$(cfg.input);
      if(btn) btn.addEventListener('click',function(e){ e.preventDefault(); e.stopPropagation(); pickVideo(side); },true);
      if(inp) inp.addEventListener('change',onVideoChosen(side),true);
      watch(side);
    });
    // 兜底：进入页面/定时再刷一次，防止 MutationObserver 漏掉整包 innerHTML 替换
    document.addEventListener('click',function(e){
      var t=e.target; if(!t||!t.closest) return;
      if(t.closest('#el-family')) setTimeout(function(){ enhance('elder'); },300);
      if(t.closest('#fam-msg')) setTimeout(function(){ enhance('family'); },300);
    },true);
    setInterval(function(){ enhance('elder'); enhance('family'); },10000);
  }

  function ready(){
    // 等 __NSW__ 就绪（app.js 超长 IIFE 若中途报错会拖慢暴露），最多等 ~9 秒
    if(global.__NSW__&&typeof global.__NSW__.sendFamilyMessage==='function'){ init(); return; }
    if(!ready._n) ready._n=0;
    if(++ready._n<30) setTimeout(ready,300);
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',ready);
  else ready();

  global.FamilyVideo81={ enhance:function(){ enhance('elder'); enhance('family'); }, pick:pickVideo };
})(window);
