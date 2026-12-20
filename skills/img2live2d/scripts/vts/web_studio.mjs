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
  browY:'BrowLY',browAngle:'BrowAngle',mouthForm:'MouthMood',
};
const unitMapped={
  blush:'ShyBlush',starry:'EyeSparkle',tears:'TearAmt',gloom:'Gloom',cheekPuff:'CheekPuff',
};
const allowedExtra=new Set(['eyeSmile','eyeSmileL','eyeSmileR','eyeScale','pupilScale','mouthWidth','jelly','seeThrough','vowel']);

export function webPresets(rig, parameters) {
  const table=new Map(parameters.map(p=>[p.id,p]));
  return Object.fromEntries(Object.entries(rig.presets).map(([name,pose])=>{
    const result={};
    for(const [key,value] of Object.entries(pose)){
      if(key==='vowel'){
        if(typeof value!=='string'||!['','closed','A','I','U','E','O'].includes(value))
          throw Error('Invalid Web preset control '+name+'.'+key);
        continue;
      }
      if(key==='eyeScale'||key==='pupilScale'||key==='mouthWidth'){
        if(!Number.isFinite(value)||value<0.3||value>2.0)
          throw Error('Invalid Web preset control '+name+'.'+key);
        if(key==='pupilScale'&&table.has('ParamPupilScale'))result.ParamPupilScale=value;
        continue;
      }
      const isSigned=Object.hasOwn(signed,key);
      if(!Number.isFinite(value) || value>1 || value<(isSigned?-1:0))
        throw Error('Invalid Web preset control '+name+'.'+key);
      if(isSigned){
        const id='Param'+signed[key], p=table.get(id);
        if(p){
          const scale=value<0?-p.min:p.max;
          if(!scale && value && key!=='browY'&&key!=='browAngle'&&key!=='mouthForm')
            throw Error('Web preset uses locked axis '+name+'.'+key);
          result[id]=scale*value;
          if(key==='browY'&&table.has('ParamBrowRY'))result.ParamBrowRY=result[id];
        }
      }else if(Object.hasOwn(unitMapped,key)){
        const id='Param'+unitMapped[key];
        if(table.has(id))result[id]=value;
      }else if(key==='eyeSmile'||key==='eyeSmileL'||key==='eyeSmileR'){
        if(key!=='eyeSmileR'&&table.has('ParamEyeLSmile'))result.ParamEyeLSmile=value;
        if(key!=='eyeSmileL'&&table.has('ParamEyeRSmile'))result.ParamEyeRSmile=value;
      }else if(key==='mouth')result.ParamMouthOpenY=value;
      else if(key==='smile')result.ParamMouthForm=value;
      else if(!['blink','blinkL','blinkR'].includes(key)&&!allowedExtra.has(key))
        throw Error('Unknown Web preset control '+name+'.'+key);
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
  // Each baked axis subtracts the neutral sample, even for hidden lids and mouths.
  const solver=context.L2DBinding.create(rig,{deformHiddenAtRest:true});
  const table=new Map(parameters.map(p=>[p.id,p]));
  function sample(input){
    const read=name=>{
      const id='Param'+name, p=table.get(id);
      return p?Math.min(p.max,Math.max(p.min,input[id]??p.default)):0;
    };
    const pose={breath:read('Breath'),mouth:read('MouthOpenY'),smile:read('MouthForm'),
      blinkL:1-read('EyeLOpen'),blinkR:1-read('EyeROpen'),
      lagX:read('PhysBangsX'),lagY:read('PhysBangsY'),
      jellyX:read('PhysEyeJellyX'),jellyY:read('PhysEyeJellyY'),
      eyeSmileL:read('EyeLSmile'),eyeSmileR:read('EyeRSmile'),
      blush:read('ShyBlush'),starry:read('EyeSparkle'),tears:read('TearAmt'),gloom:read('Gloom'),
      cheekPuff:read('CheekPuff'),pupilScale:table.has('ParamPupilScale')?(input.ParamPupilScale??1):1};
    for(const [key,name] of Object.entries(signed)){
      const v=read(name), p=table.get('Param'+name);
      pose[key]=p?v/((v<0?-p.min:p.max)||1):0;
    }
    const {layers}=solver.solve(pose);
    return rig.layers.map(({id})=>{
      const {verts:positions,opacity,visible}=layers[id];
      return {id,positions,opacity,visible};
    });
  }
  return {sample};
}
