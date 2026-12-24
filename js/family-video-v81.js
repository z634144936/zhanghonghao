/* ============================================================
   暖孙娃 v83 · 家人消息「发视频」+ 云端图片/视频播放（自包含）
   ------------------------------------------------------------
   v83 根因铁证（不再走 cloud.storage，两端彻底改通）：
   1) 小程序 SDK 的 createMiniProgramFetch 明确抛
      "暂不支持非字符串 body（ArrayBuffer/FormData 待补）"，
      所以小程序端 storage.upload 从来没成功过；
   2) 云端 storage 匿名一律 401 MISSING_CREDENTIALS，必须有真实
      登录 token；而老人端 v62 已实测 accessToken/refresh 会失效，
       familyChat 才改走匿名 RPC；
   3) 实测云端 ns_chat_load 22 条消息里 0 条 imagePath/videoPath，
      4 张照片全是 base64 内联（最大 224KB）——
      唯一两端都验证可用的通道就是「匿名 RPC + 内联 data URL」。
   方案：视频自动降码率压缩到 <=1.5MB，转 data URL 内联进消息体，
   走 __NSW__.sendFamilyMessage（匿名 RPC ns_chat_append），
   与已验证可用的照片通道完全一致，不依赖登录 token、不依赖 storage。
   渲染：data URL 直接 <video controls>，同时兼容历史 videoPath 签名 URL。
   ============================================================ */
