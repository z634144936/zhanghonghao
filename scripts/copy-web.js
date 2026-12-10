/* 把 H5 源文件复制到 www/ 作为 Capacitor webDir。
   实际 APK 通过 capacitor.config.json 的 server.url 加载线上 HTTPS 站点，
   本地 www 仅作离线兜底与调试。 */
const fs=require('fs'), path=require('path');
const ROOT=path.resolve(__dirname,'..');
const OUT=path.join(ROOT,'www');
const items=['index.html','css','js','assets'];
const SKIP=/\.(png|jpg|jpeg|gif|webp|mp4)$/i; // 大资源不重复拷贝逻辑见下

function copy(src,dst){
  const st=fs.statSync(src);
  if(st.isDirectory()){
    if(!fs.existsSync(dst)) fs.mkdirSync(dst,{recursive:true});
    for(const name of fs.readdirSync(src)){
      // 只拷贝必要资源目录，跳过临时截图/expr 原图
      if(name.startsWith('_')||name==='vendor'&&false) continue;
      copy(path.join(src,name),path.join(dst,name));
    }
  }else{
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    fs.copyFileSync(src,dst);
  }
}
if(fs.existsSync(OUT)) fs.rmSync(OUT,{recursive:true,force:true});
fs.mkdirSync(OUT,{recursive:true});
for(const it of items){
  const s=path.join(ROOT,it);
  if(fs.existsSync(s)) copy(s,path.join(OUT,it));
}

/* ---- v26 关键修复：内联 Capacitor 原生桥 capacitor.js ----
   之前 APK 里只有 cordova.js，没有 capacitor.js（CLI 未注入），
   导致 window.Capacitor 不存在、原生插件（NativeVoice）JS 侧无法调用，
   按住说话永远不生效。这里主动把 core 的 capacitor.js 内联到生成的
   www/index.html 的 <head> 最前，确保 APK 一定有桥。
   内联而非外链，规避 WebView 缓存旧文件的问题。 */
try{
  const bridgeSrc=path.join(ROOT,'node_modules','@capacitor','core','dist','capacitor.js');
  const htmlPath=path.join(OUT,'index.html');
  if(fs.existsSync(bridgeSrc) && fs.existsSync(htmlPath)){
    let bridge=fs.readFileSync(bridgeSrc,'utf-8');
    // 防止 JS 内容里的 </script> 提前闭合脚本标签
    bridge=bridge.replace(/<\/script>/gi,'<\\/script>');
    const snippet='<script>/*__CAPACITOR_NATIVE_BRIDGE__*/\n'+bridge+'\n</script>\n';
    let html=fs.readFileSync(htmlPath,'utf-8');
    if(html.indexOf('__CAPACITOR_NATIVE_BRIDGE__')<0){
      if(/<head[^>]*>/i.test(html)){
        html=html.replace(/<head[^>]*>/i,m=>m+'\n'+snippet);
      }else{
        html=snippet+html;
      }
      fs.writeFileSync(htmlPath,html,'utf-8');
      console.log('capacitor.js 已内联到 www/index.html（'+bridge.length+' 字节）');
    }else{
      console.log('capacitor.js 已存在，跳过内联');
    }
  }else{
    console.warn('未找到 capacitor.js 或 index.html，原生桥未注入！');
  }
}catch(e){
  console.error('内联 capacitor.js 失败：',e.message);
}
console.log('www/ 已生成，用于 Capacitor 打包');
