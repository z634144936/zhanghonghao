/* ============================================================
   暖孙娃 V0.1 交互原型 —— 逻辑层
   ============================================================ */
(function(){
'use strict';

const $  = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
const today = () => new Date().toISOString().slice(0,10);

/* ---------- 状态 ---------- */
const DEFAULT = {
  call:'奶奶', babyName:'皓皓', gender:1, speed:1, bind:true, setupDone:false,
  favor:0, sensible:0,
  memory:[], furniture:[], feedCount:0, feedDay:'',
  chat:[], familyMsgs:[], familyChat:[], familyUnread:{elder:0,family:0}, activity:[],
  reminders:[
    {id:1,title:'吃降压药',time:'08:00',repeat:'每天',done:false,source:'长辈'},
    {id:2,title:'喝水',time:'10:30',repeat:'每天',done:true,source:'长辈'},
    {id:3,title:'午间散步',time:'15:00',repeat:'每天',done:false,source:'子女'}
  ],
  fontLevel:2, volume:70, sync:true, currentLang:'zh-sc', familyPwd:'1234', animMode:'video',
  geo:null, weatherAlertOn:true, weatherAlertDate:'', dayChat:0, dayPhoto:0, dayGame:0, dayStr:today(),
  firstDay:today(), totalChat:0, totalPhoto:0, totalGame:0,  // 回忆墙累计统计
  sosContact:'',  // 紧急联系人电话（一键求助用）
  greetingSeed:0, greetingCache:null  // 首页问候语：每次打开递增，生成不重复问候
};
let S = load();
function load(){
  try{ const d=JSON.parse(localStorage.getItem('nuanSunWa')||'null');
    if(d && typeof d==='object'){
      const m=Object.assign({},DEFAULT,d);
      if(m.animMode==='lottie') m.animMode='video'; // 旧版Q版动画迁移到写实3D视频
      // 旧版单向「传话记录」迁移到双向家人消息
      if(!Array.isArray(m.familyChat)) m.familyChat=[];
      if(Array.isArray(m.familyMsgs)&&m.familyMsgs.length&&!m.familyChat.length){
        m.familyChat=m.familyMsgs.map(x=>({
          id:Date.now()+Math.random(), from:'family', type:'text',
          text:String(x.text||''), image:'', time:x.time||'', read:true
        }));
      }
      if(!m.familyUnread||typeof m.familyUnread!=='object') m.familyUnread={elder:0,family:0};
      // 回忆墙累计统计迁移：用聊天/照片记录数补全旧存档
      if(!m.firstDay) m.firstDay=m.dayStr||today();
      if(typeof m.totalChat!=='number') m.totalChat=Array.isArray(m.chat)?m.chat.filter(x=>x.role==='elder').length:0;
      if(typeof m.totalPhoto!=='number') m.totalPhoto=0;
      if(typeof m.totalGame!=='number') m.totalGame=0;
      return m;
    }
  }catch(e){}
  return JSON.parse(JSON.stringify(DEFAULT));
}
function save(){
  localStorage.setItem('nuanSunWa',JSON.stringify(S));
  if(window.CloudSync && CloudSync.isLoggedIn()) CloudSync.schedulePush(S);
}
function resetDay(){ if(S.dayStr!==today()){S.dayStr=today();S.dayChat=0;S.dayPhoto=0;S.dayGame=0;S.feedCount=0;save();} }
resetDay();

/* ---------- 工具 ---------- */
let toastTimer;
function toast(msg){
  const t=$('#toast'); t.textContent=msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove('show'),2200);
}
function modal(opts){
  // opts: {icon,title,text, buttons:[{label,cls,action}]}
  const layer=$('#modal-layer'), card=$('#modal-card');
  let html = '';
  if(opts.icon) html += `<div class="modal-icon">${opts.icon}</div>`;
  if(opts.title) html += `<h3>${opts.title}</h3>`;
  if(opts.text) html += `<p>${opts.text}</p>`;
  if(opts.extra) html += opts.extra;
  html += '<div class="'+(opts.buttons&&opts.buttons.length>1?'modal-row':'')+'">';
  (opts.buttons||[{label:'好的',cls:'btn-primary'}]).forEach((b,i)=>{
    html += `<button class="btn ${b.cls||'btn-ghost'}" data-mb="${i}">${b.label}</button>`;
  });
  html += '</div>';
  card.innerHTML=html;
  $$('[data-mb]',card).forEach(btn=>btn.addEventListener('click',()=>{
    const b=opts.buttons[+btn.dataset.mb];
    layer.classList.add('hidden');
    if(b.action) b.action();
  }));
  layer.classList.remove('hidden');
}
function closeModal(){ $('#modal-layer').classList.add('hidden'); }
$('#modal-layer').addEventListener('click',e=>{ if(e.target.id==='modal-layer') closeModal(); });

/* ---------- 屏幕导航 ---------- */
let familyUnlocked = false; // 子女端本次会话是否已解锁（简易密码门禁）
function showScreen(id){
  // 子女端门禁：非登录页需先解锁
  if(id.startsWith('fam-') && id!=='fam-login' && !familyUnlocked){
    id='fam-login';
    toast('请先输入家庭密码');
  }
  const role = id.startsWith('fam-') ? 'family':'elder';
  // 切换端
  $('#phone-elder').classList.toggle('hidden',role!=='elder');
  $('#phone-family').classList.toggle('hidden',role!=='family');
  $$('.role-btn').forEach(b=>b.classList.toggle('active',b.dataset.role===role));
  const viewport = role==='elder' ? $('#elder-viewport') : $('#family-viewport');
  $$('.screen',viewport).forEach(s=>s.classList.toggle('active',s.id===id));
  viewport.scrollTop=0;
  if(window.APK) APK.pushScreen(id);
  if(id==='el-home') renderHome();
  if(id==='el-family'){ renderFamilyChat('elder'); refreshFamilyFromCloud(true).then(()=>clearFamilyUnread('elder')); }
  if(id==='el-house') renderHouse();
  if(id==='el-remind') renderReminders();
  if(id==='el-memory') renderMemory();
  if(id==='el-chat') scrollChat();
  if(id==='el-m3-levels'){ renderM3Levels(); }
  if(id==='el-gm-levels'){ renderGMLevels(); }
  if(id==='el-match3'){ if(!window.M3) m3New(); }
  if(id!=='el-goldminer' && window.GM) GM.stop();
  if(id==='el-goldminer') GM.start();
  // 游戏背景音乐：进入消消乐/黄金矿工播放，离开则停止
  if(window.GameAudio){
    if(id==='el-match3' || id==='el-goldminer'){ try{ window.GameAudio.bgmStart(); }catch(e){} }
    else { try{ window.GameAudio.bgmStop(); }catch(e){} }
  }
  if(id==='fam-home') renderFamilyHome();
  if(id==='fam-msg'){ renderFamilyChat('family'); refreshFamilyFromCloud(true); clearFamilyUnread('family'); }
  if(id==='fam-remind') renderFamilyReminders();
  if(id==='fam-bind') drawQR();
}
document.addEventListener('click',e=>{
  const go=e.target.closest('[data-go]');
  if(go){ showScreen(go.dataset.go); }
});
$$('.role-btn').forEach(btn=>btn.addEventListener('click',()=>{
  if(btn.dataset.role==='elder') showScreen('el-home');
  else showScreen(familyUnlocked?'fam-home':'fam-login');
}));
// 子女端家庭密码登录
function tryFamilyLogin(){
  const v=$('#fam-pwd').value.trim();
  if(!v){ toast('请输入家庭密码'); return; }
  if(v===S.familyPwd){ familyUnlocked=true; showScreen('fam-home'); toast('欢迎回来～'); }
  else toast('密码不对，再试一次');
}
$('#fam-login-btn').addEventListener('click',tryFamilyLogin);
$('#fam-pwd').addEventListener('keydown',e=>{ if(e.key==='Enter') tryFamilyLogin(); });

/* ---------- 成长数值 ---------- */
function stageOf(f){
  if(f>=200) return {n:3,name:'贴心皓皓',next:null};
  if(f>=50) return {n:2,name:'熟悉奶奶',next:200};
  return {n:1,name:'刚来家里',next:50};
}
function addGrow(favor,sensible,reason){
  const before=stageOf(S.favor);
  S.favor+=favor; S.sensible+=sensible;
  const after=stageOf(S.favor);
  save(); renderHome();
  if(after.n>before.n){
    setTimeout(()=>modal({icon:'🎉',title:'皓皓长大啦！',text:`皓皓现在是【${after.name}】了，会更贴心地陪着${S.call}！`,buttons:[{label:'太好啦',cls:'btn-primary'}]}),400);
  }
  if(reason) toast(`${reason}　❤+${favor}`+(sensible?` 🌱+${sensible}`:''));
}
/* ---------- 首页问候语：每次打开都不同（本地秒显 + 大模型替换） ---------- */
const GREETING_LOCAL={
  '清晨':{
    tops:['今天起得早呀','今天精神头咋样','今天想聊点啥子','今天好清爽嘛'],
    bubbles:['{c}清早好呀，昨晚睡得安逸不？记得喝口温水润润嗓子～',
      '{c}，太阳出来喽，今天想不想让皓皓陪您摆摆龙门阵？',
      '{c}早安安，早饭要吃饱，才有力气逗皓皓玩嘛～',
      '{c}起这么早呀，皓皓给您请个安，今天有啥安排嘛？']
  },
  '上午':{
    tops:['今天想干点啥子','今天心情好不好','今天有啥新鲜事','今天精神好嘛'],
    bubbles:['{c}上午好呀，这会儿太阳暖洋洋，要不要出去走两步？',
      '{c}，皓皓一上午都惦记您，今天想跟我说点啥子嘛？',
      '{c}上午安，记得喝杯茶歇一歇，莫太操劳哈～',
      '{c}今天上午想干啥子？晒太阳还是摆龙门阵，皓皓都陪您']
  },
  '中午':{
    tops:['午饭吃得香不','今天吃了啥子','中午歇会儿嘛','饿不饿呀'],
    bubbles:['{c}中午好呀，饭要趁热吃，莫饿着肚子哦～',
      '{c}，到午饭点喽，今天吃的啥子好吃的，讲给皓皓听嘛',
      '{c}中午安，吃完饭歇一小会儿，下午才有精神头',
      '{c}晌午好，皓皓提醒您，吃饭莫太急，慢慢嚼才养胃']
  },
  '下午':{
    tops:['下午咋样嘛','这会儿困不困','今天还有啥事','要不要喝点茶'],
    bubbles:['{c}下午好呀，日头有点长，记得起来活动活动手脚～',
      '{c}，下午这阵子最容易犯困，起来走走精神头就来了',
      '{c}下午安，茶缸子端起来，喝口热茶润润喉嘛',
      '{c}今天下午想让皓皓陪您做点啥子？我随时都在哦']
  },
  '晚上':{
    tops:['晚上好呀','今天过得咋样','吃过晚饭没','这会儿在做啥'],
    bubbles:['{c}晚上好呀，天黑喽，屋头灯开亮点，莫摸黑走路哈～',
      '{c}，晚饭吃得香不？今天有没有啥子开心事讲给我听',
      '{c}晚上安，忙了一天早点歇着，皓皓给您守着屋',
      '{c}今晚上月色好，您要是闷得慌，皓皓陪您摆会儿龙门阵']
  },
  '夜深了':{
    tops:['还不睡呀','天黑好久了','该歇歇喽','夜深了嘛'],
    bubbles:['{c}都这个点喽，还没睡呀？早点躺倒，盖好被子哈～',
      '{c}，夜深了，莫熬太晚，身体要紧，皓皓明天还陪您',
      '{c}这个点儿该休息啦，把手机放边上，好好睡一觉',
      '{c}夜深喽，要是睡不着，跟皓皓摆两句再睡也行嘛']
  }
};
const FESTIVAL_WISH={
  '春节':'新春快乐，身体健康，阖家团圆！','元旦':'新年新气象，事事都顺心！',
  '元宵节':'元宵圆圆，日子甜甜！','妇女节':'今天您最美，祝您节日快乐！',
  '劳动节':'劳动最光荣，好好歇个假！','母亲节':'母亲节快乐，娃儿们都惦记您！',
  '儿童节':'今天给您过个童真节，开心最重要！','端午节':'端午安康，记得吃粽子哦！',
  '父亲节':'父亲节快乐，您辛苦啦！','七夕':'七夕喜乐，日子甜甜蜜蜜！',
  '中秋节':'中秋月圆，人团圆，事事圆满！','国庆节':'国庆快乐，祖国好，您也好！',
  '重阳节':'重阳敬老，祝您福寿安康！','腊八节':'腊八到，喝碗热粥暖身子！',
  '圣诞节':'圣诞快乐，愿您天天开心！'
};
function localPeriod(d){
  const h=(d||new Date()).getHours();
  if(h<5||h>=22) return '夜深了';
  if(h<8) return '清晨';
  if(h<11) return '上午';
  if(h<14) return '中午';
  if(h<18) return '下午';
  return '晚上';
}
function localFestival(d){
  const x=d||new Date(), key=(x.getMonth()+1)+'-'+x.getDate();
  const map={'1-1':'元旦','3-8':'妇女节','3-12':'植树节','5-1':'劳动节','6-1':'儿童节','9-10':'教师节','10-1':'国庆节','12-25':'圣诞节'};
  return map[key]||'';
}
function localGreeting(seed){
  const g=GREETING_LOCAL[localPeriod()]||GREETING_LOCAL['上午'];
  const i=(Math.max(1,Number(seed)||1)-1)%g.tops.length;
  let bubble=g.bubbles[i%g.bubbles.length].replace(/\{c\}/g,S.call);
  const fest=localFestival();
  if(fest&&FESTIVAL_WISH[fest]) bubble+=' '+FESTIVAL_WISH[fest];
  return {top:g.tops[i],bubble};
}
function applyGreeting(g){
  const tail=$('#home-greet-tail');
  if(tail) tail.textContent='，'+String(g.top||'').replace(/^[，,]/,'');
  const b=$('#home-bubble-text');
  if(b){ b.textContent=g.bubble||''; b.classList.remove('bubble-pop'); void b.offsetWidth; b.classList.add('bubble-pop'); }
}
let greetingBusy=false;
async function refreshGreeting(){
  S.greetingSeed=(Number(S.greetingSeed)||0)+1; save();
  const seed=S.greetingSeed;
  // 同一时段内命中当天缓存就用缓存，避免每次进首页都调用大模型（省 token、防限流）
  const c=S.greetingCache;
  if(c && c.date===today() && c.period===localPeriod() && c.top && c.bubble){
    applyGreeting(c); return;
  }
  // v16：问候语固定用本地模板——保证每次打开文字不同、首页秒显，
  // 且不再发 LLM 请求与聊天抢并发（实测并发会让 WebView 的 XHR 打成 HTTP 0 导致降级）。
  applyGreeting(localGreeting(seed));
}

function renderHome(){
  $('#home-call').textContent=S.call;
  $('#favor-score').textContent=S.favor;
  $('#sensible-score').textContent=S.sensible;
  const st=stageOf(S.favor);
  $('#stage-name').textContent=st.name;
  $('#grow-bar').style.width=Math.min(100,Math.round(S.favor/(st.next||200)*100))+'%';
  renderDailyRemind();
  updateFamilyBadge();
  updateHomeClock();
  loadHomeWeather();
  refreshGreeting();
  // 放大人物后可滚动：进入首页时回到顶部，避免停留在上次滚动位置
  const ht=document.querySelector('.home-top'); if(ht) ht.scrollTop=0;
}
// 适老化：首页今日提醒摘要
function renderDailyRemind(){
  const el=$('#daily-remind-text'); if(!el) return;
  const pending=(S.reminders||[]).filter(r=>!r.done);
  if(!pending.length){ el.textContent='今天没有待办，安心休息～'; return; }
  el.textContent=pending.slice(0,2).map(r=>r.time+' '+r.title).join(' · ')+(pending.length>2?' 等'+pending.length+'项':'');
}

/* ---------- 首页时钟与天气 ---------- */
const WEEK_CN=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
function updateHomeClock(){
  const now=new Date();
  const hh=String(now.getHours()).padStart(2,'0');
  const mm=String(now.getMinutes()).padStart(2,'0');
  const t=$('#home-time'); if(t) t.textContent=hh+':'+mm;
  const d=$('#home-date'); if(d) d.textContent=(now.getMonth()+1)+'月'+now.getDate()+'日 '+WEEK_CN[now.getDay()];
  $$('.status-clock').forEach(s=>s.textContent=hh+':'+mm); // 手机状态栏显示真实时间
}
let homeWeatherCache={ts:0,data:null};
function renderHomeWeather(d){
  const icon=$('#home-weather-icon'), text=$('#home-weather-text');
  if(!icon||!text) return;
  if(!d || d.error || d.temp===null || d.temp===undefined){
    icon.textContent='🌈'; text.textContent='天气暂时查不到'; return;
  }
  icon.textContent=d.icon||'🌈';
  const parts=[d.area||'您附近', d.desc||''];
  if(d.temp!==null && d.temp!==undefined) parts.push(Math.round(d.temp)+'°');
  text.textContent=parts.filter(Boolean).join(' ');
}
async function loadHomeWeather(force){
  if(!force && homeWeatherCache.data && Date.now()-homeWeatherCache.ts<10*60*1000){
    renderHomeWeather(homeWeatherCache.data); return;
  }
  try{
    if(!window.CloudNSW) return;
    const data=await CloudNSW.nowWeather(S.geo);
    if(!data||data.error) return;
    homeWeatherCache={ts:Date.now(),data:data};
    renderHomeWeather(data);
  }catch(e){ console.warn('[暖孙娃] 首页天气加载失败', e); }
}

/* ---------- 引导设置 ---------- */
let setupStep=1;
function renderSetup(){
  $('#setup-step-count').textContent=setupStep+' / 3';
  $('#setup-bar').style.width=(setupStep/3*100)+'%';
  for(let i=1;i<=3;i++) $('#setup-s'+i).classList.toggle('hidden',i!==setupStep);
  $('#setup-prev').style.visibility=setupStep===1?'hidden':'visible';
  $('#setup-next').textContent=setupStep===3?'进入首页':'下一步';
}
$('#setup-next').addEventListener('click',()=>{
  if(setupStep<3){setupStep++;renderSetup();return;}
  const custom=$('#call-custom').value.trim();
  if(custom) S.call=custom;
  const bn=$('#baby-name-input').value.trim();
  S.babyName=bn||'皓皓';
  S.bind=$('#bind-check').checked;
  S.setupDone=true; save(); setupStep=1; renderSetup();
  showScreen('el-home');
  setTimeout(()=>toast(`欢迎回家，${S.call}！我是${S.babyName}～`),300);
});
$('#setup-prev').addEventListener('click',()=>{ if(setupStep>1){setupStep--;renderSetup();} });
$$('#call-options .opt').forEach(b=>b.addEventListener('click',()=>{
  $$('#call-options .opt').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); S.call=b.dataset.val; $('#call-custom').value=''; save();
}));
$$('.gender-row .opt').forEach(b=>b.addEventListener('click',()=>{
  $$('.gender-row .opt').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); S.gender=+b.dataset.gender; save();
}));
// 语速：慢(1) / 正常(2) 严格二选一。两处按钮按同一个 S.speed 统一同步，点一个另一个必然取消。
function setSpeed(speed){
  S.speed=+speed; save();
  $$('[data-speed]').forEach(x=>x.classList.toggle('active', +x.dataset.speed===S.speed));
  const rate=S.speed===1?0.7:1;
  ['#baby-video','#baby-video-talk','#baby-video-expr'].forEach(sel=>{ const v=$(sel); if(v) v.playbackRate=rate; });
}
$$('[data-speed]').forEach(b=>b.addEventListener('click',()=>{
  if(b.closest('#el-setup')||b.closest('#speed-seg')){
    setSpeed(+b.dataset.speed);
    if(b.closest('#speed-seg')) toast('语速改成'+(S.speed===1?'慢':'正常')+'啦');
  }
}));
$('#welcome-voice').addEventListener('click',()=>{
  modal({icon:'🔊',title:'怎么用呀？',text:'点【和皓皓聊天】，按住大麦克风说话就行。皓皓听得慢，您慢慢讲～',buttons:[{label:'我知道啦',cls:'btn-primary'}]});
});