(function (global) {
  'use strict';

  var CFG = {
    elder:  { body:'#family-chat-body', btn:'#family-video-btn', input:'#family-video-input' },
    family: { body:'#fam-chat-body',    btn:'#fam-video-btn',    input:'#fam-video-input' }
  };
  // 单条视频二进制上限：1.5MB → base64 约 2MB，localStorage(5MB) 与 wx.request 都能承载
  var MAX_BYTES = 1.5 * 1024 * 1024;
  var COMPRESS_SECONDS = 12;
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
  function progress(m){
    var t=$('#toast');
    if(t){ clearTimeout(t._vt); t.textContent=m; t.classList.add('show'); return true; }
    return false;
  }
  function clearProgress(){ var t=$('#toast'); if(t){ clearTimeout(t._vt); t.classList.remove('show'); } }

  /* 发送前清理旧的媒体 data URL，避免 localStorage(5MB) 爆掉：
     视频/照片各只保留最新一条内联数据，更早的替换为占位文字（云端仍有完整记录） */
  function trimOldMedia(){
    try{
      var S=global.__NSW__&&__NSW__.getS&&__NSW__.getS();
      var ch=S&&S.familyChat; if(!Array.isArray(ch)||!ch.length) return;
      var lastV=-1, lastI=-1;
      for(var i=0;i<ch.length;i++){
        var x=ch[i]; if(!x) continue;
        if(x.type==='video'&&typeof x.video==='string'&&x.video.indexOf('data:video/')===0) lastV=i;
        if(typeof x.image==='string'&&x.image.indexOf('data:image/')===0) lastI=i;
      }
      for(var j=0;j<ch.length;j++){
        var m=ch[j]; if(!m) continue;
        if(m.type==='video'&&typeof m.video==='string'&&m.video.indexOf('data:video/')===0&&j!==lastV) m.video='[视频]';
        if(typeof m.image==='string'&&m.image.indexOf('data:image/')===0&&j!==lastI) m.image='[照片]';
      }
    }catch(e){}
  }

  /* 压缩：用 <video>.captureStream + MediaRecorder 降码率重录前 12 秒（保留音频）。
     失败/不支持时原样返回 File，由调用方按大小判断。 */
  function compressVideo(file){
    return new Promise(function(resolve){
      var url=null, v=null, rec=null, stream=null, settled=false, timer=null;
      function finish(blob){
        if(settled) return; settled=true;
        if(timer) clearTimeout(timer);
        try{ if(v) v.pause(); }catch(e){}
        try{ if(stream) stream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){}
        try{ if(rec&&rec.state!=='inactive') rec.stop(); }catch(e){}
        try{ if(url) URL.revokeObjectURL(url); }catch(e){}
        resolve(blob);
      }
      try{
        if(!global.MediaRecorder || typeof MediaRecorder.isTypeSupported!=='function'){ resolve(file); return; }
        var mime='';
        var candidates=['video/mp4;codecs="avc1.42E01E,mp4a.40.2"','video/webm;codecs=vp8,opus','video/webm;codecs=vp8','video/webm'];
        for(var i=0;i<candidates.length;i++){ if(MediaRecorder.isTypeSupported(candidates[i])){ mime=candidates[i]; break; } }
        if(!mime){ resolve(file); return; }
        url=URL.createObjectURL(file);
        v=document.createElement('video');
        v.src=url; v.playsInline=true; v.preload='auto'; v.muted=false;
        timer=setTimeout(function(){ finish(file); },25000);
        v.onerror=function(){ finish(file); };
        v.onloadedmetadata=function(){
          var dur=+v.duration;
          if(!(dur>0)){ finish(file); return; }
          var recDur=Math.min(dur,COMPRESS_SECONDS);
          try{ stream=v.captureStream ? v.captureStream() : (v.mozCaptureStream&&v.mozCaptureStream()); }catch(e){}
          if(!stream){ finish(file); return; }
          try{
            rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:220000,audioBitsPerSecond:24000});
          }catch(e){ finish(file); return; }
          var chunks=[];
          rec.ondataavailable=function(e){ if(e.data&&e.data.size>0) chunks.push(e.data); };
          rec.onerror=function(){ finish(file); };
          rec.onstop=function(){
            var blob=chunks.length?new Blob(chunks,{type:mime.split(';')[0]}):file;
            finish(blob);
          };
          try{ v.currentTime=0; }catch(e){}
          var p=v.play();
          if(p&&typeof p.then==='function'){
            p.then(function(){ try{ rec.start(300); }catch(e){ finish(file); }
              setTimeout(function(){ try{ rec.stop(); }catch(e){} },Math.round(recDur*1000));
            }).catch(function(){ finish(file); });
          }else{
            try{ rec.start(300); }catch(e){ finish(file); }
            setTimeout(function(){ try{ rec.stop(); }catch(e){} },Math.round(recDur*1000));
          }
        };
        v.load();
      }catch(e){ finish(file); }
    });
  }

  function blobToDataURL(blob){
    return new Promise(function(resolve,reject){
      try{
        var fr=new FileReader();
        fr.onload=function(){ resolve(String(fr.result||'')); };
        fr.onerror=function(){ reject(new Error('读取视频失败')); };
        fr.readAsDataURL(blob);
      }catch(e){ reject(e); }
    });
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
      if(!/^video\//.test(f.type)&&!/\.(mp4|mov|m4v|webm|3gp)$/i.test(f.name||'')){ toast('请选一个视频文件'); return; }
      try{
        var blob=f;
        if(f.size>MAX_BYTES){
          progress('视频有点大，正在压缩成短视频…');
          blob=await compressVideo(f);
        }
        if(blob.size>MAX_BYTES){
          toast('视频太大啦，请选 12 秒以内的短视频（约 1.5MB 内）'); return;
        }
        progress('视频处理好啦，正在发送…');
        var dataUrl=await blobToDataURL(blob);
        if(!dataUrl||dataUrl.indexOf('data:video/')!==0) throw new Error('视频格式不支持');
        trimOldMedia();
        clearProgress();
        // 复用 app.js 的发送函数：统一存本地 + 匿名RPC上云（ns_chat_append）+ 未读计数 + 渲染
        global.__NSW__.sendFamilyMessage(side,{type:'video',video:dataUrl,image:'[视频]',text:'[视频]'});
        toast('视频发出去啦，家人打开就能看');
      }catch(err){
        clearProgress(); console.warn('[fam video]',err);
        toast('视频发送失败：'+((err&&err.message)||'请重试'));
      }
    };
  }

  /* ---------- 渲染增强：内联 data URL / 云端路径 -> <video>/<img> ---------- */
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
      var body=$(CFG[side].body); if(!body) return;
      var rows=body.querySelectorAll('.fam-chat-row');
      var chat=(global.__NSW__&&__NSW__.getFamilyChat&&__NSW__.getFamilyChat())||[];
      var paths=[];
      chat.forEach(function(m){ if(m&&m.videoPath)paths.push(m.videoPath); if(m&&m.imagePath)paths.push(m.imagePath); });
      var map={};
      if(paths.length&&global.CloudNSW&&CloudNSW.storageSignedUrls){
        try{ map=await getSigned(paths); }catch(e){}
      }
      rows.forEach(function(row,i){
        if(row.getAttribute('data-nsw-done')) return;
        var m=chat[i]; if(!m) return;
        if(m.type==='video'&&typeof m.video==='string'&&m.video.indexOf('data:video/')===0){
          swapMedia(row,'video',m.video); row.setAttribute('data-nsw-done','1');
        }else if(m.type==='video'&&m.videoPath){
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
    document.addEventListener('click',function(e){
      var t=e.target; if(!t||!t.closest) return;
      if(t.closest('#el-family')) setTimeout(function(){ enhance('elder'); },300);
      if(t.closest('#fam-msg')) setTimeout(function(){ enhance('family'); },300);
    },true);
    setInterval(function(){ enhance('elder'); enhance('family'); },10000);
  }

  function ready(){
    if(global.__NSW__&&typeof global.__NSW__.sendFamilyMessage==='function'){ init(); return; }
    if(!ready._n) ready._n=0;
    if(++ready._n<30) setTimeout(ready,300);
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',ready);
  else ready();

  global.FamilyVideo81={ enhance:function(){ enhance('elder'); enhance('family'); }, pick:pickVideo, compress:compressVideo };
})(window);
