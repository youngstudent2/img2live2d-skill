import { evalCore } from './native_core.mjs';
// Fit the authored Studio expressions to the compiled, sparsely keyed rig.
// A four-value plateau per expression keeps its shape constant when either
// accessory hotkey adds its low bits. No additional Live2D parameter is needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CANVAS, ROOT, WORK, fitMixedFrame, posTol, opTol, createReference } from './solver_reference.mjs';
import { bakeOpacityCurves } from './bake_opacity_curves.mjs';

const selectorId = 'ParamAccessoryHide';
const python = (script, args, options) => execFileSync(process.env.PYTHON || 'python', ['-B', path.join(ROOT, 'vts_pipeline', script), ...args], options);

function interpolation(keys, value) {
  if (value <= keys[0]) return [[0, 1]];
  for (let i = 1; i < keys.length; i++) {
    if (value === keys[i]) return [[i, 1]];
    if (value < keys[i]) {
      const t = (value - keys[i-1]) / (keys[i] - keys[i-1]);
      return [[i-1, 1-t], [i, t]];
    }
  }
  return [[keys.length-1, 1]];
}

// Normal-keyform axis 0 varies fastest. Retain only contributing samples.
function normalWeights(axes, inputs, defaults) {
  let terms = [[0, 1]], stride = 1;
  for (const {paramId, keys} of axes ?? []) {
    const local = interpolation(keys, inputs[paramId] ?? defaults[paramId]);
    terms = terms.flatMap(([index, w]) => local.map(([i, v]) => [index + stride * i, w * v]));
    stride *= keys.length;
  }
  return terms;
}

function weighted(rows, terms, key, fallback) {
  return terms.reduce((sum, [i, w]) => sum + w * (rows[i][key] ?? fallback), 0);
}

function component(item, key, defaultComponent, inputs, defaults) {
  let value = weighted(item.keyforms, normalWeights(item.normalAxes, inputs, defaults), key, defaultComponent);
  for (const bs of item.blendshapes ?? []) {
    if (bs.deltas.every(d => !d[key])) continue;
    const terms = interpolation(bs.keys, inputs[bs.paramId] ?? defaults[bs.paramId])
      .filter(([i]) => i !== bs.baseKeyIdx);
    const delta = weighted(bs.deltas, terms, key, 0);
    if (delta !== 0 && bs.constraints?.length) {
      let weight = 1;
      for (const constraint of bs.constraints) {
        const value = inputs[constraint.paramId] ?? defaults[constraint.paramId];
        const interp = interpolation(constraint.keys, value);
        weight = Math.min(weight, interp.reduce((s, [i, w]) => s + w * constraint.weights[i], 0));
      }
      value += delta * weight;
    } else {
      value += delta;
    }
  }
  return value;
}

export function parentFrames(baked, inputs, defaults) {
  const frames = new Map([[null, {angle:0, scale:1,ox:0,oy:0}]]);
  for (const deformer of baked.rotations) {
    const parent = frames.get(deformer.parentDeformer ?? null);
    assert.ok(parent, 'Unknown parent of ' + deformer.id);
    const x=component(deformer,'ox',0,inputs,defaults),y=component(deformer,'oy',0,inputs,defaults);
    const a=parent.angle*Math.PI/180,c=parent.scale*Math.cos(a),s=parent.scale*Math.sin(a);
    frames.set(deformer.id, {
      ox:parent.ox+c*x-s*y, oy:parent.oy+s*x+c*y,
      angle: parent.angle + (deformer.baseAngle ?? 0) + component(deformer, 'angle', 0, inputs, defaults),
      scale: parent.scale * component(deformer, 'scale', 1, inputs, defaults),
    });
  }
  return frames;
}

