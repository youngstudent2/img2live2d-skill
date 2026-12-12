import path from 'node:path';
import {evalBakedInJS,evalBakedPoses} from './bake_preset_correctives.mjs';
import {expressions} from './expressions.mjs';

// Error budgets are for the exported model, independent of per-layer bake pruning.
const defaults={expressionPx:1.5,expressionOpacity:.02,mixedPx:6,mixedOpacity:.10,axisOpacity:.05};
const tracking=['ParamAngleX','ParamAngleY','ParamAngleZ','ParamBodyAngleX','ParamBodyAngleY','ParamBodyAngleZ'];
const motionAxes={yawDeg:['ParamAngleX'],pitchDeg:['ParamAngleY'],rollDeg:['ParamAngleZ'],
  bodyDeg:['ParamBodyAngleX','ParamBodyAngleZ'],bodyLeanZ:['ParamBodyLeanZ']};

export function verificationPlan(manifest,spec,source,solver){
  const v=manifest.verification??{}, limits={...defaults};
  if(typeof v!=='object'||Array.isArray(v))throw Error('verification must be an object');
  for(const [k,value] of Object.entries(v)){
    if(k==='requiredParameters'||k==='expectedExpressionCount')continue;
    if(!Object.hasOwn(limits,k))throw Error('Unknown verification setting: '+k);
    if(!Number.isFinite(value)||value<=0||(k.endsWith('Opacity')&&value>1))
      throw Error('Invalid verification tolerance: '+k);
    limits[k]=value;
  }
  const required=v.requiredParameters??[];
  if(!Array.isArray(required)||required.some(id=>typeof id!=='string'||!/^Param.+/.test(id)))
    throw Error('verification.requiredParameters must list Cubism parameter IDs');
  const axes=new Set(required);
  for(const [field,ids] of Object.entries(motionAxes)){
    if(spec.motionRange?.[field]>0)for(const id of ids)axes.add(id);
  }
  const names=Object.keys(source.poses);
  const d=spec.deliverables??{};
  const specTargetsVts=d.vtsMoc3Package??(!d.mode||['psd_studio_and_vts','vts_moc3_package'].includes(d.mode));
  const profile=specTargetsVts?spec.expressions:{};
  for(const [label,value] of [['rig_spec.expressions.count',profile?.count],
                             ['verification.expectedExpressionCount',v.expectedExpressionCount]]){
    if(value!==undefined&&(!Number.isInteger(value)||value!==names.length))
      throw Error(label+' expects '+value+' expression presets, found '+names.length+' (accessory switches excluded)');
  }
  const requested=profile?.names??[];
  if(!Array.isArray(requested)|| (requested.length &&
     (requested.length!==names.length||new Set(requested).size!==names.length||requested.some(name=>!names.includes(name)))))
    throw Error('rig_spec.expressions.names mismatch: found '+JSON.stringify(names));
  if(manifest.expressions?.source==='manifest'&&!names.length)throw Error('Missing manifest expression presets');
  const toggles=['head','body'].filter(g=>source.accessories[g].size).map(g=>'hide_'+g+'_acc');
  if(names.some(name=>toggles.includes(name)))throw Error('Expression name collides with accessory toggle');
  if(solver==='static_fixture'&&(axes.size||names.length||toggles.length))
    throw Error('Static fixture cannot satisfy motion or expression requirements');
  return {limits,requiredParameters:[...axes],presetNames:names,toggles,solver};
}

