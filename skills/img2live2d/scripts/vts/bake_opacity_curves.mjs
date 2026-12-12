// The silhouette key grids need few samples; eyelid and phoneme crossfades
// change much faster. Sample their scalar functions on identity deformers
// independently of vertex positions. All samples come from the Studio solver.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {optionsFromCLI,readJSON} from './options.mjs';
import {createVtsReference} from './solver_adapter.mjs';
const MAX_ALPHA_ERROR = 0.012;
const identity = opacity => ({ox:0, oy:0, angle:0, scale:1, opacity});
const unique = values => [...new Set(values)].sort((a,b) => a-b);

function adaptiveKeys(initial, sample) {
  const result = new Set(initial);
  function refine(a,b,depth) {
    const left=sample(a), right=sample(b);
    for (const fraction of [.25,.5,.75]) {
      const actual=sample(a+(b-a)*fraction);
      if (actual.some((v,i)=>Math.abs(v-(left[i]*(1-fraction)+right[i]*fraction))>MAX_ALPHA_ERROR)) {
        const mid=(a+b)/2;
        result.add(mid);
        if (depth < 4) { refine(a,mid,depth+1); refine(mid,b,depth+1); }
        return;
      }
    }
  }
  for(let i=1;i<initial.length;i++) refine(initial[i-1],initial[i],0);
  return unique(result);
}

// Remove an axis key if all its scalar rows already interpolate within a
// small tolerance. Compare against every original sample on that line so
// several individually small removals cannot erase a curved section.
function compactGrid(axes, allValues) {
  let values = allValues;
  for (const [axisNo, axis] of axes.entries()) {
    const keys = axis.keys, size = keys.length;
    const stride = axes.slice(0,axisNo).reduce((total,a)=>total*a.keys.length,1);
    const line = size*stride;
    const keep = new Set([0,size-1]);
    function split(lo,hi) {
      let peak=.001, worst=-1;
      for(let k=lo+1;k<hi;k++) {
        const f=(keys[k]-keys[lo])/(keys[hi]-keys[lo]);
        for(let block=0;block<values.length;block+=line) for(let offset=0;offset<stride;offset++) {
          const first=block+offset;
          const e=Math.abs(values[first+k*stride] - ((1-f)*values[first+lo*stride]+f*values[first+hi*stride]));
          if(e>peak){ peak=e; worst=k; }
        }
      }
      if(worst>=0){ keep.add(worst); split(lo,worst); split(worst,hi); }
    }
    split(0,size-1);
    values=values.filter((_,index)=>keep.has(Math.floor(index/stride)%size));
    axis.keys=keys.filter((_,i)=>keep.has(i));
  }
  return values;
}