function readBaseFrames(baked, poses, mocPath) {
  const posePath = path.join(WORK, 'kouhai_v3.pre-preset.poses.txt');
  const evalPath = path.join(WORK, 'kouhai_v3.pre-preset.eval.bin');
  fs.writeFileSync(posePath, poses.map(({inputs}) => Object.entries(inputs).map(([k,v]) => k+'='+v).join('\n')).join('\n---\n'));
  const evaluation = JSON.parse(evalCore('eval', mocPath, posePath, evalPath));
  assert.ok(evaluation.ok && evaluation.poses === poses.length);
  const data = fs.readFileSync(evalPath);
  const count = baked.meshes.length;
  assert.equal(data.toString('ascii',0,4), 'PEVL');
  assert.equal(data.readUInt32LE(8), count);
  let offset = 12;
  for (const mesh of baked.meshes) {
    assert.equal(data.readInt32LE(offset), mesh.uvs.length/2);
    offset += 4;
  }
  return poses.map(() => {
    const opacities = Array.from({length:count}, (_,i) => data.readFloatLE(offset + 4*i));
    offset += 9 * count;
    return baked.meshes.map((mesh, i) => {
      const coordinates = new Float32Array(mesh.uvs.length);
      for (let j=0; j<coordinates.length; j++) { coordinates[j]=data.readFloatLE(offset); offset+=4; }
      return {coordinates, opacity:opacities[i]};
    });
  });
}

// Fit the smooth residual on the Studio's two-dimensional cursor trajectory.
// The horizontal carrier vanishes at rest, and yaw weight limits suppress the
// correction during an isolated body roll or an unrelated expression.
function fitCursor(baked,reference,defaults,baseMoc,posPath){
  const xs=[-1,-.5,0,.5,1], ys=[-1,0,1];
  const poses=ys.flatMap(y=>xs.map(x=>({inputs:{
    ParamAngleX:40*x,ParamAngleY:34*y,ParamAngleZ:-18*x,
    ParamBodyAngleX:24*x,ParamBodyAngleY:16*y,ParamBodyAngleZ:-16*x
  }})));
  const measured=readBaseFrames(baked,poses,baseMoc);
  const source=poses.map(({inputs})=>reference.sample(inputs));
  const parents=poses.map(({inputs})=>parentFrames(baked,inputs,defaults));
  const chunks=[], zeros=new Map(), nodes=new Map(baked.rotations.map(r=>[r.id,r]));
  let next=fs.statSync(posPath).size/4;
  function push(row){
    const off=next;next+=row.length;
    chunks.push(Buffer.from(row.buffer,row.byteOffset,row.byteLength));return off;
  }
  for(const [i,mesh] of baked.meshes.entries()){
    const n=mesh.uvs.length;
    if(!zeros.has(n))zeros.set(n,push(new Float32Array(n)));
    let node=nodes.get(mesh.parentDeformer);
    if(node?.id.startsWith('D_Opacity_'))node=nodes.get(node.parentDeformer);
    const attachment=node?.id.startsWith('D_Local_')?node:null;
    for(const [j,y] of ys.entries()){
      const deltas=xs.map((x,k)=>{
        const idx=j*xs.length+k;
        if(!x)return null;
        const parent=parents[idx].get(mesh.parentDeformer??null), a=parent.angle*Math.PI/180;
        const c=Math.cos(a)/parent.scale,s=Math.sin(a)/parent.scale;
        const coords=measured[idx][i].coordinates, exact=source[idx].get(mesh.id).positions;
        const pos=new Float32Array(n);
        let peak=0;
        for(let l=0;l<n;l+=2){
          const dx=(exact[l]-CANVAS.originX)/CANVAS.ppu-coords[l];
          const dy=(exact[l+1]-CANVAS.originY)/CANVAS.ppu+coords[l+1];
          pos[l]=dx*c+dy*s;pos[l+1]=-dx*s+dy*c;
          peak=Math.max(peak,CANVAS.ppu*Math.hypot(dx,dy));
        }
        if(peak<=posTol(mesh.id)*2)return null;
        if(attachment){
          const actual=new Float32Array(n);
          for(let l=0;l<n;l+=2){
            const x=(exact[l]-CANVAS.originX)/CANVAS.ppu-parent.ox;
            const y=(exact[l+1]-CANVAS.originY)/CANVAS.ppu-parent.oy;
            actual[l]=x*c+y*s;actual[l+1]=-x*s+y*c;
          }
          const outer=parents[idx].get(attachment.parentDeformer??null);
          const rigid=fitMixedFrame(actual,pos,{angle:parent.angle-outer.angle,scale:parent.scale/outer.scale});
          let residual=0;
          for(let l=0;l<n;l+=2)residual=Math.max(residual,Math.hypot(rigid.residual[l],rigid.residual[l+1]));
          if(residual*CANVAS.ppu*parent.scale<(posTol(mesh.id)*2))return {state:rigid.state};
        }
        return {pos};
      });
      if(!deltas.some(Boolean))continue;
      for(const sign of [-1,1]){
        const ks=sign<0?[0,1,2]:[2,3,4];
        if(!ks.some(k=>deltas[k]))continue;
        const order=ks.toReversed(), keys=order.map(k=>-16*xs[k]);
        const ramp=(paramId,extent,side)=>({paramId,keys:side>0?[0,extent]:[-extent,0],weights:side>0?[0,1]:[1,0]});
        const constraints=[
          {paramId:'ParamBodyAngleY',keys:ys.map(v=>16*v),weights:ys.map(v=>+(v===y))},
          ramp('ParamAngleX',20,sign),ramp('ParamBodyAngleX',12,sign),ramp('ParamAngleZ',9,-sign)
        ];
        if(y)constraints.push(ramp('ParamAngleY',17,y));
        const binding={paramId:'ParamBodyAngleZ',keys,baseKeyIdx:keys.indexOf(0),constraints};
        if(order.some(k=>deltas[k]?.pos))mesh.blendshapes.push({...binding,
          deltas:order.map(k=>({posOff:deltas[k]?.pos?push(deltas[k].pos):zeros.get(n),opacity:0}))});
        if(order.some(k=>deltas[k]?.state))attachment.blendshapes.push({...binding,
          deltas:order.map(k=>deltas[k]?.state??{ox:0,oy:0,angle:0,scale:0,opacity:0})});
      }
    }
  }
  fs.appendFileSync(posPath,Buffer.concat(chunks));
}

