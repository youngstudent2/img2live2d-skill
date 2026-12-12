// Bridge the normalized build-web controls and the actual generated solver.
// Reuse that solver for every keyform and parity probe, including skin + pins.
import fs from 'node:fs';
import vm from 'node:vm';

export function isWebRig(rig) {
  return !!(rig?.binding && rig.presets && rig.motionRange);
}

const signed={
  angleX:'AngleX',angleY:'AngleY',angleZ:'AngleZ',bodyX:'BodyAngleX',bodyY:'BodyAngleY',
  bodyZ:'BodyAngleZ',bodyLeanZ:'BodyLeanZ',gazeX:'EyeBallX',gazeY:'EyeBallY',
};

export function webPresets(rig, parameters) {
  const table=new Map(parameters.map(p=>[p.id,p]));
  return Object.fromEntries(Object.entries(rig.presets).map(([name,pose])=>{
    const result={};
    for(const [key,value] of Object.entries(pose)){
      if(!Number.isFinite(value) || value>1 || value<(Object.hasOwn(signed,key)?-1:0))
        throw Error('Invalid Web preset control '+name+'.'+key);
      if(Object.hasOwn(signed,key)){
        const id='Param'+signed[key], p=table.get(id);
        const scale=value<0?-p.min:p.max;
        if(!scale && value)throw Error('Web preset uses locked axis '+name+'.'+key);
        result[id]=scale*value;
      }else if(key==='mouth')result.ParamMouthOpenY=value;
      else if(key==='smile')result.ParamMouthForm=value;
      else if(!['blink','blinkL','blinkR'].includes(key))throw Error('Unknown Web preset control '+name+'.'+key);
    }
    for(const side of ['L','R']){
      const blink=pose['blink'+side]??pose.blink;
      if(blink!==undefined)result['ParamEye'+side+'Open']=1-blink;
    }
    return [name,result];
  }));
}

export function webSolver(rig,binding,parameters) {
  const context=vm.createContext({});
  vm.runInContext(fs.readFileSync(binding,'utf8'),context,{filename:binding});
  const solver=context.L2DBinding.create(rig);
  const table=new Map(parameters.map(p=>[p.id,p]));
  function sample(input){
    const read=name=>{
      const id='Param'+name, p=table.get(id);
      return p?Math.min(p.max,Math.max(p.min,input[id]??p.default)):0;
    };
    const pose={breath:read('Breath'),mouth:read('MouthOpenY'),smile:read('MouthForm'),
      blinkL:1-read('EyeLOpen'),blinkR:1-read('EyeROpen'),
      lagX:read('PhysBangsX'),lagY:read('PhysBangsY')};
    for(const [key,name] of Object.entries(signed)){
      const v=read(name), p=table.get('Param'+name);
      pose[key]=v/((v<0?-p.min:p.max)||1);
    }
    const {layers}=solver.solve(pose);
    return rig.layers.map(({id})=>{
      const {verts:positions,opacity,visible}=layers[id];
      return {id,positions,opacity,visible};
    });
  }
  return {sample};
}
