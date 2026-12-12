import {createStage} from './stage.js';

const $=selector=>document.querySelector(selector);
const stage=$('.stage'),canvas=$('canvas'),status=$('.status'),pause=$('#freeze');
const demo=document.body.classList.contains('demo');
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const en=document.documentElement.lang==='en';
const tr=(zh,english)=>en?english:zh;
const poseLabels=en?{smug:'Default',joy:'Joy',vowelA:'Laugh',wink:'Wink',angry:'Angry',sad:'Sad',shy:'Shy',shock:'Surprise',
  puff:'Puff',blep:'Tongue',lean:'Lean in',blink:'Closed',grin:'Grin',pout:'Pout',vowelI:'Vowel I',vowelUO:'Vowel U'}
  :{smug:'常态',joy:'开心',vowelA:'大笑',wink:'眨眼',angry:'生气',sad:'委屈',shy:'害羞',shock:'惊讶',
  puff:'鼓嘴',blep:'吐舌',lean:'贴近',blink:'闭眼',grin:'呲牙',pout:'嘟嘴',vowelI:'发音 I',vowelUO:'发音 U'};
if (demo) {
  const portraits=JSON.parse($('#portraits').textContent);
  for (const [key,label] of Object.entries(poseLabels)) {
    const b=document.createElement('button');
    b.dataset.pose=key;
    const image=new Image(60,60);
    image.src=portraits[key];
    image.alt='';
    b.append(image,document.createTextNode(label));
    $('#faces').append(b);
  }
}
let stageAPI, loop, dirty=true, previous=0;
const opts={mode:'live',view:demo?'bust':'hero',pose:'smug',paused:reduce.matches};
function paintUI(){
  for(const type of ['pose','mode','view']){
    document.querySelectorAll('[data-'+type+']').forEach(b=> {
      b.setAttribute('aria-pressed',String(opts[type]===b.dataset[type]));
      b.disabled = type==='view' && opts.mode==='parts';
    });
  }
  const label=opts.paused?tr('继续动作','Resume motion'):tr('暂停动作','Pause motion');
  pause.title=label;
  pause.setAttribute('aria-label',label);
  pause.querySelector('use').setAttribute('href',opts.paused?'#play':'#pause');
  if (stageAPI) Object.assign(stageAPI.state,opts);
  dirty=true;
}
function switchTo(type,value) {
  if (type==='pose') {
    if (stageAPI) {
      stageAPI.state.point=null;
      stageAPI.expression(value);
    }
    if(opts.mode==='parts') opts.mode='live';
  }
  opts[type]=value;
  paintUI();
}
document.querySelectorAll('[data-pose],[data-mode],[data-view]').forEach(btn=>{
  const [type,value]=Object.entries(btn.dataset)[0];
  btn.onclick=()=>switchTo(type,value);
});
pause.onclick=()=>switchTo('paused',!opts.paused);
reduce.onchange=e=>{if(e.matches) switchTo('paused',true)};
$('#retry').onclick=()=>location.reload();
if (demo) {
  $('#reset').onclick=()=>{
    Object.assign(opts,{mode:'live',view:'bust',paused:reduce.matches});
    switchTo('pose','smug');
  };
  const expand=$('#expand');
  if (!document.fullscreenEnabled) expand.hidden=true;
  expand.onclick=async()=>{
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen();
  };
  document.onfullscreenchange=()=>{
    const open=Boolean(document.fullscreenElement);
    expand.setAttribute('aria-label',expand.title=open?tr('退出全屏','Exit full screen'):tr('全屏查看','Full screen'));
    expand.querySelector('use').setAttribute('href',open?'#cross':'#icon-expand');
  };
}
paintUI();
function tick(now){
  loop=requestAnimationFrame(tick);
  if ((!dirty && (opts.paused||now-previous<1000/65)) || document.hidden) return;
  stageAPI.frame(Math.min(.05,(now-previous)/1000));
  dirty=false;
  previous=now;
}
function error(message) {
  cancelAnimationFrame(loop);
  clearTimeout(timer);
  stage.classList.remove('ready');
  status.hidden=false;
  status.querySelector('span').textContent=message;
  $('#retry').hidden=false;
  for (const b of document.querySelectorAll('[data-pose],[data-view],[data-mode],#freeze,#reset')) b.disabled=true;
}
const timer=setTimeout(()=>{status.hidden=false;},1100);
status.querySelector('span').textContent=tr('正在加载模型…','Loading model…');
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();error(tr('图形连接中断，请重新加载。','Graphics connection lost. Please reload.'))});
try{
  stageAPI=await createStage(canvas,(n,total)=>{
    status.querySelector('span').textContent=tr('正在加载模型 ','Loading model ')+n+' / '+total;
  });
  clearTimeout(timer);
  status.hidden=true;
  paintUI();
  if(opts.pose!=='smug') stageAPI.expression(opts.pose);
  stageAPI.frame(.016);
  stage.classList.add('ready');
  loop=requestAnimationFrame(tick);
} catch(err) {
  console.error(err);
  error(String(err).includes('WebGL2')?tr('请使用支持 WebGL 2 的浏览器。','Please use a browser with WebGL 2.'):tr('模型加载失败，请检查网络。','Could not load model. Check your connection.'));
}
new ResizeObserver(()=>dirty=true).observe(canvas);
const limit=v=>Math.min(1,Math.max(-1,v));
function follow(e){
  if (!stageAPI || opts.paused || (e.pointerType==='touch'&&!e.buttons)) return;
  const r=canvas.getBoundingClientRect();
  stageAPI.state.point={x:limit((e.clientX-r.left)/r.width*2-1),y:limit(1-(e.clientY-r.top)/r.height*2)};
}
canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);follow(e)});
canvas.addEventListener('pointermove',follow);
function rest(){if(stageAPI) stageAPI.state.point=null}
canvas.onpointerleave=rest;
canvas.onpointercancel=rest;
canvas.onpointerup=e=>{if(e.pointerType!=='mouse') rest()};
canvas.onkeydown=e=>{
  const move={ArrowLeft:[-.8,0],ArrowRight:[.8,0],ArrowUp:[0,.8],ArrowDown:[0,-.8]}[e.key];
  if (!move||!stageAPI) return;
  e.preventDefault();
  stageAPI.state.point={x:move[0],y:move[1]};
};
canvas.onkeyup=canvas.onblur=rest;
