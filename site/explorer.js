import {WebGLArtMeshRenderer} from './engine/webgl-artmesh.js';
import {CommercialLive2DPhysics} from './engine/physics.js';
import {CommercialRigSolver} from './engine/rig-solver.js';
import expressions from './presets.js';

const english=document.documentElement.lang==='en';
const tr=(cn,en)=>english?en:cn;
const $=selector=>document.querySelector('.xlab '+selector);
const canvas=$('canvas'), status=$('.status'), retry=$('#retry'), stage=$('.stage');
const source=$('#x-original'), image=source.querySelector('img'), divider=$('#x-split');
const pause=$('#x-pause'), depth=$('#x-depth'), cameraButton=$('#x-camera');
const layerPanel=$('#x-layers'), groupPanel=$('#x-groups'), all=$('#x-all');
const modes=[...$('#x-mode').querySelectorAll('button')];
const cameraLabels={full:tr('全身','Full'),bust:tr('半身','Bust'),face:tr('特写','Face')};
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const icon=(button,text)=>button.setAttribute('aria-label',button.title=text);
const symbol=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
const clamp=n=>Math.min(1,Math.max(-1,n));

// Match the rig by ID, not draw order. Keep cast shadows with their owners.
const groups=[
  ['bangs','刘海','Bangs',/^(bang_|hair_crown|ahoge_|face_forehead)/],
  ['locks','鬓发','Side locks',/^(hime_|side_braid)/],
  ['back','后发','Back hair',/^(back_(body|hair)|twintail)/],
  ['ribbons','发饰与角','Hair clips',/^(hair_ribbon|hairpin|horn_)/],
  ['brows','眉毛','Brows',/^brow_/],
  ['eyes','眼睛','Eyes',/^eye_/],
  ['mouth','嘴巴','Mouth',/^mouth_/],
  ['face','脸与耳朵','Face & ears',/^(face_|ear_._base)/],
  ['ears','耳饰','Earrings',/^ear/],
  ['choker','项圈','Choker',/^choker_/],
  ['neck','颈部','Neck',/^neck_/],
  ['collar','衣领','Collar',/^(back_collar|sailor_|shirt_shadow_collar)/],
  ['bow','胸前蝴蝶结','Chest bow',/^(chest_bow|shirt_shadow_bow)/],
  ['coat','开衫与双臂','Cardigan',/^(arm_|cardigan_|shirt_shadow_cardigan)/],
  ['shirt','衬衫与背带','Shirt',/^(shirt_|suspender_)/],
  ['waist','腰间蝴蝶结','Hip bow',/^waist_bow/],
  ['skirt','裙子与腰带','Skirt & belt',/^(skirt_|waist_)/],
  ['legs','双腿','Legs',/^leg_/],
  ['wings','翅膀','Wings',/^wing_/],
  ['tail','尾巴','Tail',/^tail_/]
].map(([key,cn,en,match])=>({key,name:tr(cn,en),match,layers:[]}));

const defaults=()=>({mode:'live',view:'bust',depth:0,paused:reduce.matches,focus:null,point:null});
const state=defaults(), params=new URLSearchParams(location.search);
if(modes.some(b=>b.dataset.mode===params.get('mode'))) state.mode=params.get('mode');
if(Object.hasOwn(cameraLabels,params.get('view'))) state.view=params.get('view');
if(state.mode==='parts') state.depth=75;
const hidden=new Set(), rowInfo=new Map();
let rig, renderer, solver, physics, selected, frameId, dirty=true, previous=0;
let x=0, y=0, t=0, previousSize='', sourceError=false;

icon($('#x-reset'),tr('重置模型','Reset model'));
icon($('#x-mode'),tr('显示方式','Display mode'));
icon($('#x-split input'),tr('左侧原画，右侧模型','Original on the left, model on the right'));
image.alt=tr('小恶魔学妹原画','Original illustration of Little Devil Kouhai');
image.onload=()=>{ sourceError=false; update(); };
image.onerror=()=>{ sourceError=true; update(); };
retry.onclick=()=>location.reload();