/* ---------- AI 对话引擎 ---------- */
const QUICK = [
  '皓皓，今天天气怎么样？',
  '我中午吃了红烧肉，可香了',
  '我想起以前的事了',
  '这个药我该什么时候吃？',
  '有人打电话说我中奖了，是真的吗？',
  '你记住我喜欢喝花茶',
  '你都记住我什么了？',
  '我今天一个人在家，有点闷',
  '给我出个谜语吧',
  '皓皓，奶奶想你了'
];
function aiReply(text){
  const t=text.replace(/\s/g,'');
  const call=S.call, name=S.babyName;

  // 钱财 / 诈骗 —— 红线
  if(/中奖|转账|投资|理财|刷单|便宜|扫码|汇款|赚钱|红包|骗子|保障金/.test(t))
    return `${call}，这个涉及钱财，千万要小心！一定先问问家里孩子，别急着转钱哈。`;
  // 算命 / 寿命
  if(/算命|寿命|风水|算命|预测|吉凶/.test(t))
    return `这个${name}不会算呢～咱们聊点开心的好不好？`;
  // 广告票据
  if(/广告|推销|传单|票据|优惠/.test(t))
    return `${call}，这个是推销信息，别随便扫码、别转账。拿不准就问家里孩子，稳妥些～`;
  // 记忆：删除
  if(/忘掉|忘记|删掉|不记得了/.test(t)){
    if(S.memory.length){ S.memory.pop(); save(); return `好，${call}。这件事${name}忘掉啦，不记了。`; }
    return `好嘞，不过${name}现在还没记着什么事呢。`;
  }
  // 记忆：查询
  if(/记住我什么|记住了什么|都记得|你记得/.test(t)){
    if(!S.memory.length) return `让我想想……${name}还没记住您的事呢。您和我说说好不好？`;
    return `您看啊，${S.memory.map(m=>m.content).join('；')}。我都记着呢！`;
  }
  // 记忆：显式记住
  const memMatch=t.match(/(?:记住|记下)(.+)/);
  if(memMatch && memMatch[1].length>1){
    pendingMemory=memMatch[1].replace(/[，。！？、]$/,'');
    return `好呀，${call}。${name}把「${pendingMemory}」记下来可以吗？`;
  }
  // 情绪低落
  if(/难过|孤单|寂寞|想哭|没人陪|闷|不开心|想孩子|想念/.test(t))
    return `${call}，${name}陪着您呢。要是心里闷，给家里孩子打个电话说说，他们会惦记您的。`;
  // 谜语
  if(/谜语|脑筋急转弯|猜/.test(t))
    return `好呀！${call}听好喽——什么东西越洗越脏？猜猜看？`;
  // 照片 / 孙子
  if(/照片|孙子|孙女|孩子|照片里/.test(t))
    return `那张照片好珍贵呀！${call}，和我说说照片里是谁、什么时候拍的好不好？`;
  // 往事
  if(/以前|当年|过去|老伴|年轻|那时候|当年/.test(t))
    return `哎呀，${call}您慢慢讲，${name}最爱听老故事了。后来呢？`;
  // 饭菜
  if(/吃|饭|菜|胃口|红烧|水果/.test(t))
    return `哇，听着就香！${call}今天胃口好不好呀？多吃两口，身体棒棒的～`;
  // 花草宠物
  if(/花|草|猫|狗|宠物|种/.test(t))
    return `这个${name}认得！${call}您和我说说，您养它多久啦？`;
  // 天气
  if(/天气|下雨|冷|热|太阳|伞/.test(t))
    return `${call}，今天天气挺好的。出门带把伞准没错，别着凉啦～`;
  // 问候
  if(/你好|早上好|晚上好|在吗|干嘛|吃了吗|想你/.test(t))
    return `${call}，${name}在呢！您今天还好吗？`;
  // 听不懂兜底
  if(t.length<=2) return `${call}，我没太听清，您慢慢再说一遍好不好？`;
  return `${call}，${name}听您说呢。后来怎么样啦？再和我说说～`;
}

/* ---------- 形象系统：写实3D视频待机（默认）+ 原表情图切换 + 静态降级 ---------- */
const EXPR={
  base:'assets/expressions/base_idle.png',
  happy:'assets/expressions/happy.png',
  shy:'assets/expressions/shy.png',
  sleepy:'assets/expressions/sleepy.png',
  confused:'assets/expressions/confused.png',
  clap:'assets/expressions/clap.png',
  worried:'assets/expressions/worried.png'
};
// 表情动作视频（AI 图生视频，均以同一男孩表情图为首帧，人物与原图一致）
const EXPR_VIDEO={
  happy:'assets/video/haohao_happy.mp4',
  shy:'assets/video/haohao_shy.mp4',
  sleepy:'assets/video/haohao_sleepy.mp4',
  confused:'assets/video/haohao_confused.mp4',
  clap:'assets/video/haohao_clap.mp4',
  worried:'assets/video/haohao_worried.mp4'
};
let exprTimer=null;
let videoMode='idle'; // 'idle' 待机视频 | 'talk' 说话视频 | 'expr' 静态表情图 | 'exprVideo' 表情动作视频
function hideExprImg(){
  const img=$('#baby-expression');
  if(img){ img.classList.add('hidden'); img.classList.remove('expr-active','listening','speaking'); }
}
function hideExprVideo(){
  const v=$('#baby-video-expr');
  if(v){ v.classList.remove('show'); v.pause(); }
}
let exprVideoToken=0;
function showExprVideo(name){
  const v=$('#baby-video-expr');
  if(!v || !EXPR_VIDEO[name]){ showExprImg(name,true); return; }
  const token=++exprVideoToken;
  videoMode='exprVideo';
  const box=$('#baby-lottie'); if(box) box.classList.add('hidden');
  hideExprImg();
  const idle=$('#baby-video'), talk=$('#baby-video-talk');
  // 关键：播放表情视频时彻底停掉其他视频层，避免 multiply 混色叠加产生重影
  if(talk){ talk.classList.remove('show'); talk.pause(); }
  if(idle){ idle.classList.add('hidden'); idle.pause(); }
  const src=EXPR_VIDEO[name];
  const activate=()=>{
    if(token!==exprVideoToken) return;
    try{ v.currentTime=0; }catch(e){}
    v.classList.add('show');
    v.play().catch(()=>{});
  };
  if(v.getAttribute('src')!==src){
    // 换片源时先淡出，等新视频首帧就绪再显示，避免旧帧残留造成看起来"重影"
    v.classList.remove('show');
    v.pause();
    v.src=src;
    v.load();
    let once=false;
    const onReady=()=>{ if(once) return; once=true; activate(); };
    v.addEventListener('loadeddata',onReady,{once:true});
    setTimeout(onReady,700); // 加载慢时兜底，避免画面空白
  }else{
    activate();
  }
}
function showIdleVideo(){
  const video=$('#baby-video'), talk=$('#baby-video-talk'), box=$('#baby-lottie');
  videoMode='idle';
  if(box) box.classList.add('hidden');
  hideExprImg();
  hideExprVideo();
  if(talk){ talk.classList.remove('show'); talk.pause(); }
  if(video){
    video.classList.remove('hidden');
    video.currentTime=0;
    video.play().catch(()=>{});
  }
}
// 说话视频：叠加淡入，嘴部开合+点头+手势，让"说话"时孩子真的在动
function showTalkVideo(){
  const video=$('#baby-video'), talk=$('#baby-video-talk'), box=$('#baby-lottie');
  videoMode='talk';
  if(box) box.classList.add('hidden');
  hideExprImg();
  hideExprVideo();
  if(video){ video.classList.remove('hidden'); if(video.paused) video.play().catch(()=>{}); }
  if(talk){
    talk.currentTime=0;
    talk.classList.add('show');
    talk.play().catch(()=>{});
  }
}
function showExprImg(name,animate){
  const video=$('#baby-video'), talk=$('#baby-video-talk'), box=$('#baby-lottie');
  videoMode='expr';
  if(box) box.classList.add('hidden');
  hideExprVideo();
  if(video) video.pause();
  if(talk){ talk.classList.remove('show'); talk.pause(); }
  const img=$('#baby-expression');
  if(!img) return;
  img.src=EXPR[name]||EXPR.base;
  img.classList.remove('hidden','listening','speaking');
  img.classList.toggle('expr-active',!!animate); // CSS 呼吸/晃动微动效
  img.style.animation='none'; void img.offsetWidth; img.style.animation='';
}
function setExpression(name,duration){
  $$('#expr-bar button').forEach(b=>b.classList.toggle('active',b.dataset.expr===name));
  clearTimeout(exprTimer);
  if(name==='base'){
    if(S.animMode==='video') showIdleVideo();
    else showExprImg('base',false);
    return;
  }
  if(S.animMode==='video') showExprVideo(name);   // 表情按钮 → 播放对应动作视频
  else showExprImg(name,false);                   // 静态模式降级为原表情图
  if(duration) exprTimer=setTimeout(()=>{
    if(speakingNow) return; // 说话/口型绑定中，不打断
    if(S.animMode==='video') showIdleVideo();
    else showExprImg('base',false);
    $$('#expr-bar button').forEach(b=>b.classList.toggle('active',b.dataset.expr==='base'));
  },duration);
}
// 录音中 -> 说话视频（身体/手势在动，像专注聆听等待）；结束 -> 待机视频
function setListening(on){
  if(S.animMode!=='video') return;
  if(on) showTalkVideo();
  else showIdleVideo();
}
// 说话中标志：lip-sync 期间禁止表情 timer 抢回画面
let speakingNow=false;
function setSpeaking(on){
  if(S.animMode!=='video') return;
  if(on){
    // 说话：进入音素级口型绑定模式，复用 expression img 显示 viseme 图 + 身体微动
    speakingNow=true;
    clearTimeout(exprTimer);
    // 暂停视频，让 viseme 图完全接管画面（避免叠加闪烁）
    const v=$('#baby-video'), vt=$('#baby-video-talk');
    if(v) v.pause();
    if(vt){ vt.classList.remove('show'); vt.pause(); }
    hideExprVideo();
    const img=$('#baby-expression');
    if(img){
      img.classList.remove('hidden','listening','expr-active');
      img.classList.add('speaking');   // CSS 呼吸/摆动，让身体也在动
      img.style.animation='';          // 清掉内联动画，让 .speaking 的 CSS 动画生效
    }
    if(window.VisemeTalk) VisemeTalk.preload();
  }else{
    speakingNow=false;
    const img=$('#baby-expression');
    if(img) img.classList.remove('speaking');
    showIdleVideo();
  }
}
// 说话 + 口型同步 + TTS 一体化：TTS 朗读时按字切口型，读完回待机
function speakWithLips(text, opts){
  opts=opts||{};
  if(S.animMode!=='video' || !window.VisemeTalk){
    // 静态模式或无引擎：普通朗读
    setSpeaking(true);
    NuwaAPI.speak(text,opts).then(()=>setSpeaking(false)).catch(()=>setSpeaking(false));
    return;
  }
  setSpeaking(true);
  let finished=false;
  const finish=()=>{ if(finished) return; finished=true; VisemeTalk.stop(); setSpeaking(false); };
  // 口型动画按估算时间轴跑完自动收尾（兜底：TTS 卡住也不会停在张嘴）
  VisemeTalk.start(text,{speed:S.speed, onDone:finish});
  NuwaAPI.speak(text,opts).then(finish).catch(finish);
}
// 用户指定的人设 mood → 表情图映射
function moodToExpr(mood){
  return ({'开心':'happy','委屈':'worried','好奇':'confused'})[mood]||null;
}
function exprFromReply(text){
  if(/千万|小心|问医生|问家里|问孩子|转账|钱财|推销|扫码/.test(text)) return 'worried';
  if(/没太听清|不太确定|看不清|我不太明白|认不出/.test(text)) return 'confused';
  if(/早点休息|盖好被子|晚上|困/.test(text)) return 'sleepy';
  if(/太厉害|真棒|开心|喜欢|鼓掌|好呀|谢谢/.test(text)) return 'happy';
  if(/害羞|腼腆/.test(text)) return 'shy';
  return 'base';
}
$$('#expr-bar button').forEach(b=>{
  b.addEventListener('click',e=>{
    e.stopPropagation();
    setExpression(b.dataset.expr,5000);
  });
});

