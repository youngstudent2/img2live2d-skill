// Fit the authored Studio expressions to the compiled, sparsely keyed rig.
// A four-value plateau per expression keeps its shape constant when either
// accessory hotkey adds its low bits. No additional Live2D parameter is needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createVtsReference,fitMixedFrame} from './solver_adapter.mjs';
import {python,optionsFromCLI} from './options.mjs';
import {expressions} from './expressions.mjs';
import {bakeOpacityCurves} from './bake_opacity_curves.mjs';
import {bakeTracking} from './tracking_correctives.mjs';

const selectorId='ParamAccessoryHide';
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
  const frames = new Map([[null, {angle:0, scale:1,ox:0,oy:0,opacity:1}]]);
  for (const deformer of baked.rotations) {
    const parent = frames.get(deformer.parentDeformer ?? null);
    assert.ok(parent, 'Unknown parent of ' + deformer.id);
    const x=component(deformer,'ox',0,inputs,defaults),y=component(deformer,'oy',0,inputs,defaults);
    const a=parent.angle*Math.PI/180,c=parent.scale*Math.cos(a),s=parent.scale*Math.sin(a);
    frames.set(deformer.id, {
      opacity:parent.opacity*Math.max(0,Math.min(1,component(deformer,"opacity",1,inputs,defaults))),
      ox:parent.ox+c*x-s*y, oy:parent.oy+s*x+c*y,
      angle: parent.angle + (deformer.baseAngle ?? 0) + component(deformer, 'angle', 0, inputs, defaults),
      scale: parent.scale * component(deformer, 'scale', 1, inputs, defaults),
    });
  }
  return frames;
}

// The two native backends share the little-endian PEVL schema.
export function readPEVL(file,baked,nposes){
  const data=fs.readFileSync(file),count=baked.meshes.length;
  assert.equal(data.toString('ascii',0,4),'PEVL');
  assert.equal(data.readUInt32LE(4),nposes);
  assert.equal(data.readUInt32LE(8),count);
  let offset = 12;
  for (const mesh of baked.meshes) {
    assert.equal(data.readInt32LE(offset), mesh.uvs.length/2);
    offset += 4;
  }
  const frames=Array.from({length:nposes},() => {
    const opacities = Array.from({length:count}, (_,i) => data.readFloatLE(offset + 4*i));
    const orders = Array.from({length:count}, (_,i) => data.readInt32LE(offset + 4*count + 4*i));
    const flags = data.subarray(offset + 8*count, offset + 9*count);
    offset += 9 * count;
    return baked.meshes.map((mesh, i) => {
      const coordinates = new Float32Array(mesh.uvs.length);
      for (let j=0; j<coordinates.length; j++) { coordinates[j]=data.readFloatLE(offset); offset+=4; }
      return {coordinates, opacity:opacities[i], renderOrder:orders[i], flags:flags[i]};
    });
  });
  assert.equal(offset,data.length);
  return frames;
}

export function evalBakedInJS(baked,posPath,poses,defaults=Object.fromEntries(baked.parameters.map(p=>[p.id,p.default]))){
  const bytes=fs.readFileSync(posPath), pool=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
  const ids=new Map(baked.meshes.map((m,i)=>[m.id,i]));
  return poses.map(pose=>{
    const inputs=pose.inputs??pose,parents=parentFrames(baked,inputs,defaults);
    const frame=baked.meshes.map(mesh=>{
      const coords=new Float64Array(mesh.uvs.length);
      const add=(row,w)=>{for(let k=0;k<coords.length;k++)coords[k]+=w*pool[row.posOff+k];};
      for(const [i,w] of normalWeights(mesh.normalAxes,inputs,defaults))add(mesh.keyforms[i],w);
      for(const bs of mesh.blendshapes){
        const value=inputs[bs.paramId]??defaults[bs.paramId];
        if(value===bs.keys[bs.baseKeyIdx])continue;
        let gain=1;
        for(const c of bs.constraints??[]){
          const w=interpolation(c.keys,inputs[c.paramId]??defaults[c.paramId]).reduce((sum,[i,t])=>sum+t*c.weights[i],0);
          gain=Math.min(gain,w);
        }
        if(gain)for(const [i,w] of interpolation(bs.keys,value))if(i!==bs.baseKeyIdx)add(bs.deltas[i],w*gain);
      }
      const parent=parents.get(mesh.parentDeformer??null),a=parent.angle*Math.PI/180;
      const c=parent.scale*Math.cos(a),s=parent.scale*Math.sin(a), sign=baked.canvas.yReversed?1:-1;
      for(let k=0;k<coords.length;k+=2){
        const x=coords[k],y=coords[k+1];coords[k]=parent.ox+c*x-s*y;coords[k+1]=sign*(parent.oy+s*x+c*y);
      }
      return {coordinates:Float32Array.from(coords),opacity:parent.opacity*Math.max(0,Math.min(1,component(mesh,'opacity',1,inputs,defaults)))};
    });
    // Native Glue acts in model space after both parent transforms.
    for(const {a,b,pairs} of baked.glues??[]){
      const A=frame[ids.get(a)].coordinates, B=frame[ids.get(b)].coordinates;
      for(const [i,j,w] of pairs)for(let k=0;k<2;k++)
        A[2*i+k]=B[2*j+k]=(1-w)*A[2*i+k]+w*B[2*j+k];
    }
    return frame;
  });
}

