// Optional motion-dependent residuals for strongly coupled, multi-pivot poses.
// Cubism combines weight-limit inputs with min(). The subset expansion below
// gives continuous simplex interpolation between the corners of a pose.
import fs from 'node:fs';

const selector='ParamAccessoryHide';
const axes=['ParamAngleX','ParamAngleY','ParamAngleZ','ParamBodyAngleX','ParamBodyAngleY','ParamBodyAngleZ'];
const ramp=(paramId,v)=>({paramId,keys:v>0?[0,v]:[v,0],weights:v>0?[0,1]:[1,0]});

export function bakeTracking(baked,posPath,reference,presets,{evalBakedInJS,parentFrames,component}){
  const {canvas,meshes,rotations,parameters}=baked;
  const table=new Map(parameters.map(p=>[p.id,p]));
  const defaults=Object.fromEntries(parameters.map(p=>[p.id,p.default]));
  const nodes=new Map(rotations.map(r=>[r.id,r]));
  const groups=new Set(),alphaOwner=meshes.map(mesh=>{
    let parent=nodes.get(mesh.parentDeformer);
    while(parent&&!parent.id.startsWith('D_Opacity_'))parent=nodes.get(parent.parentDeformer);
    if(!parent)return mesh;
    if(groups.has(parent))return null;
    groups.add(parent);
    return parent;
  });
  function plateau(block){
    const max=table.get(selector).max;
    const keys=[block-1,block,block+3,block+4].filter(v=>v>=0&&v<=max);
    return {paramId:selector,keys,weights:keys.map(k=>+(k>=block&&k<=block+3))};
  }
  const zeros=new Map(),chunks=[];
  let next=fs.statSync(posPath).size/4,count=0;
  function store(pos){
    const off=next;
    next+=pos.length;
    chunks.push(Buffer.from(pos.buffer,pos.byteOffset,pos.byteLength));
    return off;
  }
  function flush(){
    if(chunks.length)fs.appendFileSync(posPath,Buffer.concat(chunks));
    chunks.length=0;
  }
  // Keep the rotation hierarchy unchanged. Resolve the remaining positional
  // error in each final mesh's own local frame, after fitting rigid parents.
  function sample(rows){
    const rendered=evalBakedInJS(baked,posPath,rows,defaults);
    return rows.map((inputs,j)=>{
      const exact=reference.sample(inputs),frames=parentFrames(baked,inputs,defaults);
      return meshes.map((mesh,i)=>{
        const wanted=exact.get(mesh.id),actual=rendered[j][i],parent=frames.get(mesh.parentDeformer);
        const a=parent.angle*Math.PI/180,c=Math.cos(a)/parent.scale,s=Math.sin(a)/parent.scale;
        const pos=new Float32Array(mesh.uvs.length);
        if(Math.max(wanted.opacity,actual.opacity)>.001){
          for(let k=0;k<pos.length;k+=2){
            const dx=(wanted.positions[k]-canvas.originX)/canvas.ppu-actual.coordinates[k];
            const dy=(wanted.positions[k+1]-canvas.originY)/canvas.ppu+(canvas.yReversed?-1:1)*actual.coordinates[k+1];
            pos[k]=dx*c+dy*s;pos[k+1]=dy*c-dx*s;
          }
        }
        const target=alphaOwner[i];
        const opacity=target && Math.abs(wanted.opacity-actual.opacity)>.0001 ?
          wanted.opacity-component(target,'opacity',1,inputs,defaults):0;
        return {pos,opacity};
      });
    });
  }
  function emit(spec,rows,tol){
    meshes.forEach((mesh,i)=>{
      const n=mesh.uvs.length,delta=rows.map(r=>r?.[i]);
      if(!zeros.has(n))zeros.set(n,store(new Float32Array(n)));
      const positions=delta.map(d=>d?.pos.some(x=>Math.abs(x)*canvas.ppu>tol)?store(d.pos):zeros.get(n));
      const shape={...spec,trackingCorrective:true};
      if(positions.some(off=>off!==zeros.get(n))){
        mesh.blendshapes.push({...shape,deltas:positions.map(posOff=>({posOff,opacity:0}))});
        count++;
      }
      if(delta.some(d=>Math.abs(d?.opacity??0)>.005)){
        const owner=alphaOwner[i];
        owner.blendshapes.push({...shape,deltas:delta.map(d=>({
          ...(owner===mesh?{posOff:zeros.get(n)}:{}),opacity:d?.opacity??0}))});
        count++;
      }
    });
  }
  const center=inputs=>({...inputs,...Object.fromEntries(axes.map(id=>[id,defaults[id]]))});
  for(const {block,inputs} of presets){
    const active=axes.filter(id=>inputs[id]!==undefined&&inputs[id]!==defaults[id]);
    if(!active.length)continue;
    const corners=Array.from({length:2**active.length},(_,mask)=>{
      const p=center({...inputs,[selector]:block});
      active.forEach((id,k)=>{if(mask&(1<<k))p[id]=inputs[id];});
      return p;
    });
    const deltas=sample(corners);
    // Finite differences on all subsets preserve the authored pose when all
    // axes are present, and let tracking cancel any subset independently.
    for(let bit=1;bit<corners.length;bit*=2){
      for(let k=0;k<corners.length;k++)if(k&bit){
        deltas[k].forEach((d,i)=>{
          const prev=deltas[k-bit][i];
          d.opacity-=prev.opacity;
          for(let j=0;j<d.pos.length;j++)d.pos[j]-=prev.pos[j];
        });
      }
    }
    for(const [mask,delta] of deltas.entries()){
      const {keys,weights}=plateau(block);
      const constraints=active.flatMap((id,k)=>mask&(1<<k)?[ramp(id,inputs[id])]:[]);
      emit({paramId:selector,keys,baseKeyIdx:0,constraints},weights.map(w=>w?delta:null),.11);
    }
    flush();
  }
  // Calibrate both directions of diagonal gaze at four amplitudes. Sample
  // counter-rotating and aligned torso profiles. A solo axis or zero roll
  // receives no diagonal correction. Share the neutral residual across all
  // expressions, then bake only expression-specific differences.
  const available=axes.every(id=>table.get(id)?.min<0&&table.get(id)?.max>0&&defaults[id]===0);
  if(available){
    const bound=(id,s)=>s<0?table.get(id).min:table.get(id).max;
    const tracks=[];
    for(const yaw of [-1,1])for(const pitch of [-1,1])for(const roll of [-1,1]){
      const signs=[yaw,pitch,-yaw,yaw,roll>0?-pitch:pitch,roll*yaw];
      const full=axes.map((id,k)=>bound(id,signs[k]));
      const paramId=axes.at(-1),extent=full.at(-1);
      const keys=[0,.25,.5,.75,1].map(x=>x*extent).sort((a,b)=>a-b);
      const constraints=axes.slice(0,-1).map((id,k)=>ramp(id,full[k]*.25));
      tracks.push({paramId,keys,baseKeyIdx:keys.indexOf(0),constraints,full});
    }
    for(const {inputs,block} of [{inputs:{}},...presets]){
      const rows=tracks.flatMap(({full,keys})=>keys.filter(v=>v!==0).map(v=>({
        ...inputs,...(block?{[selector]:block}:{}),
        ...Object.fromEntries(axes.map((id,i)=>[id,full[i]*v/full.at(-1)]))
      })));
      const samples=sample(rows);
      let i=0;
      for(const {paramId,keys,baseKeyIdx,constraints} of tracks){
        emit({paramId,keys,baseKeyIdx,constraints:block?[...constraints,plateau(block)]:constraints},
          keys.map(k=>k?samples[i++]:null),block?1.15:.85);
      }
      flush();
    }
  }
  console.log('[tracking]',count,'pose-dependent corrections');
}