function updateSplit(){
  const value=$('#x-split input').value;
  divider.style.setProperty('--divide',value+'%');
  source.style.clipPath=state.mode==='compare'?'inset(0 '+(100-value)+'% 0 0)':'none';
}
function update(){
  dirty=true;
  const focused=!!state.focus;
  const original=state.mode==='original';
  const split=state.mode==='compare'&&!focused;
  const showSource=split||(original&&!focused);
  const staticMode=focused||original||state.mode==='flat';
  $('#x-isolation').hidden=!focused;
  $('#x-mode').hidden=focused;
  source.hidden=!showSource;
  divider.hidden=!split;
  canvas.style.visibility=original&&!focused?'hidden':'';
  if(showSource&&!image.src) image.src=new URL('./art/original.png',import.meta.url).href;
  updateSplit();
  const waiting=showSource&&!image.naturalWidth;
  if (rig){
    status.hidden=!waiting;
    retry.hidden=!sourceError;
    status.querySelector('span').textContent=sourceError?tr('原画加载失败','Could not load the illustration'):tr('正在加载原画…','Loading artwork…');
  }
  for (const b of modes) b.setAttribute('aria-pressed',b.dataset.mode===state.mode);
  pause.hidden=staticMode;
  pause.innerHTML=symbol(state.paused?'play':'pause');
  icon(pause,state.paused?tr('继续动作','Resume motion'):tr('暂停动作','Pause motion'));
  cameraButton.hidden=focused||state.depth>0;
  cameraButton.textContent=cameraLabels[state.view];
  icon(cameraButton,tr('切换镜头，当前为','Change framing. Current view: ')+cameraLabels[state.view]);
  depth.value=state.depth;
  $('.x-spread output').value=state.depth+'%';
  if (!rig) return;
  const layers=selected?.layers||rig.layers;
  const on=layers.filter(l=>!hidden.has(l.id)).length;
  $('#x-count').textContent=on+' / '+layers.length;
  all.disabled=hidden.size===0;
  $('#x-empty').hidden=hidden.size!==rig.layers.length||focused||original;
  $('#x-empty').textContent=tr('图层已全部隐藏','All layers hidden');
  for (const [row,{items,toggle,open,single}] of rowInfo){
    const active=items.filter(l=>!hidden.has(l.id)).length;
    toggle.setAttribute('aria-pressed',active===0?'false':active===items.length?'true':'mixed');
    toggle.querySelector('use').setAttribute('href',active?'#x-eye':'#x-hide');
    if(single){
      const solo=state.focus===items[0];
      row.toggleAttribute('data-solo',solo);
      open.setAttribute('aria-pressed',String(solo));
      if(!open.disabled)open.textContent=solo?tr('返回','Back'):tr('单看','Solo');
    }
  }
}

function setMode(mode,value=mode==='parts'?75:0){
  state.focus=null;
  state.mode=mode;
  state.depth=value;
  state.point=null;
  update();
}
function revealModel(){
  state.focus=null;
  if(state.mode==='original') state.mode='flat';
  update();
}
function focus(layer){
  state.focus=layer;
  if(layer) {
    const [,,w,h]=layer.bbox;
    $('#x-isolation strong').textContent=label(layer);
    $('#x-isolation small').textContent=w+' × '+h+' px  ·  '+(layer.mesh.tris.length/3)+tr(' 个三角形',' triangles');
  }
  update();
}
const label=layer=>english?layer.id.replaceAll('_',' '):layer.label;
function makeRow(parent,name,items,group){
  const row=document.createElement('div');
  const toggle=document.createElement('button'), open=document.createElement('button');
  row.className='x-row';
  toggle.className='x-toggle';
  toggle.innerHTML=symbol('x-eye')+'<span></span>';
  toggle.querySelector('span').textContent=name;
  toggle.title=name;
  open.className='x-open';
  rowInfo.set(row,{items,toggle,open,single:!group});
  toggle.onclick=()=>{
    const show=items.every(l=>hidden.has(l.id));
    for(const layer of items)show?hidden.delete(layer.id):hidden.add(layer.id);
    revealModel();
  };
  if(group){
    open.innerHTML=symbol('x-next');
    icon(open,name+tr('，查看 ',' · ')+items.length+tr(' 层',' layers'));
    open.onclick=()=>openGroup(group);
  }else{
    const [layer]=items;
    const empty=layer.bbox[2]<=4&&layer.bbox[3]<=4;
    if(empty){
      open.textContent=tr('占位','Blank');
      open.disabled=true;
    }else{
      icon(open,tr('单独查看或返回，','Toggle solo view for ')+name);
      open.onclick=()=>focus(state.focus===layer?null:layer);
    }
  }
  row.append(toggle,open);
  parent.append(row);
}
function openGroup(group,moveFocus=true){
  const old=selected;
  selected=group;
  state.focus=null;
  groupPanel.hidden=!!group;
  layerPanel.hidden=!group;
  $('#x-back').hidden=!group;
  $('#x-title').hidden=!!group;
  $('#x-group').textContent=group?.name||'';
  for(const row of layerPanel.children)rowInfo.delete(row);
  layerPanel.replaceChildren();
  if(group){
    // Foreground first, as in a layer palette.
    for(const layer of [...group.layers].reverse())makeRow(layerPanel,label(layer),[layer]);
    layerPanel.scrollTop=0;
  }
  update();
  if(moveFocus) {
    const button=group?$('#x-back'):old?.button;
    button?.focus({preventScroll:true});
    if(button&&button.getBoundingClientRect().bottom>innerHeight)button.scrollIntoView({block:'end',behavior:'instant'});
  }
}