// Eliminate whole native grid dimensions or interior knots only after checking
// every mesh vertex on every affected line. The neutral sample is never moved.
function compactGeometry(baked,positionPath,defaults){
  const bytes=fs.readFileSync(positionPath);
  const pool=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  for(const mesh of baked.meshes){
    const n=mesh.uvs.length, posBudget=posTol(mesh.id)*.45, alphaBudget=opTol(mesh.id)*.45;
    let rows=mesh.keyforms;
    const axes=mesh.normalAxes.map(a=>({...a}));
    for(let axis=axes.length-1;axis>=0;axis--){
      const a=axes[axis], keys=a.keys, len=keys.length, def=keys.indexOf(defaults[a.paramId]);
      if(def<0)continue;
      const stride=axes.slice(0,axis).reduce((v,x)=>v*x.keys.length,1);
      function fits(k,left,right,t){
        for(let block=0;block<rows.length;block+=stride*len)for(let off=0;off<stride;off++){
          const base=block+off,r=rows[base+k*stride],l=rows[base+left*stride],h=rows[base+right*stride];
          if(Math.abs(r.opacity-l.opacity*(1-t)-h.opacity*t)>alphaBudget ||
             Math.abs(r.drawOrder-l.drawOrder*(1-t)-h.drawOrder*t)>.001)return false;
          for(let i=0;i<n;i+=2){
            const dx=pool[r.posOff+i]-pool[l.posOff+i]*(1-t)-pool[h.posOff+i]*t;
            const dy=pool[r.posOff+i+1]-pool[l.posOff+i+1]*(1-t)-pool[h.posOff+i+1]*t;
            if((dx*dx+dy*dy)*CANVAS.ppu**2>posBudget**2)return false;
          }
        }
        return true;
      }
      let keep=[0,def,len-1];
      if(keys.every((_,k)=>fits(k,def,def,0)))keep=[def];
      else{
        function split(l,h){
          for(let k=l+1;k<h;k++)if(!fits(k,l,h,(keys[k]-keys[l])/(keys[h]-keys[l]))){
            keep.push(k);split(l,k);split(k,h);break;
          }
        }
        split(0,def);split(def,len-1);
      }
      keep=[...new Set(keep)].sort((l,r)=>l-r);
      rows=rows.filter((_,i)=>keep.includes(Math.floor(i/stride)%len));
      if(keep.length===1)axes.splice(axis,1);
      else a.keys=keep.map(k=>keys[k]);
    }
    mesh.normalAxes=axes;mesh.keyforms=rows;
  }
}

