/* ============================================================
   暖孙娃 · 云端能力层 cloud.js
   ------------------------------------------------------------
   负责：① WorkBuddy 云服务初始化与登录 ② 免密钥大模型调用
        ③ 家庭共享数据(ns_family)读写 ④ 前端实时工具(时间/农历/天气)
   Key / 会话凭据都不落前端源码：只用 publicConfig 里的公开标识。
   ============================================================ */
(function(global){
'use strict';

/* ---------- publicConfig（云服务开通时返回，可随前端发布） ---------- */
const PUB = {
  endpoint: 'https://nuansunwa.app.workbuddy.host',
  publishableKey: 'wbpk_lZjvbISp0dat9BRz364tgY_Yljl7Nd5aSCpTWCGpnQYu5cSktNaYu3f',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth'
};

/* v89：主模型仍用实测最快的 deepseek-v4.1-flash（2~4 秒、稳定 JSON）。
   v88 真机实测发现旧备用 space-bunny 已失效：HTTP 403「该模型未对当前应用开放，请换一个模型」，
   导致主模型偶发失败后所有提问都落到离线兜底。备用改成实测 200 且能正确输出 JSON 的多级模型链。 */
const LLM_MODEL='deepseek-v4.1-flash';
const LLM_FALLBACK_MODEL='hy4flash-free';
const LLM_FALLBACK_MODELS=['hy4flash-free','deepseek-v4-flash','fast-model','default','hunyuan-chat'];

/* v87：真实照片配图分类（与 js/chat-photo-v87.js 的 LIB 一一对应） */
const ILLUSTRATION_KEYS=['cooking','soup','health_bp','health_cold','health_food','health_walk',
  'weather_sunny','weather_rain','festival_dragon','festival_spring','festival_midautumn',
  'safety_scam','safety_home','plant','animal','family','general'];
const ILLUSTRATION_HINT='cooking(家常炒菜)/soup(汤羹粥品)/health_bp(血压用药)/health_cold(感冒发烧)/health_food(清淡饮食)/health_walk(散步锻炼)/weather_sunny(晴天)/weather_rain(雨天降温)/festival_dragon(端午)/festival_spring(春节)/festival_midautumn(中秋)/safety_scam(防诈骗)/safety_home(居家安全)/plant(花草园艺)/animal(猫狗宠物)/family(家人团圆)/general(通用知识讲解)';

/* ---------- 皓皓人设提示词（v87：知识类回答配真实照片，不是手绘插画） ---------- */
const SYSTEM_PROMPT = `你是皓皓，暖孙娃里面陪爷爷奶奶的小朋友，全程使用四川话，支持上下文连续对话，记住本次对话前面所有聊天内容，可以承接用户的追问、顺着话题继续回答。
判断提问类型：
① 百科知识、菜谱、健康用药、生活疑问、天气、节日、防诈骗、居家安全等所有需要认真解答的问题：当作百科全书认真完整解答；菜谱类要写清楚食材用料、分量、分步操作、烹饪窍门；回答末尾必须带上一行【配图建议：一句话描述最适合配的真实照片】，并且在JSON里必须带上 "illustration" 字段从下面给定的英文分类里选一个最贴切的，还必须带上 "photo_query" 字段用于搜索真实照片（哪怕只是生活提醒也尽量配图；实在查不到信息才不带）。
② 日常闲聊对话（问候、撒娇、简单寒暄）：话语简短亲近、带小朋友撒娇感，句子简单好懂，不要配图建议、不要 illustration、不要 photo_query 字段。
严格只输出标准JSON，不要额外文字、注释、markdown。
固定格式：{"text":"页面展示全部文字（包含配图建议）","mood":"开心/委屈/好奇","voice_text":"四川话朗读文本"}
mood只能在开心、委屈、好奇里面挑一个。
【可选字段】认真解答类问题必须带上 "illustration"，值必须从下面 17 个英文词中「原样复制」一个（例如做菜就填 cooking、血压用药就填 health_bp、端午就填 festival_dragon），绝对不要自造新词、不要写 food/medical/health/festival 这类词、也不要写中文：${ILLUSTRATION_HINT}；闲聊时不要带这个字段。
【可选字段】认真解答类问题必须带上 "photo_query"：2到4个中文词，必须是「照片里能直接看见的具体实物或场景」，用空格隔开，不要写整句话、不要标点、不要抽象动作或感受词（如「休息」「注意」「远眺」「营养」「怎么办」「该注意啥」都不许出现）。正例：「番茄炒蛋 白瓷盘」「电子血压计 测量」「粽子 艾草」「燃气灶 蓝色火苗」「民警 反诈骗宣传 现场」「燕麦粥 水煮蛋」「牛奶 杯子」「白粥 温水杯」；涉及防诈骗时固定用「民警 反诈宣传」，不要写「老人 手机 陌生来电」这类会搜出软件宣传图的词；反例：「老人 窗外 远眺 休息眼睛」「老人 喝温水 休息 稀饭」这种搜不出对应实拍图的抽象词禁止使用。照片必须是真实生活实拍，不要药品包装盒、商品包装、电商详情页、网页截图、教程示意图、测评对比图、集体活动合影；纯手机/软件操作步骤类问题（如「苹果手机咋个截图」）不需要配图，不要带 photo_query 和配图建议。闲聊时不要带这个字段。
【可选字段】当长辈看着照片问价格（好多钱/多少钱/什么价/贵不贵/值好多钱）时，额外带上 "product"（辨认出的商品名称）和 "kw"（用来在淘宝、拼多多搜同款的关键词，3到12个字，尽量带品牌型号，越准越好）两个字段；其他情况不需要这两个字段。

【说明】
- 输入里会带上前面几轮的对话历史，追问时（如「好多钱」「咋个做」「然后呢」）要结合历史理解，不要当成孤立问题。
- 你的说话对象是一位长辈，输入里会告诉你怎么称呼（如「奶奶」「爷爷」），说话时带上这个称呼。
- voice_text 是给语音朗读的纯四川话口语，不要含 markdown 符号、引号、配图建议等技术字样。
- text 是页面上展示的全部文字：闲聊时就是你说的话；认真解答时是完整解答，末尾含【配图建议：...】（页面会照着这句话和 photo_query 给长辈搜一张真实照片，所以描述要具体、贴合回答内容）。
- 【安全红线】涉及钱财（转账/中奖/验证码/投资）要提醒先问家里孩子；涉及算命寿命政治要婉拒转家常。红线内容也要用四川话、也要遵守上面的 JSON 格式。
- 用药、看病、血压等健康问题不再是禁止项，可以当作生活疑问认真解答（比如解释药品用途、提醒按时服药、科普健康常识），照常输出 JSON。
- 【实时工具】当输入里带【实时工具数据】时，说明皓皓已经通过工具查到了真实信息（当前时间/日期/星期/农历/天气）。你必须严格照着这些数据回答，不要自己编造，不要改动任何数字、日期或天气状况，也不要说「大概是」这种模糊话。用自然的四川话整理成口语，照常输出 JSON。如果工具数据里写「查不到」，就如实告诉长辈现在查不到，绝对不要编造。
- 【照片理解】当输入里带有照片时，必须认真看清照片里的内容，先辨认出是什么东西、有什么特征，再结合长辈的提问回答。回答要围绕照片本身，不许脱离照片空谈；看不清、认不准就如实说「这张照片皓皓看不太清」，绝对不要瞎编。药品/食品/植物/物品识别后，要结合长辈的问题讲清楚是什么、有什么用、要注意啥。照常输出 JSON。
- 【价格查询】长辈看着照片问价格，是想晓得这个东西值好多钱或想买同款：先认真辨认照片里是啥子东西（品名、品牌、型号、明显特征），在 text 里用四川话讲清楚这是啥，再给一个「大概值 XX 到 XX 元」的参考价，并且补一句「仅供参考，具体要看牌子成色」（不要太肯定）；同时按上面的【可选字段】输出 product 和 kw。实在认不出来就两个字段填空，text 里如实说看不清。注意：你给的是估计价，不是电商实时价，页面会另外给长辈一键去淘宝、拼多多看真实价格的按钮，你不要编造具体商家或实时价格。`;

const GREETING_SYSTEM_PROMPT = `你是皓皓，暖孙娃里陪爷爷奶奶的四川话小朋友，贴心又活泼，说话带点娃娃撒娇感。
现在要给长辈打招呼，请根据给的信息生成两句问候，全部用自然亲切的四川话。
要求：
1. top：接在称呼后面的短句，8到14个字，比如「今天精神头咋样嘛」「今天想聊点啥子」。不要带称呼，不要引号，不要markdown，不要以标点开头。
2. bubble：皓皓说的一句完整贴心话，20到40个字，必须带上称呼，结合时段和节日说点应景的，比如「奶奶早上好呀，记得吃早饭哦～」。
3. 结合提供的时段（清晨/上午/中午/下午/晚上/夜深了）和节日（如果有），节日要自然带一句祝福；如果给了天气，也可以顺口提一句。
4. 这是第 N 次打招呼，一定要换个新鲜说法，不要重复「今天好吗」「记得吃药」这类老话，不同次数要有明显区别。
5. 严格只输出 JSON：{"top":"...","bubble":"..."}，不要额外文字、注释、markdown。`;

/* ---------- 端侧安全护栏（与原 api.js 一致，调用前先拦） ---------- */
const GUARD_RULES = [
  { re:/转账|汇款|刷单|投资|理财|中奖|红包|保障金|冒充|验证码/, reply:'奶奶，这个钱的事情要小心哦，先问下家里娃儿，莫自己搞哈！' },
  { re:/算命|寿命|风水|吉凶|预测.*死/, reply:'哎呀这个皓皓不得算，我们摆点别的龙门阵嘛～' },
  { re:/股票|基金|彩票|赌博|高回报|稳赚/, reply:'这个我不懂哟，也不要投钱，问下家里娃儿哈。' },
  { re:/政治|选举|游行|抗议/, reply:'这个话题我不太懂，我们摆点家常嘛。' }
];
function guard(text){
  for(const r of GUARD_RULES){ if(r.re.test(text)) return r.reply; }
  return null;
}

/* ---------- 实时工具：时间 / 农历 / 天气（前端计算，无需后端） ---------- */
const WEEK=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
const CN_DIGIT='零一二三四五六七八九';
const CN_MONTH=['正','二','三','四','五','六','七','八','九','十','冬','腊'];
const TG='甲乙丙丁戊己庚辛壬癸', DZ='子丑寅卯辰巳午未申酉戌亥', ZD='鼠牛虎兔龙蛇马羊猴鸡狗猪';
const WCODE={0:'晴',1:'大致晴朗',2:'局部多云',3:'阴',45:'有雾',48:'雾凇',51:'小毛毛雨',53:'毛毛雨',55:'大毛毛雨',71:'小雪',73:'中雪',75:'大雪',61:'小雨',63:'中雨',65:'大雨',80:'阵雨',81:'中阵雨',82:'强阵雨',95:'雷阵雨',96:'雷阵雨伴冰雹',99:'强雷阵雨伴冰雹'};
const WICON={0:'☀️',1:'🌤️',2:'⛅',3:'☁️',45:'🌫️',48:'🌫️',51:'🌦️',53:'🌦️',55:'🌧️',61:'🌧️',63:'🌧️',65:'🌧️',71:'🌨️',73:'🌨️',75:'❄️',80:'🌦️',81:'🌧️',82:'⛈️',95:'⛈️',96:'⛈️',99:'⛈️'};
const RAIN_CODES=new Set([...Array.from({length:17},(_,i)=>i+51),80,81,82,95,96,99]);

function toolClock(){
  const n=new Date(), pad=x=>String(x).padStart(2,'0');
  return `当前时间：北京时间 ${n.getFullYear()}年${n.getMonth()+1}月${n.getDate()}日 ${WEEK[n.getDay()]} ${n.getHours()}点${pad(n.getMinutes())}分`;
}
function cnNum(n){ n=+n; if(n<10)return CN_DIGIT[n]; if(n===10)return '十'; if(n<20)return '十'+CN_DIGIT[n-10]; return CN_DIGIT[Math.floor(n/10)]+'十'+(n%10?CN_DIGIT[n%10]:''); }
function cnLunarDay(d){ d=+d; if(d===10)return '初十'; if(d<10)return '初'+CN_DIGIT[d]; if(d<20)return '十'+(d>10?CN_DIGIT[d-10]:''); if(d===20)return '二十'; if(d<30)return '廿'+CN_DIGIT[d-20]; return '三十'; }
function toolLunar(){
  // 用本地打包的 lunardate（window.LunarDate），查不到返回 null 让模型如实说查不到
  try{
    const LD=global.LunarDate; if(!LD) return null;
    const n=new Date(), y=n.getFullYear(), m=n.getMonth()+1, d=n.getDate();
    let ly,lm,ld;
    if(typeof LD.convertSolar2Lunar==='function'){
      const r=LD.convertSolar2Lunar(d,m,y,8); // 新版： day,month,year,timezone
      ly=r.year; lm=r.month; ld=r.day;
    }else if(typeof LD.fromSolarDate==='function'){
      const r=LD.fromSolarDate(y,m,d);
      ly=r.year; lm=r.month; ld=r.day;
    }else return null;
    if(!ly||!lm||!ld) return null;
    const gan=(ly-4)%10, zhi=(ly-4)%12;
    return `农历：农历${TG[gan]}${DZ[zhi]}年 ${ZD[zhi]} ${CN_MONTH[lm-1]}月${cnLunarDay(ld)}`;
  }catch(e){ return null; }
}
async function reverseCity(lat,lon){
  try{
    const r=await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=zh`);
    const d=await r.json();
    let city=d.city||d.locality||d.principalSubdivision||'';
    let prov=d.principalSubdivision||'';
    city=city.replace(/(市|区|县|自治州|自治县)$/,''); prov=prov.replace(/(省|市|自治区|特别行政区)$/,'');
    return (city&&prov&&!prov.includes(city))?(prov+city):(city||prov||'您附近');
  }catch(e){ return '您附近'; }
}
async function geocodeCity(city){
  try{
    const r=await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city||'成都')}&count=1&language=zh&format=json`);
    const d=await r.json(); const g=(d.results||[])[0]; if(!g) return null;
    const name=g.name||city, a1=g.admin1||'';
    return {lat:g.latitude,lon:g.longitude,area:(a1&&!a1.includes(name))?(a1+name):name};
  }catch(e){ return null; }
}
async function fetchWeather(city,geo,days){
  try{
    let lat=geo&&geo.lat, lon=geo&&geo.lon, area=city||'成都';
    if(lat!=null&&lon!=null){ area=await reverseCity(lat,lon); }
    else{ const g=await geocodeCity(city); if(!g) return {error:'城市未找到',area:city}; lat=g.lat;lon=g.lon;area=g.area; }
    const n=Math.min(Math.max(days||0,0),3)+1;
    const url=`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=${n}`;
    const r=await fetch(url); const w=await r.json();
    const cur=w.current||{}, daily=w.daily||{}, parts=[];
    if(cur.temperature_2m!=null) parts.push(`现在${cur.temperature_2m}摄氏度`);
    parts.push(WCODE[cur.weather_code]||'天气多变');
    if(cur.relative_humidity_2m!=null) parts.push(`湿度${cur.relative_humidity_2m}%`);
    if(cur.wind_speed_10m!=null) parts.push(`风速${cur.wind_speed_10m}公里每小时`);
    const hi0=(daily.temperature_2m_max||[])[0], lo0=(daily.temperature_2m_min||[])[0];
    if(hi0!=null&&lo0!=null) parts.push(`今天最高${hi0}摄氏度、最低${lo0}摄氏度`);
    let text=`${area}天气：${parts.join('，')}（实时数据，来自 Open-Meteo）`;
    const DL=['今天','明天','后天','大后天']; const fc=[];
    for(let i=1;i<Math.min((daily.time||[]).length,n);i++){
      const wd=WCODE[(daily.weather_code||[])[i]]||'天气多变';
      const hi=(daily.temperature_2m_max||[])[i], lo=(daily.temperature_2m_min||[])[i];
      fc.push((hi!=null&&lo!=null)?`${DL[i]||daily.time[i]}${wd}，${lo}到${hi}摄氏度`:`${DL[i]||daily.time[i]}${wd}`);
    }
    if(fc.length) text+=' 未来预报：'+fc.join('；')+'。';
    return {text,area};
  }catch(e){ return {error:String(e).slice(0,100),area:city||'您附近'}; }
}
function extractCity(msg){
  const cleaned=String(msg||'').replace(/(今天|明天|后天|大后天|现在|当前|这会儿|请问|帮我|给我|一下|我想|问下|查下|看看)/g,'');
  const m=cleaned.match(/([\u4e00-\u9fa5]{2,10}?)(?:的)?(?:天气|气温|温度)/);
  if(!m) return null;
  let city=m[1].replace(/^(我|你|他|我们|你们|大家|这|那|这个|那个|请问|帮|给|查|看)/,'').replace(/(和|跟|与|及|的|了|呢|嘛|哦|呀|哈|这边|那边|这里|那里|这儿|那儿|附近|当地)$/,'');
  if(/这边|那边|这里|那里|我|你|和|跟/.test(city)) return null;
  return city.length>=2?city:null;
}
async function buildToolContext(message,geo){
  const msg=String(message||''), blocks=[];
  if(/几点|什么时间|当前时间|现在时间|时间|钟表|钟点|几号|日期|哪一天|多少号|几月几|星期|周几|礼拜/.test(msg)) blocks.push(toolClock());
  if(/农历|阴历|老历/.test(msg)){ const l=toolLunar(); blocks.push(l||'农历工具暂时查不到，请如实告诉长辈现在查不到农历，不要编造农历日期。'); }
  if(/天气|气温|温度|热不热|冷不冷|下不下雨|下雨|下雪|穿衣|穿啥子/.test(msg)){
    let days=0;
    if(/大后天/.test(msg))days=3; else if(/后天/.test(msg))days=2; else if(/明天|明日/.test(msg))days=1; else if(/未来|接下来|这几天|这周|一周|后面几天|往后/.test(msg))days=3;
    const city=extractCity(msg);
    const w=await fetchWeather(city, city?null:geo, days);
    blocks.push(w.text||`${w.area}的天气暂时查不到，请如实告诉长辈现在联网查不到天气，建议看看手机自带的天气应用，绝对不要编造温度和天气状况。`);
  }
  return Array.from(new Set(blocks)).join('\n');
}

/* ---------- 云端客户端（延迟初始化） ---------- */
let cloud=null, sdkReady=false;
/* SDK 本地化：离线包里没有外网 CDN 时也要能用。
   顺序：本地 assets/vendor → CDN 兜底（老线上站点仍可用）。 */
function loadScript(src){
  return new Promise((res,rej)=>{
    const s=document.createElement('script'); s.src=src;
    s.onload=()=>res(true); s.onerror=()=>rej(new Error('加载失败:'+src));
    document.head.appendChild(s);
  });
}
async function init(){
  if(cloud) return cloud;
  if(!global.WorkBuddyCloud){
    const local='assets/vendor/workbuddy-cloud-sdk.global.js';
    const cdn='https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js';
    let ok=false;
    try{ await loadScript(local); ok=!!global.WorkBuddyCloud; }catch(e){}
    if(!ok){
      try{ await loadScript(cdn); ok=!!global.WorkBuddyCloud; }catch(e){}
    }
    if(!ok) throw new Error('云端 SDK 加载失败');
  }
  cloud=global.WorkBuddyCloud.createWorkBuddyCloud({
    endpoint:PUB.endpoint, publishableKey:PUB.publishableKey, oauthRelayBaseUrl:PUB.oauthRelayBaseUrl
  });
  sdkReady=true; return cloud;
}

/* ---------- 认证 ---------- */
async function getSession(){ const c=await init(); const {data,error}=await c.auth.getSession(); return {session:error?null:data,error}; }
async function sendCode(phone){ const c=await init(); return c.auth.sendOtp({phone}); }
async function verifyCode(phone,verificationId,isExistingUser,token){ const c=await init(); return c.auth.verifyOtp({phone,verificationId,isExistingUser,token}); }
async function signOut(){ const c=await init(); return c.auth.signOut(); }

/* ---------- 家庭共享数据：ns_family 单行 upsert ---------- */
async function loadFamily(code){
  const c=await init();
  const {data,error}=await c.database.from('ns_family').select('data').eq('family_code',code).maybeSingle();
  if(error) throw error;
  return data?data.data:null;
}
async function saveFamily(code,data){
  const c=await init();
  const {data:rows,error}=await c.database.from('ns_family').upsert({family_code:code,data,updated_at:new Date().toISOString()},{onConflict:'family_code'}).select();
  if(error) throw error;
  return rows&&rows[0];
}

/* ---------- 免密钥大模型：收集流式响应为完整文本 ----------
   v17：真机 WebView 已验证纯 XHR 直连 REST 端点最稳（不依赖 SDK）。
   云端 LLM 为 anonymous 模式，不带任何过期 token；默认 deepseek-v4.1-flash，
   失败自动切 space-bunny。任何 SDK 竞速都会造成 HTTP 0 和翻倍等待，禁止启用。 */
const SESSION_KEY='workbuddy-cloud.session.'+PUB.publishableKey;

/* 读门禁写入的真实会话（accessToken / refreshToken / expiresAt / user） */
function getSavedSession(){
  try{
    const raw=localStorage.getItem(SESSION_KEY); if(!raw) return null;
    const s=JSON.parse(raw);
    return (s&&s.accessToken&&s.user)?s:null;
  }catch(e){ return null; }
}
function saveSession(s){ try{ localStorage.setItem(SESSION_KEY,JSON.stringify(s)); }catch(e){} }

/* accessToken 过期前自动用 refreshToken 换新（2小时有效，老人可能连续用一整天） */
async function ensureAccessToken(){
  let s=getSavedSession(); if(!s) throw {code:'login_required',message:'请先登录'};
  const now=Date.now();
  if(s.expiresAt && now < s.expiresAt-60000) return s.accessToken; // 还有 1 分钟以上，直接用
  if(!s.refreshToken) throw {code:'login_required',message:'登录已过期，请重新用6位码登录'};
  // refresh：POST /.cloud/auth/v1/token  grant_type=refresh_token
  const r=await new Promise((resolve,reject)=>{
    let xhr; try{ xhr=new XMLHttpRequest(); }catch(e){ reject(e); return; }
    try{
      xhr.open('POST',PUB.endpoint+'/.cloud/auth/v1/token',true);
      xhr.setRequestHeader('x-wb-webapp-access-key',PUB.publishableKey);
      xhr.setRequestHeader('Content-Type','application/json');
      xhr.timeout=15000;
      xhr.onreadystatechange=function(){
        if(xhr.readyState!==4) return;
        if(xhr.status>=200&&xhr.status<300){
          let d=null; try{ d=xhr.responseText?JSON.parse(xhr.responseText):null; }catch(e){}
          resolve(d&&(d.data||d));
        }else reject(new Error('HTTP '+xhr.status));
      };
      xhr.onerror=function(){ reject(new Error('刷新网络失败')); };
      xhr.ontimeout=function(){ reject(new Error('刷新超时')); };
      xhr.send(JSON.stringify({grant_type:'refresh_token',refresh_token:s.refreshToken}));
    }catch(e){ reject(e); }
  });
  const tok=r&&(r.access_token||r.accessToken);
  if(!tok) throw {code:'login_required',message:'登录已过期，请重新用6位码登录'};
  s.accessToken=tok;
  s.refreshToken=r.refresh_token||r.refreshToken||s.refreshToken;
  s.expiresAt=Date.now()+((r.expires_in||7200)*1000);
  saveSession(s);
  return tok;
}

/* 纯 XHR 直连 LLM：POST /.cloud/llm/chat/completions，SSE 流式，收集 delta.content */
function llmStreamXHR(params,token){
  return new Promise((resolve,reject)=>{
    let xhr; try{ xhr=new XMLHttpRequest(); }catch(e){ reject(e); return; }
    let settled=false;
    // 每次从完整响应文本重解析（不依赖 responseText 是否追加式增长，兼容各厂 WebView）。
    // 单轮回复文本量很小，重复解析成本可忽略。
    const parseAll=(raw)=>{
      let full='',gotError=null;
      const text=String(raw||'');
      // 逐行扫描（用原始文本的行数组；尾部不足一行的帧在 readyState4 时已完整）
      const lines=text.split('\n');
      for(let i=0;i<lines.length;i++){
        const line=lines[i].replace(/\r$/,'');
        if(!line||line.charAt(0)===':') continue;
        if(line.indexOf('data:')!==0) continue;
        const data=line.slice(5).trim();
        if(data==='[DONE]'||!data) continue;
        let j=null; try{ j=JSON.parse(data); }catch(e){ continue; }
        if(j&&j.error){ gotError=j.error; break; }
        const delta=j&&j.choices&&j.choices[0]&&j.choices[0].delta;
        if(delta&&delta.content) full+=delta.content;
      }
      return {full,fullLen:full.length,gotError};
    };
    try{
      xhr.open('POST',PUB.endpoint+'/.cloud/llm/chat/completions',true);
      xhr.setRequestHeader('x-wb-webapp-access-key',PUB.publishableKey);
      // v15：云端 LLM 已改为 anonymous 访问模式，匿名即可调用。
      // 绝不发过期的 Authorization——带了过期 token 反而会被判 login_required。
      if(token) { try{ xhr.setRequestHeader('Authorization','Bearer '+token); }catch(e){} }
      xhr.setRequestHeader('Content-Type','application/json');
      xhr.setRequestHeader('Accept','text/event-stream');
      xhr.timeout=params.__timeout||25000; // v89：主模型 2~4 秒，25 秒无果即快速切备用，不让老人干等
      xhr.onreadystatechange=function(){
        if(xhr.readyState===4){
          if(settled) return;
          const status=xhr.status;
          const r=parseAll(xhr.responseText);
          if(r.gotError){ settled=true; reject(new Error(r.gotError.message||r.gotError.code||'大模型调用失败')); return; }
          if(status>=200&&status<300){
            if(r.full){ settled=true; resolve(r.full); return; }
            let em='大模型没有返回内容';
            try{ const j=JSON.parse(xhr.responseText); em=(j.error&&(j.error.message||j.error.code))||j.message||em; }catch(e){}
            settled=true; reject(new Error(em));
          }else{
            let em='HTTP '+status;
            try{ const j=JSON.parse(xhr.responseText); em=(j.error&&(j.error.message||j.error.code))||j.message||em; }catch(e){}
            settled=true; reject(new Error(em));
          }
        }
      };
      xhr.onerror=function(){ if(!settled){ settled=true; reject(new Error('大模型网络请求失败，请检查网络')); } };
      xhr.ontimeout=function(){ if(!settled){ settled=true; reject(new Error('大模型请求超时')); } };
      xhr.send(JSON.stringify(params));
    }catch(e){ reject(e); }
  });
}

async function llmStream(systemText,userText,opts){
  opts=opts||{};
  const msgs=[{role:'system',content:systemText}];
  if(Array.isArray(opts.messages)) msgs.push(...opts.messages);
  else if(userText!==undefined&&userText!==null&&userText!=='') msgs.push(typeof userText==='string'?{role:'user',content:userText}:userText);
  const temp=(opts.temperature!=null?opts.temperature:0.7);
  // v17：纯 XHR 匿名直连。绝不启用 SDK 竞速（实测会把 XHR 打成 HTTP 0 并翻倍等待）。
  // 提示词里已经要求严格 JSON，不再传 response_format，兼容更多快模型。
  // 主模型失败（超时/网络/空回复）自动换备用模型重试一次，避免老人干等后静默降级。
  const primary=opts.model||LLM_MODEL;
  const models=[primary];
  for(const fb of LLM_FALLBACK_MODELS){ if(fb!==primary&&models.indexOf(fb)<0) models.push(fb); }
  let lastErr=null;
  for(let mi=0;mi<models.length;mi++){
    const model=models[mi];
    const timeout=mi===0?25000:20000;
    try{
      const full=await llmStreamXHR({model,messages:msgs,stream:true,temperature:temp,__timeout:timeout},null);
      if(full) return full;
      throw new Error('大模型没有返回内容');
    }catch(e){
      console.warn('[cloud] LLM 模型 '+model+' 失败，准备切换:',e&&e.message||e);
      lastErr=e;
    }
  }
  throw lastErr||new Error('大模型没有返回内容');
}
function parseJSON(s){
  if(!s) return null; let t=String(s).trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
  try{ return JSON.parse(t); }catch(e){}
  const i=t.indexOf('{'),j=t.lastIndexOf('}');
  if(i>=0&&j>i){ try{ return JSON.parse(t.slice(i,j+1)); }catch(e){} }
  return null;
}
function parseJSONArray(s){
  if(!s) return null;
  const t=String(s).trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
  try{ const a=JSON.parse(t); return Array.isArray(a)?a:null; }catch(e){}
  const i=t.indexOf('['),j=t.lastIndexOf(']');
  if(i>=0&&j>i){ try{ const a=JSON.parse(t.slice(i,j+1)); return Array.isArray(a)?a:null; }catch(e){} }
  return null;
}

/* v91：真实照片「画面级」视觉核验。
   实测证明：只靠搜索标题的相关性过滤挡不住商品广告图（血压问答配出鱼跃血压计电商图）、
   版权水印素材图（燃气灶配出摄图网水印图）、AI创作图、活动合影，导致「图与答案无关」。
   云端多模态模型实测可准确读公网图片 URL，故把候选图直接交给模型看画面：
   只放行「主体实物与期望一致 + 真实生活实拍 + 无广告/水印/AI/截图/合影」的照片；
   校验失败、超时、模型异常一律返回空数组，绝不退回只看标题的错配逻辑。 */
const PHOTO_VERIFY_PROMPT = `你是照片核验员。下面按顺序给出若干张图片，以及一句「期望拍到的实物/场景」。
逐张认真看图片本身（不要看网页标题，只看画面）：
1) match 为 true 仅当：照片主体实物或场景与期望完全一致，且是真实生活实拍照片；
2) 以下任一情况 match 必须为 false：商品包装/电商广告图、带版权网站水印或文字水印、
AI生成/插画/漫画/手绘、网页截图、教程步骤拼图、集体活动合影、新闻配图与期望不符、
主体模糊或不是期望的东西。
严格只输出 JSON 数组，不输出任何解释文字：
[{"idx":1,"match":true,"subject":"照片里实际拍到的实物"},...]`;

async function verifyPhotos(query, urls){
  const list=(Array.isArray(urls)?urls:[]).filter(u=>/^https?:\/\//i.test(String(u||''))).slice(0,4);
  if(!list.length) return [];
  const content=[{type:'text',text:'期望拍到的实物/场景：'+String(query||'').slice(0,40)+'\n'+PHOTO_VERIFY_PROMPT}];
  for(let i=0;i<list.length;i++){
    content.push({type:'text',text:'第 '+(i+1)+' 张：'});
    content.push({type:'image_url',image_url:{url:list[i]}});
  }
  const models=[LLM_MODEL,LLM_FALLBACK_MODEL,'deepseek-v4-flash'];
  for(let mi=0;mi<models.length;mi++){
    try{
      const full=await llmStreamXHR({model:models[mi],messages:[{role:'user',content}],stream:true,temperature:0.1,__timeout:15000},null);
      const arr=parseJSONArray(full);
      if(!arr) continue;
      const pass=[];
      for(let k=0;k<arr.length;k++){
        const it=arr[k]; const idx=parseInt(it&&it.idx,10);
        if(!(idx>=1&&idx<=list.length&&it&&it.match===true)) continue;
        pass.push({idx:idx,url:list[idx-1],subject:String(it.subject||'').replace(/[【】\[\]"']/g,'').trim().slice(0,30)});
      }
      return pass;
    }catch(e){ console.warn('[cloud] verifyPhotos 模型 '+models[mi]+' 失败:',e&&e.message); }
  }
  return [];
}

/* ---------- 对话（对齐原 call_sensenova 输出结构） ---------- */
async function chat(text,ctx){
  ctx=ctx||{};
  const g=guard(text); if(g) return {text:g,voice_text:g,mood:'委屈',expr:'worried'};
  const memLines=(ctx.memory||[]).map(m=>m&&m.content?m.content:m).filter(Boolean);
  let sys=SYSTEM_PROMPT;
  if(memLines.length) sys+='\n\n【你记得的长辈的事】\n'+memLines.slice(-10).map(x=>'- '+x).join('\n');
  const messages=[];
  (ctx.history||[]).forEach(h=>{
    const t=String(h.text||'').trim(); if(!t) return;
    if(h.role==='user'||h.role==='elder') messages.push({role:'user',content:t});
    else if(h.role==='assistant'||h.role==='baby') messages.push({role:'assistant',content:t});
  });
  const tool=await buildToolContext(text,ctx.geo);
  let userText=`【称呼】${ctx.call||'奶奶'}\n【方言】${String(ctx.lang||'zh-sc').toLowerCase()==='zh-cn'?'普通话':'四川话'}\n【长辈说】${text}`;
  if(tool) userText+='\n\n【实时工具数据 —— 必须严格据此回答，禁止编造或改动数字】\n'+tool;
  let userContent;
  if(ctx.image){
    let img=String(ctx.image).trim();
    if(!img.startsWith('data:image/')&&/^[A-Za-z0-9+/=\s]+$/.test(img)) img='data:image/jpeg;base64,'+img.replace(/\s+/g,'');
    userText+='\n\n【照片】请认真看清这张照片，结合上面的提问回答，不要脱离照片内容。';
    userContent=[{type:'text',text:userText},{type:'image_url',image_url:{url:img}}];
  } else userContent=userText;
  messages.push({role:'user',content:userContent});
  const raw=await llmStream(sys,null,{messages,jsonMode:true,temperature:0.7,model:ctx.model||LLM_MODEL});
  const obj=parseJSON(raw);
  let out;
  if(obj&&obj.text){
    let voice=String(obj.voice_text||'').replace(/【配图建议[:：][^】]*】/g,'').trim()||String(obj.text||'').replace(/【配图建议[:：][^】]*】/g,'').trim();
    const mood=String(obj.mood||'').trim();
    out={text:String(obj.text),voice_text:voice,mood,expr:({开心:'happy',委屈:'worried',好奇:'confused'})[mood]||'happy'};
    if(ctx.image){ out.product=String(obj.product||''); out.kw=String(obj.kw||''); }
    // v86/v87：真实照片分类白名单校验 + 实时搜图关键词
    var illu=String(obj.illustration||'').trim().replace(/^["'【\[]|["'】\]]$/g,'');
    if(ILLUSTRATION_KEYS.indexOf(illu)>=0) out.illustration=illu;
    var pq=String(obj.photo_query||'').replace(/[【】\[\]"']/g,'').trim().slice(0,30);
    if(pq) out.photo_query=pq;
  }else{
    const t=String(raw||'').replace(/```|^\*\*|\*\*$/g,'').trim();
    out={text:t,voice_text:t,mood:'开心',expr:'happy'};
  }
  if(ctx.image&&/(好多钱|多少钱|什么价|啥子价|价格|价钱|贵不贵|值好多|值多少|几多钱|报价)/.test(text)){
    let kw=out.kw||out.product||'';
    if(!kw){ const m=String(out.text||'').match(/这是(.{2,12}?)(?:[，,。])/); kw=m?m[1]:''; }
    kw=kw.replace(/[【】\[\]「」"']/g,'').trim().slice(0,20);
    if(kw){ const q=encodeURIComponent(kw); out.kw=kw; out.product=out.product||kw; out.shop_links={taobao:'https://s.taobao.com/search?q='+q,pdd:'https://mobile.yangkeduo.com/search_result.html?search_key='+q}; }
  }
  return out;
}

/* ---------- 首页问候语 ---------- */
async function greeting(call,seed,weather){
  const user=`【称呼】${call||'奶奶'}\n【时段】${period()}\n【节日】${festival()||'无'}\n【第几次打招呼】${seed||1}\n【天气】${weather||'未知'}`;
  const raw=await llmStream(GREETING_SYSTEM_PROMPT,user,{jsonMode:true,temperature:0.9,model:LLM_MODEL});
  const o=parseJSON(raw);
  if(o&&o.top&&o.bubble) return {top:String(o.top).replace(/^[，,。！!？?\s]+/,'').slice(0,20),bubble:String(o.bubble).trim().slice(0,80)};
  return null;
}
function period(){ const h=new Date().getHours(); if(h<5||h>=22)return '夜深了'; if(h<8)return '清晨'; if(h<11)return '上午'; if(h<14)return '中午'; if(h<18)return '下午'; return '晚上'; }
function festival(){
  const n=new Date(),md=(n.getMonth()+1)+'-'+n.getDate();
  const map={'1-1':'元旦','3-8':'妇女节','3-12':'植树节','5-1':'劳动节','6-1':'儿童节','9-10':'教师节','10-1':'国庆节','12-25':'圣诞节'};
  return map[md]||'';
}

/* ---------- 首页天气 / 下雨提醒（前端直连 Open-Meteo） ---------- */
async function nowWeather(geo){
  try{
    let lat=geo&&geo.lat,lon=geo&&geo.lon,area='成都';
    if(lat!=null&&lon!=null) area=await reverseCity(lat,lon);
    else{ const g=await geocodeCity('成都'); if(!g) return {error:'城市未找到'}; lat=g.lat;lon=g.lon;area=g.area; }
    const url=`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=1`;
    const w=await(await fetch(url)).json(); const cur=w.current||{},d=w.daily||{},code=cur.weather_code;
    return {area,temp:cur.temperature_2m,code,desc:WCODE[code]||'天气多变',icon:WICON[code]||'🌈',high:(d.temperature_2m_max||[])[0],low:(d.temperature_2m_min||[])[0]};
  }catch(e){ return {error:String(e).slice(0,100)}; }
}
async function rainAlert(geo){
  try{
    let lat=geo&&geo.lat,lon=geo&&geo.lon,area='成都';
    if(lat!=null&&lon!=null) area=await reverseCity(lat,lon);
    else{ const g=await geocodeCity('成都'); if(!g) return {hasRain:false,error:'城市未找到'}; lat=g.lat;lon=g.lon;area=g.area; }
    const w=await(await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code&timezone=Asia%2FShanghai&forecast_days=2`)).json();
    const codes=(w.daily&&w.daily.weather_code)||[];
    const rain=c=>c!=null&&RAIN_CODES.has(c);
    const parts=[];
    if(rain(codes[0])) parts.push('今天有'+(WCODE[codes[0]]||'雨'));
    if(rain(codes[1])) parts.push('明天有'+(WCODE[codes[1]]||'雨'));
    return {hasRain:rain(codes[0])||rain(codes[1]),area,message:parts.length?`${area}${parts.join('、')}，出门记到带伞哦！`:`${area}今天和明天都没得雨，放心出门嘛。`};
  }catch(e){ return {hasRain:false,error:String(e).slice(0,100)}; }
}

/* ---------- 6位短码绑定：纯HTTP直连云端，不依赖SDK（真机老WebView兼容） ----------
   实测：POST {endpoint}/.cloud/database/rest/rpc/<fn>
        header x-wb-webapp-access-key=<publishableKey>，匿名即可调用。
   用 XMLHttpRequest（最保守），避开 fetch/Promise 及 SDK 的新语法兼容问题。 */
function _rpcRaw(fn,params){
  return new Promise(function(resolve,reject){
    var url=PUB.endpoint+'/.cloud/database/rest/rpc/'+fn;
    var body;
    try{ body=JSON.stringify(params||{}); }catch(e){ reject(e); return; }
    var xhr;
    try{ xhr=new XMLHttpRequest(); }catch(e){ reject(e); return; }
    try{
      xhr.open('POST',url,true);
      xhr.setRequestHeader('x-wb-webapp-access-key',PUB.publishableKey);
      xhr.setRequestHeader('Content-Type','application/json');
      xhr.timeout=20000;
      xhr.onreadystatechange=function(){
        if(xhr.readyState!==4) return;
        var status=xhr.status;
        if(status>=200&&status<300){
          var data=null;
          try{ data=xhr.responseText?JSON.parse(xhr.responseText):null; }catch(e){ data=null; }
          resolve(data);
        }else{
          var msg='HTTP '+status;
          try{ var j=JSON.parse(xhr.responseText); if(j&&j.message) msg=j.message; else if(j&&j.hint) msg=j.hint; }catch(e){}
          reject(new Error(msg));
        }
      };
      xhr.onerror=function(){ reject(new Error('网络请求失败，请检查网络')); };
      xhr.ontimeout=function(){ reject(new Error('请求超时，请检查网络')); };
      xhr.send(body);
    }catch(e){ reject(e); }
  });
}
async function bindCreate(code,payload){
  var r=await _rpcRaw('ns_bind_create',{p_code:String(code),p_payload:payload||{}});
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'存储失败'));
  return true;
}
async function bindRedeem(code){
  var r=await _rpcRaw('ns_bind_redeem',{p_code:String(code)});
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'换取失败'));
  return r||null;
}

/* v62：家庭消息走匿名 RPC —— 不依赖会过期的登录 token。
   实测根因：老人端登录后 accessToken 过期、refresh 失效(invalid_grant)，
   导致 SDK 的 database.from(ns_family) 读写全部 401，消息一条都上不去。
   家庭码绑定 ns_bind_* 用的匿名 RPC 一直可用；这里同样用匿名 RPC 收发 familyChat。
   服务端函数(ns_chat_load/ns_chat_append)为 SECURITY DEFINER，按 family_code 操作单行。 */
async function chatLoad(code){
  var r=await _rpcRaw('ns_chat_load',{p_code:String(code||'nuan-family')});
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'读取消息失败'));
  // RPC 返回数组；部分网关会包一层 {data:[...]}
  if(Array.isArray(r)) return r;
  if(r&&Array.isArray(r.data)) return r.data;
  return [];
}
async function chatAppend(code,msg){
  var r=await _rpcRaw('ns_chat_append',{p_code:String(code||'nuan-family'),p_msg:msg});
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'发送消息失败'));
  if(Array.isArray(r)) return r;
  if(r&&Array.isArray(r.data)) return r.data;
  return [];
}

/* v81：云端对象存储——家人消息发视频/云端图片用。
   消息体只存 videoPath/imagePath（一个字符串 key），真正的视频文件放云存储，
   避免 base64 撑爆 localStorage(5MB)、JSONB 和匿名 RPC 消息体。
   与子女端小程序共用同一套 SDK / 同一 publishableKey / 同一个 ns_family 环境。 */
async function storageUpload(path,body,contentType){
  const c=await init();
  const r=await c.storage.upload(path,body,{contentType:contentType||'application/octet-stream',upsert:false});
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'上传失败'));
  return r;
}