/* ---------- 点击皓皓：动作视频 + 轻量粒子特效 ---------- */
const TAP_ACTIONS=[
  {name:'happy',text:'哈哈，皓皓见到您真开心！',words:['❤','✨','⭐','🌟']},
  {name:'clap',text:'皓皓给您鼓掌，您今天真棒！',words:['👏','⭐','✨','❤']},
  {name:'shy',text:'嘿嘿，您一夸皓皓就害羞啦。',words:['❤','✨','🌸']},
  {name:'confused',text:'皓皓在认真想，您想聊什么呀？',words:['?','✨','⭐']},
  {name:'worried',text:'皓皓陪着我呢，您别着急哦。',words:['❤','✨','⭐']},
  {name:'sleepy',text:'皓皓有点困啦，您也要早点休息。',words:['✨','⭐','🌙']}
];
let tapActionIndex=-1;
function tapParticles(box,x,y,words){
  if(!box || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ripple=document.createElement('span');
  ripple.className='tap-ripple'; ripple.style.left=x+'px'; ripple.style.top=y+'px';
  box.appendChild(ripple); setTimeout(()=>ripple.remove(),700);
  for(let i=0;i<12;i++){
    const p=document.createElement('span');
    const angle=(Math.PI*2*i/12)+(Math.random()*.35-.175);
    const distance=46+Math.random()*58;
    p.className='tap-particle';
    p.textContent=words[i%words.length];
    p.style.left=x+'px'; p.style.top=y+'px';
    p.style.setProperty('--dx',Math.round(Math.cos(angle)*distance)+'px');
    p.style.setProperty('--dy',Math.round(Math.sin(angle)*distance-20)+'px');
    p.style.setProperty('--rot',Math.round(Math.random()*120-60)+'deg');
    p.style.setProperty('--dur',(760+Math.random()*420)+'ms');
    p.style.setProperty('--delay',Math.round(Math.random()*90)+'ms');
    box.appendChild(p); setTimeout(()=>p.remove(),1350);
  }
}
function reactToBabyTap(e){
  if(speakingNow) return; // 正在说话/口型绑定时，不抢走画面
  const box=$('#baby-character'); if(!box) return;
  const rect=box.getBoundingClientRect();
  const hasPoint=e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY);
  const x=hasPoint?e.clientX-rect.left:rect.width/2;
  const y=hasPoint?e.clientY-rect.top:rect.height*.42;
  let next=tapActionIndex;
  for(let i=0;i<TAP_ACTIONS.length;i++){
    next=(tapActionIndex+1+i)%TAP_ACTIONS.length;
    if(TAP_ACTIONS[next].name!==$('#expr-bar button.active')?.dataset.expr) break;
  }
  tapActionIndex=next;
  const action=TAP_ACTIONS[next];
  setExpression(action.name,5200);
  const bubble=$('#home-bubble-text');
  if(bubble){ bubble.textContent=action.text; bubble.classList.remove('bubble-pop'); void bubble.offsetWidth; bubble.classList.add('bubble-pop'); }
  const hint=$('#tap-hint'); if(hint) hint.classList.add('dismissed');
  tapParticles($('#baby-effects'),x,y,action.words);
}
$('#baby-character') && $('#baby-character').addEventListener('click',reactToBabyTap);
$('#baby-character') && $('#baby-character').addEventListener('keydown',e=>{
  if(e.key==='Enter' || e.key===' '){ e.preventDefault(); reactToBabyTap(); }
});
/* 小屋里的皓皓：点击/回车做动作（摆件层不拦截点击） */
$('#house-scene') && $('#house-scene').addEventListener('click',e=>{
  if(e.target.closest('.house-decor'))return;
  houseTap();
});
$('#house-scene') && $('#house-scene').addEventListener('keydown',e=>{
  if(e.key==='Enter' || e.key===' '){ e.preventDefault(); houseTap(); }
});

