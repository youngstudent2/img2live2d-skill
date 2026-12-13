import './assets/gemini/binding.js';
import {WebGLArtMeshRenderer} from './assets/gemini/artmesh.js';

const clamp = x => Math.max(-1,Math.min(1,x));
const directions = {front:[0,0], left:[-1,0], right:[1,0], up:[0,1], down:[0,-1]};
const rest = {angleX:0,angleY:0,angleZ:0,gazeX:0,gazeY:0,bodyX:0,bodyY:0,blink:0,smile:0,mouth:0};

// Frame the shorter figure above the same camera dock used by Kouhai.
function framing(view,w,h) {
  const aspect=w/h, inset=Math.min(.28,(h<500?77:100)/h);
  const top=.05, room=1-top-inset;
  if(view==='parts') return [Math.min(.75,aspect*.87,room*.95),inset*.92];
  if(view==='full') {
    const zoom=Math.min(room/.96,aspect*1.22);
    return [zoom,.02+(inset-top)/zoom];
  }
  if(view==='face') return [Math.min(2.5,aspect*2.75),-.18+inset*.4];
  const zoom=Math.min(room/.605,Math.max(1.09,aspect*1.63));
  return [zoom,(1-2*top)/zoom-.935];
}

export async function createGeminiStage(canvas,progress) {
  const url=new URL('./assets/gemini/rig.json',import.meta.url);
  const response=await fetch(url);
  if(!response.ok) throw Error('HTTP '+response.status);
  const rig=await response.json();
  rig.atlases=rig.atlases.map(name=>new URL(name,url).href);
  rig.layers.forEach((layer,i)=>layer.zExplode??=2*i/Math.max(1,rig.layers.length-1)-1);
  const renderer=new WebGLArtMeshRenderer(canvas,...rig.canvasSize);
  if(!renderer.gl.getContextAttributes().stencil) throw Error('WebGL2 stencil unavailable');
  await renderer.loadRig(rig,progress);
  renderer.atlasImages.length=0;
  const solver=window.L2DBinding.create(rig);
  const state={view:'bust',mode:'live',paused:false,point:null,direction:'auto'};
  let name,base,elapsed=0,lagX=0,lagY=0,zoom,pan,distance=0,fixed=false;
  const pose={...rest,blinkL:0,blinkR:0,breath:0,lagX:0,lagY:0};
  function expression(key) {
    if(!Object.hasOwn(rig.presets,key)) throw Error('Unknown expression');
    name=key;
    base={...rest,...rig.presets[key]};
    base.blinkL??=base.blink;
    base.blinkR??=base.blink;
    if(state.paused) Object.assign(pose,base);
  }
  expression('neutral');

  function advance(dt,x,y) {
    const target={...base,
      angleX:clamp(x+base.angleX*(1-.35*Math.abs(x))),
      angleY:clamp(y+base.angleY*(1-.4*Math.abs(y))),
      angleZ:clamp(base.angleZ-x*.46+x*y*.18),
      gazeX:clamp(x*.95+base.gazeX),gazeY:clamp(y*.85+base.gazeY),
      bodyX:.54*x,bodyY:.5*y};
    const direction=directions[state.direction];
    if(direction) {
      const [dx,dy]=direction;
      Object.assign(target,{angleX:dx,angleY:dy,angleZ:0,bodyX:.54*dx,bodyY:.5*dy,
        gazeX:.55*dx,gazeY:.55*dy});
    }
    if(state.paused && direction) Object.assign(pose,target);
    if(state.paused && !direction && fixed) Object.assign(pose,base);
    fixed=Boolean(direction);
    if(state.paused) return;
    // Ease each eye independently so a wink can close or reopen without a pop.
    const phase=(elapsed+.98)%3.92;
    if(phase<.312 && name!=='wink') {
      const close=phase<.122?phase/.122:phase<.16?1:1-(phase-.16)/.152;
      const blink=close*close*(3-2*close);
      for(const k of ['blink','blinkL','blinkR']) target[k]=Math.max(blink,target[k]);
    }
    for(const [k,v] of Object.entries(target)) {
      const speed=k.startsWith('gaze')?34:k.startsWith('body')?7:k.startsWith('blink')?34:13;
      pose[k]+=(v-pose[k])*(1-Math.exp(-dt*speed));
      if(Math.abs(v-pose[k])<.0005) pose[k]=v;
    }
    pose.breath=Math.sin(elapsed*1.82)*.87+.13*Math.sin(elapsed*3.64);
    lagX+=(pose.angleX-lagX)*(1-Math.exp(-dt*7));
    lagY+=(pose.angleY-lagY)*(1-Math.exp(-dt*7));
    pose.lagX=clamp(pose.angleX-lagX);
    pose.lagY=clamp(pose.angleY-lagY);
  }

  function frame(dt) {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h) return;
    if(w!==renderer.viewW || h!==renderer.viewH) {
      renderer.resize(w,h,Math.min(2,Math.max(1.4,devicePixelRatio||1),1520/Math.max(w,h)));
      zoom=undefined;
    }
    if(!state.paused) elapsed+=dt;
    const x=state.point?.x??Math.sin(elapsed*.88)*.19;
    const y=state.point?.y??Math.sin(elapsed*.57)*.085;
    advance(dt,x,y);
    const parts=state.mode==='parts';
    const [scale,dy]=framing(parts?'parts':state.view,w,h);
    const blend=state.paused||zoom===undefined?1:1-Math.exp(-dt*10);
    zoom=zoom===undefined?scale:zoom+(scale-zoom)*blend;
    pan=pan===undefined?dy:pan+(dy-pan)*blend;
    distance+=((parts?1:0)-distance)*blend;
    if(!parts&&distance<.004) distance=0;
    const camera={zoom,panY:pan,orbitYaw:distance*(.78+.22*x),orbitPitch:distance*(-.1+.15*y)};
    const {layers}=solver.solve(pose),draw=[];
    for(const [id,mesh] of renderer.layers) {
      const part=layers[id];
      if(!part.visible || part.opacity<=.004 || (mesh.def.clipBy&&!layers[mesh.def.clipBy].visible)) continue;
      mesh.curPos.set(part.verts);
      mesh.uploadPositions();
      draw.push({id,visible:true,opacity:part.opacity});
    }
    renderer.render(draw,camera,{wireframe:state.mode==='mesh',explode:distance*.9});
  }
  return {state,expression,frame,get pose(){return {...pose,expression:name}}};
}