function parityCases(reference,baked){
  const poses=[{kind:'neutral',inputs:{}}];
  const parameters=new Map(baked.parameters.map(p=>[p.id,p]));
  for(const p of baked.parameters){
    if(p.id==='ParamAccessoryHide')continue;
    const fractions=/^Param(?:Angle|Body)/.test(p.id)?[.25,.5,.75,1]:[.5,1];
    for(const bound of [p.min,p.max])if(bound!==p.default)
      for(const f of fractions)poses.push({kind:'axis',inputs:{[p.id]:p.default+(bound-p.default)*f}});
  }
  const axisPoseCount=poses.length;
  const presets=expressions(reference,(parameters.get('ParamAccessoryHide')?.max??0)>3);
  const base=[];
  for(const [name,expr] of Object.entries(presets)){
    const inputs={};
    for(const p of expr.Parameters){
      const spec=parameters.get(p.Id);
      if(!spec)throw Error('No baked parameter '+p.Id+' for '+name);
      const value=p.Blend==='Overwrite'?p.Value:p.Blend==='Multiply'?spec.default*p.Value:spec.default+p.Value;
      inputs[p.Id]=Math.max(spec.min,Math.min(spec.max,value));
    }
    const pose={kind:'expression',name,inputs};
    poses.push(pose);
    base.push(pose);
  }
  const expressionPoseCount=poses.length-axisPoseCount;
  // Exercise the signed lag controls together with a head turn, its reversal,
  // and the residual swing after recentering. These are Core parameter probes,
  // not a simulation of VTube Studio's physical clock.
  const lag=['ParamPhysBangsX','ParamPhysBangsY'].filter(id=>parameters.has(id));
  if(reference.web && lag.length){
    for(const sign of [1,-1])for(const [step,turn,tip] of [['swing',.6,.65],['brake',.6,-.4],['settle',0,-.25]]){
      const inputs={};
      for(const [i,id] of tracking.entries()){
        const p=parameters.get(id);
        if(!p||p.max===p.min)continue;
        const f=sign*turn*[1,-.65,-.7,.4,-.35,.25][i];
        inputs[id]=f*(f<0?-p.min:p.max);
      }
      for(const id of lag)inputs[id]=sign*tip*(id.endsWith('X')?1:-.6);
      poses.push({kind:'mixed',step,inputs});
    }
  }
  base.push({inputs:{},name:null});
  // Keep the actual expression selector active. Cancel its rotational offsets
  // individually and together, then test both signs of multi-axis tracking.
  for(const {name,inputs} of base){
    const centered={...inputs};
    for(const id of tracking){
      const p=parameters.get(id);
      if(!p||p.max===p.min)continue;
      if((inputs[id]??p.default)!==p.default)
        poses.push({kind:'mixed',name,step:'cancel '+id,inputs:{...inputs,[id]:p.default}});
      centered[id]=p.default;
    }
    for(const sign of [1,-1]){
      const moved={...centered};
      for(const [i,id] of tracking.entries()){
        const p=parameters.get(id);
        if(!p||p.max===p.min)continue;
        const bound=(i===1||i===2?-sign:sign)>0?p.max:p.min;
        moved[id]=p.default+.5*(bound-p.default);
      }
      poses.push({kind:'mixed',name,step:sign>0?'turn':'reverse',inputs:moved});
    }
    poses.push({kind:'mixed',name,step:'return to center',inputs:centered});
  }
  return {poses,axisPoseCount,expressionPoseCount};
}

