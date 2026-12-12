import {parseArgs} from 'node:util';
import {readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';

// This function also runs verbatim in the browser. Sample the triangle that
// contains the authored joint, not its nearest (often transparent) vertex.
export function measureSkeleton(model,preview) {
  const rig=model??globalThis.L2DStudio?.rig;
  const skeleton=rig?.binding?.skeleton;
  if(!skeleton)return null;
  const {chains,glues}=skeleton;
  const defs=new Map(rig.layers.map(l=>[l.id,l]));
  const active=new Set([...chains.map(c=>c.layer),...glues.flatMap(g=>[g.a,g.b])]);
  const solver=globalThis.L2DBinding.create(rig);
  const solve=pose=>solver.solve(pose).layers;
  const errors=[];
  const cross=(v,i,j,k)=>(v[j]-v[i])*(v[k+1]-v[i+1])-(v[j+1]-v[i+1])*(v[k]-v[i]);
  function anchor(id,[x,y]){
    const {verts:v,tris:t}=defs.get(id).mesh;
    for(let k=0;k<t.length;k+=3){
      const a=2*t[k],b=2*t[k+1],c=2*t[k+2],area=cross(v,a,b,c);
      const u=((x-v[a])*(v[c+1]-v[a+1])-(y-v[a+1])*(v[c]-v[a]))/area;
      const w=((v[b]-v[a])*(y-v[a+1])-(v[b+1]-v[a+1])*(x-v[a]))/area;
      if(Math.min(u,w,1-u-w)<-1e-6)continue;
      const sample=frame=>{
        const p=frame[id].verts;
        return [0,1].map(i=>(1-u-w)*p[a+i]+u*p[b+i]+w*p[c+i]);
      };
      sample.triangle=[a,b,c,u,w];
      return sample;
    }
    throw Error('Joint is outside the mesh on '+id);
  }
  const shift=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
  const probes=chains.map(({layer,kind,points,strength})=>{
    const root=anchor(layer,points[0]),tip=anchor(layer,points.at(-1));
    const length=points.slice(1).reduce((s,p,i)=>s+shift(points[i],p),0);
    return {layer,kind,strength,length,root,tip,segments:points.length-1,rootLagPx:0,tipLagPx:0};
  });
  const totalPins=glues.reduce((s,g)=>s+g.pairs.length,0);
  const start=solve({});
  let minAreaRatio=1,worstTriangle=null,maxGlueGapPx=0,maxRestErrorPx=0;
  for(const id of active){
    const {verts}=defs.get(id).mesh;
    for(let j=0;j<verts.length;j++)
      maxRestErrorPx=Math.max(maxRestErrorPx,Math.abs(verts[j]-start[id].verts[j]));
  }
  // Both diagonals, continuous turns, a reversal, a hold and return to rest.
  const poses=[];
  for(const side of [-1,1]){
    for(let i=0;i<=32;i++){
      const x=Math.cos(i*Math.PI/16);
      const y=side*Math.sin(i*Math.PI/16);
      poses.push({angleX:x,angleY:y,angleZ:-side*x,bodyX:x,bodyY:y,bodyZ:y,bodyLeanZ:x,
        lagX:side*y,lagY:-side*x,breath:y});
    }
    for(const lag of [1,-1,-.5,-.2,0,0])
      poses.push({angleX:side,angleY:side,angleZ:-side,lagX:lag*side,lagY:-lag});
  }
  poses.push({});
  if(preview){
    preview.joints=chains.map(c=>c.points.map(p=>anchor(c.layer,p).triangle));
    preview.poses=poses;
  }
  for(const [frame,pose] of poses.entries()){
    const f=solve(pose),steady=solve({...pose,lagX:0,lagY:0});
    for(const p of probes){
      if(p.kind==='arm')continue;
      p.rootLagPx=Math.max(p.rootLagPx,shift(p.root(f),p.root(steady)));
      p.tipLagPx=Math.max(p.tipLagPx,shift(p.tip(f),p.tip(steady)));
    }
    for(const id of active){
      const {tris:t,verts:v}=defs.get(id).mesh,cur=f[id].verts;
      if(cur.length!==v.length || !cur.every(Number.isFinite))
        throw Error('Invalid skeletal mesh '+id+' at frame '+frame);
      for(let j=0;j<t.length;j+=3){
        const a=t[j]*2,b=t[j+1]*2,c=t[j+2]*2;
        const ratio=cross(cur,a,b,c)/cross(v,a,b,c);
        if(ratio<minAreaRatio){minAreaRatio=ratio;worstTriangle={layer:id,triangle:j/3,frame}}
      }
    }
    for(const {a,b,pairs} of glues){
      const u=f[a].verts,v=f[b].verts;
      for(const [i,j] of pairs)maxGlueGapPx=Math.max(maxGlueGapPx,
        Math.hypot(u[2*i]-v[2*j],u[2*i+1]-v[2*j+1]));
    }
    if(frame===poses.length-1)for(const id of active){
      if(!f[id].verts.every((v,i)=>v===start[id].verts[i]))errors.push('Return drift on '+id);
    }
  }
  if(!(maxRestErrorPx<=1e-5))errors.push('Rest mesh changed');
  if(!(maxGlueGapPx<=1e-5))errors.push('Glue vertices separated');
  if(!(minAreaRatio>0))errors.push('Collapsed or inverted triangle on '+worstTriangle?.layer);
  for(const p of probes){
    if(p.kind==='arm' || p.strength===0)continue;
    if(p.rootLagPx>Math.max(.15,.003*p.length))errors.push('Root slip on '+p.layer);
    if(p.tipLagPx<.001*p.length*p.strength)errors.push('No tip response on '+p.layer);
  }
  return {passed:!errors.length,errors,frames:poses.length,maxRestErrorPx,maxGlueGapPx,totalPins,
    minAreaRatio,worstTriangle,chains:probes.map(({root,tip,...stats})=>stats)};
}

function writePreview(web,values,rig,preview){
  const code=name=>readFileSync(new URL(name,import.meta.url),'utf8');
  const images=rig.atlases.map(name=>{
    if(!/^atlas_[0-9]+\.png$/.test(name) || !lstatSync(resolve(web,name)).isFile())
      throw Error('Expected a regular Studio texture');
    return 'data:image/png;base64,'+readFileSync(resolve(web,name)).toString('base64');
  });
  let fps=12;
  if(values.trajectory){
    const take=JSON.parse(readFileSync(values.trajectory,'utf8'));
    fps=take.fps;
    if(!(Number.isFinite(fps)&&fps>0&&fps<=240&&Array.isArray(take.frames)&&take.frames.length))
      throw Error('Expected motion-audit trajectory.json');
    preview.poses=take.frames.map(({pose})=>{
      if(!Number.isFinite(pose?.angleX)||Math.abs(pose.angleX)>1)
        throw Error('Expected normalized Studio poses');
      return pose;
    });
  }
  const data=JSON.stringify({rig,images,...preview,fps}).replaceAll('<','\\u003c');
  const html=code('skeleton_preview.html').replace('/*SOURCES*/',()=>
    code('../templates/web-studio/binding.js')+'\n'+code('sweep_browser.js'))
    .replace('/*DATA*/',()=>data);
  writeFileSync(values.preview,html,{flag:'wx'});
}

export async function audit(args){
  const str={type:'string'};
  const {values}=parseArgs({args,options:{project:str,out:str,preview:str,trajectory:str,help:{type:'boolean',short:'h'}}});
  if(values.help){console.log('l2d skeleton-audit --project DIR [--out NEW_FILE] [--preview NEW.html [--trajectory TRAJECTORY]]');return 0}
  if(values.trajectory&&!values.preview)throw Error('--trajectory supplies playback for --preview');
  if(!values.project)throw Error('Specify --project DIR');
  const web=resolve(values.project,'web');
  const template=new URL('../templates/web-studio/binding.js',import.meta.url);
  const read=path=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
  if(read(resolve(web,'binding.js'))!==read(template))throw Error('Build with this version of build-web first');
  await import(template.href);
  const rig=JSON.parse(read(resolve(web,'rig.json'))),preview=values.preview?{}:null;
  const result=measureSkeleton(rig,preview);
  if(!result)throw Error('No chains or glue in this rig. Check layer roles and build warnings.');
  if(preview)writePreview(web,values,rig,preview);
  const text=JSON.stringify(result,null,2);
  if(values.out)writeFileSync(values.out,text+'\n',{flag:'wx'});
  console.log(text);
  return result.passed?0:1;
}
