import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {optionsFromCLI,metadata,readJSON} from './options.mjs';

export function expressions(reference,withSelector=true){
  const result={}, specs=new Map(reference.parameters.flatMap(p=>[[p.key,p],[p.id,p]]));
  for(const [name,pose] of Object.entries(reference.poses)){
    const rows=pose.Parameters?pose.Parameters.map(p=>({...p})):Object.entries(pose).map(([key,raw])=>{
      const p=specs.get(key);
      if(!p || !Number.isFinite(raw))throw Error('Invalid expression value '+name+' / '+key);
      const value=Math.max(p.min,Math.min(p.max,raw));
      return {Id:p.id,Value:value-p.default,Blend:/^Param(Angle|Body)/.test(p.id)?'VTS_Add':'Add'};
    });
    for(const row of rows)if(!specs.has(row.Id)||!Number.isFinite(row.Value))throw Error('Unknown expression binding '+name+' / '+row.Id);
    if(withSelector)rows.push({Id:'ParamAccessoryHide',Value:4*(Object.keys(result).length+1),Blend:'Overwrite'});
    result[name]={Type:'Live2D Expression',FadeInTime:0,FadeOutTime:0,Parameters:rows};
  }
  for(const [group,mask] of [['head',1],['body',2]])if(reference.accessories[group].size)
    result['hide_'+group+'_acc']={Type:'Live2D Expression',FadeInTime:0,FadeOutTime:0,
      Parameters:[{Id:'ParamAccessoryHide',Blend:'VTS_Add',Value:mask}]};
  return result;
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const o=optionsFromCLI(), baked=readJSON(path.join(o.work,o.model+'.baked.json'));
  const snapshot=path.join(o.work,o.model+'.source_rig.json');
  const source=metadata(o.project,o.manifest,readJSON(fs.existsSync(snapshot)?snapshot:o.rig),
    baked.webStudio?baked.parameters:undefined);
  console.log(JSON.stringify(expressions({...source,parameters:baked.parameters},
    (baked.parameters.find(p=>p.id==='ParamAccessoryHide')?.max??0)>3)));
}
