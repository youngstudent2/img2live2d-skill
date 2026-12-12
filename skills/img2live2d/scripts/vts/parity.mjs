import path from 'node:path';
import {evalBakedInJS,evalBakedPoses} from './bake_preset_correctives.mjs';
import {expressions} from './expressions.mjs';

export function measureParity(reference, options, baked, moc, backend) {
  const {canvas:cv}=reference, pos=path.join(options.work,options.model+'.pos.bin');
  const poses=[{}];
  for(const p of baked.parameters){
    if(p.id==='ParamAccessoryHide')continue;
    const rotational=/^Param(?:Angle|Body)/.test(p.id);
    const fractions=rotational?[.25,.5,.75,1]:[.5,1];
    for(const bound of [p.min,p.max])if(bound!==p.default)
      for(const f of fractions)poses.push({[p.id]:p.default+(bound-p.default)*f});
  }
  const axisPoseCount=poses.length,defaults=Object.fromEntries(baked.parameters.map(p=>[p.id,p.default]));
  const presets=expressions(reference,baked.parameters.some(p=>p.id==='ParamAccessoryHide'&&p.max>3));
  for(const expr of Object.values(presets)){
    poses.push(Object.fromEntries(expr.Parameters.map(p=>[p.Id,p.Blend==='Overwrite'?p.Value:
      p.Blend==='Multiply'?defaults[p.Id]*p.Value:defaults[p.Id]+p.Value])));
  }
  const metrics={backend,poseCount:poses.length,axisPoseCount,expressionPoseCount:poses.length-axisPoseCount,
    expressionPx:0,expressionOpacity:0,neutralPx:0,neutralOpacity:0,facePx:0,bodyPx:0,
    nativeJsMaxPx:backend!=='none'&&options.parity?0:null};
  const native=backend!=='none';
  for(let offset=0;offset<poses.length;offset+=24){
    const batch=poses.slice(offset,offset+24);
    const frames=evalBakedPoses(baked,pos,batch,moc,options,native);
    const check=native&&options.parity?evalBakedInJS(baked,pos,batch):null;
    for(const [j,inputs] of batch.entries()){
      const expected=reference.sample(inputs),neutral=offset+j===0;
      for(const [i,mesh] of baked.meshes.entries()){
        const sample=expected.get(mesh.id),actual=frames[j][i];
        const expression=offset+j>=axisPoseCount;
        const key=neutral?'neutralPx':expression?'expressionPx':reference.isFaceCore(mesh.id)?'facePx':'bodyPx';
        const visible=neutral||Math.max(actual.opacity,sample.opacity)>.001;
        if(neutral)metrics.neutralOpacity=Math.max(metrics.neutralOpacity,Math.abs(actual.opacity-sample.opacity));
        if(expression)metrics.expressionOpacity=Math.max(metrics.expressionOpacity,Math.abs(actual.opacity-sample.opacity));
        for(let k=0;k<actual.coordinates.length;k+=2){
          const x=actual.coordinates[k],y=actual.coordinates[k+1];
          const distance=Math.hypot(x*cv.ppu+cv.originX-sample.positions[k],
            (cv.yReversed?y:-y)*cv.ppu+cv.originY-sample.positions[k+1]);
          if(!Number.isFinite(distance)||!Number.isFinite(actual.opacity))throw Error('Nonfinite evaluation: '+mesh.id);
          if(visible&&distance>metrics[key]){metrics[key]=distance;metrics[key+'Worst']={mesh:mesh.id,inputs};}
          if(check)metrics.nativeJsMaxPx=Math.max(metrics.nativeJsMaxPx,cv.ppu*Math.hypot(
            x-check[j][i].coordinates[k],y-check[j][i].coordinates[k+1]));
        }
      }
    }
  }
  return metrics;
}