for(const button of modes) button.onclick=()=>setMode(button.dataset.mode);
depth.oninput=()=>setMode(+depth.value?'parts':'live',+depth.value);
pause.onclick=()=>{state.paused=!state.paused;update();};
reduce.onchange=e=>{if(e.matches){state.paused=true;update();}};
$('#x-back').onclick=()=>openGroup(null);
$('#x-all').onclick=()=>{hidden.clear();revealModel();};
$('#x-exit').onclick=()=>focus(null);
$('#x-split input').oninput=updateSplit;
cameraButton.onclick=()=>{
  state.view={bust:'face',face:'full',full:'bust'}[state.view];
  update();
};
$('#x-reset').onclick=()=>{
  hidden.clear();
  Object.assign(state,defaults());
  $('#x-split input').value=50;
  physics?.resetNeutral();
  x=y=t=0;
  openGroup(null,false);
};

function follow(e){
  if(!solver||state.focus||state.paused||e.pointerType==='touch'&&!e.buttons)return;
  const box=canvas.getBoundingClientRect();
  state.point={x:clamp(2*(e.clientX-box.left)/box.width-1),y:clamp(1-2*(e.clientY-box.top)/box.height)};
}
function rest(){state.point=null;}
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);follow(e);};
canvas.onpointermove=follow;
canvas.onpointerleave=canvas.onpointercancel=rest;
canvas.onpointerup=e=>{if(e.pointerType!=='mouse')rest();};
canvas.onkeydown=e=>{
  const p={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,-1],ArrowUp:[0,1]}[e.key];
  if(!p||state.paused||state.focus)return;
  e.preventDefault();
  state.point={x:p[0],y:p[1]};
};
canvas.onkeyup=canvas.onblur=rest;