export function evalBakedPoses(baked,posPath,poses,moc,options,useNative){
  if(!poses.length)return [];
  if(!useNative)return evalBakedInJS(baked,posPath,poses);
  const file=path.join(options.work,options.model+'.poses.txt'),pevl=file+'.pevl';
  fs.writeFileSync(file,poses.map(p=>{
    const inputs=p.inputs??p;
    return Object.entries(Object.keys(inputs).length?inputs:{[baked.parameters[0].id]:baked.parameters[0].default})
      .map(([k,v])=>k+'='+v).join('\n');
  }).join('\n---\n'));
  python('moc3_eval_bridge.py',['eval',moc,file,pevl,...options.nativeArgs]);
  return readPEVL(pevl,baked,poses.length);
}

export function bakePresetCorrectives(reference,options){
  const {canvas:CANVAS,posTol,opTol}=reference;
  const prefix=path.join(options.work,options.model);
  const posPath=prefix+'.pos.bin';
  const native=options.backend!=='js' && JSON.parse(python('moc3_eval_bridge.py',['detect',...options.nativeArgs])).backend!=='none';
  const readBaseFrames=(baked,poses,moc)=>evalBakedPoses(baked,posPath,poses,moc,options,native);
  function fitCursor(baked,reference,defaults,baseMoc,posPath){
    const xs=[-1,-.5,0,.5,1], ys=[-1,0,1];
    const factor=id=>baked.parameters.find(p=>p.id==='Param'+id).max;
    const hx=factor('AngleX')*40/42,hy=factor('AngleY')*34/38,hz=factor('AngleZ')*18/38;
    const bx=factor('BodyAngleX')*24/28,by=factor('BodyAngleY')*16/22,bz=factor('BodyAngleZ')*16/24;
    if(!hx || !hy || !hz || !bx || !by || !bz)return;
    const poses=ys.flatMap(y=>xs.map(x=>({inputs:{
      ParamAngleX:hx*x,ParamAngleY:hy*y,ParamAngleZ:-hz*x,
      ParamBodyAngleX:bx*x,ParamBodyAngleY:by*y,ParamBodyAngleZ:-bz*x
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
            const dy=(exact[l+1]-CANVAS.originY)/CANVAS.ppu+(CANVAS.yReversed?-1:1)*coords[l+1];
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
          const order=ks.slice().reverse(), keys=order.map(k=>-bz*xs[k]);
          const ramp=(paramId,extent,side)=>({paramId,keys:side>0?[0,extent]:[-extent,0],weights:side>0?[0,1]:[1,0]});
          const constraints=[
            {paramId:'ParamBodyAngleY',keys:ys.map(v=>by*v),weights:ys.map(v=>+(v===y))},
            ramp('ParamAngleX',hx/2,sign),ramp('ParamBodyAngleX',bx/2,sign),ramp('ParamAngleZ',hz/2,-sign)
          ];
          if(y)constraints.push(ramp('ParamAngleY',hy/2,y));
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

  const bakedPath=prefix+'.baked.json',baseMoc=prefix+'.pre-preset.moc3';
  const baked = JSON.parse(fs.readFileSync(bakedPath, 'utf8'));
  const selector = baked.parameters.find(p => p.id === selectorId);
  if(selector)assert.deepEqual(selector.keys, [0,1,2,3], 'Preset pass requires a fresh bake');
  const defaults = Object.fromEntries(baked.parameters.map(p => [p.id, p.default]));
  const exprs = expressions(reference);
  const poses = Object.entries(exprs).filter(([,expr]) => expr.Parameters.some(p => p.Id === selectorId && p.Blend === 'Overwrite'))
    .map(([name, expr]) => {
      const inputs = Object.fromEntries(expr.Parameters.map(p => [
        p.Id, p.Blend === 'Overwrite' ? p.Value : p.Blend === 'Multiply' ? defaults[p.Id] * p.Value : defaults[p.Id] + p.Value,
      ]));
      const block = inputs[selectorId];
      delete inputs[selectorId];
      return {name, block, inputs};
    });

  poses.forEach((p,i) => assert.equal(p.block, 4*(i+1)));

  const opacityNodes=bakeOpacityCurves(baked,reference);
  compactGeometry(baked,posPath,defaults);
  const scalarPath=prefix+'.pre-preset.json';
  fs.writeFileSync(scalarPath,JSON.stringify(baked));
  if(native)python('compile_moc3_from_baked.py', [scalarPath, posPath, baseMoc,'--skip-verify',...options.nativeArgs], {stdio:'inherit'});

  fitCursor(baked,reference,defaults,baseMoc,posPath);
  // Cursor bindings can also contribute to a Studio preset with coupled axes.
  if(native && poses.length){
    fs.writeFileSync(scalarPath,JSON.stringify(baked));
    python('compile_moc3_from_baked.py', [scalarPath, posPath, baseMoc,'--skip-verify',...options.nativeArgs], {stdio:'inherit'});
  }
  const correctedBase = readBaseFrames(baked, poses, baseMoc);
  const samples = poses.map(({inputs}) => ({world:reference.sample(inputs), parents:parentFrames(baked, inputs, defaults)}));
  const allKeys = Array.from({length:4 * (poses.length+1)}, (_,i) => i);
  if(selector){selector.keys=allKeys;selector.max=allKeys.at(-1);}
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
        const dy = (ref.positions[k+1] - CANVAS.originY) / CANVAS.ppu + (CANVAS.yReversed?-1:1)*current.coordinates[k+1];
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
  if(options.manifest?.trackingCorrectives)
    bakeTracking(baked,posPath,reference,poses,{evalBakedInJS,parentFrames,component});
  fs.writeFileSync(temp, JSON.stringify(baked));
  fs.renameSync(temp, bakedPath);
  console.log('Studio expression correctives:', poses.length, 'authored poses,', correctedMeshes, 'ArtMeshes, selector range 0..'+(selector?.max??0));
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const options=optionsFromCLI();
  if(!options.skip)bakePresetCorrectives(await createVtsReference(options),options);
}
