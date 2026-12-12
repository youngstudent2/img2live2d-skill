// Compare the shipped Web solver with the same V3 controls before the
// secondary skinning, sleeve correction and seam pins. No browser, no camera.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {CommercialRigSolver} from '../src/engine/rig-solver.js';
import {CommercialLive2DPhysics} from '../src/engine/physics.js';
import {ArtMeshLayer} from '../src/engine/webgl-artmesh.js';
import {EXPRESSIONS} from '../src/ui/studio.js';

const {values} = parseArgs({options:{'write-report':{type:'boolean'}}});
const root = new URL('../',import.meta.url);
const inputs = ['assets/rig_v3.json','src/ui/studio.js','scripts/check_binding.mjs',
  ...['rig-solver.js','webgl-artmesh.js','physics.js','deformer-3d.js','garment-volume.js',
    'blendshape-order.js','mesh-glue.js','hair.mjs','hair_data.mjs','tail.mjs','tail_weights.mjs',
    'seams.mjs','eyes-refit.mjs','head-refit.mjs','hem-refit.mjs','strap-refit.mjs',
    'hair-join.mjs','jewel-detail.mjs','sleeve-detail.mjs'].map(name=>'src/engine/'+name)];
const sha256 = Object.fromEntries(inputs.map(name=>{
  const data=readFileSync(new URL(name,root));
  const bytes=name.endsWith('.js')||name.endsWith('.mjs') ? data.toString('utf8').replaceAll('\r\n','\n') : data;
  return [name,createHash('sha256').update(bytes).digest('hex')];
}));
const rig=JSON.parse(readFileSync(new URL('assets/rig_v3.json',root)));
const gl=new Proxy({},{get:()=>()=>{}});
class Headless extends ArtMeshLayer { uploadPositions(){} }
function instance(){
  const layers=new Map(rig.layers.map(l=>[l.id,new Headless(gl,l,null)]));
  return new CommercialRigSolver(rig,{layers});
}
const reference=instance(), current=instance();
reference.post=[];
reference.armMix=0;
reference.bendSleeve=()=>{};

const fps=60, count=600;
const key=[
  [0,0,0,0,0,0,0,0],[49,-24,7,11,-10,5,5,0],[84,-26,8,13,-12,6,5,.06],
  [124,27,-8,-15,14,-4,-6,.10],[166,28,-7,-15,14,-5,-6,.11],
  [197,-23,9,14,-14,6,7,.06],[231,-23,8,14,-13,6,7,.06],
  [275,0,0,0,0,0,0,0],[320,8,-9,-23,9,-8,-9,.22],[378,-8,6,22,-10,7,10,.16],
  [411,0,2,0,0,0,0,.02],[458,4,-16,4,18,-10,4,.57],
  [489,2,-15,2,16,-8,4,.52],[533,-6,12,-4,-17,9,-5,-.18],
  [578,0,0,0,0,0,0,0],[600,0,0,0,0,0,0,0]
];
const axes=['angleX','angleY','angleZ','bodyAngleX','bodyAngleY','bodyAngleZ','bodyLeanZ'];
const limits=[42,38,38,28,22,24,1];
function poseAt(index,expression){
  const i=key.findIndex(k=>k[0]>index);
  const a=key[i-1],b=key[i],t=(index-a[0])/(b[0]-a[0]);
  const v=t*t*(3-2*t);
  const pose={...EXPRESSIONS[expression],autoBlink:false,synergy:true,keyformWeight:1};
  axes.forEach((name,j)=>{
    const delta=a[j+1]*(1-v)+b[j+1]*v;
    pose[name]+=delta*(1-Math.abs(pose[name])/limits[j]);
  });
  pose.eyeBallX=pose.angleX/46;
  pose.eyeBallY=pose.angleY/48;
  for(const tick of [95,271,442]){
    const shut=Math.max(0,1-Math.abs(index-tick)/6);
    pose.eyeOpenL*=1-shut;
    pose.eyeOpenR*=1-shut;
  }
  return pose;
}