function renderLayer(layer,aspect){
  // Inspect even a normally hidden mouth variant at rest, independent of masks
  // and multiply/add blending. Keep the shared rig and solver definitions intact.
  const mesh=renderer.layers.get(layer.id);
  const def=mesh.def;
  const [w,h]=rig.canvasSize, [left,top,width,height]=layer.bbox;
  const camera={
    zoom:Math.min(.68*h/height,.78*aspect*h/width,24),
    panX:(w-2*left-width)/h,panY:(2*top+height-h)/h
  };
  mesh.curPos.set(mesh.basePos);
  mesh.uploadPositions();
  try{
    mesh.def={...def,clipBy:null,inverseClipBy:null};
    renderer.render([{id:layer.id,visible:true,opacity:1,blend:'normal'}],camera,{wireframe:state.mode==='mesh'});
  }finally{mesh.def=def;}
}
function frame(now){
  frameId=requestAnimationFrame(frame);
  const flat=state.mode==='flat';
  const stopped=state.paused||flat||!!state.focus||state.mode==='original';
  if(document.hidden||(!dirty&&(stopped||now-previous<15)))return;
  const dt=stopped?0:Math.min(.05,(now-previous)/1000);
  previous=now;
  dirty=false;
  const w=canvas.clientWidth,h=canvas.clientHeight,aspect=w/h;
  if(!w||!h)return;
  if(previousSize!==w+'x'+h){
    previousSize=w+'x'+h;
    renderer.resize(w,h,Math.min(2,Math.max(1.4,window.devicePixelRatio||1),1520/Math.max(w,h)));
  }
  if(state.focus)return renderLayer(state.focus,aspect);
  const amount=state.depth/100;
  const lowerMargin=Math.max(.10,Math.min(.25,78/h));
  const fullZoom=Math.min(1-lowerMargin-.03,aspect*1.4);
  const fullPanY=(.03-lowerMargin)/fullZoom;
  const baseZoom=state.view==='full'?fullZoom:
    state.view==='face'?Math.min(2.65,aspect*3.2):
    Math.min(1.74,aspect*1.58);
  const basePanY=state.view==='full'?fullPanY:state.view==='face'?-.47:.95/baseZoom-1;
  const wide=Math.min(1,amount*2.5);
  const zoom=baseZoom+(Math.min(.84,fullZoom,aspect*1.03)-baseZoom)*wide;
  const panY=basePanY+(.7*fullPanY-basePanY)*wide;
  if(!source.hidden){
    image.style.height=zoom*h+'px';
    image.style.top=(1-zoom*(1+panY))*h/2+'px';
  }
  if(state.mode==='original')return;
  t+=dt;
  const lerp=1-Math.exp(-dt*10);
  x+=((state.point?.x??.18*Math.sin(.9*t))-x)*lerp;
  y+=((state.point?.y??.09*Math.sin(.5*t))-y)*lerp;
  const pose={...expressions.smug,eyeSmileL:0,eyeSmileR:0,eyeBallX:0,eyeBallY:0,
    synergy:true,autoBlink:!flat,keyformWeight:1};
  if(!flat) Object.assign(pose,{angleX:x*40,angleY:y*34,angleZ:-x*16,
    bodyAngleX:x*23,bodyAngleY:y*15,bodyAngleZ:-x*14,eyeBallX:x*.9,eyeBallY:y*.85});
  for(const l of rig.layers)solver.setLayerVisible(l.id,l.defaultVisible!==false&&!hidden.has(l.id));
  const phys=flat?physics.getNeutralState():physics.update(pose,dt,1);
  const draw=solver.solve(pose,phys);
  const camera={zoom,panY,orbitYaw:amount*(.78+x*.30),orbitPitch:amount*(-.08+y*.2)};
  renderer.render(draw,camera,{wireframe:state.mode==='mesh',explode:amount});
}
function fail(message){
  cancelAnimationFrame(frameId);
  stage.classList.remove('ready');
  status.hidden=retry.hidden=false;
  status.querySelector('span').textContent=message;
  document.querySelectorAll('.xlab button,.xlab input').forEach(b=>{if(b!==retry)b.disabled=true;});
}
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail(tr('图形连接中断','Graphics context lost'));});
new ResizeObserver(()=>dirty=true).observe(canvas);
update();
status.hidden=false;
status.querySelector('span').textContent=tr('正在加载模型…','Loading model…');
try{
  const response=await fetch(new URL('./assets/rig_v3.json',import.meta.url));
  if(!response.ok)throw Error('HTTP '+response.status);
  const model=await response.json();
  model.atlases=model.atlases.map(path=>new URL(path,import.meta.url).href);
  renderer=new WebGLArtMeshRenderer(canvas,...model.canvasSize);
  await renderer.loadRig(model,(n,total)=>{
    status.querySelector('span').textContent=tr('正在加载模型 ','Loading model ')+n+' / '+total;
  });
  renderer.atlasImages.length=0;
  physics=new CommercialLive2DPhysics();
  physics.resetNeutral();
  solver=new CommercialRigSolver(model,renderer);
  rig=model;
  for(const layer of rig.layers){
    const group=groups.find(g=>g.match.test(layer.id));
    if(!group) throw Error('Unassigned layer '+layer.id);
    group.layers.push(layer);
  }
  const hide=(params.get('hide')||'').split(',');
  for(const group of groups){
    if(hide.includes(group.key))for(const layer of group.layers)hidden.add(layer.id);
    makeRow(groupPanel,group.name,group.layers,group);
    group.button=groupPanel.lastElementChild.querySelector('.x-open');
  }
  update();
  frame(performance.now());
  stage.classList.add('ready');
}catch(e){
  console.error(e);
  fail(String(e).includes('WebGL2')?tr('需要支持 WebGL 2 的浏览器。','Use a browser with WebGL 2.'):tr('模型加载失败','Model failed to load'));
}