function buildFamily(baked, reference, meshes, eyes) {
  if(!meshes.length)return new Map();
  const pitch=baked.parameters.find(p=>p.id==='ParamAngleY');
  const cache=new Map();
  const source=(o, shape, pitch=0, gaze=0, brow=0, tongue=0)=>{
    const k=[o,shape,pitch,gaze,brow,tongue].join(',');
    if (!cache.has(k)) {
      const input=eyes ? {ParamEyeLOpen:o, ParamEyeROpen:o, ParamEyeLSmile:shape, ParamEyeRSmile:shape,
        ParamAngleY:pitch, ParamEyeBallY:gaze, ParamBrowLY:brow, ParamBrowRY:brow}
        : {ParamMouthOpenY:o, ParamMouthForm:shape, ParamTongueOut:tongue};
      const world=reference.sample(input);
      cache.set(k,meshes.map(mesh=>world.get(mesh.id).opacity));
    }
    return cache.get(k);
  };
  const openKeys = eyes
    ? adaptiveKeys([0,.04,.05,.14,.22,.25,.251,.35,.55,.72,.90,1,1.15],
        o=>[...source(o,0),...source(o,1),...source(o,.5,pitch.min)])
    : adaptiveKeys([0,.02,.025,.095,.11,.25,.36,.60,1],
        o=>[...source(o,-1),...source(o,.25),...source(o,1)]);
  const shapeKeys = eyes
    ? adaptiveKeys([0,.26,.5,.70,1], smile=>source(0,smile))
    : adaptiveKeys([-1,-.82,-.68,-.48,-.22,0,.25,.32,.64,.80,.86,1], form=>source(.75,form));
  const pitchKeys=eyes?[pitch.min,pitch.min/2,0,pitch.max]:[0];
  const allNormals=[];
  for(const pitch of pitchKeys) for(const shape of shapeKeys) for(const open of openKeys) {
    allNormals.push(source(open,shape,pitch));
  }
  const prepared = new Map();
  for(const [index,mesh] of meshes.entries()) {
    const side=eyes?mesh.id.split('_')[1]:null;
    const opener=eyes?'ParamEye'+side+'Open':'ParamMouthOpenY';
    const smile=eyes?'ParamEye'+side+'Smile':'ParamMouthForm';
    const node={id:'D_Opacity_'+mesh.id, parentPart:mesh.parentPart, parentDeformer:mesh.parentDeformer,
      baseAngle:0, normalAxes:[{paramId:opener,keys:openKeys},{paramId:smile,keys:shapeKeys}],
      blendshapes:[]};
    if(eyes) node.normalAxes.push({paramId:'ParamAngleY',keys:pitchKeys});
    node.keyforms=compactGrid(node.normalAxes,allNormals.map(row=>row[index])).map(identity);
    const drives = eyes ? [
      {paramId:'ParamEyeBallY',keys:[-1,-.5,0,.5,1],base:2, get:(o,v)=>source(o,0,0,v)},
      {paramId:'ParamBrow'+side+'Y',keys:[-1,-.5,0,.5,1],base:2, get:(o,v)=>source(o,0,0,0,v)},
    ] : [
      {paramId:'ParamTongueOut',keys:[0,.04,.12,.25,.5,1],base:0, get:(o,v)=>source(o,.25,0,0,0,v)},
    ];
    const replaced=new Set(['ParamAccessoryHide',...drives.map(d=>d.paramId)]);
    for(const bs of mesh.blendshapes??[]) {
      // ParamAccessoryHide carries constrained omitted *normal* axes in the
      // sparse geometry bake; the scalp/face visibility selector is on a
      // different parent. Re-author those alpha dependencies on the new grid.
      if(!replaced.has(bs.paramId) && bs.deltas.some(d=>d.opacity)) {
        node.blendshapes.push({...bs, deltas:bs.deltas.map(d=>({opacity:d.opacity??0}))});
      }
      for(const delta of bs.deltas) delta.opacity=0;
    }
    for(const drive of drives) {
      for(const [k,o] of openKeys.entries()) {
        const op=drive.get(o,drive.keys[drive.base])[index];
        const deltas=drive.keys.map(value=>({opacity:drive.get(o,value)[index]-op}));
        if(!deltas.some(d=>Math.abs(d.opacity)>.003)) continue;
        const start=Math.max(k-1,0), stop=Math.min(k+1,openKeys.length-1);
        const keys=openKeys.slice(start,stop+1), weights=keys.map(v=>v===o?1:0);
        node.blendshapes.push({paramId:drive.paramId, keys:drive.keys, baseKeyIdx:drive.base, deltas,
          constraints:[{paramId:opener,keys,weights}]});
      }
    }
    for(const keyform of mesh.keyforms) keyform.opacity=1;
    mesh.parentDeformer=node.id;
    baked.rotations.push(node);
    prepared.set(mesh.id,node);
  }
  console.log('[opacity]', eyes?'eyes':'mouth', meshes.length, 'scalar deformers, grid',
    [openKeys.length,shapeKeys.length,...(eyes?[pitchKeys.length]:[])].join('x'));
  return prepared;
}

export function bakeOpacityCurves(baked, reference) {
  // Generated Studio ramps are sampled directly on semantic mesh grids.
  if(reference.web)return new Map();
  const authored=baked.rotations.filter(r=>r.id.startsWith('D_Opacity_'));
  if(authored.length)return new Map(authored.map(r=>[r.id.slice('D_Opacity_'.length),r]));
  const mouth=baked.meshes.filter(m=>m.id.startsWith('mouth_'));
  // Sparkle and tear opacity start at zero and are principally expressions.
  // Keep their native effect bindings. The skin stencil has fixed opacity.
  const eyes=baked.meshes.filter(m=>/^eye_[LR]_/.test(m.id) && !/(sparkle_star|tear_pool|tear_drop|eyelid_skin_mask)$/.test(m.id));
  return new Map([...buildFamily(baked,reference,mouth,false), ...buildFamily(baked,reference,eyes,true)]);
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const options=optionsFromCLI(),file=path.join(options.work,options.model+'.baked.json');
  const baked=readJSON(file);
  bakeOpacityCurves(baked,await createVtsReference(options));
  fs.writeFileSync(file+'.partial',JSON.stringify(baked));
  fs.renameSync(file+'.partial',file);
}