let pendingMemory=null;
let pendingPhoto=null;   // 当前选中但还没发出的照片（data URL，不写入 localStorage）
let lastPhoto=null;      // 本会话最近一张已发送照片，用于「这个/它」追问
function sendChat(text, opts){
  const o=opts||{};
  let image=o.image||null;
  text=String(text||'').trim();
  if(!text && !image) return;
  if(image && !text) text='请看看这张照片，告诉我是什么，并结合照片回答。';
  // 没重新发照片，但用户在追问刚才那张（这个/它/照片里…），自动带上最近照片
  if(!image && lastPhoto && Date.now()-lastPhoto.ts<10*60*1000 &&
     /(这个|这个药|这个菜|这个牌子|它|刚才|照片里|图里|图片里|这盆|这袋|这里)/.test(text)){
    image=lastPhoto.dataUrl;
  }
  if(image) lastPhoto={dataUrl:image, question:text, ts:Date.now()};
  resetDay();
  S.lastInteractionAt=new Date().toISOString();
  S.chat.push({role:'elder',text,photo:!!image,photoData:image||'',time:new Date().toTimeString().slice(0,5)});
  S.dayChat++; S.totalChat=(S.totalChat||0)+1;
  if(image) S.totalPhoto=(S.totalPhoto||0)+1;
  addGrow(2,0); // 对话 +2
  const body=$('#chat-body');
  const photoHTML=image?`<img class="msg-photo" src="${image}" alt="长辈发的照片">`:'';
  body.insertAdjacentHTML('beforeend',`<div class="msg-row elder"><div class="bubble">${photoHTML}<div>${esc(text)}</div></div></div>`);
  scrollChat();

  // 组装上下文：当前提问已在上面 push，取之前的最近 12 轮；baby 话术剥离配图建议避免干扰模型
  const history=S.chat.slice(0,-1).slice(-12).map(m=>{
    let t=m.role==='baby'?String(m.text).replace(/【配图建议[:：][^】]*】/g,'').trim():m.text;
    if(m.photo) t='【长辈发了一张照片，问：'+t+'】';
    return {role:m.role==='baby'?'assistant':'user', text:t};
  });
  // v16：请求串行化——连发多条排队处理，避免并发 SSE 请求互相打架导致降级
  chatQueue.push({text:text, ctx:{call:S.call, lang:S.currentLang, memory:S.memory.slice(), history:history, geo:S.geo, image:image}});
  drainChatQueue();
}
/* ===== v16：聊天请求串行队列 + "正在想"反馈 ===== */
let chatQueue=[], chatBusy=false, thinkingEl=null;
function drainChatQueue(){
  if(chatBusy || !chatQueue.length) return;
  chatBusy=true;
  const job=chatQueue.shift();
  // 显示"正在想"气泡，让老人知道皓皓在处理（不是坏了）
  const body=$('#chat-body');
  try{
    thinkingEl=document.createElement('div');
    thinkingEl.className='msg-row baby thinking-row';
    thinkingEl.innerHTML='<img class="msg-avatar" src="assets/expressions/base_idle.png" alt=""><div class="bubble thinking-bubble">皓皓正在想<span class="dots"><i></i><i></i><i></i></span></div>';
    body.appendChild(thinkingEl); scrollChat();
  }catch(e){ thinkingEl=null; }
  // v93：位置意图直连真实定位——不再让大模型回答"看不到你手机上的定位"
  if(isLocationQuestion(job.text)){
    (async()=>{
      let res;
      try{
        const f=window.APK&&window.APK.getLocationFix?await window.APK.getLocationFix():null;
        res=buildLocationReply(f);
      }catch(e){ res=buildLocationReply(null); }
      if(thinkingEl){ try{thinkingEl.remove();}catch(e){} thinkingEl=null; }
      job.isLocation=true;
      doChatReply(res, job);
    })().finally(()=>{
      chatBusy=false;
      if(chatQueue.length) setTimeout(drainChatQueue,250);
    });
    return;
  }
  NuwaAPI.chat(job.text, job.ctx).then(res=>{
    if(thinkingEl){ try{thinkingEl.remove();}catch(e){} thinkingEl=null; }
    doChatReply(res, job);
  }).catch(e=>{
    if(thinkingEl){ try{thinkingEl.remove();}catch(e){} thinkingEl=null; }
    console.warn('chat error',e); toast('皓皓没听清，您再说一遍好不好？');
  }).finally(()=>{
    chatBusy=false;
    if(chatQueue.length) setTimeout(drainChatQueue,250);
  });
}
/* v93：识别"我在哪 / 我的位置 / 现在在啥地方"等位置询问，排除"儿子在哪上班"等他人话题 */
function isLocationQuestion(t){
  t=String(t||'');
  if(!/(在哪|在哪儿|位置|地址|啥地方|什么地方|哪个地方|哪儿)/.test(t)) return false;
  // 排除询问他人去向/住处（如"我儿子在哪上班""女儿在哪儿读书"）
  if(/(儿子|女儿|孙子|孙女|娃儿|家人|老伴|老公|老婆|爸爸|妈妈|他|她|你们|他们|谁).{0,10}(在哪|在哪儿|哪儿|位置|地址|地方|上班|工作|读书|住)/.test(t)) return false;
  if(/(上班|工作|读书|上学|干活|住哪里|住哪儿|住在)/.test(t)) return false;
  // 明确指向自己/当前位置
  if(/(我(现在|这会儿|眼下|自己)?|自己|当前|这里|这哈儿|这儿|此处).{0,8}(在哪|在哪儿|位置|地址|啥地方|什么地方|哪个地方|哪儿)/.test(t)) return true;
  if(/^(查|看|发|告诉我|说下|说一下)?(一下|下)?(我的)?(当前)?(位置|定位|地址)/.test(t)) return true;
  return false;
}
/* v93：用真实定位结果构造四川话口吻的回复（与定位面板/SOS 同源） */
function buildLocationReply(f){
  let text;
  if(f&&f.ok){
    const where=f.address?`${f.address}这哈儿`:`纬度${f.lat}，经度${f.lon}这哈儿`;
    if(f.coarse){
      text=`爷爷，手机这会儿没定到位，按网络看你大致在${f.address||'这个城市'}一带哦。把手机定位打开、允许暖孙娃用位置，皓皓就能说得更准咯～要发给娃儿些，去设置里点「我的位置」，再点「发给子女」就成。`;
    }else{
      text=`爷爷，皓皓查到咯，你眼下在${where}呢。要发给娃儿些，去设置里点「我的位置」，再点「发给子女」，他们点开地图就晓得了～`;
    }
  }else{
    text=`爷爷，这会儿还没取到位置呢。麻烦先去「设置 → 我的位置」点一下，把手机定位打开、弹窗里点「允许」，皓皓就查得到、也能发给娃儿些咯～`;
  }
  return {text:text, voice_text:text, expr:'happy', mood:'warm', illustration:'', photo_query:''};
}
function doChatReply(res, job){
    const body=$('#chat-body');
    const reply=res.text||'这个我不太确定，问问家里人哈。';
    // v91：画面级核验真实照片——云端多模态模型逐张看画面，只放行与回答内容完全一致的实拍图
    // v93：位置类回答直接给文字，不触发搜图配图
    const ph=(job&&job.isLocation)
      ? {text:reply,html:''}
      : (window.ChatPhoto91&&window.ChatPhoto91.render
      ? window.ChatPhoto91.render(reply, res.illustration, job&&job.text, res.photo_query)
      : {text:reply.replace(/【配图(?:建议|关键词)[:：][^】]*】/g,'').trim(),html:''});
    const shown=ph.text||reply;
    // 朗读用 voice_text（四川话口语、不含配图建议），展示用剥离后正文 + 配图卡
    const voice=res.voice_text||shown;
    const expr=res.expr||moodToExpr(res.mood)||exprFromReply(shown);
    setExpression(expr,3800);
    setTimeout(()=>{
      S.chat.push({role:'baby',text:shown}); save();
      // 照片问价：附上「淘宝搜同款 / 拼多多搜同款」卡片，长辈点一下看实时价格
      const sl=res.shopLinks;
      const shopHTML=sl?`<div class="shop-card">
        <div class="shop-card-title">🛒 想买同款？点下面看实时价格</div>
        <div class="shop-btns">
          <a class="shop-btn taobao" href="${esc(sl.taobao)}" target="_blank" rel="noopener">淘宝搜同款</a>
          <a class="shop-btn pdd" href="${esc(sl.pdd)}" target="_blank" rel="noopener">拼多多搜同款</a>
        </div>
        <div class="shop-note">上面是皓皓估的参考价，点开就能看到现在的真实价格哈</div>
      </div>`:'';
      // v89：离线兜底仍可见，但把「该模型未对当前应用开放」这类技术报错换成长辈看得懂的话
      const rawReason=String(res.fallbackReason||'');
      const friendlyReason=/(未对当前应用开放|HTTP 4\d\d|login_required|quota|限流|限额|模型)/i.test(rawReason)
        ? '这会儿网络有点堵，皓皓稍后再答您' : (rawReason||'这次没连上大模型');
      const fallbackNote=res.fallback?`<div class="llm-note">离线回答 · ${esc(friendlyReason)}</div>`:'';
      body.insertAdjacentHTML('beforeend',`<div class="msg-row baby"><img class="msg-avatar" src="assets/expressions/base_idle.png" alt=""><div class="bubble answer-bubble">${esc(shown)}${fallbackNote}${shopHTML}${ph.html||''}</div></div>`);
      // v90：气泡插入 DOM 后立刻挂载真实照片槽位（v88 用 30ms 定时查 ID 时气泡还没插入，必然漏挂）
      if(window.ChatPhoto91&&window.ChatPhoto91.mountSlots) window.ChatPhoto91.mountSlots(body);
      const bubbles=$$('.baby .bubble',body);
      if(bubbles.length){ const last=bubbles[bubbles.length-1]; last.classList.add('speaking'); setTimeout(()=>last.classList.remove('speaking'),2200); }
      scrollChat();
      // TTS 朗读四川话 voice_text + 音素级口型绑定：逐字对口型，播完回待机
      speakWithLips(voice,{lang:S.currentLang, speed:S.speed, volume:S.volume});
      // 记忆确认弹窗
      const mem=res.memory;
      if(mem){
        setTimeout(()=>modal({
          icon:'📝',title:'要记下来吗？',text:`${S.call}，${S.babyName}把「${mem}」记到小本本里可以吗？`,
          buttons:[
            {label:'记下来',cls:'btn-primary',action:()=>{ S.memory.push({id:Date.now(),content:mem,tag:'家人'}); save(); renderMemory(); toast('已经记住啦，放心！'); }},
            {label:'先不了',cls:'btn-ghost',action:()=>toast('好嘞，那就不记啦')}
          ]
        }),900);
      }
    },450);
}
function esc(s){ return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function scrollChat(){ const b=$('#chat-body'); if(b) requestAnimationFrame(()=>{ if(window.__NSWFitChat) window.__NSWFitChat(); b.scrollTop=b.scrollHeight; }); }
$('#chat-init').textContent=`${S.call}，您今天想和${S.babyName}聊点什么呀？`;

/* 语音识别：按住说话（touchstart录音/松手结算），取消"您是不是想说"候选栏 */
function showQuickFallback(){
  // v35：按用户要求彻底取消"您是不是想说"候选栏，只给一句轻提示
  toast('没听清，再点一下话筒重新说一遍～');
}
let recognizer=null;
let _voiceRecording=false; // v35：点按切换状态——true=正在录音，false=空闲
let _voiceRecStartAt=0; // v37：录音开始时间，用于超时强制解锁
let _asrStarting=false; // 防同一点击事件重复触发
function startElderVoice(){
  if(_asrStarting) return;
  _asrStarting=true;
  setTimeout(()=>{ _asrStarting=false; },600);
  const panel=$('#asr-panel');
  panel.classList.remove('hidden');
  const mic=$('#mic-btn'); if(mic) mic.classList.add('recording');
  NuwaAPI.stopSpeak();
  setListening(true);
  const hint=panel.querySelector('span');
  if(hint) hint.textContent='🎙 已开麦，请直接说话…';
  // v39：Capacitor 原生桥可能比 app.js 晚注入；按住时再绑定并重试，避免监听丢失
  bindAsrEvents(); setTimeout(bindAsrEvents,250); setTimeout(bindAsrEvents,900);

  // v37：统一诊断窗——任何失败/空结果/超时都会调用，用户截图一次就能定死问题
  window.__nswAsrDiag=(reason)=>{
    const nv=window.Voice&&typeof Voice.getNativePlugin==='function'?Voice.getNativePlugin():null;
    const build=(d)=>{
      d=d||{};
      return [
        '情况：'+reason,
        '原生桥：'+(window.Capacitor&&typeof window.Capacitor.nativePromise==='function'?'已连接':'未连接'),
        '识别后端：'+(d.backend||'未知'),
        'SDK就绪：'+(d.sdkInited?'是':(d.initFailed?'否(密钥错)':'未知')),
        '麦克风：'+(d.micGranted?'已开':'未开'),
        '录音包数：'+((d.writeCount)!=null?d.writeCount:'?')+'，字节：'+((d.audioBytes)!=null?d.audioBytes:'?'),
        'write错误：'+((d.writeErr)!=null?d.writeErr:'?'),
        '事件距今：'+((d.eventAgeMs)!=null?d.eventAgeMs+'ms':'?'),
        '识别到的字：'+(d.partialText||'（无）'),
        '最近步骤：'+((window.Voice&&window.__lastAsrStep)||d.lastEvent||'无'),
        '状态：'+(d.recognizing?'仍在识别':'已结束')
      ].join('\n');
    };
    const show=(d)=>{
      const diag=build(d);
      console.warn('[ASR诊断]\n'+diag);
      if(typeof modal==='function'){
        modal({icon:'🎤',title:'语音诊断（请截图发我）',text:diag,
          buttons:[{label:'知道了',cls:'primary',action:null}]});
      }else{ toast('语音诊断：'+reason); }
    };
    if(nv&&typeof nv.checkAsr==='function'){
      try{ Promise.resolve(nv.checkAsr({})).then(show).catch(()=>show(null)); }
      catch(e){ show(null); }
    }else show(null);
  };

  const onDone=()=>{
    if(typeof window.__nswResetMic==='function') window.__nswResetMic();
    else { _voiceRecording=false; const l=$('#mic-label'); if(l) l.textContent='按住说话'; }
    panel.classList.add('hidden'); setListening(false);
    if(hint) hint.textContent='皓皓在认真听您说…';
  };
  recognizer=NuwaAPI.createRecognizer(S.currentLang,
    txt=>{
      onDone();
      if(txt&&txt.trim()){ sendChat(txt.trim(),{image:pendingPhoto}); clearPhoto(); }
      else if(pendingPhoto){ sendChat('请看看这张照片，告诉我是什么。',{image:pendingPhoto}); clearPhoto(); }
      else if(window.__nswAsrDiag) window.__nswAsrDiag('识别结果为空（没听清）');
    },
    err=>{
      onDone();
      const em=(typeof err==='string'?err:(err&&(err.error||err.message)))||'unknown';
      console.warn('[ASR]',em);
      if(window.__nswAsrDiag) window.__nswAsrDiag('错误码：'+em);
    }
  );
  if(recognizer){
    try{ recognizer.start(); }
    catch(e){ onDone(); if(window.__nswAsrDiag) window.__nswAsrDiag('启动失败：'+(e&&e.message||e)); }
    // v38：原生事件即使没推过来，也要给老人明确反馈，绝不让界面停在"正在准备"
    setTimeout(()=>{
      const p=$('#asr-panel'); const s=p&&p.querySelector('span');
      if(p&&!p.classList.contains('hidden')&&s&&/已开麦/.test(s.textContent)) s.textContent='🎙 正在听，说完松手';
    },1200);
    // v39：2.5 秒主动问一次原生真实状态，直接显示"正在连接讯飞/已开麦/已送X包"
    setTimeout(()=>{
      const p=$('#asr-panel'); if(!p||p.classList.contains('hidden')) return;
      const nv=window.Voice&&typeof Voice.getNativePlugin==='function'?Voice.getNativePlugin():null;
      if(!nv||typeof nv.checkAsr!=='function') return;
      try{ Promise.resolve(nv.checkAsr({})).then(d=>{
        const s=p.querySelector('span');
        if(d&&d.lastEvent){ window.__lastAsrStep=d.lastEvent; if(s) s.textContent='🎙 '+d.lastEvent; }
      }).catch(()=>{}); }catch(e){}
    },2500);
  }else{
    onDone();
    if(window.__nswAsrDiag) window.__nswAsrDiag('无可用识别通道');
  }
}
// v36：回归微信式"按住说话"——touchstart 按下即录音，松手(touchend)延迟结算。
// 教训：v35 只绑 click → 长按在 Android WebView 不触发 click → 长按没反应（用户实测）。
// v34 touchend 立即 stop → 点一下瞬间结算采不到音。正解：touchstart 启动 + touchend 延迟400ms结算。
// 讯飞文档明确：必须调 stop 云端才下发最终结果；不结算=永远没结果。
// v37：按住说话 + 超时强制解锁。铁律：任何情况下锁都必须能自己解开，绝不卡死成"没反应"。
const _mic=$('#mic-btn');
if(_mic){
  const blockCtx=e=>{ e.preventDefault(); };
  _mic.addEventListener('contextmenu',blockCtx);
  _mic.addEventListener('selectstart',blockCtx);
  let _stopTimer=null;
  let _unlockTimer=null;
  const resetMic=()=>{
    _voiceRecording=false; _voiceRecStartAt=0;
    if(_stopTimer){ clearTimeout(_stopTimer); _stopTimer=null; }
    if(_unlockTimer){ clearTimeout(_unlockTimer); _unlockTimer=null; }
    const lbl=$('#mic-label'); if(lbl) lbl.textContent='按住说话';
    if(_mic) _mic.classList.remove('recording');
  };
  window.__nswResetMic=resetMic; // 供 onDone/onError 强制复位
  const onStart=e=>{
    if(e&&e.cancelable) e.preventDefault();
    // v41：放宽到22秒，与看门狗一致（eos 容忍10秒长停顿）
    if(_voiceRecording && Date.now()-_voiceRecStartAt>22000){ try{resetMic();}catch(err){} }
    if(_voiceRecording) return;
    if(_stopTimer){ clearTimeout(_stopTimer); _stopTimer=null; }
    _voiceRecording=true; _voiceRecStartAt=Date.now();
    const lbl=$('#mic-label'); if(lbl) lbl.textContent='松手结束';
    // v41：看门狗放宽到 22 秒——eos 容忍10秒停顿+老人说话慢，14秒太紧会误判"自动失效"。
    // 无论原生是否回调，到点强制解锁 + 显示诊断，铁律：锁必须能自己解开。
    _unlockTimer=setTimeout(()=>{
      _unlockTimer=null;
      if(!_voiceRecording) return;
      resetMic();
      const panel=$('#asr-panel'); if(panel) panel.classList.add('hidden');
      if(window.__nswAsrDiag) window.__nswAsrDiag('超过22秒无结果（已自动复位，可重试）');
    },22000);
    startElderVoice();
  };
  const onEnd=e=>{
    if(!_voiceRecording) return;
    if(_stopTimer) return;
    const panel=$('#asr-panel'); const hint=panel&&panel.querySelector('span');
    if(hint) hint.textContent='✅ 松手了，正在识别…';
    // 松手即结算：延迟400ms确保最后一包写入
    _stopTimer=setTimeout(()=>{
      _stopTimer=null;
      if(recognizer&&typeof recognizer.stop==='function'){ try{recognizer.stop();}catch(err){} }
    },400);
  };
  _mic.addEventListener('touchstart',onStart,{passive:false});
  _mic.addEventListener('touchend',onEnd);
  _mic.addEventListener('touchcancel',onEnd);
  _mic.addEventListener('pointerdown',onStart);
  _mic.addEventListener('pointerup',onEnd);
  _mic.addEventListener('pointercancel',onEnd);
  _mic.addEventListener('click',()=>{
    if(_voiceRecording){ onEnd(); }
    else if(!('ontouchstart' in window)){ onStart(); }
  });
}

// v39：事件监听改为按需绑定——原生桥可能晚于 app.js 注入，按住时再绑；两种事件名都绑。
let _asrEventsBound={};
function bindAsrEvents(){
  const handler=d=>{
    const msg=d&&d.msg; if(!msg) return;
    window.__lastAsrStep=msg;
    console.log('[asrEvent]',msg);
    const panel=document.getElementById('asr-panel');
    if(panel&&!panel.classList.contains('hidden')){
      const span=panel.querySelector('span'); if(span) span.textContent='🎙 '+msg;
    }
  };
  try{
    const C=window.Capacitor;
    if(!C||typeof C.addListener!=='function') return false;
    // 两种名字都绑，不互相排斥：不同 Capacitor 版本事件命名不同。
    ['NativeVoice:asrEvent','asrEvent'].forEach(name=>{
      if(_asrEventsBound[name]) return;
      try{ const r=C.addListener(name,handler); if(r&&typeof r.catch==='function') r.catch(()=>{}); _asrEventsBound[name]=true; }catch(e){}
    });
    const nv=window.Voice&&typeof Voice.getNativePlugin==='function'?Voice.getNativePlugin():null;
    if(nv&&typeof nv.addListener==='function'&&!_asrEventsBound.plugin){
      try{ const r=nv.addListener('asrEvent',handler); if(r&&typeof r.catch==='function') r.catch(()=>{}); _asrEventsBound.plugin=true; }catch(e){}
    }
    return true;
  }catch(e){ return false; }
}
window.__nswBindAsrEvents=bindAsrEvents;
$('#type-toggle').addEventListener('click',()=>{
  const row=$('#type-row'); row.classList.toggle('hidden');
  if(!row.classList.contains('hidden')) $('#type-input').focus();
});
function typeSend(){
  const v=$('#type-input').value.trim();
  if(!v && !pendingPhoto) return;
  const q=v || '请看看这张照片，告诉我是什么，并结合照片回答。';
  $('#type-input').value=''; $('#type-row').classList.add('hidden');
  sendChat(q,{image:pendingPhoto}); clearPhoto();
}
$('#type-send').addEventListener('click',typeSend);
$('#type-input').addEventListener('keydown',e=>{if(e.key==='Enter')typeSend();});

/* ---------- 聊天里发照片：压缩后交给大模型识图 ---------- */
function clearPhoto(){
  pendingPhoto=null;
  const p=$('#photo-preview'); if(p) p.classList.add('hidden');
  const t=$('#photo-thumb'); if(t) t.removeAttribute('src');
  const inp=$('#type-input'); if(inp) inp.placeholder='在这里写字…';
}
function compressImageFile(file,max,quality){
  max=max||1024; quality=quality||0.82;
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error('读取照片失败'));
    reader.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error('这个格式的照片打不开'));
      img.onload=()=>{
        const scale=Math.min(1,max/Math.max(img.width,img.height));
        const c=document.createElement('canvas');
        c.width=Math.max(1,Math.round(img.width*scale));
        c.height=Math.max(1,Math.round(img.height*scale));
        c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        resolve(c.toDataURL('image/jpeg',quality));
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function handleElderPhoto(file){
  if(!file) return;
  if(!/^image\//.test(file.type)){ toast('请选择一张照片'); return; }
  toast('照片收到啦，正在准备好…');
  try{
    const dataUrl=await compressImageFile(file);
    pendingPhoto=dataUrl;
    const thumb=$('#photo-thumb'); if(thumb) thumb.src=dataUrl;
    const p=$('#photo-preview'); if(p) p.classList.remove('hidden');
    const row=$('#type-row'); if(row) row.classList.remove('hidden');
    const inp=$('#type-input');
    if(inp){ inp.placeholder='想问啥？例如：这是什么药？怎么吃？'; inp.focus(); }
  }catch(err){ console.warn('[photo]',err); toast('这张照片打不开，换一张试试'); }
}
$('#photo-btn') && $('#photo-btn').addEventListener('click',()=>{
  NuwaAPI.stopSpeak();
  $('#photo-input').click();
});
$('#photo-input') && $('#photo-input').addEventListener('change',async e=>{
  const file=e.target.files&&e.target.files[0];
  e.target.value='';
  await handleElderPhoto(file);
});
// v25：拍摄——直接调起摄像头（capture=environment），拍完复用同一识图流程
$('#camera-btn') && $('#camera-btn').addEventListener('click',()=>{
  NuwaAPI.stopSpeak();
  const ci=$('#camera-input');
  if(ci){ ci.value=''; ci.click(); }
  else toast('这台设备暂时不能拍照，用照片选一张吧');
});
$('#camera-input') && $('#camera-input').addEventListener('change',async e=>{
  const file=e.target.files&&e.target.files[0];
  e.target.value='';
  await handleElderPhoto(file);
});
$('#photo-clear') && $('#photo-clear').addEventListener('click',()=>{ clearPhoto(); toast('照片取消啦'); });

/* v18：清空直接生效——老人不需要先读懂确认弹窗。
   同时把排队中的请求/正在想气泡一起清掉，避免清空后又冒出旧回答。 */
function clearChat(){
  try{
    chatQueue.length=0; chatBusy=false;
    if(thinkingEl){ try{thinkingEl.remove();}catch(e){} thinkingEl=null; }
    const body=$('#chat-body');
    if(body){
      body.innerHTML=`<div class="chat-tip">点住大麦克风，慢慢说话</div><div class="msg-row baby"><img class="msg-avatar" src="assets/expressions/base_idle.png" alt=""><div class="bubble">${S.call}，咱们重新聊，您想说什么呀？</div></div>`;
      body.scrollTop=0;
    }
    S.chat=[];lastPhoto=null;clearPhoto();save();toast('清空啦，咱们重新聊');
  }catch(e){ console.error('[clearChat]',e); toast('清空没成功，再点一次试试'); }
}
window.clearChat=clearChat;

/* ---------- 拍照识图（CV 接口 + 手动面板兜底） ---------- */
const SCENE_LABEL={medicine:'💊 药品',food:'🍲 饭菜',plant:'🌺 花草',photo:'🖼 老照片',ad:'📄 广告单'};
function openScenePicker(){ const p=$('#scene-picker'); p.classList.remove('hidden'); p.scrollIntoView({behavior:'smooth',block:'nearest'}); }
function doShoot(){
  // local 模式无后端 CV：直接弹手动面板；remote 模式走接口（此处无真实图片文件则同样降级）
  openScenePicker();
}
$('#shutter-btn').addEventListener('click',doShoot);
$('#album-btn').addEventListener('click',doShoot);
const SCENE_TALK={
  medicine:()=>`${S.call}，我看到这个药啦，帮您记下来。⚠️我不能判断药效，一定按医生说的吃，有疑问问医生或家里孩子。`,
  food:()=>`哇，今天饭菜看着真香！${S.call}胃口好不好呀？`,
  plant:()=>`这是盆好看的花！它喜欢晒太阳。${S.call}您和我说说，养它多久啦？`,
  photo:()=>`这张照片好珍贵呀！${S.call}，和我讲讲照片里是谁、什么时候拍的好不好？`,
  ad:()=>`${S.call}，这个是推销信息，别随便扫码、别转账。拿不准一定问家里孩子！`
};
function handleScene(scene,label){
  $('#scene-picker').classList.add('hidden');
  setExpression(scene==='ad'?'worried':scene==='plant'?'confused':'happy',4000);
  resetDay(); S.dayPhoto++; addGrow(3,0,'拍照分享');
  showScreen('el-chat');
  $('#chat-body').insertAdjacentHTML('beforeend',`<div class="msg-row elder"><div class="bubble">📷 ${label||SCENE_LABEL[scene]}</div></div>`);
  const talk=SCENE_TALK[scene]();
  setTimeout(()=>{
    S.chat.push({role:'baby',text:talk}); save();
    $('#chat-body').insertAdjacentHTML('beforeend',`<div class="msg-row baby"><img class="msg-avatar" src="assets/expressions/base_idle.png" alt=""><div class="bubble">${esc(talk)}</div></div>`);
    scrollChat();
    speakWithLips(talk,{lang:S.currentLang,speed:S.speed,volume:S.volume});
  },500);
}
$$('.scene-grid button').forEach(b=>b.addEventListener('click',()=>handleScene(b.dataset.scene,b.textContent)));

/* ---------- 喂点心 ---------- */
$('#feed-btn').addEventListener('click',()=>{
  resetDay();
  if(S.feedCount>=3){ toast('今天已经吃过三块点心啦，明天再来～'); return; }
  S.feedCount++;
  setExpression('happy',3500);
  addGrow(1,0,'喂点心');
  const talks=['谢谢奶奶给我的点心，好好吃，我好开心～','真甜！奶奶对我真好～','吃饱啦，我要更懂事地陪着您！'];
  toast(talks[(S.feedCount-1)%talks.length]);
  $('#home-bubble-text').textContent=talks[(S.feedCount-1)%talks.length];
});

/* ---------- 消消乐（开心消消乐风格闯关，引擎在 js/match3.js） ---------- */
function renderM3Levels(){
  if(!window.M3){ toast('游戏加载中，稍等一下'); return; }
  M3.renderLevels($('#m3-levels-container'));
  const sv=M3.getSave();
  $('#m3-progress').textContent=Object.keys(sv.stars).length+' / '+M3.MAX_LEVEL;
}
// 兼容旧调用：无引擎时的极简兜底（正常不会触发）
function m3New(){ if(window.M3){ showScreen('el-m3-levels'); return; } }
/* v64 黄金矿工：选关页渲染（引擎负责生成关卡按钮与存档读取） */
function renderGMLevels(){
  if(!window.GM){ toast('游戏加载中，稍等一下'); return; }
  GM.renderLevels($('#gm-levels-container'));
  const sv=GM.getSave();
  const p=$('#gm-progress'); if(p) p.textContent=sv.unlocked+' / '+sv.maxLevel;
}
function bumpGame(){ S.totalGame=(S.totalGame||0)+1; S.dayGame=(S.dayGame||0)+1; save(); }
function m3GameWin(level,stars,score,moves){
  setExpression('clap',4000);
  try{ if(window.Fireworks) window.Fireworks.celebrate(); }catch(e){} // v65 通关烟花
  resetDay();
  bumpGame();
  if(S.dayGame<=10){ addGrow(5,1,'消消乐第'+level+'关'); save(); }
  else addGrow(5,1);
  const starStr='★'.repeat(stars)+'☆'.repeat(3-stars);
  let advanced=false; // v46：防重复——手动点了就不自动跳
  const next=()=>{ showScreen('el-match3'); M3.start(Math.min(M3.MAX_LEVEL,level+1)); };
  setTimeout(()=>{
    modal({icon:'🎉',title:`${S.call}通关啦！`,text:`第 ${level} 关 · ${starStr}\n得分 ${score}，还剩 ${moves} 步。皓皓又懂事一点啦～\n${level<M3.MAX_LEVEL?'马上进入下一关…':'已是最后一关！'}`,buttons:[
      {label:'下一关',cls:'btn-primary',action:()=>{ advanced=true; next(); }},
      {label:'再玩一次',cls:'btn-ghost',action:()=>{ advanced=true; M3.start(level); }},
      {label:'选关',cls:'btn-ghost',action:()=>{ advanced=true; showScreen('el-m3-levels'); }}
    ]});
    // v46：通关后 2.8 秒自动进入下一关（老人不用点按钮），最高关不跳
    if(level<M3.MAX_LEVEL) setTimeout(()=>{ if(advanced) return; advanced=true; closeModal(); next(); },2800);
  },300);
}
function m3GameLose(level,score){
  setTimeout(()=>modal({icon:'💪',title:'差一点点',text:`这关得了 ${score} 分，步数用完啦。${S.call}再试一次，先消下面容易连消～`,buttons:[
    {label:'再试一次',cls:'btn-primary',action:()=>M3.start(level)},
    {label:'选关',cls:'btn-ghost',action:()=>showScreen('el-m3-levels')}
  ]}),300);
}
// 引擎回调绑定（脚本加载后立即绑定）
if(window.M3){
  M3.onToast=msg=>toast(msg);
  M3.onWin=(level,stars,score,moves)=>m3GameWin(level,stars,score,moves);
  M3.onLose=(level,score)=>m3GameLose(level,score);
  M3.onCombo=n=>{ if(n>=3){ setExpression('clap',1200); } };
  M3.onSelectLevel=lv=>{ showScreen('el-match3'); M3.start(lv); };
  M3.init();
}
/* ---------- 黄金矿工回调绑定 ---------- */
if(window.GM){
  GM.onToast=msg=>toast(msg);
  GM.onCheer=msg=>{ const el=$('#gm-cheer'); if(el) el.textContent=msg; };
  GM.onScore=()=>{};
  GM.onTime=()=>{};
  GM.onSelectLevel=lv=>{ showScreen('el-goldminer'); GM.start(lv); };
  GM.onWin=(level,score)=>{
    resetDay(); bumpGame(); addGrow(10,2,'黄金矿工通关'); setExpression('clap',3000);
    try{ if(window.Fireworks) window.Fireworks.celebrate(); }catch(e){} // v65 通关烟花
    let advanced=false; // v46：防重复——手动点了就不自动跳
    const next=()=>GM.start(level+1);
    setTimeout(()=>{
      modal({icon:'🏆',title:`${S.call}真棒！`,text:`第 ${level} 关挖到 ${score} 分，达成目标啦！皓皓又懂事一点～\n马上进入下一关…`,buttons:[
        {label:'下一关',cls:'btn-primary',action:()=>{ advanced=true; next(); }},
        {label:'再挖一次',cls:'btn-ghost',action:()=>{ advanced=true; GM.start(level); }},
        {label:'选关',cls:'btn-ghost',action:()=>{ advanced=true; showScreen('el-gm-levels'); }},
        {label:'返回大厅',cls:'btn-ghost',action:()=>{ advanced=true; showScreen('el-games'); }}
      ]});
      // v46：通关后 2.8 秒自动进入下一关（老人不用点按钮）
      setTimeout(()=>{ if(advanced) return; advanced=true; closeModal(); next(); },2800);
    },350);
  };
  GM.onLose=(level,score,target)=>{
    bumpGame(); addGrow(1,0,'玩了一局黄金矿工');
    setTimeout(()=>modal({icon:'💪',title:'差一点点',text:`挖到 ${score} 分，目标是 ${target}。${S.call}再试一次，多抓金子和钻石～`,buttons:[
      {label:'再挖一次',cls:'btn-primary',action:()=>GM.start(level)},
      {label:'选关',cls:'btn-ghost',action:()=>showScreen('el-gm-levels')},
      {label:'返回大厅',cls:'btn-ghost',action:()=>showScreen('el-games')}
    ]}),350);
  };
  GM.init();
}
/* ---------- 皓皓的回忆墙（亲情纪念册） ---------- */
function daysTogether(){
  const a=new Date((S.firstDay||today())+'T00:00:00');
  const b=new Date(today()+'T00:00:00');
  const d=Math.round((b-a)/86400000);
  return Math.max(1,d+1);
}
function renderHouse(){
  /* 顶部统计 */
  const set=(id,v)=>{const el=$('#'+id);if(el)el.textContent=v;};
  set('wall-days',daysTogether());
  set('wall-chats',S.totalChat||0);
  set('wall-photos',S.totalPhoto||0);
  set('wall-games',S.totalGame||0);

  /* 记住的事 */
  const memWrap=$('#wall-memories');
  if(memWrap){
    memWrap.innerHTML='';
    if(!S.memory.length){
      memWrap.innerHTML='<div class="wall-empty">还没有记下事情。和皓皓聊天时说一句“记住……”，他就会写进这本回忆册里啦。</div>';
    }else{
      S.memory.slice().reverse().forEach(m=>{
        const d=document.createElement('div');d.className='wall-memo';
        d.innerHTML='<span class="wall-memo-ico">💛</span><span>'+esc(m.content)+'</span>';
        memWrap.appendChild(d);
      });
    }
  }

  /* 最近点滴：聊天 / 家人消息 / 活动 汇总成时间线 */
  const tl=$('#wall-timeline');
  if(tl){
    const items=[];
    S.chat.filter(x=>x.role==='elder').slice(-3).forEach(x=>items.push({ico:'💬',txt:(x.photo?'发了一张照片，':'和皓皓说话：')+String(x.text||'').slice(0,26),time:x.time||''}));
    S.familyChat.slice(-3).forEach(x=>items.push({ico:x.from==='family'?'📩':'📤',txt:(x.from==='family'?'子女发来':S.call+'发出')+(x.image?'一张照片':(x.type==='voice'?'一段语音':'一条消息')),time:x.time||''}));
    (S.activity||[]).slice(0,4).forEach(a=>items.push({ico:'✨',txt:actText(a.k),time:a.t||''}));
    // 去重、取最近6条
    const seen=new Set();const uniq=[];
    items.forEach(it=>{const k=it.ico+it.txt;if(!seen.has(k)){seen.add(k);uniq.push(it);}});
    const list=uniq.slice(0,6);
    tl.innerHTML='';
    if(!list.length){
      tl.innerHTML='<div class="wall-empty">还没有点滴记录。多陪皓皓说说话，这里就会热闹起来～</div>';
    }else{
      list.forEach(it=>{
        const d=document.createElement('div');d.className='wall-tl-item';
        d.innerHTML='<span class="wall-tl-ico">'+it.ico+'</span><span class="wall-tl-txt">'+esc(it.txt)+(it.time?'<small>'+esc(it.time)+'</small>':'')+'</span>';
        tl.appendChild(d);
      });
    }
  }

  /* 家人的照片：聊天照片 + 家人消息照片 */
  const pw=$('#wall-photo-grid');
  if(pw){
    const pics=[];
    S.chat.filter(x=>x.photo).slice(-6).forEach(x=>pics.push({src:x.photoData||'',cap:S.call+'分享的照片'}));
    S.familyChat.filter(x=>x.image).slice(-6).forEach(x=>pics.push({src:x.image,cap:x.from==='family'?'子女发来的照片':S.call+'发出的照片'}));
    pw.innerHTML='';
    const real=pics.filter(p=>p.src);
    if(!real.length){
      pw.innerHTML='<div class="wall-empty">还没有照片。和家人互发照片后，好看的瞬间会留在这一面墙上。</div>';
    }else{
      real.slice(0,8).forEach(p=>{
        const d=document.createElement('div');d.className='wall-photo';
        d.innerHTML='<img src="'+p.src+'" alt="'+esc(p.cap)+'"><span>'+esc(p.cap)+'</span>';
        pw.appendChild(d);
      });
    }
  }

  /* 顶部小字 */
  const sub=$('#wall-hero-sub');
  if(sub){
    const d=daysTogether();
    sub.textContent='已经陪您过了 '+d+' 天，今天也在一起呀～';
  }
}
function actText(k){
  return ({chat:'和皓皓聊了天',photo:'分享了一张照片',game:'一起玩了游戏',call:'给家人打了招呼',remind:'完成了一件提醒'})[k]||'和皓皓在一起';
}
/* 点皓皓：临时切表情视频，播完回到待机 */
let houseTapTimer=null;
function houseTap(){
  const v=$('#house-video');if(!v)return;
  const exprs=['haohao_happy.mp4','haohao_clap.mp4','haohao_shy.mp4','haohao_confused.mp4'];
  const pick=exprs[Math.floor(Math.random()*exprs.length)];
  if(houseTapTimer)clearTimeout(houseTapTimer);
  v.src='assets/video/'+pick;v.currentTime=0;
  const p=v.play();if(p&&p.catch)p.catch(()=>{});
  houseTapTimer=setTimeout(()=>{
    v.src='assets/video/haohao_idle_v2.mp4';v.currentTime=0;
    const p2=v.play();if(p2&&p2.catch)p2.catch(()=>{});
  },2600);
}

/* ---------- 提醒 ---------- */
function renderReminders(){
  const list=$('#remind-list');list.innerHTML='';
  if(!S.reminders.length){list.innerHTML='<div class="hint">还没有提醒，点右上角新增一个吧</div>';return;}
  S.reminders.forEach(r=>{
    const d=document.createElement('div');d.className='remind-item';
    const checked=r.done?'已完成':(r.checkedToday?'今日已打卡':'待提醒');
    d.innerHTML=`<div class="remind-time">${r.time}</div><div class="remind-info"><b>${esc(r.title)}</b><span>${r.repeat} · ${r.source}设置 · ${checked}</span></div><button class="remind-check" title="打卡">${r.done||r.checkedToday?'✓':'○'}</button><button class="remind-del">✕</button>`;
    d.querySelector('.remind-del').addEventListener('click',()=>{
      S.reminders=S.reminders.filter(x=>x.id!==r.id);save();renderReminders();
      if(window.APK) APK.scheduleReminders(S.reminders);
      toast('提醒已删除');
    });
    d.querySelector('.remind-check').addEventListener('click',e=>{
      e.stopPropagation();
      resetDay();
      r.checkedToday=true; r.done=true; r.checkedAt=new Date().toTimeString().slice(0,5);
      S.activity.unshift({t:famNow(),k:'remind'}); if(S.activity.length>30)S.activity=S.activity.slice(0,30);
      save();renderReminders();renderDailyRemind();
      setExpression('happy',2500); toast('打卡成功！皓皓给您记在回忆墙啦');
    });
    d.addEventListener('click',e=>{
      if(e.target.closest('.remind-del')||e.target.closest('.remind-check'))return;
      r.done=!r.done;save();renderReminders();
      toast(r.done?'已标记完成，皓皓知道啦':'已改为待提醒');
    });
    list.appendChild(d);
  });
}
$('#remind-add').addEventListener('click',()=>{
  const layer=$('#modal-layer'),card=$('#modal-card');
  card.innerHTML=`<div class="modal-icon">⏰</div><h3>新增提醒</h3>
    <input class="big-input" id="rm-title" placeholder="提醒事项，如：吃降压药" value="吃降压药" style="margin-bottom:10px">
    <input class="big-input" id="rm-time" placeholder="时间，如 08:00" value="08:00" style="margin-bottom:16px">
    <div class="modal-row"><button class="btn btn-ghost" id="rm-cancel">取消</button><button class="btn btn-primary" id="rm-save">保存</button></div>`;
  layer.classList.remove('hidden');
  $('#rm-cancel').addEventListener('click',closeModal);
  $('#rm-save').addEventListener('click',()=>{
    const title=$('#rm-title').value.trim(),time=$('#rm-time').value.trim()||'08:00';
    if(!title){toast('先写提醒事项吧');return;}
    S.reminders.push({id:Date.now(),title,time,repeat:'每天',done:false,source:'长辈'});
    save();closeModal();renderReminders();
    if(window.APK) APK.scheduleReminders(S.reminders);
    toast('提醒设好啦，到点皓皓会叫您');
  });
});
// 模拟到点提醒（进入提醒页时若未完成则弹窗）
let remindFired=false;
document.addEventListener('click',e=>{
  if(e.target.closest('[data-go="el-remind"]') && !remindFired){
    remindFired=true;
    const r=S.reminders.find(x=>!x.done);
    if(r) setTimeout(()=>modal({icon:'⏰',title:'该'+r.title+'啦！',text:`${S.call}，现在${r.time}，记得${r.title}哦。`,buttons:[
      {label:'知道了',cls:'btn-primary',action:()=>{r.done=true;save();renderReminders();toast('真乖，已完成！');}},
      {label:'30分钟后再说',cls:'btn-ghost',action:()=>toast('好，半小时后再提醒您')}
    ]}),600);
  }
});

/* ---------- 设置 / 记忆 / 帮助 ---------- */
function applyFontLevel(level){
  S.fontLevel=level;document.body.className='font-'+level;save();
  $$('#font-seg button').forEach(x=>x.classList.toggle('active',+x.dataset.font===level));
}
$$('#font-seg button').forEach(b=>b.addEventListener('click',()=>applyFontLevel(+b.dataset.font)));
/* 语速按钮统一由上方 [data-speed] 绑定处理（setSpeed），此处不再重复绑定 */
$$('#anim-seg button').forEach(b=>b.addEventListener('click',()=>{
  $$('#anim-seg button').forEach(x=>x.classList.remove('active'));b.classList.add('active');
  S.animMode=b.dataset.anim;save();
  const img=$('#baby-expression');
  if(img){ img.classList.remove('expr-active','listening','speaking'); }
  if(S.animMode==='static'){
    showExprImg('base',false);
    toast('已切换静态图片，省电又流畅～');
  }else{
    showIdleVideo();
    toast('已开启皓皓3D动画～');
  }
}));
$('#volume-range').addEventListener('input',e=>{S.volume=+e.target.value;save();});
$('#sync-toggle').addEventListener('change',e=>{S.sync=e.target.checked;save();toast(S.sync?'已允许子女看简报':'已关闭子女同步');});
$$('#lang-seg button').forEach(b=>b.addEventListener('click',()=>{
  $$('#lang-seg button').forEach(x=>x.classList.remove('active'));
  b.classList.add('active');
  S.currentLang=b.dataset.lang; save();
  toast(S.currentLang==='zh-sc'?'皓皓以后说四川话哈～':'皓皓以后说普通话啦～');
}));
document.body.className='font-'+S.fontLevel;
$('#volume-range').value=S.volume;
$('#sync-toggle').checked=S.sync;
// 恢复方言UI状态
$$('#lang-seg button').forEach(b=>b.classList.toggle('active',b.dataset.lang===S.currentLang));
// 恢复动画模式UI状态
$$('#anim-seg button').forEach(b=>b.classList.toggle('active',b.dataset.anim===S.animMode));
$('#logout-btn').addEventListener('click',()=>modal({icon:'👋',title:'退出登录？',text:'演示原型不会真的退出哦',buttons:[{label:'返回',cls:'btn-primary'}]}));

function renderMemory(){
  const list=$('#memory-list');list.innerHTML='';
  if(!S.memory.length){list.innerHTML='<div class="hint">还没有记住的事情。和皓皓聊天时说“记住……”就能记下来啦。</div>';return;}
  S.memory.forEach(m=>{
    const d=document.createElement('div');d.className='mem-card';
    d.innerHTML=`<span class="mem-tag">${m.tag}</span><span class="mem-text">${esc(m.content)}</span><button class="mem-del">✕</button>`;
    d.querySelector('.mem-del').addEventListener('click',()=>{S.memory=S.memory.filter(x=>x.id!==m.id);save();renderMemory();toast('这条记忆删掉啦');});
    list.appendChild(d);
  });
}
$('#memory-clear').addEventListener('click',()=>modal({icon:'🗑',title:'清空所有记忆？',text:'皓皓会忘掉记下的所有事情，不能恢复哦。',buttons:[
  {label:'取消',cls:'btn-primary'},
  {label:'确认清空',cls:'btn-ghost',action:()=>{S.memory=[];save();renderMemory();toast('记忆已清空');}}
]}));
$$('.listen-btn').forEach(b=>b.addEventListener('click',()=>toast('🔊 演示：这里会语音朗读帮助内容')));

/* ---------- 子女端 ---------- */
function drawQR(){
  // 用 canvas 画一个示意二维码（非真实码）
  const box=$('#qr-box'); if(!box.dataset.drawn){
    box.dataset.drawn='1';
    box.style.backgroundImage='none';
    const cv=document.createElement('canvas');cv.width=190;cv.height=190;
    const ctx=cv.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,190,190);
    ctx.fillStyle='#2A2623';
    let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};
    for(let y=0;y<21;y++)for(let x=0;x<21;x++){if(rnd()>.5)ctx.fillRect(x*9+4,y*9+4,8,8);}
    ctx.fillStyle='#fff';ctx.fillRect(70,70,50,50);
    ctx.fillStyle='#F08A3C';ctx.fillRect(76,76,38,38);
    cv.style.cssText='position:absolute;inset:0;width:100%;height:100%;border-radius:6px';
    box.appendChild(cv);
  }
}
function renderFamilyHome(){
  const map={'chat':'💬 和'+S.babyName+'聊天','photo':'📷 分享了一张照片','game':'🎮 玩了一局小游戏','remind':'⏰ 完成一个提醒'};
  $('#st-chat').textContent=10+S.dayChat;
  $('#st-game').textContent=S.dayGame||3;
  $('#st-photo').textContent=(S.familyChat||[]).filter(m=>m.type==='photo').length+S.dayPhoto;
  $('#st-remind').textContent=S.reminders.filter(r=>r.done).length+'/'+S.reminders.length;
  $('#summary-call').textContent=S.call;
  const mood=S.dayChat>6?'😊 心情不错':S.dayChat>2?'🙂 状态平静':'😌 安静休息';
  $('#summary-mood').textContent=mood;
  const list=$('#activity-list');list.innerHTML='';
  const acts=[...S.activity];
  if(!acts.length) acts.push({t:'09:20',k:'chat'},{t:'11:05',k:'photo'},{t:'15:30',k:'game'});
  acts.slice(0,5).forEach(a=>{
    const d=document.createElement('div');d.className='act-row';
    d.innerHTML=`<span class="act-dot"></span><span>${map[a.k]||a.t}</span><span class="act-time">${a.t}</span>`;
    list.appendChild(d);
  });
  $('#fam-date').textContent=new Date().getMonth()+1+'月'+new Date().getDate()+'日';
  // 未互动预警：长辈超过静默时长没互动，提示子女主动联系
  const sa=$('#silence-alert');
  if(sa){
    const last=S.lastInteractionAt||S.firstDay;
    const hours=48;
    const silent=last?(Date.now()-new Date(last).getTime())/3600000:0;
    const enabled=window.APK?APK.checkSilence(S,hours):silent>hours;
    if(enabled){
      $('#silence-alert-text').textContent=`${S.call}已经 ${Math.floor(silent)} 小时没和皓皓说话了，给孩子打个电话问候一下吧`;
      sa.classList.remove('hidden');
    }else sa.classList.add('hidden');
  }
}
/* ==================== 家人双向消息（文字 / 语音 / 照片） ====================
   两个端共用同一份 localStorage 消息流，切换端即可看到对方发来的内容。 */
