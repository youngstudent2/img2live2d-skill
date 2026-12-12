import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArtMeshLayer } from '../src/engine/webgl-artmesh.js';
import { CommercialRigSolver } from '../src/engine/rig-solver.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WORK = path.join(ROOT, 'vts_pipeline', 'work');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const CANVAS = { width: 2304, height: 3456, originX: 1152, originY: 1728, ppu: 1728, yReversed: false };

const none = () => {};
const headlessGL = Object.freeze({
  createVertexArray: none, bindVertexArray: none, createBuffer: none,
  bindBuffer: none, bufferData: none, enableVertexAttribArray: none, vertexAttribPointer: none,
});
// Use the runtime constructor, including its typed optical-flow keys, local UVs,
// triangle topology, and all four surface/cage/Jacobian evaluators.
export class HeadlessMeshLayer extends ArtMeshLayer {
  constructor(def) { super(headlessGL, def, null); }
  uploadPositions() {}
}

const bipolar = [-1, 0, 1], unit = [0, 1];
const rows = [
  ['AngleX','angleX',[-42,-21,0,21,42]], ['AngleY','angleY',[-38,-19,0,19,38]],
  ['BodyAngleX','bodyAngleX',[-28,0,28]], ['BodyAngleY','bodyAngleY',[-22,0,22]],
  ['EyeLOpen','eyeOpenL',[0,.35,.72,1,1.15],1], ['EyeLSmile','eyeSmileL',[0,.5,1]],
  ['EyeROpen','eyeOpenR',[0,.35,.72,1,1.15],1], ['EyeRSmile','eyeSmileR',[0,.5,1]],
  ['MouthOpenY','mouthOpen',[0,.25,.60,1]], ['MouthForm','mouthForm',[-1,.25,1],.25],
  ['AngleZ','angleZ',[-38,0,38]], ['BodyAngleZ','bodyAngleZ',[-24,0,24]], ['BodyLeanZ','bodyLeanZ',bipolar],
  ['EyeBallX','eyeBallX',bipolar], ['EyeBallY','eyeBallY',bipolar], ['PupilScale','pupilScale',[.60,1,1.05],1],
  ['BrowLY','browLY',bipolar], ['BrowRY','browRY',bipolar], ['BrowAngle','browAngle',bipolar],
  ['MouthMood','mouthMood',bipolar], ['MouthX','mouthX',bipolar], ['CheekPuff','cheekPuff',unit],
  ['TongueOut','tongueOut',[0,.5,1]], ['MouthShrug','mouthShrug',bipolar], ['Breath','breath',unit],
  ['ShyBlush','shyBlush',unit], ['EyeSparkle','eyeSparkle',unit], ['Gloom','gloom',unit], ['TearAmt','tearAmt',[0,.5,1]],
  ...['BangsX','BangsY','HimeL','HimeR','BraidL','BraidR','TwinTailL1','TwinTailL2','TwinTailR1','TwinTailR2',
    'Ahoge','HairRibbon','Earrings','EyeJellyX','EyeJellyY','ChestCloth','WaistAcc','WingsTail'].map(s => ['Phys'+s,'phys'+s,bipolar]),
  ['AccessoryHide','accessoryHide',[0,1,2,3]],
];
export const PARAMETERS = rows.map(([suffix,key,keys,def=0],i) => ({
  id:'Param'+suffix, key, keys, min:keys[0], max:keys.at(-1), default:def, type:i<10?'normal':'blendshape',
}));
const index = new Map(PARAMETERS.map(p=>[p.id,p]));
export function studioParams(input) {
  for (const id of Object.keys(input)) if (!index.has(id)) throw Error('Unknown Cubism parameter '+id);
  const p = { autoBlink:false, keyformWeight:1, synergy:true };
  for (const spec of PARAMETERS) p[spec.key] = input[spec.id] ?? spec.default;
  return p;
}
function physics(p) {
  // Two independently simulated segments per tail side drive the source's
  // proximal link and coupled middle/distal links. Six strands retain spacing.
  const twin = (near,far) => Array.from({length:6}, (_,i) => {
    const gain=.82+.055*i;
    return [near*.55*gain, (.25*near+.65*far)*gain, far*gain];
  });
  return {
    time:0, autoBlink:1, breath:p.breath, gaze:{x:p.eyeBallX,y:p.eyeBallY},
    bangs:Array.from({length:5},(_,i)=>({x:p.physBangsX*(.86+.05*i), y:p.physBangsY*(.86+.05*i)})),
    himeL:[p.physHimeL*.65,p.physHimeL*.85,p.physHimeL], himeR:[p.physHimeR*.65,p.physHimeR*.85,p.physHimeR],
    braidL:p.physBraidL, braidR:p.physBraidR,
    ttL:twin(p.physTwinTailL1,p.physTwinTailL2), ttR:twin(p.physTwinTailR1,p.physTwinTailR2),
    ahoge:p.physAhoge*.5, ahogeBounce:p.physAhoge*.25,
    hairRibbonL:p.physHairRibbon, hairRibbonR:p.physHairRibbon*.95,
    earringL:p.physEarrings, earringR:p.physEarrings*.98, hornRingL:.74*p.physEarrings, hornRingR:.72*p.physEarrings,
    chokerCharm:.8*p.physEarrings, blinkBounceL:0, blinkBounceR:0,
    eyeJellyL:{x:p.physEyeJellyX,y:p.physEyeJellyY}, eyeJellyR:{x:p.physEyeJellyX,y:p.physEyeJellyY},
    chestBow:{x:p.physChestCloth,y:p.physChestCloth*.4}, cardiganL:.9*p.physChestCloth,cardiganR:.88*p.physChestCloth,
    waistBow:p.physWaistAcc, waistChain:p.physWaistAcc, thighCharm:p.physWaistAcc*.84, skirtWave:p.physWaistAcc*.65,
    wingL:p.physWingsTail*.76, wingR:p.physWingsTail*.76,
    tail:[.40,.60,.82,1].map(w=>p.physWingsTail*w), tailBow:p.physWingsTail,
  };
}
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const smooth=(a,b,v)=>{ const t=clamp((v-a)/(b-a),0,1); return t*t*(3-2*t); };
const rad = Math.PI/180;
function rotate(x,y,cx,cy,a) {
  const dx=x-cx,dy=y-cy;
  return [cx+dx*Math.cos(a)-dy*Math.sin(a), cy+dx*Math.sin(a)+dy*Math.cos(a)];
}

