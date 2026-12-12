import {WebGLArtMeshRenderer} from './engine/webgl-artmesh.js';
import {CommercialLive2DPhysics} from './engine/physics.js';
import {CommercialRigSolver} from './engine/rig-solver.js';
import expressions from './presets.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = t => t*t*(3-2*t);
const fast = new Set(['eyeOpenL','eyeOpenR','eyeBallX','eyeBallY','mouthOpen','laughWeight','jawDamping']);
const angles={front:[0,0],left:[-30,0],right:[30,0],up:[0,22],down:[0,-22]};
function preset(name) {
  const p = expressions[name];
  return {...p, eyeSmileL:p.eyeSmileL ?? p.eyeSmile, eyeSmileR:p.eyeSmileR ?? p.eyeSmile,
    eyeBallX:0, eyeBallY:0, keyformWeight:1, synergy:true, autoBlink:true};
}

// Keep the expression artwork selected through the vowel change, as in Studio.
const mouth = {
  smug:'closed_smirk_line', shy:'closed_smirk_line', blink:'closed_smirk_line',
  joy:'cavity_mask', wink:'cavity_mask', lean:'cavity_mask', blep:'cavity_mask',
  angry:'form_pout', sad:'form_pout', puff:'form_pout', pout:'form_pout',
  grin:'form_I_grin', vowelI:'form_I_grin', shock:'form_U_O_shape', vowelUO:'form_U_O_shape',
  vowelA:'expr_laugh'
};
function transition(from,to,last) {
  const a = last?.family ?? 'mouth_'+mouth[from], b = 'mouth_'+mouth[to];
  const start = last?.opening ?? 1;
  if (!last && (a === b || [a,b].includes('mouth_expr_laugh') && [a,b].includes('mouth_closed_smirk_line'))) return null;
  const vowels = ['mouth_form_I_grin','mouth_form_U_O_shape'];
  return t => {
    if (t >= .72) return null;
    if (vowels.includes(a) && vowels.includes(b)) {
      const x = last?.roundness ?? vowels.indexOf(a);
      const roundness = x + (vowels.indexOf(b)-x)*ease(Math.min(1,t/.26));
      return {family:vowels[Number(roundness>=.5)],opening:1,roundness};
    }
    const close = a === b ? 0 : .1*start;
    if (t < close) return {family:a,opening:start*(1-ease(t/close))};
    const k = ease(Math.min(1,(t-close)/.18));
    return {family:b,opening:a===b ? start+(1-start)*k : k};
  };
}

export async function createStage(canvas, progress) {
  const response = await fetch(new URL('assets/rig_v3.json',import.meta.url));
  if (!response.ok) throw Error('HTTP '+response.status);
  const rig = await response.json();
  rig.atlases = rig.atlases.map(path=>new URL(path,import.meta.url).href);
  const renderer = new WebGLArtMeshRenderer(canvas,...rig.canvasSize);
  await renderer.loadRig(rig,progress);
  renderer.atlasImages.length = 0;
  const solver = new CommercialRigSolver(rig,renderer);
  const physics = new CommercialLive2DPhysics();
  physics.resetNeutral();
  let name='smug', pose=preset(name), params={...pose}, change=null, age=1;
  let zoom, pan, distance=0, t=0, lastWidth, lastHeight;
  const state = {view:'bust',mode:'live',paused:false,point:null};
  function expression(next) {
    if (!Object.hasOwn(expressions,next)) throw Error('Unknown expression');
    change=transition(name,next,params.mouthHandoff);
    name=next;
    pose=preset(name);
    if (state.paused) { params={...pose}; change=null; }
    age=0;
  }
  function frame(dt) {
    const w=canvas.clientWidth, h=canvas.clientHeight;
    if (!w || !h) return;
    if(w!==lastWidth || h!==lastHeight) {
      renderer.resize(w,h,Math.min(2,Math.max(1.4,window.devicePixelRatio||1),1520/Math.max(w,h)));
      lastWidth=w; lastHeight=h;
      zoom=undefined;
    }
    const stopped=state.paused, time=stopped ? 0 : dt;
    age+=time; t+=time;
    const x=state.point?.x ?? Math.sin(t*.88)*.19;
    const y=state.point?.y ?? Math.sin(t*.57)*.085;
    const target={...pose,
      angleX:clamp(pose.angleX*(1-.35*Math.abs(x))+x*40,-42,42),
      angleY:clamp(pose.angleY*(1-.40*Math.abs(y))+y*(pose.bodyLeanZ>.5?24:34),-38,38),
      angleZ:clamp(pose.angleZ*(1-.35*Math.abs(x))-18*x+7*x*y,-28,28),
      bodyAngleX:clamp(pose.bodyAngleX+24*x,-28,28), bodyAngleY:clamp(pose.bodyAngleY+16*y,-22,22),
      bodyAngleZ:clamp(pose.bodyAngleZ-16*x,-24,24),eyeBallX:.95*x,eyeBallY:.85*y,
      browLY:clamp(pose.browLY+.20*y,-1,1),browRY:clamp(pose.browRY+.20*y,-1,1)};
    const direction=angles[state.direction];
    if (direction) {
      // Compare expressions at the same angle, including when animation is paused.
      const [angleX,angleY]=direction;
      const fixed={angleX,angleY,angleZ:0,bodyAngleX:angleX*.36,bodyAngleY:angleY*.32,
        bodyAngleZ:0,eyeBallX:angleX/50,eyeBallY:angleY/44,browLY:pose.browLY,browRY:pose.browRY};
      Object.assign(target,fixed);
      if(stopped) Object.assign(params,fixed);
    } else if(stopped && state.fixed) {
      params={...pose};
    }
    state.fixed=Boolean(direction);
    const rate=.12+.88*ease(Math.min(1,age/.20));
    for (const [k,v] of Object.entries(target)) {
      if(typeof v==='number') params[k]+=(v-params[k])*(1-Math.exp(-time*rate*(fast.has(k)?20:11.5)));
    }
    params.mouthHandoff=change?.(age)??null;
    const parts=state.mode==='parts';
    const [scale,dy]=parts?[Math.min(.86,w/h*1.16),-.02]:
      state.view==='full'?[Math.min(.96,w/h*1.53),0]:
      state.view==='face'?[Math.min(2.55,w/h*3.15),-.47]:
      state.view==='hero'?[clamp(w/h*1.49,1.06,1.94),null]:
      [clamp(w/h*1.50,1.08,1.87),null];
    const blend=stopped ? 1 : 1-Math.exp(-dt*10);
    zoom = zoom===undefined ? scale : zoom+(scale-zoom)*blend;
    const destY=dy??(.94/scale-1);
    pan = pan===undefined ? destY : pan+(destY-pan)*blend;
    distance+=((parts?1:0)-distance)*blend;
    if (!parts && distance<.004) distance=0;
    const camera={zoom,panY:pan,orbitYaw:distance*(.66+.23*x),orbitPitch:distance*(-.06+y*.15)};
    const physical=stopped ? physics.getNeutralState() : physics.update(params,time,1);
    if (!stopped || !state.frozen) state.frozen=physical;
    renderer.render(solver.solve(params,state.frozen),camera,{wireframe:state.mode==='mesh',explode:distance*.9});
  }
  function portrait(key,full=false) {
    const p=preset(key);
    renderer.resize(full?1200:216,full?1800:216,1);
    const camera=full ? {zoom:1,panY:0} : {zoom:3.17,panY:-.46};
    renderer.render(solver.solve(p,physics.getNeutralState()),camera);
    return canvas.toDataURL('image/webp',full ? .96 : .91);
  }
  return {state,expression,frame,portrait};
}