function internMeshPositions(baked,path){
  const bytes=fs.readFileSync(path), pool=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  for(const mesh of baked.meshes){
    const n=mesh.uvs.length,eps=posTol(mesh.id)*.16/CANVAS.ppu, candidates=[], offsets=new Map();
    const reuse=row=>{
      const old=row.posOff;
      if(!offsets.has(old)){
        const match=candidates.find(off=>{
          for(let i=0;i<n;i+=2){
            const dx=pool[off+i]-pool[old+i],dy=pool[off+i+1]-pool[old+i+1];
            if(dx*dx+dy*dy>eps*eps)return false;
          }
          return true;
        });
        offsets.set(old,match??old);
        if(match===undefined)candidates.push(old);
      }
      row.posOff=offsets.get(old);
    };
    let neutral=0,stride=1;
    for(const a of mesh.normalAxes){
      const def=baked.parameters.find(p=>p.id===a.paramId).default;
      const k=a.keys.indexOf(def);
      assert.ok(k>=0);
      neutral+=k*stride;stride*=a.keys.length;
    }
    reuse(mesh.keyforms[neutral]);mesh.keyforms.forEach(reuse);
    candidates.length=0;offsets.clear();
    for(const b of mesh.blendshapes)reuse(b.deltas[b.baseKeyIdx]);
    for(const b of mesh.blendshapes)b.deltas.forEach(reuse);
  }
}

