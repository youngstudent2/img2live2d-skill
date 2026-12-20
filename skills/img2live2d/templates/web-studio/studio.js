// Antigravity Studio V3, adapted for project-specific layer manifests.
// The V3 example keeps its full solver under templates/studio-v3.
import { WebGLArtMeshRenderer } from './artmesh.js';

import { PixelAttributionInspector, screenToCanvas4K } from './pixel-inspector.js';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const clamp = (x, lo = -1, hi = 1) => Math.max(lo, Math.min(x, hi));
const make = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
function pressed(button, on) {
  button.setAttribute('aria-pressed', String(on));
  button.classList.toggle('active', on);
}
let notice;
function toast(message) {
  clearTimeout(notice);
  $('toast').hidden = false;
  $('toast').textContent = message;
  notice = setTimeout(() => $('toast').hidden = true, 3400);
}
const canvas = $('gl-canvas');
const small = matchMedia('(max-width: 800px)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const has = (obj, key) => Object.hasOwn(obj, key);

async function start() {
  const response = await fetch('./rig.json', {cache:'no-cache'});
  if (!response.ok) throw Error('缺少 rig.json，请重新构建工作台。');
  const rig = await response.json();
  const [w,h] = rig.canvasSize;
  const renderer = new WebGLArtMeshRenderer(canvas, w, h);
  if (!renderer.gl.getContextAttributes().stencil) throw Error('显卡未启用 WebGL 模板缓冲。');
  rig.layers.forEach((d,i) => d.zExplode ??= 2*i / Math.max(1,rig.layers.length-1) - 1);
  await renderer.loadRig(rig, (n,m) => $('loading-text').textContent = '正在加载图集 '+n+' / '+m);
  // Runtime visibility is a separate mask, so initially hidden art remains switchable.
  const solver = window.L2DBinding.create({...rig,layers:rig.layers.map(l=>({...l,visible:true}))});
  const presets = {neutral:{}, ...rig.presets};
  const limits = {angleX:rig.motionRange?.yawDeg ?? 15, angleY:rig.motionRange?.pitchDeg ?? 12,
    angleZ:rig.motionRange?.rollDeg ?? 12};
  const eye = Object.values(rig.binding?.eyes || {}).some(v => v?.iris);
  const lips = !!rig.binding?.mouth?.line;
  const authored = k => rig.layers.some(l => {
    const v = l.drive?.[k];
    return Array.isArray(v) ? v.some(Boolean) : !!v;
  });
  const anyHead = !!rig.binding?.head;
  const controls = [
    ['angleX','头部左右转',anyHead || authored('angleX')],
    ['angleY','头部上下抬',anyHead || authored('angleY')],
    ['angleZ','头部歪头',anyHead || authored('angleZ')],
    ['gazeX','视线左右',eye], ['gazeY','视线上下',eye],
    ['blink','双眼闭合',eye && anyHead], ['mouth','张嘴程度',lips && anyHead],
    ['smile','微笑',lips]
  ];
  if (eye) controls.push(['blinkL','左眼闭合',true],['blinkR','右眼闭合',true]);
  if (anyHead && rig.motionRange?.bodyDeg>0) {
    limits.bodyX=limits.bodyY=limits.bodyZ=rig.motionRange.bodyDeg;
    controls.push(['bodyX','身体转向',true],['bodyY','身体俯仰',true],['bodyZ','身体侧倾',true]);
    if(rig.motionRange.bodyLeanZ>0)controls.push(['bodyLeanZ','身体前倾',true]);
  }
  const hasBrows = rig.layers.some(l=>l.role==='brow');
  const hasBlush = rig.layers.some(l=>/blush|腮红|脸红/i.test(l.id+' '+(l.label||'')));
  const hasStarry = rig.layers.some(l=>/star|sparkle|星/i.test(l.id+' '+(l.label||'')));
  const hasTears = rig.layers.some(l=>/tear|泪/i.test(l.id+' '+(l.label||'')));
  const hasGloom = rig.layers.some(l=>/gloom|dark|黑线|阴影/i.test(l.id+' '+(l.label||'')));
  const isV3 = rig.solver !== 'legacy';
  if (isV3 && anyHead) {
    if (eye) {
      controls.push(['eyeSmile','笑眼弧度',true],['pupilScale','瞳孔缩放',true],['eyeScale','眼眶开大',true]);
    }
    if (hasBrows) {
      controls.push(['browY','眉毛高低',true],['browAngle','眉毛倾角',true],['seeThrough','透眉强度',true]);
    }
    if (lips) {
      controls.push(['mouthForm','嘴角弧度',true],['mouthWidth','嘴宽比例',true]);
    }
    controls.push(['cheekPuff','鼓腮程度',true]);
    if (hasBlush) controls.push(['blush','腮红浓度',true]);
    if (hasStarry) controls.push(['starry','星星眼',true]);
    if (hasTears) controls.push(['tears','流泪',true]);
    if (hasGloom) controls.push(['gloom','黑线阴郁',true]);
  }
  const scaledKeys = new Set(['eyeScale','pupilScale','mouthWidth']);
  const signedKeys = new Set(['angleX','angleY','angleZ','gazeX','gazeY','bodyX','bodyY','bodyZ','bodyLeanZ','browY','browAngle','mouthForm']);
  const defaults = Object.fromEntries(controls.map(([k])=>[k,scaledKeys.has(k)?1:0]));
  delete defaults.blinkL; delete defaults.blinkR;
  Object.assign(defaults,{bodyX:0,bodyY:0,breath:0,lagX:0,lagY:0,jellyX:0,jellyY:0,time:0});
  if (defaults.seeThrough != null && rig.seeThrough && rig.seeThrough !== false) {
    defaults.seeThrough = rig.seeThrough.enabled ? (rig.seeThrough.browAlpha ?? 0.28) : 0;
  }
  const unit = k => !signedKeys.has(k) && !scaledKeys.has(k) && k !== 'time' && k !== 'vowel';
  function normalize(input = {}) {
    const name = input.expression ?? 'neutral';
    if (!has(presets,name)) throw Error('未知表情 '+name);
    const pose = {...defaults,...presets[name],...input,...input.normalized};
    for (const k of [...Object.keys(defaults),'blinkL','blinkR','eyeSmileL','eyeSmileR']) {
      if (!has(pose,k)) continue;
      if (k === 'vowel') continue;
      if (!Number.isFinite(pose[k])) throw Error('无效参数 '+k);
      if (k !== 'time') {
        pose[k] = scaledKeys.has(k) ? clamp(pose[k],0.3,2.0) : clamp(pose[k],unit(k)?0:-1);
      }
    }
    delete pose.normalized;
    delete pose.hiddenLayers;
    delete pose.expression;
    return pose;
  }
  const initialHidden = rig.layers.filter(l=>l.visible===false).map(l=>l.id);
  const hidden = new Set(initialHidden);
  const disabledGroups = new Set();
  let activeVowel = '';
  let exprWeight = 0;
  // Build declarative toggleGroup entries from rig.toggles or per-layer toggleGroup tags
  const toggleMap = new Map();
  if (rig.toggles && typeof rig.toggles === 'object') {
    for (const [tid, cfg] of Object.entries(rig.toggles)) {
      const members = cfg.hideLayers || rig.layers.filter(l=>l.toggleGroup===tid).map(l=>l.id);
      if (members.length) toggleMap.set(tid, { label: cfg.label || tid, members, on: cfg.defaultVisible !== false });
    }
  }
  for (const l of rig.layers) {
    if (!l.toggleGroup) continue;
    if (!toggleMap.has(l.toggleGroup)) {
      toggleMap.set(l.toggleGroup, { label: l.toggleGroup, members: [], on: true });
    }
    const entry = toggleMap.get(l.toggleGroup);
    if (!entry.members.includes(l.id)) entry.members.push(l.id);
  }
  for (const [tid, entry] of toggleMap) {
    if (!entry.on) disabledGroups.add(tid);
  }
  // Keep the public replay function stateless, including visibility, expressions, and dynamic Z-order.
  function solve(input = {}) {
    const exprName = input.expression ?? expression;
    const norm = normalize({...input, expression: exprName});
    const rawResult = solver.solve({
      ...norm,
      expression: exprName,
      expressionWeight: input.expressionWeight ?? (exprName === 'neutral' ? 0 : 1),
      vowel: input.vowel ?? activeVowel,
      disabledGroups: input.disabledGroups ?? [...disabledGroups],
    });
    const raw = rawResult.layers;
    const orderSrc = rawResult.order || rig.layers.map(d=>d.id);
    const meta = rawResult.meta || {};
    const extraPasses = rawResult.extraPasses || [];
    const byId = new Map(rig.layers.map(d=>[d.id,d]));
    const layers = Object.create(null), inactive = [], active = [];
    const activeSet = new Set();
    const hasExplicitHide = input.hiddenLayers != null;
    const omit = new Set(input.hiddenLayers ?? initialHidden);
    for (const id of orderSrc) {
      const d = byId.get(id);
      const part = raw[id];
      const exprActivated = Boolean(d.showIn?.includes(exprName) || (rig.expressionLayers?.[exprName]?.show || []).includes(id) ||
        (d.vowel && (input.vowel ?? activeVowel) === d.vowel) ||
        (part.visible === true && part.opacity > 0.004 && initialHidden.includes(id)));
      const userHidden = hasExplicitHide
        ? (omit.has(id) && !(initialHidden.includes(id) && exprActivated))
        : (hidden.has(id) && !initialHidden.includes(id));
      const groupHidden = d.toggleGroup && disabledGroups.has(d.toggleGroup);
      const clipHidden = d.clipBy && (!activeSet.has(d.clipBy) && (raw[d.clipBy]?.visible === false || omit.has(d.clipBy)));
      const masked = (userHidden || groupHidden || (omit.has(id) && !exprActivated) ||
          (d.generated && omit.has(d.owner)) || part.visible === false || part.opacity <= 0.004 || clipHidden);
      if (masked) {
        inactive.push(id);
        layers[id] = { visible: false };
      } else {
        active.push(id);
        activeSet.add(id);
        const rec = { verts: Array.from(new Float32Array(part.verts)), opacity: part.opacity ?? 1, visible: true };
        if (meta[id]?.spec) rec.spec = meta[id].spec;
        if (d.blend && d.blend !== 'normal') rec.blend = d.blend;
        if (d.tint) rec.tint = d.tint;
        layers[id] = rec;
      }
    }
    return { order: [...inactive, ...active], layers, extraPasses };
  }
  const title = rig.name && rig.name!=='Live2D' ? rig.name : 'Live2D Studio';
  document.title = title;
  document.querySelector('.brand-title').textContent = title;
  $('resolution').textContent = (rig.tier ? rig.tier+' · ' : '')+w+' × '+h;
  $('meta-layer-count').textContent = rig.layers.length+' 图层';
  $('meta-tri-count').textContent = rig.layers.reduce((sum,d)=>sum+d.mesh.tris.length/3,0).toLocaleString('en-US')+' 三角面';
  document.querySelector('[data-tab="tab-layers"]').textContent=rig.layers.length+' 图层';
  const files = window.studioFiles || [];
  if (files.includes('master.png')) {
    const master=new Image();
    master.alt='原画';
    master.src='./master.png';
    $('original').append(master);
    $('resources').hidden=$('original').hidden=false;
  }
  if (files.includes('model.psd')) $('resources').hidden = $('btn-download-psd').hidden = false;

  let mode='cursor', expression='neutral', pose={...defaults}, base={...defaults};
  let elapsed=0, lagX=0, lagY=0, lagVX=0, lagVY=0, jellyX=0, jellyY=0, jellyVX=0, jellyVY=0;
  let prevGazeX=0, prevGazeY=0, physics=1, frame, drawList, features;
  let explode=0, wire=false, frozen=false, raf, last=performance.now();
  let camera={zoom:.94,panX:0,panY:0,orbitYaw:0,orbitPitch:0}, view='full', effective;
  const pointer={x:0,y:0,drag:null};
  const getPose=()=>({...pose,expression});
  const sliders = new Map();

  function setMode(next) {
    if (!['manual','cursor','idle'].includes(next)) throw Error('未知驱动模式');
    if (next==='manual' && mode!=='manual') {
      base={...pose,time:0,lagX:0,lagY:0,breath:0};
      delete base.blinkL; delete base.blinkR;
    } else if (next!=='manual' && next!==mode) base=normalize({expression});
    mode=next;
    for(const b of all('[data-mode]')) pressed(b,b.dataset.mode===mode);
  }
  function highlight(name) {
    expression=name;
    exprWeight=name==='neutral'?0:1;
    for (const b of all('[data-expr]')) pressed(b,b.dataset.expr===name);
  }
  function setPose(input={}) {
    setMode('manual');
    const next=normalize(input);
    highlight(input.expression??'neutral');
    if(input.vowel!=null) activeVowel=input.vowel==='closed'?'':input.vowel;
    base={...next}; pose=next; lagX=next.angleX; lagY=next.angleY; lagVX=lagVY=jellyX=jellyY=jellyVX=jellyVY=0;
    render();
  }
  function applyExpression(name) {
    const next=normalize({expression:name});
    highlight(name);
    activeVowel=presets[name]?.vowel && presets[name].vowel!=='closed' ? presets[name].vowel : '';
    base=next;
    if(mode==='manual' || reduced.matches) { pose={...base}; exprWeight=name==='neutral'?0:1; render(); }
    else exprWeight=name==='neutral'?0:0.01;
  }
  for(const b of all('[data-mode]')) b.onclick=()=>setMode(b.dataset.mode);
  for(const [key,label,enabled] of controls) {
    const item=make('label','slider-item'), head=make('span','slider-head');
    const text=label+(limits[key]?' (±'+limits[key]+'°)':'');
    const value=make('span','num');
    head.append(make('span','',text),value);
    const input=make('input');
    const sMin=scaledKeys.has(key)?0.3:unit(key)?0:-1;
    const sMax=scaledKeys.has(key)?2.0:1;
    Object.assign(input,{type:'range',id:key,min:sMin,max:sMax,step:.001,value:scaledKeys.has(key)?1:0,disabled:!enabled});
    input.dataset.param=key;
    input.setAttribute('aria-label',label);
    if(!enabled) item.title='未绑定'+label;
    input.oninput=()=>{
      setMode('manual');
      if(key==='blink'){delete base.blinkL;delete base.blinkR}
      base[key]=Number(input.value);
      pose={...base};
      render();
    };
    item.append(head,input); $('param-sliders').append(item); sliders.set(key,{input,value});
  }
  if(!controls.some(([, ,ok])=>ok)) {
    const node=make('p','status-banner','仅有静态图层。请完成眼、口和头部绑定。');
    node.id='unbound'; $('param-sliders').before(node);
  }
  const exprNames={neutral:'常态',smile:'微笑',blink:'闭眼',laugh:'大笑',angry:'生气',sad:'伤心',wink:'眨眼',pout:'鼓嘴',
    surprised:'惊讶',shy:'害羞',grin:'咧嘴笑',sleepy:'困倦',winkRight:'眨右眼',smug:'得意',thinking:'思考',
    delighted:'欢喜',sigh:'叹气',speaking:'说话',curious:'好奇',giggle:'偷笑',squint:'眯眼',yawn:'哈欠',
    amazed:'惊喜',drowsy:'打盹',teasing:'俏皮',puzzled:'疑惑',beaming:'灿笑',
    cat_fang:'猫嘴虎牙',joy_laugh:'开心大笑',surprised_oh:'惊讶Oh',pout_puff:'鼓腮嘟嘴',
    wink_left:'左眨眼',wink_right:'右眨眼',shy_blush:'害羞泛红',starry_excited:'星星眼',
    sleepy_soft:'困倦软萌',smug_tease:'得意坏笑',gloom_dark:'黑线阴郁',teary_sad:'泪眼委屈',
    angry_pout:'气鼓鼓',curious_tilt:'歪头好奇',singing_ah:'元气唱歌'};
  for(const [key,preset] of Object.entries(presets)) {
    const btn=make('button','expr-btn',exprNames[key]??key);
    btn.dataset.expr=btn.dataset.preset=key;
    const hasExprLayer = Boolean(rig.expressionLayers?.[key]?.show?.length || rig.layers.some(l=>l.showIn?.includes(key)));
    btn.disabled=key!=='neutral' && !hasExprLayer && !controls.some(([k,,enabled])=>enabled && preset[k]) && !((preset.blinkL||preset.blinkR)&&eye);
    if(btn.disabled) btn.title='该表情需要的部件尚未绑定';
    btn.onclick=()=>applyExpression(key);
    $('expressions').append(btn);
  }
  // Declarative one-click toggle buttons (e.g. beret / glasses / jacket) right next to acc toggle
  for(const [tid, entry] of toggleMap) {
    const btn=make('button','pill-btn',entry.on?('隐藏'+entry.label):('显示'+entry.label));
    btn.dataset.toggleGroup=tid;
    pressed(btn,!entry.on);
    btn.onclick=()=>{
      const hideNow=!disabledGroups.has(tid);
      if(hideNow) disabledGroups.add(tid); else disabledGroups.delete(tid);
      for(const id of entry.members) showLayer(id,!hideNow);
      btn.textContent=hideNow?('显示'+entry.label):('隐藏'+entry.label);
      pressed(btn,hideNow);
      updateTree();
    };
    $('btn-toggle-acc').after(btn);
  }
  // AIUEO vowel bar inside Drive tab when mouth exists
  if (isV3 && lips && anyHead) {
    const vWrap=make('div','mini-actions');
    vWrap.style.marginTop='8px';
    for(const [v,lbl] of [['','闭'],['A','A'],['I','I'],['U','U'],['E','E'],['O','O']]) {
      const vb=make('button','ghost-btn',lbl);
      vb.dataset.vowel=v;
      pressed(vb,v===activeVowel);
      vb.onclick=()=>{
        activeVowel=v;
        for(const other of vWrap.querySelectorAll('[data-vowel]')) pressed(other,other===vb);
        setMode('manual');
        base.mouth=v?0.85:0;
        pose={...base};
        render();
      };
      vWrap.append(vb);
    }
    const vSec=make('div','panel-section');
    vSec.append(make('div','section-label','口型元音 (AIUEO)'),vWrap);
    $('param-sliders').closest('.panel-section').before(vSec);
  }
  $('chk-autoblink').disabled=!controls[5][2];
  $('chk-autoblink').checked=controls[5][2]&&!reduced.matches;
  $('chk-synergy').disabled=!eye&&!lips;
  $('btn-reset-params').onclick=()=>{
    pointer.x=pointer.y=lagX=lagY=0;
    base=normalize(); pose={...base}; highlight('neutral'); render();
  };

  const groups=new Map(), rows=new Map(), cards=[];
  for(const d of [...rig.layers].reverse()) {
    const name=d.group || '图层';
    if(!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(d);
  }
  function showLayer(id,on) { if(on) hidden.delete(id); else hidden.add(id); }
  function updateTree() {
    for (const [id,row] of rows) {
      row.input.checked=!hidden.has(id);
      row.node.classList.toggle('off',!row.input.checked);
    }
    for(const {items,check} of cards) {
      const n=items.filter(d=>!hidden.has(d.id)).length;
      check.checked=n===items.length;
      check.indeterminate=n>0 && n<items.length;
    }
    const hideAcc=accessories.length>0 && accessories.every(d=>hidden.has(d.id));
    $('btn-toggle-acc').textContent=hideAcc?'显示饰品':'隐藏饰品';
    pressed($('btn-toggle-acc'),hideAcc);
    if(frame) render();
  }
  for (const [name,items] of groups) {
    const node=make('div','group-card'), head=make('div','group-head'), check=make('input');
    const button=make('button','group-title-wrap',name), list=make('div','group-body');
    const count=make('span','group-count',items.length);
    button.append(count);
    button.setAttribute('aria-expanded','false');
    button.onclick=()=>button.setAttribute('aria-expanded',String(node.classList.toggle('open')));
    check.type='checkbox'; check.setAttribute('aria-label','显示分组 '+name);
    check.onchange=()=>{ for(const d of items) showLayer(d.id,check.checked); updateTree(); };
    head.append(button,check); node.append(head,list);
    for (const d of items) {
      const line=make('label','layer-row'), input=make('input');
      input.type='checkbox'; input.dataset.layer=d.id;
      input.onchange=()=>{showLayer(d.id,input.checked);updateTree()};
      line.append(input,make('span','layer-name',d.label || d.id),make('span','layer-z',d.mesh.tris.length/3+' △'));
      line.title=d.id;
      rows.set(d.id,{input,node:line});
      list.append(line);
    }
    cards.push({node,items,check,button,count});
    $('layer-tree').append(node);
  }
  const empty=make('p','hint-text','没有匹配的图层。请更换关键词。');
  empty.id='empty'; empty.hidden=true; $('layer-tree').append(empty);
  $('layer-search').oninput=e=>{
    const q=e.target.value.trim().toLowerCase();
    let total=0;
    for(const {node,items,count,button} of cards) {
      let n=0;
      for(const d of items) {
        const match=[d.id,d.label,d.group,d.role].join(' ').toLowerCase().includes(q);
        rows.get(d.id).node.hidden=!match;
        if(match) n++;
      }
      node.hidden=!n;
      node.classList.toggle('open',!!q);
      button.setAttribute('aria-expanded',String(!!q));
      count.textContent=n;
      total+=n;
    }
    empty.hidden=!!total;
  };
  const accessories=rig.layers.filter(d=>d.role==='accessory'||/accessor|ornament|发饰|饰品/i.test(d.id+' '+d.label));
  $('btn-toggle-acc').disabled=!accessories.length;
  if(!accessories.length) $('btn-toggle-acc').title='未拆分饰品图层';
  $('btn-toggle-acc').onclick=()=>{
    const on=accessories.every(d=>hidden.has(d.id));
    for(const d of accessories) showLayer(d.id,on);
    updateTree();
  };
  function isolate(test) {
    for(const d of rig.layers) showLayer(d.id,test(d));
    updateTree();
  }
  const isBody=d=>/^(body|tail|neck)$/.test(d.role) || /body|tail|dress|clothes|身体|服饰/i.test(d.group+' '+d.id);
  $('btn-all-on').onclick=()=>isolate(()=>true);
  $('btn-body-only').onclick=()=>isolate(isBody);
  $('btn-head-only').onclick=()=>isolate(d=>!isBody(d));
  $('btn-body-only').disabled=!rig.layers.some(isBody);
  $('btn-head-only').disabled=rig.layers.every(isBody);
  updateTree();

  function focus(kind='full') {
    view=kind;
    const [x,y,width,height]=rig.binding?.head || [w*.25,h*.12,w*.5,h*.36];
    const space=innerWidth-(centered()?0:336);
    const fit=(width,height)=>clamp(Math.min(innerHeight/height,space/width)*h/innerHeight,.25,4.2);
    const hud=!document.body.classList.contains('hud-hidden');
    const top=hud ? (innerWidth>1110?61:innerHeight<=570?50:innerWidth<=800?116:155) : 0;
    const bottom=hud ? document.querySelector('.hud-bottom').offsetHeight + 28 : 0;
    const visibleHeight=Math.max(.44,1-(top+bottom)/innerHeight);
    let zoom=fit(w*1.04,h/Math.min(.96,visibleHeight*1.025)), panY=(bottom-top)/(innerHeight*zoom), panX=0;
    if(kind==='face') {
      zoom=fit(width*1.5,height*1.45);
      panX=(w-2*x-width)/h; panY=(2*y+height-h)/h;
    } else if(kind==='body') {
      zoom=fit(w*.92,h*.67); panY=.39;
    }
    setCamera({zoom,panX,panY,orbitYaw:0,orbitPitch:0});
    view=kind;
  }
  function setCamera(opts) {
    view='custom';
    for(const k of Object.keys(camera)) if(Number.isFinite(opts[k])) camera[k]=opts[k];
    camera.zoom=clamp(camera.zoom,.25,4.2);
    $('rng-zoom').value=Math.round(camera.zoom*100);
    $('val-zoom').textContent=$('rng-zoom').value+'%';
  }
  function centered() {
    return small.matches || ['panel-collapsed','hud-hidden','demo-model-focus'].some(c=>document.body.classList.contains(c));
  }
  function setView(opts) {
    if(opts.focus) focus(opts.focus);
    if(Number.isFinite(opts.zoom)) setCamera(opts);
    render();
  }
  function resize() {
    renderer.resize(innerWidth,innerHeight,Math.min(2,devicePixelRatio || 1));
    if(view!=='custom') focus(view);
  }
  function project(x,y) {
    const m=renderer.buildMvp(effective,explode);
    const q=m[3]*x+m[7]*y+m[15];
    return [(1+(m[0]*x+m[4]*y+m[12])/q)*canvas.width*.5,
            (1-(m[1]*x+m[5]*y+m[13])/q)*canvas.height*.5];
  }
  function showPanel(open) {
    document.body.classList.toggle('panel-collapsed',!open);
    $('studio-panel').inert=!open;
    pressed($('btn-panel-toggle'),open);
    $('btn-panel-toggle').setAttribute('aria-expanded',String(open));
    if(frame) resize();
  }
  function toggleHud() {
    const clean=document.body.classList.toggle('hud-hidden');
    for(const el of all('.hud-el')) el.inert=clean || (el.id==='studio-panel' && document.body.classList.contains('panel-collapsed'));
    $('btn-hud-restore').inert=!clean;
    if(clean) canvas.focus();
    resize();
  }
  for(const tab of all('[data-tab]')) tab.onclick=()=>{
    for(const other of all('[data-tab]')) pressed(other,other===tab);
    for(const pane of all('.tab-pane')) pane.classList.toggle('active',tab.dataset.tab===pane.id);
  };
  $('btn-panel-toggle').onclick=()=>showPanel(document.body.classList.contains('panel-collapsed'));
  $('close-sheet').onclick=()=>showPanel(false);
  $('btn-hud-hide').onclick=$('btn-hud-restore').onclick=toggleHud;
  $('btn-hud-restore').inert=true;
  small.addEventListener('change',()=>showPanel(!small.matches));
  window.addEventListener('resize',resize);
  window.addEventListener('keydown',e=>{
    if(e.target.matches('input,textarea,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey ||
        document.querySelector('.demo-modal-backdrop:not(.hidden)')) return;
    if(e.key.toLowerCase()==='h') toggleHud();
    if(e.key==='Escape') {
      if(document.body.classList.contains('hud-hidden')) toggleHud();
      else if(small.matches) showPanel(false);
    }
  });
  function setExplode(amount) {
    explode=clamp(amount,0,1);
    $('rng-explode').value=Math.round(100*explode);
    $('val-explode').textContent=$('rng-explode').value+'%';
    pressed($('btn-explode-quick'),explode>0);
    camera.orbitYaw=explode ? -.86 : 0;
    camera.orbitPitch=explode ? .13 : 0;
    render();
  }
  function setWire(on) {
    $('chk-wireframe').checked=wire=on;
    pressed($('btn-wire-quick'),wire);
    render();
  }
  function resetView() { focus();setExplode(0); }
  $('btn-explode-quick').onclick=()=>setExplode(explode?0:.77);
  $('rng-explode').oninput=e=>setExplode(+e.target.value/100);
  $('btn-wire-quick').onclick=()=>setWire(!wire);
  $('chk-wireframe').onchange=e=>setWire(e.target.checked);
  $('btn-reset-cam').onclick=resetView;
  $('rng-zoom').oninput=e=>setCamera({zoom:Number(e.target.value)/100});
  $('rng-physics').oninput=e=>{physics=Number(e.target.value)/100; $('val-physics').textContent=e.target.value+'%'};
  for(const k of ['full','body','face']) $('btn-focus-'+k).onclick=()=>{focus(k);if(small.matches)showPanel(false)};
  canvas.ondblclick=resetView;
  canvas.onwheel=e=>{
    e.preventDefault();
    const old=camera.zoom;
    setCamera({zoom:old*Math.exp(-e.deltaY*.0013)});
    const dx=2*e.clientX-innerWidth+(centered()?0:336), dy=innerHeight-2*e.clientY;
    camera.panX+=dx/innerHeight*(1/camera.zoom-1/old);
    camera.panY+=dy/innerHeight*(1/camera.zoom-1/old);
  };
  function aim(e) {
    const rect=canvas.getBoundingClientRect();
    pointer.x=clamp((e.clientX-rect.left)*2/rect.width-1);
    pointer.y=clamp(1-(e.clientY-rect.top)*2/rect.height);
  }
  canvas.onpointermove=e=>{
    if(document.body.classList.contains('demo-recording-active')) return;
    if(!pointer.drag) { if(!e.buttons && !e.altKey && !picking) aim(e); return; }
    const p=pointer.drag;
    if(e.pointerId!==p.id) return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(e.pointerType==='touch' && !explode && !e.shiftKey) {aim(e);return}
    p.x=e.clientX;p.y=e.clientY;
    view='custom';
    if(explode || e.shiftKey) {
      camera.orbitYaw=clamp(camera.orbitYaw+dx*.0075,-1.25,1.25);
      camera.orbitPitch=clamp(camera.orbitPitch+dy*.0055,-.55,.55);
    } else {
      camera.panX+=2*dx/innerHeight/camera.zoom;
      camera.panY-=2*dy/innerHeight/camera.zoom;
    }
  };
  let inspector, picking=false;
  function pick(e) {
    if(explode || camera.orbitYaw || camera.orbitPitch) {
      toast('请先退出 3D 视角，再点选图层。'); return;
    }
    if(!inspector) {
      const surface=make('canvas'), ctx=surface.getContext('2d',{willReadFrequently:true});
      inspector=new PixelAttributionInspector(rig,renderer.atlasImages.map(img=>{
        surface.width=img.width;surface.height=img.height;ctx.drawImage(img,0,0);
        return ctx.getImageData(0,0,img.width,img.height);
      }));
      surface.width=surface.height=0;
    }
    inspector.prepareFrame(renderer.layers);
    const {x,y}=screenToCanvas4K(e.clientX,e.clientY,innerWidth,innerHeight,w,h,effective);
    const hit=inspector.inspectPoint(x,y,renderer.layers,drawList);
    const result=$('pixel-result');
    result.hidden=false;
    result.replaceChildren(make('p','hint-text','原图坐标 '+Math.floor(x)+', '+Math.floor(y)+' · '+hit.totalLayersHit+' 层'));
    for(const {id} of hit.topContributors) {
      const button=make('button','ghost-btn',renderer.layers.get(id).def.label||id);
      button.title=id;
      button.onclick=()=>{
        document.querySelector('[data-tab="tab-layers"]').click();
        const field=$('layer-search');
        field.value=id;field.dispatchEvent(new Event('input'));
        rows.get(id).input.focus();
      };
      result.append(button);
    }
    if(!hit.totalLayersHit) result.append(make('p','hint-text','这里是透明区域。'));
    pressed($('btn-pick'),picking=false);
    canvas.style.cursor='';
    showPanel(true);
    document.querySelector('[data-tab="tab-drive"]').click();
    result.scrollIntoView({block:'nearest'});
  }
  $('btn-pick').onclick=()=>{
    if(!picking && small.matches) showPanel(false);
    pressed($('btn-pick'),picking=!picking);
    canvas.style.cursor=picking?'crosshair':'';
  };
  for(const btn of all('[data-focus]')) btn.onclick=()=>{
    focus(btn.dataset.focus); if(small.matches) showPanel(false);
  };
  canvas.onpointerdown=e=>{
    if(e.altKey || picking) { pick(e); return; }
    if(!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    pointer.drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    if(e.pointerType==='touch') aim(e);
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(pointer.drag?.id===e.pointerId) pointer.drag=null;
  };
  canvas.onkeydown=e=>{
    if(!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    setMode('cursor');
    pointer.x=clamp(pointer.x+({ArrowLeft:-.12,ArrowRight:.12}[e.key]??0));
    pointer.y=clamp(pointer.y+({ArrowUp:.12,ArrowDown:-.12}[e.key]??0));
  };

  function render() {
    effective={...camera};
    if(!centered()) effective.panX-=336/(innerHeight*camera.zoom);
    frame=solve({...pose,expression,expressionWeight:exprWeight,vowel:activeVowel,hiddenLayers:[...hidden]});
    drawList=[];
    const extraByAfter = new Map();
    for(const ep of (frame.extraPasses || [])) {
      if(!extraByAfter.has(ep.afterIdx)) extraByAfter.set(ep.afterIdx,[]);
      extraByAfter.get(ep.afterIdx).push(ep);
    }
    const indexById = new Map(rig.layers.map((d,i)=>[d.id,i]));
    for(const id of frame.order) {
      const mesh=renderer.layers.get(id);
      const part=frame.layers[id];
      if(!mesh || !part?.visible) continue;
      mesh.curPos.set(part.verts);
      mesh.uploadPositions();
      const item={id,visible:true,opacity:part.opacity};
      if(part.blend && part.blend!=='normal') item.blend=part.blend;
      if(part.tint) item.tint=part.tint;
      if(part.spec) item.spec=part.spec;
      drawList.push(item);
      const origIdx=indexById.get(id);
      if(extraByAfter.has(origIdx)) {
        for(const ep of extraByAfter.get(origIdx)) {
          drawList.push({id:ep.id,visible:true,opacity:ep.opacity,blend:ep.blend||'normal',tint:ep.tint||undefined});
        }
      }
    }
    renderer.render(drawList,effective,{wireframe:wire,explode});
    for(const [k,{input,value}] of sliders) {
      const v=pose[k] ?? (k.startsWith('blink')?pose.blink:scaledKeys.has(k)?1:0);
      const text=input.disabled?'未绑定':limits[k]?(v*limits[k]).toFixed(1)+'°':v.toFixed(2);
      if(value.textContent!==text) {value.textContent=text;input.setAttribute('aria-valuetext',text)}
      if(!input.disabled && Math.abs(+input.value-v)>.00049) input.value=v;
    }
  }
  const recorder=L2DMotion.create(renderer,{fps:24,maxFrames:240});
  let recording=false, sampleTime=0;
  function stopRecording() {
    recording=false;
    $('record').textContent='录制动作'; pressed($('record'),false); $('save').disabled=recorder.length===0;
  }
  function sample() {
    const input={expression,normalized:{...pose},blink:pose.blink,mouth:pose.mouth,hiddenLayers:[...hidden]};
    for(const k of Object.keys(limits)) input[k]=limits[k]*pose[k];
    recorder.push(drawList,input);
    $('count').value=recorder.length+' 帧';
    if(recorder.length>=240) stopRecording();
  }
  $('record').onclick=()=>{
    if(recording) return stopRecording();
    recorder.reset({camera:{...camera},mode});
    recording=true;sampleTime=0;
    $('record').textContent='停止录制';pressed($('record'),true);$('save').disabled=true;
    sample();
  };
  $('save').onclick=()=>recorder.save();

  function advance(dt,now) {
    elapsed+=dt;
    const override=features?.beforeFrame(now,dt);
    if(mode==='manual') pose={...base};
    else {
      const t=elapsed, idle=mode==='idle';
      const x=idle ? .68*Math.sin(t*1.23)*Math.cos(.38*t):pointer.x;
      const y=idle ? .44*Math.sin(.91*t+.2):pointer.y;
      const target={...base,angleX:clamp(x*.955+base.angleX*(1-.35*Math.abs(x))),
        angleY:clamp(y*.895+base.angleY*(1-.4*Math.abs(y))),
        angleZ:clamp(base.angleZ-x*.46+x*y*.18),
        gazeX:clamp(x*.95+base.gazeX),gazeY:clamp(y*.85+base.gazeY),
        bodyX:clamp(.54*x),bodyY:clamp(.5*y)};
      if($('chk-synergy').checked) {
        target.blink=clamp(target.blink+target.smile*.09,0,1);
        target.smile=clamp(target.smile+target.mouth*.06,0,1);
      }
      for(const k of Object.keys(defaults)) {
        const speed=k.startsWith('gaze')?34:k.startsWith('body')?7:k==='blink'?30:13;
        const v=pose[k]+(target[k]-pose[k])*(reduced.matches?1:1-Math.exp(-speed*dt));
        pose[k]=Math.abs(v-target[k])<.0005?target[k]:v;
      }
      for(const key of ['blinkL','blinkR']) {
        if(has(base,key)) pose[key]=base[key];
        else delete pose[key];
      }
      pose.time=t;
      pose.breath=reduced.matches?0:Math.sin(t*1.82)*.87+.13*Math.sin(t*3.64);
      const phase=(t+.98)%3.92;
      if($('chk-autoblink').checked && phase<.312) {
        const close=phase<.122?phase/.122:phase<.160?1:1-(phase-.160)/.152;
        pose.blink=Math.max(pose.blink,close*close*(3-2*close));
      }
    }
    if(override) pose=normalize({...pose,...override});
    if(mode!=='manual' || override) {
      const h = Math.min(dt, 0.033);
      // Smooth damped Spring2D overshoot for silky hair/ribbon/skirt secondary motion!
      const targetEW = expression==='neutral'?0:1;
      exprWeight += (targetEW - exprWeight) * (reduced.matches ? 1 : 1 - Math.exp(-14 * dt));
      if (Math.abs(exprWeight - targetEW) < 0.002) exprWeight = targetEW;
      const ax = (pose.angleX - lagX) * 56 - lagVX * 4.6;
      const ay = (pose.angleY - lagY) * 52 - lagVY * 4.4;
      lagVX += ax * h; lagX += lagVX * h;
      lagVY += ay * h; lagY += lagVY * h;
      pose.lagX=reduced.matches?0:clamp((pose.angleX-lagX)*physics*1.15);
      pose.lagY=reduced.matches?0:clamp((pose.angleY-lagY)*physics*1.15);
      // Jelly eye highlight spring velocity lag!
      const gvx = (pose.gazeX - prevGazeX) / Math.max(0.008, h);
      const gvy = (pose.gazeY - prevGazeY) / Math.max(0.008, h);
      prevGazeX = pose.gazeX; prevGazeY = pose.gazeY;
      const jxAcc = (-jellyX) * 145 - jellyVX * 7.2 - clamp(gvx, -6, 6) * 1.6;
      const jyAcc = (-jellyY) * 145 - jellyVY * 7.2 + clamp(gvy, -6, 6) * 1.6;
      jellyVX += jxAcc * h; jellyX += jellyVX * h;
      jellyVY += jyAcc * h; jellyY += jellyVY * h;
      pose.jellyX = reduced.matches ? 0 : clamp(jellyX * physics);
      pose.jellyY = reduced.matches ? 0 : clamp(jellyY * physics);
    }
    render();
    features?.afterRender(now,dt);
    if(recording) {
      sampleTime+=dt;
      while(sampleTime>=1/24 && recording) {sample();sampleTime-=1/24}
    }
  }
  let fpsN=0, t0=last;
  function loop(now) {
    if(frozen) return;
    const dt=clamp((now-last)/1000,.001,.10);
    last=now;advance(dt,now);
    if(++fpsN && now-t0>=600) {
      $('meta-fps').textContent=Math.round(fpsN*1000/(now-t0))+' FPS';
      fpsN=0; t0=now;
    }
    raf=requestAnimationFrame(loop);
  }
  const api={rig,renderer,canvas,getPose,setPose,getMode:()=>mode,setMode,getExpression:()=>expression,
    applyExpression,toast,getCamera:()=>({...camera}),setCamera,setView,project,getFrame:()=>frame,
    resetClock() {
      // Reset time-dependent drivers, including the previous camera's lag & jelly springs.
      frozen=true;cancelAnimationFrame(raf);
      pointer.x=pointer.y=lagX=lagY=lagVX=lagVY=jellyX=jellyY=jellyVX=jellyVY=prevGazeX=prevGazeY=elapsed=0;
      exprWeight=0;activeVowel='';
      pointer.drag=null;
      setPose({});setMode('cursor');
    },
    tick(dt=1/24) {
      if(!Number.isFinite(dt) || dt<0 || dt>1) throw Error('时间步长超出范围');
      frozen=true;cancelAnimationFrame(raf);
      advance(dt,elapsed*1000);return getPose();
    },
    resume() {
      if(!frozen) return;
      frozen=false;last=performance.now();raf=requestAnimationFrame(loop);
    }
  };
  for(const node of all('input[type="range"]')) {
    const label=node.closest('.slider-item')?.querySelector('.slider-head span');
    if(label && !node.dataset.param) node.setAttribute('aria-label',label.textContent);
  }
  showPanel(!small.matches);resize();highlight(expression);setMode(mode);render();
  features=window.L2DFeatures.install(api);
  window.l2dSolveFrame=solve;
  window.L2DStudio=api;
  $('loading-overlay').classList.add('done');
  document.body.dataset.ready='true';
  raf=requestAnimationFrame(loop);
}
canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault(); $('loading-overlay').classList.remove('done');
  $('loading-text').textContent='图形设备暂时不可用。恢复后请重新加载。';
});
start().catch(err=>{
  console.error(err);
  $('loading-text').textContent='工作台加载失败。'+err.message;
  document.body.dataset.ready='error';
});
