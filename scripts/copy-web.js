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
console.log('www/ 已生成，用于 Capacitor 打包');