export function measureParity(reference, options, baked, moc, backend) {
  const {canvas:cv}=reference, pos=path.join(options.work,options.model+'.pos.bin');
  const {poses,axisPoseCount,expressionPoseCount}=parityCases(reference,baked);
  const native=backend!=='none';
  const ids=new Map(baked.meshes.map((m,i)=>[m.id,i]));
  const metrics={backend,poseCount:poses.length,axisPoseCount,expressionPoseCount,
    mixedPoseCount:poses.length-axisPoseCount-expressionPoseCount,mixedPx:0,mixedOpacity:0,
    expressionPx:0,expressionOpacity:0,neutralPx:0,neutralOpacity:0,facePx:0,bodyPx:0,axisOpacity:0,
    nativeJsMaxPx:native&&options.parity?0:null,axisResponse:{},maxMotionPx:0,maxMotionOpacity:0,
    glueGapPx:baked.glues?.length?0:null,
    lagPoseCount:poses.filter(p=>['swing','brake','settle'].includes(p.step)).length};
  let rest;
  for(let offset=0;offset<poses.length;offset+=24){
    const batch=poses.slice(offset,offset+24);
    const frames=evalBakedPoses(baked,pos,batch,moc,options,native);
    const check=native&&options.parity?evalBakedInJS(baked,pos,batch):null;
    rest??=frames[0];
    for(const [j,pose] of batch.entries()){
      const {kind,inputs}=pose;
      for(const {a,b,pairs} of baked.glues??[]){
        const A=frames[j][ids.get(a)].coordinates,B=frames[j][ids.get(b)].coordinates;
        for(const [u,v] of pairs)metrics.glueGapPx=Math.max(metrics.glueGapPx,
          cv.ppu*Math.hypot(A[2*u]-B[2*v],A[2*u+1]-B[2*v+1]));
      }
      const expected=reference.sample(inputs),neutral=kind==='neutral';
      const axis=kind==='axis'?(metrics.axisResponse[Object.keys(inputs)[0]]??={px:0,opacity:0}):null;
      const alphaKey=kind+'Opacity';
      const motionSample=pose.name==null||Object.hasOwn(reference.poses,pose.name);
      for(const [i,mesh] of baked.meshes.entries()){
        const sample=expected.get(mesh.id),actual=frames[j][i],baseline=rest[i];
        const key=axis?(reference.isFaceCore(mesh.id)?'facePx':'bodyPx'):kind+'Px';
        const visible=neutral||Math.max(actual.opacity,sample.opacity)>.001;
        const alphaError=Math.abs(actual.opacity-sample.opacity);
        if(!Number.isFinite(alphaError))throw Error('Nonfinite opacity: '+mesh.id);
        if(alphaError>metrics[alphaKey]){
          metrics[alphaKey]=alphaError;
          metrics[alphaKey+'Worst']={mesh:mesh.id,...pose};
        }
        const opacityChange=Math.abs(actual.opacity-baseline.opacity);
        if(axis)axis.opacity=Math.max(axis.opacity,opacityChange);
        if(motionSample)metrics.maxMotionOpacity=Math.max(metrics.maxMotionOpacity,opacityChange);
        for(let k=0;k<actual.coordinates.length;k+=2){
          const x=actual.coordinates[k],y=actual.coordinates[k+1];
          const distance=Math.hypot(x*cv.ppu+cv.originX-sample.positions[k],
            (cv.yReversed?y:-y)*cv.ppu+cv.originY-sample.positions[k+1]);
          if(!Number.isFinite(distance))throw Error('Nonfinite evaluation: '+mesh.id);
          if(visible&&distance>metrics[key]){metrics[key]=distance;metrics[key+'Worst']={mesh:mesh.id,...pose};}
          if(motionSample&&actual.opacity>.001&&baseline.opacity>.001){
            const movement=cv.ppu*Math.hypot(x-baseline.coordinates[k],y-baseline.coordinates[k+1]);
            if(axis)axis.px=Math.max(axis.px,movement);
            metrics.maxMotionPx=Math.max(metrics.maxMotionPx,movement);
          }
          if(check)metrics.nativeJsMaxPx=Math.max(metrics.nativeJsMaxPx,cv.ppu*Math.hypot(
            x-check[j][i].coordinates[k],y-check[j][i].coordinates[k+1]));
        }
      }
    }
  }
  return metrics;
}

export function checkParity(plan,parity,exported){
  const {limits,requiredParameters,presetNames,toggles}=plan;
  const names=exported.map(e=>e.Name);
  const responses=parity.axisResponse;
  const inactive=requiredParameters.filter(id=>!(responses[id]?.px>.01||responses[id]?.opacity>.002));
  const gates={
    motion:plan.solver==='static_fixture'?null:
      !inactive.length&&(parity.maxMotionPx>.01||parity.maxMotionOpacity>.002),
    expressionInventory:names.length===presetNames.length+toggles.length&&
      [...presetNames,...toggles].every(n=>names.includes(n)),
    neutral:parity.neutralPx<=.05 && parity.neutralOpacity<=.002,
    singleAxis:parity.facePx<=1 && parity.bodyPx<=1.5 && parity.axisOpacity<=limits.axisOpacity,
    expressions:parity.expressionPx<=limits.expressionPx && parity.expressionOpacity<=limits.expressionOpacity,
    mixed:parity.mixedPx<=limits.mixedPx && parity.mixedOpacity<=limits.mixedOpacity,
    nativeJs:parity.nativeJsMaxPx===null?null:parity.nativeJsMaxPx<.01
  };
  if(parity.glueGapPx!=null)gates.glue=parity.glueGapPx<.01;
  return {gates,inactive};
}
