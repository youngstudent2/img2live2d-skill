import {labels as catalog} from './presets.js';

const $=selector=>document.querySelector(selector);
const stage=$('.stage'),status=$('.status'),pause=$('#freeze');
let canvas=$('canvas');
const demo=document.body.classList.contains('demo');
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const en=document.documentElement.lang==='en';
const tr=(zh,english)=>en?english:zh;
const geminiLabels={
  neutral:['常态','Default'], smile:['微笑','Smile'], blink:['闭眼','Closed'],
  wink:['眨眼','Wink'], surprised:['惊讶','Surprise'], shy:['害羞','Shy']
};
const faces=demo && {kouhai:JSON.parse($('#portraits').textContent),gemini:JSON.parse($('#gemini-portraits').textContent)};
const defaultPose=key=>key==='gemini'?'neutral':'smug';
const selection=()=>demo && new URL(location.href).searchParams.get('model')==='gemini'?'gemini':'kouhai';
const models=new Map();
let character, sequence=0, timer;
function showCharacter(key){
  const gemini=key==='gemini';
  document.documentElement.dataset.character=key;
  const labels=gemini?geminiLabels:catalog;
  const buttons=document.querySelectorAll('button[data-model]');
  for(const b of buttons){
    const id=b.dataset.model;
    b.setAttribute('aria-pressed',String(id===key));
  }
  const name=document.querySelector('[data-model][aria-pressed=true]').textContent;
  document.title=name+' · '+tr('互动演示','Demo')+' | img2live2d';
  const poster=$('.poster');
  poster.src=gemini?'../art/gemini-chibi.png':'../art/kouhai.webp';
  poster.alt=name;
  canvas.setAttribute('aria-label',name+tr('，拖动或用方向键控制转头',' · Drag or use arrow keys to turn'));
  $('#kouhai-info').hidden=gemini;
  $('#gemini-info').hidden=!gemini;
  $('#face-count').textContent=Object.keys(labels).length;
  const fragment=document.createDocumentFragment();
  for (const [pose,pair] of Object.entries(labels)) {
    const b=document.createElement('button');
    b.dataset.pose=pose;
    const image=new Image(60,60);
    image.src=faces[key][pose];
    image.alt='';
    b.append(image,document.createTextNode(pair[Number(en)]));
    fragment.append(b);
  }
  $('#faces').replaceChildren(fragment);
}
let stageAPI, loop, dirty=true, previous=0;
const opts={mode:'live',view:demo?'bust':'hero',pose:'smug',paused:reduce.matches,direction:'auto'};
function paintUI(){
  for(const type of ['pose','mode','view','direction']){
    document.querySelectorAll('[data-'+type+']').forEach(b=> {
      b.setAttribute('aria-pressed',String(opts[type]===b.dataset[type]));
      b.disabled = (type==='view'||type==='direction') && opts.mode==='parts';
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
document.addEventListener('click',event=>{
  const btn=event.target.closest('button[data-pose],button[data-mode],button[data-view],button[data-direction]');
  if(!btn || btn.disabled) return;
  const [type,value]=Object.entries(btn.dataset)[0];
  switchTo(type,value);
});
pause.onclick=()=>switchTo('paused',!opts.paused);
reduce.onchange=e=>{if(e.matches) switchTo('paused',true)};
$('#retry').onclick=()=>location.reload();
if (demo) {
  for(const button of document.querySelectorAll('button[data-model]')){
    const id=button.dataset.model;
    const avatar=new Image(48,48);
    avatar.alt='';
    avatar.src=faces[id][defaultPose(id)];
    button.prepend(avatar);
    button.onclick=()=>{
      if(id===character)return;
      const url=new URL(location.href);
      if(id==='gemini')url.searchParams.set('model',id);
      else url.searchParams.delete('model');
      history.pushState(null,'',url);
      openModel(id);
    };
  }
  window.addEventListener('popstate',()=>{
    if(selection()!==character)openModel(selection());
  });
  $('#reset').onclick=()=>{
    Object.assign(opts,{mode:'live',view:'bust',paused:reduce.matches,direction:'auto'});
    switchTo('pose',defaultPose(character));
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
  for (const b of document.querySelectorAll('[data-pose],[data-view],[data-mode],[data-direction],#freeze,#reset')) b.disabled=true;
}
const resize=new ResizeObserver(()=>dirty=true);
async function loadStage(key,surface){
  const create=key==='gemini'?(await import('./gemini-stage.js')).createGeminiStage
    :(await import('./stage.js')).createStage;
  return create(surface,(n,total)=>{
    if(surface===canvas) status.querySelector('span').textContent=tr('正在加载模型 ','Loading model ')+n+' / '+total;
  });
}
async function openModel(key){
  // Keep the two WebGL contexts independent. Only the visible character
  // is attached to the stage and allowed to advance its animation.
  const request=++sequence;
  character=key;
  cancelAnimationFrame(loop);
  clearTimeout(timer);
  resize.disconnect();
  stageAPI=null;
  stage.classList.remove('ready');
  stage.dataset.character=key;
  status.hidden=true;
  $('#retry').hidden=true;
  pause.disabled=false;
  if(demo) $('#reset').disabled=false;
  status.querySelector('span').textContent=tr('正在加载模型…','Loading model…');
  timer=setTimeout(()=>{status.hidden=false;},1100);
  let model=models.get(key);
  if(!model){
    const surface=request===1?canvas:canvas.cloneNode(false);
    bindCanvas(surface,key);
    model={surface,ready:loadStage(key,surface)};
    models.set(key,model);
  }
  if(canvas!==model.surface){
    canvas.replaceWith(model.surface);
    canvas=model.surface;
  }
  resize.observe(canvas);
  opts.pose=defaultPose(key);
  opts.direction='auto';
  if(demo)showCharacter(key);
  paintUI();
  try{
    const api=await model.ready;
    if(request!==sequence)return;
    clearTimeout(timer);
    status.hidden=true;
    stageAPI=api;
    stageAPI.state.point=null;
    paintUI();
    stageAPI.expression(opts.pose);
    stageAPI.frame(.016);
    stage.classList.add('ready');
    previous=performance.now();
    loop=requestAnimationFrame(tick);
  } catch(err) {
    if(models.get(key)===model)models.delete(key);
    if(request!==sequence)return;
    console.error(err);
    error(String(err).includes('WebGL2')?tr('请使用支持 WebGL 2 的浏览器。','Please use a browser with WebGL 2.'):tr('模型加载失败，请检查网络。','Could not load model. Check your connection.'));
  }
}
const limit=v=>Math.min(1,Math.max(-1,v));
function follow(e){
  if (!stageAPI || opts.paused || (e.pointerType==='touch'&&!e.buttons)) return;
  const r=canvas.getBoundingClientRect();
  stageAPI.state.point={x:limit((e.clientX-r.left)/r.width*2-1),y:limit(1-(e.clientY-r.top)/r.height*2)};
}
function rest(){if(stageAPI) stageAPI.state.point=null}
function bindCanvas(surface,key){
  surface.addEventListener('webglcontextlost',e=>{
    e.preventDefault();
    models.delete(key);
    if(surface===canvas){
      ++sequence;
      error(tr('图形连接中断，请重新加载。','Graphics connection lost. Please reload.'));
    }
  });
  surface.onpointerdown=e=>{surface.setPointerCapture(e.pointerId);follow(e)};
  surface.onpointermove=follow;
  surface.onpointerleave=rest;
  surface.onpointercancel=rest;
  surface.onpointerup=e=>{if(e.pointerType!=='mouse') rest()};
  surface.onkeydown=e=>{
    const move={ArrowLeft:[-.8,0],ArrowRight:[.8,0],ArrowUp:[0,.8],ArrowDown:[0,-.8]}[e.key];
    if (!move||!stageAPI) return;
    e.preventDefault();
    stageAPI.state.point={x:move[0],y:move[1]};
  };
  surface.onkeyup=surface.onblur=rest;
}
openModel(selection());