export function bakePresetCorrectives() {
  const bakedPath = path.join(WORK, 'kouhai_v3.baked.json');
  const posPath = path.join(WORK, 'kouhai_v3.pos.bin');
  const baseMoc = path.join(WORK, 'kouhai_v3.pre-preset.moc3');
  const baked = JSON.parse(fs.readFileSync(bakedPath, 'utf8'));
  const selector = baked.parameters.find(p => p.id === selectorId);
  assert.deepEqual(selector.keys, [0,1,2,3], 'Preset pass requires a fresh bake');
  const defaults = Object.fromEntries(baked.parameters.map(p => [p.id, p.default]));
  const exprs = JSON.parse(python('vts_bundle_exporter.py', ['--print-bake-presets'], {encoding:'utf8'}));
  const poses = Object.entries(exprs).filter(([,expr]) => expr.Parameters.some(p => p.Id === selectorId && p.Blend === 'Overwrite'))
    .map(([name, expr]) => {
      const inputs = Object.fromEntries(expr.Parameters.map(p => [
        p.Id, p.Blend === 'Overwrite' ? p.Value : defaults[p.Id] + p.Value,
      ]));
      const block = inputs[selectorId];
      delete inputs[selectorId];
      return {name, block, inputs, laughWeight:expr.studioLaughWeight, jawDamping:expr.studioJawDamping};
    });
  assert.equal(poses.length, 16);
  poses.forEach((p,i) => assert.equal(p.block, 4*(i+1)));
  const reference = createReference();
  const opacityNodes=bakeOpacityCurves(baked,reference);
  compactGeometry(baked,posPath,defaults);
  const scalarPath=path.join(WORK,'kouhai_v3.pre-preset.json');
  fs.writeFileSync(scalarPath,JSON.stringify(baked));
  python('compile_moc3_from_baked.py', [scalarPath, posPath, baseMoc], {stdio:'inherit'});

  fitCursor(baked,reference,defaults,baseMoc,posPath);
  // Cursor bindings can also contribute to a Studio preset with coupled axes.
  fs.writeFileSync(scalarPath,JSON.stringify(baked));
  python('compile_moc3_from_baked.py', [scalarPath, posPath, baseMoc], {stdio:'inherit'});
  const correctedBase = readBaseFrames(baked, poses, baseMoc);
  const samples = poses.map(({inputs,laughWeight,jawDamping}) => ({
    world:reference.sample(inputs,laughWeight,jawDamping), parents:parentFrames(baked, inputs, defaults)
  }));
  const allKeys = Array.from({length:4 * (poses.length+1)}, (_,i) => i);
  selector.keys = allKeys;
  selector.max = allKeys.at(-1);
  for (const rot of baked.rotations) {
    if(!rot.id.includes('Accessories_')) continue;
    for (const shape of rot.blendshapes ?? []) {
      if (shape.paramId !== selectorId) continue;
      assert.deepEqual(shape.keys, [0,1,2,3], 'Unexpected native accessory deformer keys');
      const mask = shape.deltas;
      shape.keys = allKeys;
      shape.deltas = allKeys.map(k => mask[k%4]);
    }
  }

  let floatCount = fs.statSync(posPath).size/4;
  let correctedMeshes = 0;
  const chunks = [];
  const push = values => {
    const at = floatCount;
    chunks.push(Buffer.from(values.buffer, values.byteOffset, values.byteLength));
    floatCount += values.length;
    return at;
  };
  const zeroOffsets = new Map();
  const nodes=new Map(baked.rotations.map(r=>[r.id,r]));
  function plateau(rows) {
    const keys=[], deltas=[], values=allKeys.map(k=>rows[Math.floor(k/4)]);
    for(const k of allKeys){
      if(k && k+1<values.length && values[k-1]===values[k] && values[k+1]===values[k])continue;
      keys.push(k);deltas.push(values[k]);
    }
    return {paramId:selectorId,baseKeyIdx:0,keys,deltas};
  }
  for (const [i, mesh] of baked.meshes.entries()) {
    const floats = mesh.uvs.length;
    const opacityNode=opacityNodes.get(mesh.id);
    if (!zeroOffsets.has(floats)) zeroOffsets.set(floats, push(new Float32Array(floats)));
    const zero = {opacity:0,posOff:zeroOffsets.get(floats)};
    const frames = [zero];
    const noMotion={ox:0,oy:0,angle:0,scale:0,opacity:0}, rigidFrames=[noMotion], palette=[];
    const local=nodes.get(opacityNode?opacityNode.parentDeformer:mesh.parentDeformer);
    const attachment=local?.id.startsWith('D_Local_')?local:null;
    for (const [j, {inputs}] of poses.entries()) {
      const ref = samples[j].world.get(mesh.id);
      const frame = samples[j].parents.get(mesh.parentDeformer ?? null);
      const current = correctedBase[j][i];
      assert.equal(floats, ref.positions.length);
      assert.ok(frame.scale > 0, 'Singular deformer of ' + mesh.id);
      const a = frame.angle * Math.PI / 180, c = Math.cos(a)/frame.scale, s = Math.sin(a)/frame.scale;
      const positions = new Float32Array(floats);
      let maxPx = 0;
      for (let k=0; k<floats; k+=2) {
        const dx = (ref.positions[k] - CANVAS.originX) / CANVAS.ppu - current.coordinates[k];
        const dy = (ref.positions[k+1] - CANVAS.originY) / CANVAS.ppu + current.coordinates[k+1];
        maxPx = Math.max(maxPx, Math.hypot(dx, dy)*CANVAS.ppu);
        positions[k] = dx*c + dy*s;
        positions[k+1] = -dx*s + dy*c;
      }
      let rigid=noMotion;
      if(attachment && maxPx>posTol(mesh.id)){
        const actual=new Float32Array(floats);
        for(let k=0;k<floats;k+=2){
          const x=(ref.positions[k]-CANVAS.originX)/CANVAS.ppu-frame.ox;
          const y=(ref.positions[k+1]-CANVAS.originY)/CANVAS.ppu-frame.oy;
          actual[k]=x*c+y*s;actual[k+1]=-x*s+y*c;
        }
        const outer=samples[j].parents.get(attachment.parentDeformer??null);
        const fit=fitMixedFrame(actual,positions,{angle:frame.angle-outer.angle,scale:frame.scale/outer.scale});
        let error=0;
        for(let k=0;k<floats;k+=2)error=Math.max(error,Math.hypot(fit.residual[k],fit.residual[k+1]));
        if(error*frame.scale*CANVAS.ppu<=posTol(mesh.id)){rigid=fit.state;maxPx=0;}
      }
      rigidFrames.push(rigid);
      const opError = ref.opacity-current.opacity;
      if (maxPx <= posTol(mesh.id) && Math.abs(opError) <= opTol(mesh.id)) { frames.push(zero); continue; }
      // The Core clips only after summing all BS contributions. An opacity
      // that has saturated may need a larger correction than its visible error.
      let opacity = opError;
      if (Math.abs(opError) > 0.00001 && (current.opacity <= 0 || current.opacity >= 1)) {
        opacity = ref.opacity - component(opacityNode ?? mesh, 'opacity', 1, inputs, defaults);
      }
      let posOff=zero.posOff;
      if(maxPx>posTol(mesh.id)){
        const match=palette.find(candidate=>{
          for(let k=0;k<floats;k+=2)
            if(Math.hypot(positions[k]-candidate.pos[k],positions[k+1]-candidate.pos[k+1])*frame.scale*CANVAS.ppu>.2*posTol(mesh.id))return false;
          return true;
        });
        posOff=match?.posOff??push(positions);
        if(!match)palette.push({pos:positions,posOff});
      }
      const previous=frames.find(d=>d.posOff===posOff && Math.abs(d.opacity-opacity)<.00001);
      frames.push(previous??{posOff,opacity});
    }
    if(rigidFrames.some(d=>d!==noMotion))attachment.blendshapes.push(plateau(rigidFrames));
    if (frames.every(delta => delta === zero)) continue;
    const {keys,deltas}=plateau(frames);
    if(opacityNode && deltas.some(d=>Math.abs(d.opacity)>.003)) {
      opacityNode.blendshapes.push({paramId:selectorId, baseKeyIdx:0, keys, deltas:deltas.map(d=>({opacity:d.opacity}))});
    }
    if(!opacityNode || deltas.some(d=>d.posOff!==zero.posOff))
      mesh.blendshapes.push({paramId:selectorId, baseKeyIdx:0, keys,
        deltas:opacityNode ? deltas.map(d=>({posOff:d.posOff,opacity:0})) : deltas});
    correctedMeshes++;
  }
  // Opacity-only nodes commute with a private geometric child. Hoist them
  // above those children and share identical scalar tables across optical layers.
  const unique=new Map(), removed=new Set();
  for(const mesh of baked.meshes){
    const opacity=nodes.get(mesh.parentDeformer);
    if(!opacity?.id.startsWith('D_Opacity_'))continue;
    const leaf=opacity.parentDeformer;
    let local=null,parent=leaf;
    while(parent && /^D_(Local|Grid)_/.test(parent)){
      local=nodes.get(parent);parent=local.parentDeformer;
    }
    const signature=JSON.stringify([parent,opacity.parentPart,opacity.normalAxes,opacity.keyforms,opacity.blendshapes]);
    const shared=unique.get(signature)??opacity;
    unique.set(signature,shared);
    if(shared!==opacity)removed.add(opacity.id);
    shared.parentDeformer=parent;
    if(local){local.parentDeformer=shared.id;mesh.parentDeformer=leaf;}
    else mesh.parentDeformer=shared.id;
  }
  // Parents must precede children in both native back ends.
  const emitted=new Set(), sorted=[];
  function append(r){
    if(emitted.has(r.id))return;
    if(r.parentDeformer)append(nodes.get(r.parentDeformer));
    emitted.add(r.id);sorted.push(r);
  }
  for(const r of baked.rotations)if(!removed.has(r.id))append(r);
  baked.rotations=sorted;
  const temp = bakedPath+'.partial';
  fs.appendFileSync(posPath, Buffer.concat(chunks));
  internMeshPositions(baked,posPath);
  fs.writeFileSync(temp, JSON.stringify(baked));
  fs.renameSync(temp, bakedPath);
  console.log('Studio expression correctives:', poses.length, 'authored poses,', correctedMeshes, 'ArtMeshes, selector range 0..'+selector.max);
}