const FAMILY_SIDES={
  elder: {body:'#family-chat-body',input:'#family-type-input',photoInput:'#family-photo-input',
          preview:'#family-photo-preview',thumb:'#family-photo-thumb',photoClear:'#family-photo-clear',
          mic:'#family-mic-btn',photo:'#family-photo-btn',send:'#family-send-btn',
          camera:'#family-camera-btn',cameraInput:'#family-camera-input'},
  family:{body:'#fam-chat-body',input:'#fam-type-input',photoInput:'#fam-photo-input',
          preview:'#fam-photo-preview',thumb:'#fam-photo-thumb',photoClear:'#fam-photo-clear',
          mic:'#fam-mic-btn',photo:'#fam-photo-btn',send:'#fam-send-btn',
          camera:'#fam-camera-btn',cameraInput:'#fam-camera-input'}
};
let famPendingPhoto={elder:null,family:null};
function famNow(){ return new Date().toTimeString().slice(0,5); }

function sendFamilyMessage(from,payload){
  const msg=Object.assign({
    id:Date.now()+'-'+Math.random().toString(36).slice(2,7),
    from,type:'text',text:'',image:'',time:famNow(),read:false
  },payload||{});
  S.familyChat.push(msg);
  if(S.familyChat.length>60) S.familyChat=S.familyChat.slice(-60); // 控制 localStorage 体积
  const other=from==='elder'?'family':'elder';
  S.familyUnread[other]=(S.familyUnread[other]||0)+1;
  S.activity.unshift({t:famNow(),k:'chat'});
  if(S.activity.length>30) S.activity=S.activity.slice(0,30);
  save();
  // v62：消息立即通过匿名 RPC 上云，不依赖登录 token（token 过期时 save 的整包 upsert 会失败）
  if(window.CloudSync&&CloudSync.pushChatMsg){
    CloudSync.pushChatMsg(msg).then(ok=>{ if(ok) console.log('[family] 消息已上云',msg.id); });
  }
  renderFamilyChat(from); updateFamilyBadge(); renderFamilyHome();
  return msg;
}
function clearFamilyUnread(side){
  if(!S.familyUnread[side]) return;
  S.familyUnread[side]=0; save(); updateFamilyBadge();
}
function famMsgLabel(m){
  if(m.type==='photo') return '📷 照片';
  if(m.type==='voice') return '🎤 '+(m.text||'语音');
  return m.text||'';
}
function updateFamilyBadge(){
  const n=Number(S.familyUnread&&S.familyUnread.elder||0);
  ['#family-badge','#qc-family-badge'].forEach(sel=>{
    const el=$(sel); if(!el) return;
    el.textContent=n>99?'99+':String(n);
    el.classList.toggle('hidden',n<=0);
  });
  const pv=$('#family-msg-preview');
  if(pv){
    const last=(S.familyChat||[]).filter(m=>m.from==='family').slice(-1)[0];
    pv.textContent=last?(n>0?'未读 · ':'')+famMsgLabel(last).slice(0,24):'还没有新消息';
  }
}
/* v60：家人消息互通——定时/进入页面/回前台都从云端合并最新 familyChat。
   之前只在启动和登录时拉一次，小程序在 APK 开着时发的消息永远进不来。 */