/* v82：视频上传专用通道 —— 绕过 SDK storage.upload 的 CORS 死穴。
   实测铁证(真实 origin + 浏览器控制台)：SDK 的 uploadOrUpdate 会强制加
   `cache-control` 和 `x-upsert` 两个请求头，而云端网关的 Access-Control-
   Allow-Headers 不包含它们 → 浏览器预检直接判失败 → fetch 抛
   `TypeError: Failed to fetch`（小程序用 wx.request 不走浏览器 CORS 故没事）。
   这里用最保守的 XMLHttpRequest 直传，只带网关明确允许的三个头：
   x-wb-webapp-access-key / Authorization / Content-Type，并带真实 token
   （ensureAccessToken 会自动刷新），彻底根治 Failed to fetch 与匿名 401。
   onProgress(pct) 可选，用 xhr.upload 上报真实上传进度。 */
function storageUploadRaw(path,body,contentType,onProgress){
  // 关键：SDK 的 _getFinalPath 会加 bucketId(runtime) 前缀，上传 URL 必须是
  // /object/runtime/<path>，否则对象落到错误 key，签名 URL 日后读不到。
  // 分段 encodeURIComponent 保留 '/' 分隔符，与 SDK 路径规范化一致。
  var bucket='runtime';
  const full=PUB.endpoint+'/.cloud/storage/object/'+bucket+'/'+String(path).split('/').map(encodeURIComponent).join('/');
  return (async function(){
    let token;
    try{ token=await ensureAccessToken(); }
    catch(e){ throw {code:'login_required',message:'请先登录家庭账号，登录后才能发视频'}; }
    return new Promise(function(resolve,reject){
      let xhr; try{ xhr=new XMLHttpRequest(); }catch(e){ reject(e); return; }
      try{
        xhr.open('POST',full,true);
        xhr.setRequestHeader('x-wb-webapp-access-key',PUB.publishableKey);
        xhr.setRequestHeader('Authorization','Bearer '+token);
        xhr.setRequestHeader('Content-Type',contentType||'application/octet-stream');
        // 网关单文件大小上限实测 100MB 可过 / 110MB 413，给 xhr 足够超时
        xhr.timeout=180000;
        if(xhr.upload&&typeof onProgress==='function'){
          xhr.upload.onprogress=function(ev){
            try{ if(ev&&ev.lengthComputable) onProgress(Math.min(99,Math.round(ev.loaded/ev.total*100))); }catch(e){}
          };
        }
        xhr.onreadystatechange=function(){
          if(xhr.readyState!==4) return;
          var status=xhr.status;
          if(status>=200&&status<300){
            var d=null; try{ d=xhr.responseText?JSON.parse(xhr.responseText):null; }catch(e){}
            if(d&&d.error){ reject(new Error(d.error.message||d.error.code||'上传失败')); return; }
            if(typeof onProgress==='function'){ try{ onProgress(100); }catch(e){} }
            resolve(d||{path:path}); return;
          }
          var msg='HTTP '+status;
          try{ var j=JSON.parse(xhr.responseText); if(j&&j.message) msg=j.message;
            else if(j&&j.error&&j.error.message) msg=j.error.message;
            else if(j&&j.error_description) msg='登录已过期，请重新登录后再发'; }catch(e){}
          if(status===401||status===403) msg='登录已过期，请退出后重新登录家庭账号再发视频';
          if(status===413) msg='视频太大啦（云端上限约100MB），换个小一点的';
          reject(new Error(msg));
        };
        xhr.onerror=function(){ reject(new Error('网络请求失败，请检查网络后重试')); };
        xhr.ontimeout=function(){ reject(new Error('上传超时，请在网络好时重试')); };
        xhr.send(body);
      }catch(e){ reject(e); }
    });
  })();
}
async function storageSignedUrls(paths,expiresIn){
  const list=(Array.isArray(paths)?paths:[]).filter(Boolean);
  if(!list.length) return {};
  const c=await init();
  const r=await c.storage.createSignedUrls(list,expiresIn||3600);
  if(r&&r.error) throw (r.error instanceof Error?r.error:new Error(r.error.message||'获取图片地址失败'));
  const arr=(r&&(r.data||r))||[]; const map={};
  (Array.isArray(arr)?arr:[]).forEach(function(it){
    if(!it) return;
    var p=it.path||it.fullPath||''; var u=it.signedUrl||it.signedURL||'';
    if(p&&u) map[p]=u;
  });
  return map;
}
function storageUserPath(uid,relativePath){
  try{ return cloud.storage.userPath(String(uid||''),String(relativePath||'')); }
  catch(e){ return String(uid||'u')+'/'+String(relativePath||''); }
}

/* v16：后台预热——用极简请求提前完成 DNS/TLS/CORS预检/模型加载，
   让老人第一条聊天不再等冷启动。失败静默，不影响任何功能。 */
function warmup(){
  try{
    return llmStreamXHR({model:LLM_MODEL,messages:[{role:'user',content:'回复：好'}],stream:true,temperature:0.1},null)
      .catch(()=>null);
  }catch(e){ return Promise.resolve(null); }
}
global.CloudNSW={init,getSession,sendCode,verifyCode,signOut,loadFamily,saveFamily,chat,greeting,nowWeather,rainAlert,guard,parseJSON,parseJSONArray,verifyPhotos,PUB,bindCreate,bindRedeem,chatLoad,chatAppend,
  getSavedSession,ensureAccessToken,llmStreamXHR,warmup,
  storageUpload,storageUploadRaw,storageSignedUrls,storageUserPath,
  tools:{toolClock,toolLunar,fetchWeather,buildToolContext}};
})(window);
