// Measure the final meshes at shared illustration points and inspect signed areas.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=path.resolve(process.argv[2]),out=process.argv[3];
const mod=f=>import(pathToFileURL(path.join(root,'src','engine',f)));
const [{CommercialLive2DPhysics},{CommercialRigSolver},{ArtMeshLayer}]=await Promise.all(['physics.js','rig-solver.js','webgl-artmesh.js'].map(mod));
const data=JSON.parse(fs.readFileSync(path.join(root,'assets/rig_v3.json')));
const gl=new Proxy({},{get:()=>()=>{}});
const layers=new Map(data.layers.map(def=>[def.id,new ArtMeshLayer(gl,def,null)]));
const solver=new CommercialRigSolver(data,{layers}),physics=new CommercialLive2DPhysics();
physics.resetNeutral();
const {neutral}=await import('./inspect_pixel.mjs');
function pin(id,x,y){
 const l=layers.get(id),p=l.basePos,t=l.tris;
 for(let j=0;j<t.length;j+=3){
  const a=t[j]*2,b=t[j+1]*2,c=t[j+2]*2;
  const u=p[b]-p[a],v=p[b+1]-p[a+1],s=p[c]-p[a],r=p[c+1]-p[a+1],det=u*r-v*s;
  if(Math.abs(det)<1e-4)continue;
  const h=((x-p[a])*r-(y-p[a+1])*s)/det,k=(u*(y-p[a+1])-v*(x-p[a]))/det;
  if(Math.min(h,k,1-h-k)<-.0001)continue;
  return ()=>l.evalPin({tri:j/3,w0:1-h-k,w1:h,w2:k});
 }
}
const keys=[...layers.keys()].filter(k=>/^(side_braid_|hime_lock_|bang_outer_|hair_ribbon_)/.test(k));
const report={trials:0,folds:{},examples:{},orderErrors:0,roots:{},neutralShift:0};
const probes=[];
for(const side of 'LR'){
 for(const [u,v] of [[710,600],[710,630],[706,660],[695,690],[690,720],[687,750]]){
  const x=side==='L'?u:2304-u;
  const a=pin('hair_crown_cap',x,v),b=pin('side_braid_'+side,x,v);
  if(a&&b)probes.push({side,x,v,a,b,samples:[]});
 }
}
function trial(p,h){
 const list=solver.solve(p,h);report.trials++;
 for(const {side,x,v,a,b,samples} of probes){
  const [u,w]=a(),[r,s]=b();
  samples.push(Math.hypot(u-r,w-s));
  if(report.trials===1)report.neutralShift=Math.max(report.neutralShift,Math.hypot(x-r,v-s));
 }
 for(const side of 'LR'){
  const rank=id=>list.findIndex(m=>m.id===id);
  if(rank('hair_ribbon_'+side+'_tails')>rank('side_braid_'+side))report.orderErrors++;
 }
 for(const key of keys){
  const l=layers.get(key),b=l.basePos,q=l.curPos,t=l.tris;
  for(let j=0;j<t.length;j+=3){
   const r=t[j]*2,s=t[j+1]*2,w=t[j+2]*2;
   const det=v=>(v[s]-v[r])*(v[w+1]-v[r+1])-(v[s+1]-v[r+1])*(v[w]-v[r]);
   if(Math.abs(det(b))<.01||det(q)/det(b)>.001)continue;
   report.folds[key]=(report.folds[key]||0)+1;
   const id=key+':'+j;
   report.examples[id]??={angles:[p.angleX,p.angleY,p.angleZ],index:[r,s,w].map(i=>i/2),base:[r,s,w].map(i=>[b[i],b[i+1]]),ratio:det(q)/det(b)};
  }
 }
}
trial({...neutral},physics.getNeutralState());
for(const angleX of [-42,-33,-27,-18,0,18,27,33,42])for(const angleY of [-38,-16,0,16,38])for(const angleZ of [-34,0,34])for(const bodyLeanZ of [0,1]){
 trial({...neutral,angleX,angleY,angleZ,bodyLeanZ,bodyAngleZ:angleZ*.58},physics.getNeutralState());
}
for(let i=0;i<360;i++){
 const a=Math.PI*i/60;
 const p={...neutral,angleX:42*Math.sin(a),angleY:37*Math.sin(1.5*a+.21),angleZ:32*Math.cos(2*a),bodyAngleZ:18*Math.sin(2*a),bodyLeanZ:.4*Math.cos(a)};
 trial(p,physics.update(p,1/60,1));
}
for(const side of 'LR'){
 const ps=probes.filter(p=>p.side===side);
 assert(ps.length>=4);
 const rows=ps.flatMap(p=>p.samples).sort((a,b)=>a-b);
 report.roots[side]={points:ps.length,p95:rows[Math.floor(.95*rows.length)],max:rows.at(-1)};
}
fs.writeFileSync(out,JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,examples:Object.keys(report.examples).length}));
if(process.argv.includes('--strict')){
 assert(!Object.keys(report.folds).length&&report.orderErrors===0);
 for(const k of 'LR')assert(report.roots[k].p95<2&&report.roots[k].max<4);
}