// When camera yaw drives the head and torso together, the IK elbow does
// not equal the sum of its single-axis displacements. Sample the coupled
// response at regular intervals. Suppress it for an isolated axis, for
// opposite body turns, and for the cursor's counter-roll profile.
export function fitSleeves(baked,ref,defaults,baseMoc,posPath){
  const xs=Array.from({length:11},(_,k)=>k/10);
  const pitch=[-1,-.5,0,.5,1];
  const roll=[0,.2,.4,.6,.8,1];
  const indices=baked.meshes.flatMap((m,i)=>/^arm_[LR]_(shoulder_cap_bleed|upper_sleeve|forearm_sleeve|cuff_stripes)$/.test(m.id)?[i]:[]);
  assert.equal(indices.length,8);
  let offset=fs.statSync(posPath).size/4;
  const chunks=[];
  function put(pos){
    const posOff=offset;
    offset+=pos.length;
    chunks.push(Buffer.from(pos.buffer,pos.byteOffset,pos.byteLength));
    return {posOff,opacity:0,drawOrder:0};
  }
  for(const sign of [-1,1]){
    const keys=xs.map(x=>40*x*sign).sort((a,b)=>a-b);
    // Cubism uses the minimum of the participating weight limits. A sum
    // of products of hat weights would overdrive the elbow between knots.
    // The cumulative differences below yield simplex interpolation instead.
    const previous=new Map();
    const ramp=(paramId,a,b)=>({paramId,keys:a<b?[a,b]:[b,a],weights:a<b?[0,1]:[1,0]});
    for(const [r,z] of roll.entries()){
      const planes=new Map();
      const grid=pitch.flatMap(y=>keys.map(x=>({inputs:{
        ParamAngleX:x, ParamBodyAngleX:x*.6, ParamAngleY:34*y, ParamBodyAngleY:16*y,
        ParamAngleZ:30*z*sign, ParamBodyAngleZ:18*z*sign
      }})));
      const native=readBaseFrames(baked,grid,baseMoc);
      const frames=grid.map(({inputs})=>parentFrames(baked,inputs,defaults));
      const web=grid.map(({inputs})=>ref.sample(inputs));
      for(const i of indices){
        const mesh=baked.meshes[i];
        for(const [j,y] of pitch.entries()){
          const deltas=keys.map((x,k)=>{
            const n=j*keys.length+k;
            const actual=native[n][i].coordinates,target=web[n].get(mesh.id).positions;
            const parent=frames[n].get(mesh.parentDeformer??null);
            const a=parent.angle*Math.PI/180,c=Math.cos(a)/parent.scale,s=Math.sin(a)/parent.scale;
            const pos=new Float32Array(actual.length);
            if(x)for(let h=0;h<pos.length;h+=2){
              const dx=(target[h]-CANVAS.originX)/CANVAS.ppu-actual[h];
              const dy=(target[h+1]-CANVAS.originY)/CANVAS.ppu+actual[h+1];
              pos[h]=dx*c+dy*s;
              pos[h+1]=-dx*s+dy*c;
            }
            return pos;
          });
          // Yaw is a normal parameter. Treat it as a weight limit, and
          // split the offset across complementary selector blend shapes.
          const zero=put(deltas[keys.indexOf(0)]);
          const row=sign<0?[...deltas].reverse():deltas;
          const dy=planes.get(i);
          planes.set(i,row);
          for(const [k,x] of keys.entries()){
            if(!x)continue;
            const h=sign<0?keys.length-1-k:k,id=i+'/'+j+'/'+h;
            const xy=row[h].map((v,l)=>v-row[h-1][l]-(dy?dy[h][l]-dy[h-1][l]:0));
            const last=previous.get(id);
            previous.set(id,xy);
            const offset=last?xy.map((v,l)=>v-last[l]):xy;
            if(offset.every(v=>Math.abs(v)*CANVAS.ppu<.025))continue;
            const d=put(offset);
            const constraints=[
              ramp('ParamAngleX',xs[h-1]*40*sign,x),
              ramp('ParamBodyAngleX',0,2.4*sign),
              ramp('ParamAngleZ',(r?roll[r-1]:-.12)*30*sign,30*z*sign),
            ];
            if(j)constraints.push(ramp('ParamAngleY',pitch[j-1]*34,34*y));
            const pair={paramId:selectorId,keys:[0,1],constraints};
            mesh.blendshapes.push({...pair,baseKeyIdx:0,deltas:[zero,d]},
              {...pair,baseKeyIdx:1,deltas:[d,zero]});
          }
        }
      }
    }
  }
  fs.appendFileSync(posPath,Buffer.concat(chunks));
}
