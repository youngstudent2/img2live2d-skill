import {createStage} from './stage.js';

const $ = selector => document.querySelector(selector);
const en = document.documentElement.lang === 'en';
const labels = en
  ? {smug:'Default',joy:'Joy',vowelA:'Laugh',wink:'Wink',angry:'Angry',sad:'Sad',shy:'Shy',shock:'Surprise',
     puff:'Puff',blep:'Tongue',lean:'Lean in',blink:'Closed',grin:'Grin',pout:'Pout',vowelI:'Vowel I',vowelUO:'Vowel U'}
  : {smug:'常态',joy:'开心',vowelA:'大笑',wink:'眨眼',angry:'生气',sad:'委屈',shy:'害羞',shock:'惊讶',
     puff:'鼓嘴',blep:'吐舌',lean:'贴近',blink:'闭眼',grin:'呲牙',pout:'嘟嘴',vowelI:'发音 I',vowelUO:'发音 U'};
const keys = Object.keys(labels);
const portraits = JSON.parse($('#portraits').textContent);
const grid = $('.gallery-grid'), stage = $('.gallery-stage'), canvas = $('canvas');
const cycle = $('#cycle'), still = $('#still'), status = $('.status');
const angles = [...document.querySelectorAll('#angles button')];
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const query = new URL(location.href).searchParams;
let selected = Math.max(0,keys.indexOf(query.get('pose')));
let direction = angles.find(b=>b.dataset.direction===query.get('direction'))?.dataset.direction ?? 'default';
let api, frameId, lastTime=0, dirty=true, visible=true;
let playing=false, paused=reduce.matches, elapsed=0, hovered, focused;

function thumbnails() {
  for (const tile of grid.children) {
    const key = tile.dataset.pose;
    const current = key===keys[selected];
    const active = visible && !document.hidden && !paused && (current || hovered===tile || focused===tile);
    const image = tile.firstElementChild;
    tile.setAttribute('aria-pressed', String(current));
    const animate = active && !image.dataset.failed;
    if (image.dataset.animate===String(animate)) continue;
    image.dataset.animate = String(animate);
    image.src = animate ? new URL('loops/'+key+'.webp',import.meta.url).href : portraits[key];
  }
}

function select(index) {
  selected = index;
  const key = keys[index];
  api?.expression(key);
  $('#now-face').textContent = labels[key];
  $('#counter').textContent = String(index+1).padStart(2,'0')+' / '+keys.length;
  thumbnails();
  dirty = true;
}

function setAngle(next) {
  direction = next;
  for (const button of angles) button.setAttribute('aria-pressed', String(button.dataset.direction===direction));
  if (api) Object.assign(api.state, {direction, point:null});
  dirty = true;
}

function playback(auto, freeze) {
  playing=auto;
  paused=freeze;
  elapsed=0;
  cycle.setAttribute('aria-pressed', String(playing));
  cycle.querySelector('use').setAttribute('href',playing?'#pause':'#play');
  cycle.querySelector('span').textContent = en ? (playing?'Stop':'Play all') : (playing?'停止轮播':'播放全部');
  still.title = en ? (paused?'Resume motion':'Pause motion') : (paused?'继续动作':'暂停动作');
  still.setAttribute('aria-label',still.title);
  still.querySelector('use').setAttribute('href',paused?'#play':'#pause');
  if (api) Object.assign(api.state, {paused, point:null});
  thumbnails();
  dirty=true;
}

for (const [index,key] of keys.entries()) {
  const tile = document.createElement('button');
  tile.dataset.pose = key;
  const image = new Image(160,160);
  image.alt = '';
  image.onerror = () => {
    if (image.dataset.animate!=='true') return;
    image.dataset.failed='1';
    thumbnails();
  };
  const caption = document.createElement('span');
  caption.textContent = labels[key];
  tile.append(image, caption);
  tile.onpointerenter = e => {if (e.pointerType==='mouse') {hovered=tile; thumbnails()}};
  tile.onpointerleave = () => {hovered=null; thumbnails()};
  tile.onfocus = () => {if (tile.matches(':focus-visible')) {focused=tile; thumbnails()}};
  tile.onblur = () => {focused=null; thumbnails()};
  tile.onclick = () => {playback(false,paused);select(index)};
  grid.append(tile);
}

cycle.onclick = () => playback(!playing, false);
still.onclick = () => playback(false,!paused);
reduce.onchange = e => {if (e.matches) playback(false,true)};
for (const button of angles) button.onclick = () => setAngle(button.dataset.direction);
select(selected);
setAngle(direction);
playback(false,paused);

function tick(now) {
  frameId=requestAnimationFrame(tick);
  const ms = lastTime ? now-lastTime : 16;
  if (document.hidden || !visible || (!dirty && (paused || ms<1000/65))) return;
  lastTime = now;
  if (playing) {
    elapsed += Math.min(ms,250);
    if (elapsed >= 2400) {
      elapsed %= 2400;
      select((selected+1)%keys.length);
    }
  }
  api.frame(Math.min(.05,ms/1000));
  dirty=false;
}

document.addEventListener('visibilitychange', () => {lastTime=0; thumbnails()});
new ResizeObserver(() => {dirty=true}).observe(canvas);
new IntersectionObserver(([entry]) => {
  visible=entry.isIntersecting;
  lastTime=0;
  thumbnails();
}).observe($('#main'));

const clamp = x => Math.min(1,Math.max(-1,x));
function follow(e) {
  if (!api || paused || direction!=='default' || (e.pointerType==='touch' && !e.buttons)) return;
  const r=canvas.getBoundingClientRect();
  api.state.point = {x:clamp((e.clientX-r.left)/r.width*2-1), y:clamp(1-(e.clientY-r.top)/r.height*2)};
}
function rest() {if(api) api.state.point=null}
canvas.onpointerdown = e => {canvas.setPointerCapture(e.pointerId);follow(e)};
canvas.onpointermove = follow;
canvas.onpointerleave = canvas.onpointercancel = rest;
canvas.onpointerup = e => {if(e.pointerType!=='mouse') rest()};
canvas.onkeydown = e => {
  const next = {ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down',Home:'front',Escape:'default'}[e.key];
  if (next) {e.preventDefault();setAngle(next)}
};

$('#retry').onclick = () => location.reload();
function fail() {
  clearTimeout(timer);
  cancelAnimationFrame(frameId);
  stage.classList.remove('ready');
  cycle.disabled=true;
  status.hidden=false;
  status.querySelector('span').textContent = en ? 'Could not load the live model. Check WebGL 2 and your connection.' : '实时模型加载失败，请检查网络和 WebGL 2 支持。';
  $('#retry').hidden=false;
  for (const button of angles) button.disabled=true;
}
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail()});
const timer=setTimeout(()=>{status.hidden=false},800);
status.querySelector('span').textContent=en?'Loading model…':'正在加载模型…';
try {
  api = await createStage(canvas,(n,total)=>{
    status.querySelector('span').textContent=(en?'Loading model ':'正在加载模型 ')+n+' / '+total;
  });
  Object.assign(api.state, {view:'face', direction, paused});
  api.expression(keys[selected]);
  api.frame(.016);
  clearTimeout(timer);
  status.hidden=true;
  stage.classList.add('ready');
  cycle.disabled=false;
  frameId=requestAnimationFrame(tick);
} catch (error) {
  console.error(error);
  fail();
}