const area=(p,i,j,k)=>(p[j]-p[i])*(p[k+1]-p[i+1])-(p[j+1]-p[i+1])*(p[k]-p[i]);
const dist=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
function sample(id,x,y){
  const l=reference.renderer.layers.get(id),p=l.def.mesh.verts,t=l.tris;
  for(let n=0;n<t.length;n+=3){
    const i=t[n]*2,j=t[n+1]*2,k=t[n+2]*2,d=area(p,i,j,k);
    if(Math.abs(d)<1e-6)continue;
    const u=((x-p[i])*(p[k+1]-p[i+1])-(y-p[i+1])*(p[k]-p[i]))/d;
    const v=((p[j]-p[i])*(y-p[i+1])-(p[j+1]-p[i+1])*(x-p[i]))/d;
    if(Math.min(u,v,1-u-v)<-1e-6)continue;
    return solver=>{
      const r=solver.renderer.layers.get(id).curPos;
      return [0,1].map(h=>r[i+h]*(1-u-v)+r[j+h]*u+r[k+h]*v);
    };
  }
  throw Error('Uncovered material point on '+id);
}
const pins=[
  ['fringe','bang_inner_L','bang_outer_L',1004,1400],
  ['neck','neck_cylinder_bleed','sailor_collar_R',1403,1284],
  ['waist','waist_belt_strap','shirt_torso_base',932,1935]
].map(([label,a,b,x,y])=>{
  const p=sample(a,x,y),q=sample(b,x,y);
  return {label,point:[x,y],beforePx:0,afterPx:0,measure:solver=>dist(p(solver),q(solver))};
});
const selected=[0,57,108,121,137,196,224,304,331,377,456,490,533,599];
const expressions=Object.keys(EXPRESSIONS);
assert.equal(expressions.length,23);
const stats={
  frames:0,restMaxPx:0,facialMaxPx:0,newInversions:0,
  tailInversions:{before:0,after:0},armMeanAbsErrorPx:{before:0,after:0},
};
const moved=new Set();
function probe(params,phys,neutral=false){
  const left=reference.solve(params,phys),right=current.solve(params,phys);
  assert.ok(left.length===right.length&&left.every((l,i)=>l.id===right[i].id),'Draw order changed');
  stats.frames++;
  for(const pin of pins){
    pin.beforePx=Math.max(pin.beforePx,pin.measure(reference));
    pin.afterPx=Math.max(pin.afterPx,pin.measure(current));
  }
  const scale=1+params.bodyLeanZ*(params.bodyLeanZ>0 ? .13 : .065);
  for(const side of ['L','R']){
    const [shoulder,elbow,wrist]=current.rawArms[side],corrected=current.bones['arm'+side][1];
    for(const [attached,name] of [[shoulder,'shoulder'],[wrist,'wrist']]){
      const expected=dist(rig.anchors[name+side],rig.anchors['elbow'+side])*scale;
      stats.armMeanAbsErrorPx.before+=Math.abs(dist(elbow,attached)-expected);
      stats.armMeanAbsErrorPx.after+=Math.abs(dist(corrected,attached)-expected);
    }
  }
  for(const [id,layer] of reference.renderer.layers){
    const u=layer.curPos,v=current.renderer.layers.get(id).curPos,t=layer.tris,base=layer.basePos;
    let max=0;
    for(let i=0;i<u.length;i+=2)max=Math.max(max,Math.hypot(u[i]-v[i],u[i+1]-v[i+1]));
    assert.ok(Number.isFinite(max),id);
    if(neutral)stats.restMaxPx=Math.max(stats.restMaxPx,max);
    if(/^(eye|mouth|face_|brow|iris|nose|cheek|jaw)/.test(id))
      stats.facialMaxPx=Math.max(stats.facialMaxPx,max);
    const tail=id.startsWith('tail_');
    if(max>.0001)moved.add(id);
    if(!max&&!tail)continue;
    for(let h=0;h<t.length;h+=3){
      const i=t[h]*2,j=t[h+1]*2,k=t[h+2]*2,d=area(base,i,j,k);
      if(Math.abs(d)<.01)continue;
      const before=area(u,i,j,k)*d<=0,after=area(v,i,j,k)*d<=0;
      if(!before&&after)stats.newInversions++;
      if(tail){
        stats.tailInversions.before+=Number(before);
        stats.tailInversions.after+=Number(after);
      }
    }
  }
}
function rest(){
  probe(poseAt(0,'smug'),new CommercialLive2DPhysics().getNeutralState(),true);
}
function replay(name,indices){
  const physics=new CommercialLive2DPhysics();
  physics.resetNeutral();
  physics.blinkTimer=physics.saccadeTimer=1e6;
  for(let i=0;i<count;i++){
    const p=poseAt(i,name),state=physics.update(p,1/fps,1);
    if(!indices||indices.includes(i))probe(p,state);
  }
}
rest();
replay('smug');
rest();
for(const name of expressions)replay(name,selected);
rest();
for(const side of ['before','after'])stats.armMeanAbsErrorPx[side]/=4*stats.frames;
assert.equal(stats.frames,count+expressions.length*selected.length+3);
assert.equal(stats.facialMaxPx,0);
assert.equal(stats.restMaxPx,0);
assert.equal(stats.newInversions,0);
assert.equal(stats.tailInversions.after,0);
assert.ok(stats.armMeanAbsErrorPx.after<stats.armMeanAbsErrorPx.before);
for(const pin of pins)assert.ok(pin.afterPx<.01 && pin.afterPx<pin.beforePx,pin.label);
for(const prefix of ['hime_lock_L','hime_lock_R','twintail_L','twintail_R','tail_seg_','arm_L_','arm_R_']){
  assert.ok([...moved].some(k=>k.startsWith(prefix)),'No response on '+prefix);
}
// A nearly tangent area constraint once snapped the entire lock between
// adjacent roll inputs. Scan both directions with the springs held still.
const roll={stepDeg:.01,frames:0,maxStepPx:0};
const strands=[...current.renderer.layers].filter(([id])=>/^(bang_(inner|outer)|hime_lock)_/.test(id));
const still=new CommercialLive2DPhysics().getNeutralState();
for(const sign of [-1,1]){
  const last=new Map();
  for(let k=1880;k<=1940;k++){
    const angleZ=sign*k/100;
    current.solve({...poseAt(0,'smug'),angleZ},still);
    roll.frames++;
    for(const [id,layer] of strands){
      const v=layer.curPos,prev=last.get(id);
      if(prev)for(let h=0;h<v.length;h+=2){
        const d=Math.hypot(v[h]-prev[h],v[h+1]-prev[h+1]);
        if(d>roll.maxStepPx)Object.assign(roll,{maxStepPx:d,id,vertex:h/2,angleZ});
      }
      last.set(id,v.slice());
    }
  }
}
assert.ok(strands.length>=8 && roll.maxStepPx>0 && roll.maxStepPx<.5,JSON.stringify(roll));
const report={
  scope:'Offline Web vertex probes. Same V3 solver with and without sleeve IK, chain deformation and seam pins.',
  units:'Distances use model pixels. Inversions count triangle samples, including transparent geometry. Rest area below 0.005 square pixels excluded.',
  fps,primary:{expression:'smug',frames:count},expressions,selected,neutralSamples:3,
  stats,roll,pins:pins.map(({measure,...row})=>row),sha256
};
if(values['write-report']){
  writeFileSync(new URL('qa/binding.json',root),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