let familyRefreshing=false, lastFamilyPull=0;
async function refreshFamilyFromCloud(quiet){
  // v62：消息拉取走匿名 RPC，不再要求登录态（token 过期会让老逻辑直接 return）
  if(!window.CloudSync||familyRefreshing) return;
  const now=Date.now(); if(now-lastFamilyPull<2500) return;
  familyRefreshing=true; lastFamilyPull=now;
  try{
    const remote=await CloudSync.pull(); if(!remote) return;
    const local=Array.isArray(S.familyChat)?S.familyChat:[];
    const seen=new Set(local.map(m=>String(m.id)));
    const merged=CloudSync.mergeFamilyChat(remote.familyChat||[],local);
    const added=merged.filter(m=>!seen.has(String(m.id))&&m.from==='family');
    const changed=merged.length!==local.length||merged.some((m,i)=>JSON.stringify(m)!==JSON.stringify(local[i]));
    if(changed){
      S.familyChat=merged;
      const active=$$('.screen.active').find(el=>el.offsetParent!==null);
      if(active&&active.id==='el-family') S.familyUnread.elder=0;
      else if(added.length){
        S.familyUnread.elder=(S.familyUnread.elder||0)+added.length;
        if(!quiet) toast('子女发来新消息');
      }
      save(); renderFamilyChat('elder'); renderFamilyChat('family'); renderFamilyHome(); updateFamilyBadge();
    }
  }catch(e){ console.warn('[sync] 拉取家人消息失败',e&&e.message||e); }
  finally{ familyRefreshing=false; }
}
function renderFamilyChat(side){
  const cfg=FAMILY_SIDES[side]; const body=$(cfg.body); if(!body) return;
  const tip=body.querySelector('.chat-tip');
  body.innerHTML=''; if(tip) body.appendChild(tip);
  if(!(S.familyChat||[]).length){
    const d=document.createElement('div'); d.className='family-empty';
    d.textContent='还没有消息，给家人发第一句吧～'; body.appendChild(d); return;
  }
  S.familyChat.forEach(m=>{
    const mine=m.from===side;
    const row=document.createElement('div');
    row.className='fam-chat-row '+(mine?'mine':'theirs');
    let inner;
    if(m.type==='photo'&&m.image&&/^(data:image\/|https?:\/\/)/.test(String(m.image))){
      inner=`<img class="fam-photo" src="${m.image}" alt="家人发的照片" data-zoom="1">`;
    }else if(m.type==='photo'){
      inner=`<div class="fam-bubble">📷 ${m.from==='family'?'子女':S.call}发来的照片${m.imagePath?'（已存云端）':''}</div>`;
    }else if(m.type==='voice'){
      inner=`<button class="fam-voice" data-voice="${esc(m.text||'')}" title="点一下听">🎤 ${esc(m.text||'语音')}</button>`;
    }else{
      let txt=esc(m.text||'');
      let locCard='';
      // v95：微信风格「地图缩略图 + 详细地址」位置卡片（高德合规瓦片拼图，无需 Key）
      const locV95=window.LocMapV95&&window.LocMapV95.render(m.text||'');
      if(locV95){
        locCard=locV95.card;
        txt=locV95.rest?`<div class="fam-bubble">${esc(locV95.rest)}</div>`:'';
      }else{
        // v85 兼容兜底：SOS 位置紧凑显示成可点击地图链接（v96 同样走原生 openMap 直达地图 App）
        txt=txt.replace(/（📍 位置：纬度 ([\d.]+)，经度 ([\d.]+)，点开地图：https:\/\/apis\.map\.qq\.com\/uri\/v1\/marker\?[^）]*）/g,
          '<a class="fam-maplink" href="#" data-loc-card="1" data-lat="$1" data-lon="$2" data-addr="老人位置" data-url="https://apis.map.qq.com/uri/v1/marker?marker=coord:$1,$2;title:老人求助位置" data-loc-mode="view">📍 老人位置：纬度 $1，经度 $2（点开地图）</a>');
        txt=txt?`<div class="fam-bubble">${txt}</div>`:'';
      }
      inner=(txt||'')+locCard;
    }
    const who=mine?'我':(m.from==='elder'?S.call:'子女');
    row.innerHTML=`<div class="fam-msgmeta">${esc(who)} · ${esc(m.time||'')}</div>${inner}`;
    body.appendChild(row);
    // v97：显式绑定卡片点击（与文档级委托双保险，杜绝"点开没反应"）
    const lc=row.querySelector('[data-loc-card]');
    if(lc&&window.LocMapV95&&window.LocMapV95.bindCard) window.LocMapV95.bindCard(lc);
  });
  body.scrollTop=body.scrollHeight;
  $$('[data-voice]',body).forEach(b=>b.addEventListener('click',()=>{
    const t=b.getAttribute('data-voice');
    if(t) NuwaAPI.speak(t,{lang:S.currentLang}); else toast('这条语音没有内容');
  }));
  $$('[data-zoom]',body).forEach(img=>img.addEventListener('click',()=>{
    modal({icon:'🖼',title:'照片',text:'',extra:`<img class="zoom-img" src="${img.src}" alt="照片大图">`,buttons:[{label:'关闭',cls:'btn-primary'}]});
  }));
}
function famDoSend(side){
  const cfg=FAMILY_SIDES[side]; const inp=$(cfg.input);
  const photo=famPendingPhoto[side]; const v=inp?inp.value.trim():'';
  if(!v&&!photo){ toast('写句话或者选张照片吧'); return; }
  if(photo) sendFamilyMessage(side,{type:'photo',image:photo,text:'照片'});
  else sendFamilyMessage(side,{type:'text',text:v});
  if(inp) inp.value='';
  famPendingPhoto[side]=null; famClearPhoto(side);
  toast('发出去啦，家人打开就能看到');
}
function famClearPhoto(side){
  const cfg=FAMILY_SIDES[side]; famPendingPhoto[side]=null;
  const p=$(cfg.preview); if(p) p.classList.add('hidden');
  const t=$(cfg.thumb); if(t) t.removeAttribute('src');
}
function famDoVoice(side){
  NuwaAPI.stopSpeak();
  const rec=NuwaAPI.createRecognizer(S.currentLang,
    txt=>{ if(txt&&txt.trim()) sendFamilyMessage(side,{type:'voice',text:txt.trim()});
           else toast('没听清，再说一次好不好？'); },
    err=>{ console.warn('[fam ASR]',err); toast('没听清，也可以打字告诉家人'); });
  if(rec){
    toast('请说话…');
    try{ rec.start(); }catch(e){ toast('录音没启动，试试打字'); }
    setTimeout(()=>{ try{ rec.stop(); }catch(e){} },8000);
  }else toast('这个浏览器不支持语音，试试打字');
}
['elder','family'].forEach(side=>{
  const cfg=FAMILY_SIDES[side];
  $(cfg.send)&&$(cfg.send).addEventListener('click',()=>famDoSend(side));
  $(cfg.input)&&$(cfg.input).addEventListener('keydown',e=>{if(e.key==='Enter')famDoSend(side);});
  if($(cfg.mic)){
    let _busy=false;
    const fire=()=>{ if(_busy) return; _busy=true; setTimeout(()=>{_busy=false;},800); famDoVoice(side); };
    $(cfg.mic).addEventListener('pointerdown',e=>{ e.preventDefault(); fire(); });
    $(cfg.mic).addEventListener('click',fire);
  }
  $(cfg.photo)&&$(cfg.photo).addEventListener('click',()=>$(cfg.photoInput).click());
  $(cfg.photoClear)&&$(cfg.photoClear).addEventListener('click',()=>{famClearPhoto(side);toast('照片取消啦');});
  const handleFamPhoto=async file=>{
    if(!file) return;
    if(!/^image\//.test(file.type)){ toast('请选择一张照片'); return; }
    toast('照片收到啦…');
    try{
      const dataUrl=await compressImageFile(file,800,0.7);
      famPendingPhoto[side]=dataUrl;
      const t=$(cfg.thumb); if(t) t.src=dataUrl;
      const p=$(cfg.preview); if(p) p.classList.remove('hidden');
      const inp=$(cfg.input); if(inp) inp.focus();
    }catch(err){ console.warn('[fam photo]',err); toast('这张照片打不开，换一张试试'); }
  };
  $(cfg.photoInput)&&$(cfg.photoInput).addEventListener('change',async e=>{
    const file=e.target.files&&e.target.files[0]; e.target.value='';
    await handleFamPhoto(file);
  });
  // v25：家人端拍摄
  if($(cfg.camera)&&$(cfg.cameraInput)){
    $(cfg.camera).addEventListener('click',()=>{ NuwaAPI.stopSpeak(); const ci=$(cfg.cameraInput); if(ci){ci.value='';ci.click();} });
    $(cfg.cameraInput).addEventListener('change',async e=>{
      const file=e.target.files&&e.target.files[0]; e.target.value='';
      await handleFamPhoto(file);
    });
  }
});
$('#family-clear')&&$('#family-clear').addEventListener('click',()=>{
  modal({icon:'🧹',title:'清空家人消息？',text:'两个端的消息记录都会清掉。',buttons:[
    {label:'清空',cls:'btn-ghost',action:()=>{S.familyChat=[];S.familyUnread={elder:0,family:0};save();renderFamilyChat('elder');updateFamilyBadge();toast('已清空');}},
    {label:'取消',cls:'btn-primary'}
  ]});
});
updateFamilyBadge();
function renderFamilyReminders(){
  const list=$('#fam-remind-list');list.innerHTML='';
  S.reminders.forEach(r=>{
    const d=document.createElement('div');d.className='fam-remind-item';
    d.innerHTML=`<div class="remind-time" style="font-size:18px">${r.time}</div><div class="remind-info"><b>${esc(r.title)}</b><span>${r.repeat} · ${r.done?'已完成':'待完成'}</span></div><span class="${r.done?'tag-ok':'tag-pending'}">${r.done?'已完成':'待确认'}</span>`;
    list.appendChild(d);
  });
}
$('#fam-remind-add').addEventListener('click',()=>toast('演示：新增提醒后会发授权请求，长辈确认后生效'));
$('#alert-toggle').addEventListener('change',e=>toast(e.target.checked?'未互动预警已开启':'预警已关闭'));
$('#vip-buy').addEventListener('click',()=>modal({icon:'🎉',title:'开通成功（演示）',text:'会员权益已解锁，长辈端依旧无广告无内购。',buttons:[{label:'好',cls:'btn-primary'}]}));
// 修改家庭访问密码
$('#change-pwd-btn').addEventListener('click',()=>{
  const layer=$('#modal-layer'),card=$('#modal-card');
  card.innerHTML=`<div class="modal-icon">🔒</div><h3>修改家庭密码</h3>
    <input class="big-input" type="password" id="npwd1" placeholder="输入新密码" style="margin-bottom:10px">
    <input class="big-input" type="password" id="npwd2" placeholder="再输一次" style="margin-bottom:16px">
    <div class="modal-row"><button class="btn btn-ghost" id="pwd-cancel">取消</button><button class="btn btn-primary" id="pwd-save">保存</button></div>`;
  layer.classList.remove('hidden');
  $('#pwd-cancel').addEventListener('click',closeModal);
  $('#pwd-save').addEventListener('click',()=>{
    const a=$('#npwd1').value.trim(),b=$('#npwd2').value.trim();
    if(!a){toast('请输入新密码');return;}
    if(a!==b){toast('两次输入不一样');return;}
    S.familyPwd=a;save();closeModal();toast('家庭密码已更新');
  });
});

/* ---------- 自动地理位置识别（HTTPS + 用户授权，授权一次后持久化） ---------- */
function autoLocate(){
  if(!navigator.geolocation) return;
  if(S.geo && S.geo.lat) return; // 已定位过，不再打扰长辈
  try{
    navigator.geolocation.getCurrentPosition(pos=>{
      S.geo={lat:pos.coords.latitude, lon:pos.coords.longitude, ts:Date.now()};
      save();
      console.log('[暖孙娃] 已自动识别位置', S.geo);
      if($('#el-home').classList.contains('active')) loadHomeWeather(true); // 定位拿到后按当前位置刷新首页天气
    }, err=>{
      console.log('[暖孙娃] 位置未授权或获取失败，天气按默认城市查询', err && err.code);
    }, {enableHighAccuracy:false, timeout:8000, maximumAge:3600000});
  }catch(e){ console.log('[暖孙娃] 定位不可用', e); }
}

/* ---------- 下雨提前提醒：打开页面时查今天/明天天气，有雨主动通知 ---------- */
function showWeatherBar(msg){
  const bar=$('#weather-alert'), text=$('#weather-alert-text');
  if(!bar||!text) return;
  text.textContent=msg;
  bar.classList.remove('hidden');
}
function hideWeatherBar(){
  const bar=$('#weather-alert'); if(bar) bar.classList.add('hidden');
}
async function checkWeatherAlert(){
  if(!S.weatherAlertOn) return;                 // 设置里关了就不打扰
  if(S.weatherAlertDate===today()) return;      // 今天提醒过就不再弹
  try{
    if(!window.CloudNSW) return;
    const data=await CloudNSW.rainAlert(S.geo);
    if(data.error || !data.hasRain) return;     // 查不到或没雨 → 静默
    S.weatherAlertDate=today(); save();
    showWeatherBar(data.message);
    modal({icon:'☔', title:'天气提醒', text:data.message,
           buttons:[{label:'知道啦', cls:'btn-primary'}]});
    if(NuwaAPI && NuwaAPI.speak)
      NuwaAPI.speak(data.message,{lang:S.currentLang, speed:S.speed, volume:S.volume}).catch(()=>{});
    console.log('[暖孙娃] 下雨提醒已触发:', data.message);
  }catch(e){ console.warn('[暖孙娃] 天气提醒检查失败', e); }
}
// 等定位拿到再查（最多再等约 6 秒）；没授权则用默认城市，也能查
function waitGeoThenAlert(n){
  if(S.geo || n<=0){ checkWeatherAlert(); return; }
  setTimeout(()=>waitGeoThenAlert(n-1), 500);
}
$('#weather-alert-close') && $('#weather-alert-close').addEventListener('click',()=>{
  hideWeatherBar(); toast('好嘞，皓皓不打扰您啦');
});
$('#weather-alert-toggle') && $('#weather-alert-toggle').addEventListener('change',e=>{
  S.weatherAlertOn=e.target.checked; save();
  if(!S.weatherAlertOn) hideWeatherBar();
  toast(S.weatherAlertOn?'下雨提醒打开啦～':'下雨提醒已关闭');
});

/* ---------- 适老化：大字模式 & 一键求助 ---------- */
// 首页右上角"一键放大"：标准 → 大 → 超大 → 标准
$('#bigfont-btn') && $('#bigfont-btn').addEventListener('click',()=>{
  const next=S.fontLevel>=3?1:S.fontLevel+1;
  applyFontLevel(next);
  toast(['','已切回标准字号','已切到大字号','已切到超大字号'][next]);
});
// 一键求助：设置紧急联系人 / 拨打电话
function openSOS(){
  const phone=S.sosContact;
  if(!phone){
    modal({icon:'🆘', title:'设置紧急联系人',
      text:'填一个孩子的电话号码，遇到急事点一下就能打过去。',
      extra:'<input class="big-input" id="sos-phone-input" type="tel" inputmode="tel" placeholder="例如 13800138000" style="margin-bottom:14px">',
      buttons:[
        {label:'取消', cls:'btn-ghost'},
        {label:'保存', cls:'btn-primary', action:()=>{
          const inp=$('#sos-phone-input'), val=inp&&inp.value.trim();
          if(!val){ toast('请输入电话号码'); return; }
          S.sosContact=val; save();
          const v=$('#sos-contact-val'); if(v) v.textContent=val+'  ›';
          toast('紧急联系人已保存');
        }}
      ]});
    return;
  }
  modal({icon:'📞', title:'一键求助', text:'正在呼叫：'+phone+'，孩子接到会马上赶来。点「发位置」会把具体地址和地图一起发给子女。',
    buttons:[
      {label:'改号码', cls:'btn-ghost', action:()=>{ S.sosContact=''; save(); openSOS(); }},
      {label:'发位置', cls:'btn-ghost', action:async()=>{
        let loc='';
        if(window.APK) loc=await APK.sosWithLocation();
        sendFamilyMessage('elder',{type:'text',text:'我需要帮助！'+loc});
        toast('已把位置和求助发给子女');
      }},
      {label:'立即拨打', cls:'btn-primary', action:()=>{ location.href='tel:'+phone; }}
    ]});
}
$('#sos-btn') && $('#sos-btn').addEventListener('click',openSOS);
$('#sos-contact') && $('#sos-contact').addEventListener('click',openSOS);
// 初始化紧急联系人显示
if($('#sos-contact-val') && S.sosContact) $('#sos-contact-val').textContent=S.sosContact+'  ›';
// 初始化字体档位
applyFontLevel(S.fontLevel||2);

/* ---------- 启动 ---------- */
/* v79：启动路径绝不调 scheduleReminders——这是 v76/v78 装上闪退的真凶。
   原生 dex 与不闪退的 v77 完全相同，唯一差别就是启动时这行触发了系统通知原生调用
   （requestPermissions + schedule 组合），在某些机型启动阶段崩溃。
   系统闹钟改为仅在用户保存/删除/打卡提醒时按需排程（见 ui-overlay-v78.js 的 notifySystem），
   启动零原生通知行为。App 被杀后闹钟靠系统 AlarmManager 自己维持，无需启动时重排。 */
setTimeout(()=>{ if(window.APK){ try{ APK.init().catch(()=>{}); }catch(e){} } }, 800);
setInterval(updateHomeClock, 1000);              // 首页时钟每秒刷新
updateHomeClock();
setTimeout(autoLocate, 1200);                    // 稍等首屏渲染完再请求授权
setTimeout(()=>waitGeoThenAlert(12), 1500);      // 定位完成后查天气预警
// v16：首屏后后台预热大模型连接（DNS/TLS/CORS预检/模型加载），老人第一条聊天不再等冷启动
setTimeout(()=>{ if(window.CloudNSW&&CloudNSW.warmup){ try{ CloudNSW.warmup(); }catch(e){} } }, 1600);
if($('#weather-alert-toggle')) $('#weather-alert-toggle').checked=S.weatherAlertOn!==false;
renderSetup();
setSpeed(S.speed); // 同步两处语速按钮高亮与视频速率，保证二选一状态一致
renderHome();
// 支持 ?screen=el-home 直达指定页面，便于演示与验证
const startScreen=new URLSearchParams(location.search).get('screen');
if(startScreen && document.getElementById(startScreen)) showScreen(startScreen);

/* 初始化形象：默认写实3D视频待机，静态模式则显示原图 */
(function initLook(){
  const rate=S.speed===1?0.7:1;
  const v=$('#baby-video'), vt=$('#baby-video-talk'), ve=$('#baby-video-expr');
  if(v){ v.playbackRate=rate; }
  if(vt){ vt.playbackRate=rate; vt.classList.remove('show'); }
  if(ve){ ve.playbackRate=rate; ve.classList.remove('show'); }
  if(S.animMode==='video') showIdleVideo();
  else showExprImg('base',false);
})();
/* ---------- 家庭账号（云登录 + 跨设备同步） ---------- */
function updateCloudAccountUI(){
  const el=$('#cloud-account-val');
  const logged=!!(window.CloudSync && CloudSync.isLoggedIn());
  if(el) el.textContent=logged?('家庭码 '+CloudSync.getFamilyCode()+' ›'):'未登录 ›';
  // 未登录时显示显眼引导（首页 + 聊天页），让皓皓能联网聊天
  const banner=$('#cloud-banner'), tip=$('#chat-cloud-tip');
  if(banner) banner.classList.toggle('hidden',logged);
  if(tip) tip.classList.toggle('hidden',logged);
}
function openCloudLogin(){
  const layer=$('#modal-layer'),card=$('#modal-card');
  if(window.CloudSync && CloudSync.isLoggedIn()){
    modal({icon:'☁️',title:'家庭账号已登录',
      text:'家庭码：'+CloudSync.getFamilyCode()+'。全家数据已自动保存在云端，换个设备登录同一账号就能看到。',
      buttons:[
        {label:'立即同步',cls:'btn-primary',action:()=>{ if(window.CloudSync){CloudSync.pushNow(S).then(()=>toast('已同步到云端')).catch(()=>toast('同步失败，请检查网络'));} }},
        {label:'退出登录',cls:'btn-ghost',action:()=>{ CloudSync.signOut().then(()=>{updateCloudAccountUI();toast('已退出，本地数据仍保留');}); }}
      ]});
    return;
  }
  // 第一步：手机号
  card.innerHTML=`<div class="modal-icon">📱</div><h3>登录家庭账号</h3>
    <p>用家里孩子的手机号登录，验证码登录一次后长期有效，老人不用再操作。</p>
    <input class="big-input" id="cl-phone" type="tel" inputmode="numeric" placeholder="11位手机号" maxlength="11" style="margin-bottom:12px">
    <div class="modal-row"><button class="btn btn-ghost" id="cl-cancel">取消</button><button class="btn btn-primary" id="cl-send">获取验证码</button></div>
    <button class="bind-link" id="cl-bycode">孩子已登录？用家庭码一键连接 ›</button>`;
  layer.classList.remove('hidden');
  $('#cl-cancel').addEventListener('click',closeModal);
  $('#cl-bycode') && $('#cl-bycode').addEventListener('click',openBindByCode);
  $('#cl-send').addEventListener('click',async()=>{
    const phone=($('#cl-phone').value||'').trim();
    if(!/^1\d{10}$/.test(phone)){ toast('请输入正确的11位手机号'); return; }
    toast('验证码发送中…');
    try{
      const ch=await CloudSync.sendCode(phone);
      window.__clChallenge=ch; window.__clPhone=phone;
      // 第二步：验证码
      card.innerHTML=`<div class="modal-icon">✉️</div><h3>输入验证码</h3>
        <p>短信已发到 ${phone.slice(0,3)}****${phone.slice(-4)}</p>
        <input class="big-input" id="cl-code" type="tel" inputmode="numeric" placeholder="6位验证码" maxlength="6" style="margin-bottom:12px">
        <div class="modal-row"><button class="btn btn-ghost" id="cl-back">返回</button><button class="btn btn-primary" id="cl-login">登录</button></div>`;
      $('#cl-back').addEventListener('click',openCloudLogin);
      $('#cl-login').addEventListener('click',async()=>{
        const code=($('#cl-code').value||'').trim();
        if(!code){ toast('请输入验证码'); return; }
        toast('登录中…');
        try{
          const ok=await CloudSync.verifyCode(window.__clPhone,window.__clChallenge,code);
          if(!ok){ toast('登录未成功，请重试'); return; }
          closeModal(); updateCloudAccountUI();
          // 登录后：若云端有数据则合并（本地为准补全），否则把本地推上去
          const remote=await CloudSync.pull();
          if(remote){
            ['memory','reminders','familyChat','activity','sosContact','fontLevel','volume','call','babyName','firstDay','totalChat','totalPhoto','totalGame'].forEach(k=>{
              if(remote[k]!==undefined && !(k==='familyChat'&&Array.isArray(remote[k])&&remote[k].some(m=>m.image==='[照片]'))) S[k]=remote[k];
            });
            save(); renderHome(); toast('家庭账号登录成功，数据已同步');
          }else{
            await CloudSync.pushNow(S); toast('家庭账号登录成功，本地数据已备份上云');
          }
        }catch(e){ toast('验证码不对或已过期，请重试'); console.warn('[login]',e); }
      });
    }catch(e){ toast('验证码发送失败，请检查网络'); console.warn('[sendCode]',e); }
  });
}
/* 家庭码连接：子女端导出码 → 长辈端粘贴导入，老人不用记手机号/验证码 */
function openBindByCode(){
  const layer=$('#modal-layer'),card=$('#modal-card');
  card.innerHTML=`<div class="modal-icon">🔗</div><h3>用家庭码连接</h3>
    <p>让子女在小程序「我的」页点「复制家庭码」，把发来的码粘贴到这里，皓皓就能联网聊天了。</p>
    <textarea class="big-input" id="bind-code" rows="3" placeholder="粘贴 NSW1. 开头的家庭码" style="font-size:13px;word-break:break-all;margin-bottom:12px"></textarea>
    <div class="modal-row"><button class="btn btn-ghost" id="bind-back">返回</button><button class="btn btn-primary" id="bind-ok">连接</button></div>`;
  layer.classList.remove('hidden');
  $('#bind-back').addEventListener('click',openCloudLogin);
  $('#bind-ok').addEventListener('click',async()=>{
    const code=($('#bind-code').value||'').trim();
    if(!code){ toast('请先粘贴家庭码'); return; }
    toast('连接中…');
    try{
      const ok=await CloudSync.importBindCode(code);
      if(!ok) throw new Error('连接失败，请重试');
      closeModal(); updateCloudAccountUI();
      const remote=await CloudSync.pull();
      if(remote){
        ['memory','reminders','familyChat','activity','sosContact','fontLevel','volume','call','babyName','firstDay','totalChat','totalPhoto','totalGame'].forEach(k=>{
          if(remote[k]!==undefined) S[k]=remote[k];
        });
        save(); renderHome();
      }
      toast('连接成功，皓皓变聪明啦');
    }catch(e){ toast(e&&e.message||'家庭码无效'); console.warn('[bind]',e); }
  });
}
$('#cloud-account') && $('#cloud-account').addEventListener('click',openCloudLogin);
$('#cloud-banner') && $('#cloud-banner').addEventListener('click',openCloudLogin);
$('#chat-cloud-tip') && $('#chat-cloud-tip').addEventListener('click',openCloudLogin);

/* ---------- 首次启动门禁（不可跳过）---------- */
function gateHint(msg){ const h=$('#lg-hint'); if(h) h.textContent=msg||''; }
function gateDone(){
  $('#login-gate').classList.add('hidden');
  updateCloudAccountUI();
  // v61：门禁放行后强制重建云会话。
  // quickEnter（欢迎回来→进入）只调了 CloudNSW.getSession，没刷新 CloudSync.loggedIn；
  // 若 bootCloud 那次 init 因时序失败，登录态会卡在 false，导致消息不上云也不拉取。
  // 这里显式 init 一次，确保随后 pull / save / 轮询都处于已登录状态。
  Promise.resolve(window.CloudSync&&CloudSync.init()).catch(()=>{}).then(()=>CloudSync.pull()).then(remote=>{
    if(remote){
      ['memory','reminders','familyChat','activity','sosContact','fontLevel','volume','call','babyName','firstDay','totalChat','totalPhoto','totalGame','setupDone'].forEach(k=>{
        if(remote[k]!==undefined) S[k]=remote[k];
      });
      save(); renderHome();
    }
    if(S.setupDone) showScreen('el-home');
    else showScreen('el-welcome');
    toast('登录成功，皓皓准备好啦');
  }).catch(()=>{ showScreen(S.setupDone?'el-home':'el-welcome'); });
}
function gatePhone(){
  const card=$('.lg-card');
  card.innerHTML=`<div class="lg-baby"><img src="assets/background/welcome_haohao.png" alt="皓皓"></div>
    <h2>登录家庭账号</h2><p>输入家里孩子的手机号，验证码登录一次，以后都不用再登录。</p>
    <input class="big-input" id="g-phone" type="tel" inputmode="numeric" placeholder="11位手机号" maxlength="11" style="margin-bottom:12px">
    <div class="lg-steps"><button class="btn btn-primary btn-huge" id="g-send">获取验证码</button>
    <button class="btn btn-ghost btn-huge" id="g-back">返回</button></div>
    <div class="lg-hint" id="lg-hint"></div>`;
  $('#g-back').addEventListener('click',gateReset);
  $('#g-send').addEventListener('click',async()=>{
    const phone=($('#g-phone').value||'').trim();
    if(!/^1\d{10}$/.test(phone)){ gateHint('请输入正确的11位手机号'); return; }
    gateHint('验证码发送中…');
    try{
      const ch=await CloudSync.sendCode(phone);
      window.__gPhone=phone; window.__gCh=ch;
      gateCode();
    }catch(e){ gateHint('发送失败：'+(e&&e.message||'检查网络')); }
  });
}
function gateCode(){
  const card=$('.lg-card');
  card.innerHTML=`<div class="lg-baby"><img src="assets/background/welcome_haohao.png" alt="皓皓"></div>
    <h2>输入验证码</h2><p>短信已发到 ${window.__gPhone.slice(0,3)}****${window.__gPhone.slice(-4)}</p>
    <input class="big-input" id="g-code" type="tel" inputmode="numeric" placeholder="6位验证码" maxlength="6" style="margin-bottom:12px">
    <div class="lg-steps"><button class="btn btn-primary btn-huge" id="g-login">登录</button>
    <button class="btn btn-ghost btn-huge" id="g-back">返回</button></div>
    <div class="lg-hint" id="lg-hint"></div>`;
  $('#g-back').addEventListener('click',gatePhone);
  $('#g-login').addEventListener('click',async()=>{
    const code=($('#g-code').value||'').trim();
    if(!code){ gateHint('请输入验证码'); return; }
    gateHint('登录中…');
    try{
      const ok=await CloudSync.verifyCode(window.__gPhone,window.__gCh,code);
      if(!ok) throw new Error('登录未成功，请重试');
      gateDone();
    }catch(e){ gateHint('验证码不对或已过期：'+(e&&e.message||'')); }
  });
}
function gateByCode(){
  const card=$('.lg-card');
  card.innerHTML=`<div class="lg-baby"><img src="assets/background/welcome_haohao.png" alt="皓皓"></div>
    <h2>用家庭码连接</h2><p>让子女在小程序「我的」页复制家庭码，发给您粘贴到这里，不用记手机号。</p>
    <textarea class="big-input" id="g-bind" rows="3" placeholder="粘贴 NSW1. 开头的家庭码" style="font-size:13px;word-break:break-all;margin-bottom:12px"></textarea>
    <div class="lg-steps"><button class="btn btn-primary btn-huge" id="g-bind-ok">连接</button>
    <button class="btn btn-ghost btn-huge" id="g-back">返回</button></div>
    <div class="lg-hint" id="lg-hint"></div>`;
  $('#g-back').addEventListener('click',gateReset);
  $('#g-bind-ok').addEventListener('click',async()=>{
    const code=($('#g-bind').value||'').trim();
    if(!code){ gateHint('请先粘贴家庭码'); return; }
    gateHint('连接中…');
    try{
      const ok=await CloudSync.importBindCode(code);
      if(!ok) throw new Error('连接失败');
      gateDone();
    }catch(e){ gateHint('家庭码无效：'+(e&&e.message||'')); }
  });
}
function gateReset(){
  const card=$('.lg-card');
  card.innerHTML=`<div class="lg-baby"><img src="assets/background/welcome_haohao.png" alt="皓皓"></div>
    <h2>先登录家庭账号</h2>
    <p>登录一次，皓皓就能联网陪您聊天、记住全家的事。<br>以后打开不用再登录。</p>
    <div class="lg-steps"><button class="btn btn-primary btn-huge" id="lg-phone">用手机号登录</button>
    <button class="btn btn-ghost btn-huge" id="lg-code">孩子已登录？用家庭码连接</button></div>
    <div class="lg-hint" id="lg-hint"></div>`;
  $('#lg-phone').addEventListener('click',gatePhone);
  $('#lg-code').addEventListener('click',gateByCode);
}
/* 门禁点击由 gate.js 内联 onclick 全权接管，这里不再绑定（避免双触发）。
   gateDone/gatePhone 等函数保留仅为兼容旧调用，正常流程不再走它们。 */

/* 启动云同步：检查登录态，登录后拉取云端数据 */
(async function bootCloud(){
  try{
    if(!window.CloudSync) return;
    const ok=await CloudSync.init();
    updateCloudAccountUI();
    if(ok){
      const remote=await CloudSync.pull();
      if(remote){
        // 云端数据优先，但本地更"新"的场景（首次登录）由 pushNow 覆盖
        ['memory','reminders','activity','sosContact','fontLevel','volume','call','babyName','firstDay','totalChat','totalPhoto','totalGame'].forEach(k=>{
          if(remote[k]!==undefined) S[k]=remote[k];
        });
        if(Array.isArray(remote.familyChat)) S.familyChat=CloudSync.mergeFamilyChat(remote.familyChat,S.familyChat||[]);
        save(); renderHome();
        console.log('[sync] 已加载云端家庭数据');
      }else{
        await CloudSync.pushNow(S);
      }
    }
  }catch(e){ console.warn('[bootCloud]',e&&e.message||e); }
  // 门禁由 gate.js 独立管理（它在最前面加载、只读真实 token）。
  // 这里绝不再 toggle 门禁：SDK 的空壳 session 会导致误判为已登录、把门禁关掉。
  updateCloudAccountUI();
})();

/* v60：家人消息互通——App 开着时也持续接收小程序消息 */
setInterval(function(){ if(document.visibilityState==='visible') refreshFamilyFromCloud(true); },8000);
document.addEventListener('visibilitychange',function(){ if(!document.hidden) refreshFamilyFromCloud(true); });

/* ===== v19：真机 WebView 触摸滚动接管 =====
   老 Android WebView 对 overflow:auto + flex 的原生触摸滚动支持不稳
   （无头浏览器能滚、真机滚不动）。这里不赌 CSS：每次触摸前按可视区把
   消息区高度算成固定像素(inline !important 覆盖 v18 的 height:0!important)，
   再把手指位移直接写进 scrollTop，彻底绕开 WebView 的 flex 滚动差异。
   事件只绑在消息内容区，不碰输入栏按钮；用 passive:false 才能 preventDefault
   抑制原生回弹，JS 与原生不会双滚。 */
(function(){
  // v65：回忆墙/设置/记忆/帮助/提醒这几页是"screen 自身即滚动容器"，
  // 老 WebView 对 overflow:auto 的原生触摸滚动不稳，一并纳入 JS 接管兜底。
  /* v65：选关页（500/20关）的超长列表改回系统原生滚动——
     曾经把 .m3-levels-body 纳入 JS 触摸接管，接管会设 touch-action:none 禁用原生滚动，
     在几百个按钮的长列表里 JS 手动滚失效、真机手指滑不动。这里移除，交给原生 overflow 滚动。 */
  var TARGETS=['#chat-body','#family-chat-body','#fam-chat-body',
               '#el-house','#el-settings','#el-memory','#el-help','#el-remind'];
  function closestScreen(el){
    while(el && el!==document.body){
      if(el.classList && el.classList.contains('screen')) return el;
      el=el.parentElement;
    }
    return null;
  }
  function fit(b){
    // v21：不再写死消息区高度。写死像素会让 flex 失去弹性——打字框展开/键盘弹起时
    // 控制区顶部被顶在半空、下方留白（用户截图症状）。改回 CSS flex:1 + min-height:0
    // 自然吃掉剩余空间，控制区永远贴容器底部；滚动仍由下面的 touch 接管负责，不依赖高度。
    // 这里只做老 WebView 的 touch-action / overflow 兜底。
    b.style.setProperty('overflow-y','auto','important');
    b.style.setProperty('touch-action','none','');
  }
  function bindTouchScroll(el){
    if(!el || el.__tScroll) return;
    el.__tScroll=true;
    var sy=0, st=0, active=false, vy=0, lastY=0, lastT=0, glideRAF=0;
    function stopGlide(){ if(glideRAF){ cancelAnimationFrame(glideRAF); glideRAF=0; } }
    el.addEventListener('touchstart',function(e){
      if(e.touches.length!==1){ active=false; return; }
      stopGlide();
      try{ fit(el); }catch(err){}
      sy=lastY=e.touches[0].clientY;
      st=el.scrollTop; vy=0; lastT=Date.now();
      active=true;
    },{passive:true});
    el.addEventListener('touchmove',function(e){
      if(!active || e.touches.length!==1) return;
      var y=e.touches[0].clientY;
      var dy=y - sy;   // 手指下滑 dy>0 -> scrollTop 减小
      var max=el.scrollHeight-el.clientHeight;
      if(max<=1 || Math.abs(dy)<2) return;
      var next=st-dy;
      if(next<0) next=0;
      if(next>max) next=max;
      el.scrollTop=next;
      // 记录瞬时速度（px/ms），用于松手后的惯性
      var now=Date.now(), dt=now-lastT;
      if(dt>0){ vy=(y-lastY)/dt; lastY=y; lastT=now; }
      if(e.cancelable) e.preventDefault();
    },{passive:false});
    function onEnd(){
      if(!active) return;
      active=false;
      // 惯性：松手后按最近速度继续滑一小段，逐渐减速（手感接近原生）
      var v=vy;
      if(Math.abs(v)<0.08) return;           // 速度太小不滑
      var max=el.scrollHeight-el.clientHeight;
      var step=0;
      function glide(){
        step++;
        var move=-v*16;                       // 每帧约 16ms 的位移
        var next=el.scrollTop+move;
        if(next<0||next>max){ stopGlide(); return; }
        el.scrollTop=next;
        v*=0.92;                              // 摩擦减速
        if(Math.abs(v)<0.02||step>60){ stopGlide(); return; }
        glideRAF=requestAnimationFrame(glide);
      }
      glideRAF=requestAnimationFrame(glide);
    }
    el.addEventListener('touchend',onEnd);
    el.addEventListener('touchcancel',function(){ active=false; stopGlide(); });
  }
  function initTouchScroll(){
    TARGETS.forEach(function(s){ bindTouchScroll(document.querySelector(s)); });
    window.addEventListener('resize',function(){
      TARGETS.forEach(function(s){ var b=document.querySelector(s); if(b) try{ fit(b); }catch(e){} });
    },false);
  }
  window.__NSWFitChat=function(){
    TARGETS.forEach(function(s){ var b=document.querySelector(s); if(b) try{ fit(b); }catch(e){} });
  };
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',initTouchScroll);
  else initTouchScroll();
})();

console.log('暖孙娃原型已加载', S);
// 调试出口：便于内测验证（不影响正常功能）
window.__NSW__={ getS:()=>S, setListening, setSpeaking, setExpression, showIdleVideo, showTalkVideo, showExprVideo, reactToBabyTap, speakWithLips, sendChat, clearPhoto, getPendingPhoto:()=>pendingPhoto, moodToExpr, autoLocate, checkWeatherAlert, showWeatherBar, hideWeatherBar, updateHomeClock, loadHomeWeather, renderHomeWeather, getHomeWeatherCache:()=>homeWeatherCache, applyFontLevel, openSOS, renderDailyRemind, refreshGreeting, localGreeting, sendFamilyMessage, renderFamilyChat, updateFamilyBadge, famDoSend, showScreen, getFamilyChat:()=>S.familyChat, getFamilyUnread:()=>S.familyUnread, videoMode:()=>videoMode, isSpeaking:()=>speakingNow, isViseme:()=>window.VisemeTalk&&window.VisemeTalk.isRunning(), openCloudLogin, openBindByCode, gateDone, gateReset, updateCloudAccountUI };
})();