// Evaluate xformLower(waistPivot), then xformTorso(headPivot, .50) exactly
// as in the solver. Head yaw's clavicle and orbital offsets live in mesh grids.
export function headState(rig, p) {
  const {waistPivot:[wx,wy],headPivot:[hx,hy],bodyPivot:[bx],faceCenter:[fx],kneeBottomY:knee}=rig.anchors;
  const bodyX=p.bodyAngleX/28,bodyY=p.bodyAngleY/22,bodyZ=p.bodyAngleZ*.95*rad;
  const pos=Math.max(0,p.bodyLeanZ), neg=Math.max(0,-p.bodyLeanZ);
  const lowerScale=1+.10*pos-.05*neg, torsoScale=1+.15*pos-.07*neg, scale=1+.19*pos-.10*neg;
  const h=clamp((knee-wy)/(knee-wy+100),0,1.18), hPow=Math.pow(h,1.12);
  const legScale=lowerScale+(torsoScale-lowerScale)*clamp(h,0,1);
  const lx=wx+bodyX*92*hPow;
  const ly=wy+240-240*legScale+pos*(82+30*clamp(h,0,1))-p.breath*9*h
    +clamp((wx-bx)/520,-1,1)*bodyX*26*h-bodyY*(bodyY>0?18:14)*hPow;
  const [waistX,waistY]=rotate(lx,ly,bx,knee+60,-bodyZ*.28*h);
  const ht=clamp((wy-hy)/(wy-hy+140),0,1.25), bell=Math.exp(-Math.pow((hy-(hy+(wy-hy)*.44))/360,2));
  let x=(hx-wx)*torsoScale*(1+(p.breath*.018+bodyY*(bodyY>0?.044:.038))*bell);
  x=wx+x*clamp(1-bodyX*x/390*.29,.62,1.26)+bodyX*108.5*ht+waistX-wx;
  const y=wy+(hy-wy)*torsoScale-p.breath*16*Math.max(ht*.9,bell*.95)
    -bodyY*(bodyY>0?39:31)*ht+waistY-wy;
  const [ax,ay]=rotate(x,y,waistX,waistY,bodyZ*(.36+.64*ht));
  const arc=bodyX*38;
  const angle=p.angleZ+p.bodyAngleZ*.95*.42;
  // Apply scale about (faceCenter.x, headPivot.y + 18), translate by the
  // torso-anchor displacement and arc, then rotate about anchor + .42*arc.
  const [ox,oy]=rotate(ax+arc+(hx-fx)*(scale-1),ay-18*(scale-1),ax+.42*arc,ay,angle*rad);
  return {ox:(ox-CANVAS.originX)/CANVAS.ppu,oy:(oy-CANVAS.originY)/CANVAS.ppu,angle,scale,opacity:1};
}
// Upper torso rotates about the solver's already-deformed waist, in canvas y-down units.
export function bodyState(rig, p, rollWeight = BODY_ROLL_WEIGHT) {
  const {waistPivot:[wx,wy], bodyPivot:[bx], kneeBottomY:knee} = rig.anchors;
  const pos = Math.max(0,p.bodyLeanZ), neg = Math.max(0,-p.bodyLeanZ);
  const scale = 1+.15*pos-.07*neg, lower = 1+.10*pos-.05*neg;
  const h = clamp((knee-wy)/(knee-wy+100),0,1.18), hPow = h**1.12;
  const bodyX = p.bodyAngleX/28, bodyY = p.bodyAngleY/22, roll = p.bodyAngleZ*.95;
  const x = wx+bodyX*92*hPow;
  const legScale = lower+(scale-lower)*clamp(h,0,1);
  const y = wy+240-240*legScale+pos*(82+30*clamp(h,0,1))-p.breath*9*h
    +clamp((wx-bx)/520,-1,1)*bodyX*26*h-bodyY*(bodyY>0?18:14)*hPow;
  const [ox,oy] = rotate(x,y,bx,knee+60,-roll*rad*.28*h);
  return {ox:(ox-CANVAS.originX)/CANVAS.ppu, oy:(oy-CANVAS.originY)/CANVAS.ppu, angle:roll*rollWeight,scale,opacity:1};
}
export const BODY_ROLL_WEIGHT = .85;
export const isFaceCore = id => /^(?:face_|eye_|brow_|mouth_)/.test(id);
export const posTol = id => isFaceCore(id) ? .25 : .55;
export const opTol = id => isFaceCore(id) ? .003 : .005;
// Fit a similarity from (actual - delta) to actual in the attachment's
// local coordinate system, then express it as a native parent-frame delta.
export function fitMixedFrame(actual,delta,parent){
  const n=actual.length/2;
  let ax=0,ay=0,dx=0,dy=0;
  for(let k=0;k<actual.length;k+=2){ax+=actual[k];ay+=actual[k+1];dx+=delta[k];dy+=delta[k+1];}
  ax/=n;ay/=n;dx/=n;dy/=n;
  const px=ax-dx,py=ay-dy;
  let dot=0,cross=0,norm=0;
  for(let k=0;k<actual.length;k+=2){
    const x=actual[k]-delta[k]-px,y=actual[k+1]-delta[k+1]-py;
    dot+=x*(actual[k]-ax)+y*(actual[k+1]-ay);
    cross+=x*(actual[k+1]-ay)-y*(actual[k]-ax);
    norm+=x*x+y*y;
  }
  let c=norm?dot/norm:1,s=norm?cross/norm:0,scale=Math.hypot(c,s);
  if(scale<.1 || scale>4){c=1;s=0;scale=1;}
  const tx=ax-c*px+s*py,ty=ay-s*px-c*py;
  const a=parent.angle*Math.PI/180,pc=parent.scale*Math.cos(a),ps=parent.scale*Math.sin(a);
  const state={opacity:0,ox:pc*tx-ps*ty,oy:ps*tx+pc*ty,angle:Math.atan2(s,c)*180/Math.PI,scale:parent.scale*(scale-1)};
  const residual=new Float32Array(actual.length);
  for(let k=0;k<actual.length;k+=2){
    const x=actual[k]-tx,y=actual[k+1]-ty;
    residual[k]=(c*x+s*y)/(scale*scale)-actual[k]+delta[k];
    residual[k+1]=(-s*x+c*y)/(scale*scale)-actual[k+1]+delta[k+1];
  }
  return {state,residual};
}
export function localPositions(positions,state) {
  const out = new Float32Array(positions.length);
  const c=state?Math.cos(state.angle*rad)/state.scale:1, s=state?Math.sin(state.angle*rad)/state.scale:0;
  for(let i=0;i<out.length;i+=2){
    const x=(positions[i]-CANVAS.originX)/CANVAS.ppu-(state?.ox??0);
    const y=(positions[i+1]-CANVAS.originY)/CANVAS.ppu-(state?.oy??0);
    out[i]=x*c+y*s; out[i+1]=-x*s+y*c;
  }
  return out;
}
export function accessorySets() {
  const source=fs.readFileSync(path.join(ROOT,'src/ui/studio.js'),'utf8');
  function readList(name) {
    const list=source.match(new RegExp('const '+name+'\\s*=\\s*\\[([^\\]]*)\\]'))?.[1];
    if(!list) throw Error('Missing studio list '+name);
    return new Set([...list.matchAll(/'([^']+)'/g)].map(m=>m[1]));
  }
  return {head:readList('HEAD_ACCESSORY_IDS'),body:readList('BODY_ACCESSORY_IDS')};
}
function fitGlint(layer, mesh, drive) {
  // Least-squares 2D affine for the whole jewelry plate, including rotations.
  const base=mesh.basePos,cur=mesh.curPos,n=mesh.vCount;
  let bx=0,by=0,px=0,py=0;
  for(let i=0;i<base.length;i+=2){bx+=base[i];by+=base[i+1];px+=cur[i];py+=cur[i+1];}
  bx/=n;by/=n;px/=n;py/=n;
  let xx=0,xy=0,yy=0,ux=0,uy=0,vx=0,vy=0;
  for(let i=0;i<base.length;i+=2){
    const x=base[i]-bx,y=base[i+1]-by,u=cur[i]-px,v=cur[i+1]-py;
    xx+=x*x;xy+=x*y;yy+=y*y;ux+=u*x;uy+=u*y;vx+=v*x;vy+=v*y;
  }
  const det=xx*yy-xy*xy;
  if(Math.abs(det)<1e-6) throw Error('Degenerate sheen target '+mesh.def.id);
  const a=(ux*yy-uy*xy)/det,b=(uy*xx-ux*xy)/det,c=(vx*yy-vy*xy)/det,d=(vy*xx-vx*xy)/det;
  const out=new Float32Array(layer.mesh.verts.length);
  for(let i=0;i<out.length;i+=2){
    const x=layer.mesh.verts[i]-bx+drive*.28*mesh.def.bbox[2];
    const y=layer.mesh.verts[i+1]-by-drive*.13*mesh.def.bbox[3];
    out[i]=px+a*x+b*y;out[i+1]=py+c*x+d*y;
  }
  return out;
}
export function createReference() {
  const snapshot=path.join(WORK,'kouhai_v3.source_rig.json');
  const rig=read(fs.existsSync(snapshot)?snapshot:path.join(ROOT,'assets/rig_v3.json'));
  const prepared=read(path.join(WORK,'vts_prepared_rig.json'));
  if(String(prepared.canvasSize)!==String([CANVAS.width,CANVAS.height])) throw Error('Unexpected canvas');
  const layers=new Map(rig.layers.map(def=>[def.id,new HeadlessMeshLayer(def)]));
  const solver=new CommercialRigSolver(rig,{layers}), accessories=accessorySets();
  const orders=new Map(prepared.layers.map((l,i)=>[l.id,Math.round(50+i*900/(prepared.layers.length-1))]));
  function sample(input={}, laughWeight=0, jawDamping=0) {
    const p={...studioParams(input), laughWeight, jawDamping}, ph=physics(p);
    // Sample only the tear meshes at the moving phase so a tear expression
    // cannot inadvertently drive autonomous skirt wind or iris oscillation.
    const tears=new Map();
    if(p.tearAmt>0) {
      const list=solver.solve(p,{...ph,time:p.tearAmt*1.25});
      for(const item of list) if(item.id.endsWith('_tear_drop'))
        tears.set(item.id,{positions:layers.get(item.id).curPos.slice(),opacity:item.opacity});
    }
    const list=solver.solve(p,ph), byId=new Map();
    for (const item of list) if(!byId.has(item.id)) byId.set(item.id,item);
    const out=new Map();
    const yaw=p.angleX/42,pitch=p.angleY/38,r=Math.hypot(yaw,pitch);
    const dYaw=yaw/(r>1?Math.pow(r,.44):1);
    const selector=Math.max(0,p.accessoryHide), low=Math.floor(selector), t=selector-low;
    const hideHead=(low&1)*(1-t)+((low+1)&1)*t;
    const hideBody=((low>>1)&1)*(1-t)+(((low+1)>>1)&1)*t;
    for(const layer of prepared.layers){
      const source=layer.sourceLayerId??layer.id,mesh=layers.get(source);
      if(!mesh) throw Error('Prepared rig source missing from current assets: '+source);
      const item=byId.get(source);
      let opacity=item?.visible?item.opacity:0, positions;
      if(layer.sourceLayerIds) {
        const buffers=layer.sourceLayerIds.map(id=>layers.get(id).curPos);
        positions=new Float32Array(buffers.reduce((acc,v)=>acc+v.length,0));
        let off=0;
        for(const b of buffers){ positions.set(b,off);off+=b.length; }
      } else if(layer.metalSheen){
        const {zone,strength}=layer.metalSheen;
        const drive=zone==='head'?yaw:p.bodyAngleX/28;
        positions=fitGlint(layer,mesh,drive);
        opacity*=smooth(0,1,Math.abs(drive))*strength*.85;
      } else {
        positions=tears.get(source)?.positions??mesh.curPos.slice();
        if(tears.has(source)) opacity=tears.get(source).opacity;
      }
      if(layer.jawRole) {
        const side=layer.jawRole==='L'?dYaw:layer.jawRole==='R'?-dYaw:0;
        opacity=1-smooth(.28,.92,side)*.72;
      }
      if(accessories.head.has(source)) opacity*=1-hideHead;
      if(accessories.body.has(source)) opacity*=1-hideBody;
      let drawOrder=orders.get(layer.id);
      if((source==='earring_L_spade_heart' && p.angleX<=-21)||(source==='earring_R_spade_heart'&&p.angleX>=21))
        drawOrder=orders.get('face_skin_base')-(layer.metalSheen?1:2);
      out.set(layer.id,{positions,opacity:clamp(opacity,0,1),drawOrder});
    }
    return out;
  }
  return {rig,prepared,layers,accessories,sample};
}
