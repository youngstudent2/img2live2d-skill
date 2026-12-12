import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readJSON,metadata,resolveRig,solverKind} from './options.mjs';
import {webSolver} from './web_studio.mjs';

const bipolar = [-1, 0, 1], unit = [0, 1];
const rows = [
  ['AngleX','angleX',[-42,-21,0,21,42]], ['AngleY','angleY',[-38,-19,0,19,38]],
  ['BodyAngleX','bodyAngleX',[-28,0,28]], ['BodyAngleY','bodyAngleY',[-22,0,22]],
  ['EyeLOpen','eyeOpenL',[0,.35,.72,1,1.15],1], ['EyeLSmile','eyeSmileL',[0,.5,1]],
  ['EyeROpen','eyeOpenR',[0,.35,.72,1,1.15],1], ['EyeRSmile','eyeSmileR',[0,.5,1]],
  ['MouthOpenY','mouthOpen',[0,.25,.60,1]], ['MouthForm','mouthForm',[-1,.25,1],.25],
  ['AngleZ','angleZ',[-38,0,38]], ['BodyAngleZ','bodyAngleZ',[-24,0,24]], ['BodyLeanZ','bodyLeanZ',bipolar],
  ['EyeBallX','eyeBallX',bipolar], ['EyeBallY','eyeBallY',bipolar], ['PupilScale','pupilScale',[.60,1,1.05],1],
  ['BrowLY','browLY',bipolar], ['BrowRY','browRY',bipolar], ['BrowAngle','browAngle',bipolar],
  ['MouthMood','mouthMood',bipolar], ['MouthX','mouthX',bipolar], ['CheekPuff','cheekPuff',unit],
  ['TongueOut','tongueOut',[0,.5,1]], ['MouthShrug','mouthShrug',bipolar], ['Breath','breath',unit],
  ['ShyBlush','shyBlush',unit], ['EyeSparkle','eyeSparkle',unit], ['Gloom','gloom',unit], ['TearAmt','tearAmt',[0,.5,1]],
  ...['BangsX','BangsY','HimeL','HimeR','BraidL','BraidR','TwinTailL1','TwinTailL2','TwinTailR1','TwinTailR2',
    'Ahoge','HairRibbon','Earrings','EyeJellyX','EyeJellyY','ChestCloth','WaistAcc','WingsTail'].map(s => ['Phys'+s,'phys'+s,bipolar]),
  ['AccessoryHide','accessoryHide',[0,1,2,3]],
];
const standard = rows.map(([suffix,key,keys,def=0],i) => ({
  id:'Param'+suffix, key, keys, min:keys[0], max:keys.at(-1), default:def, type:i<10?'normal':'blendshape',
}));
function physics(p) {
  // Two independently simulated segments per tail side drive the source's
  // proximal link and coupled middle/distal links. Six strands retain spacing.
  const twin = (near,far) => Array.from({length:6}, (_,i) => {
    const gain=.82+.055*i;
    return [near*.55*gain, (.25*near+.65*far)*gain, far*gain];
  });
  return {
    time:0, autoBlink:1, breath:p.breath, gaze:{x:p.eyeBallX,y:p.eyeBallY},
    bangs:Array.from({length:5},(_,i)=>({x:p.physBangsX*(.86+.05*i), y:p.physBangsY*(.86+.05*i)})),
    himeL:[p.physHimeL*.65,p.physHimeL], himeR:[p.physHimeR*.65,p.physHimeR],
    braidL:p.physBraidL, braidR:p.physBraidR,
    ttL:twin(p.physTwinTailL1,p.physTwinTailL2), ttR:twin(p.physTwinTailR1,p.physTwinTailR2),
    ahoge:p.physAhoge*.5, ahogeBounce:p.physAhoge*.25,
    hairRibbonL:p.physHairRibbon, hairRibbonR:p.physHairRibbon*.95,
    earringL:p.physEarrings, earringR:p.physEarrings*.98, hornRingL:.74*p.physEarrings, hornRingR:.72*p.physEarrings,
    chokerCharm:.8*p.physEarrings, blinkBounceL:0, blinkBounceR:0,
    eyeJellyL:{x:p.physEyeJellyX,y:p.physEyeJellyY}, eyeJellyR:{x:p.physEyeJellyX,y:p.physEyeJellyY},
    chestBow:{x:p.physChestCloth,y:p.physChestCloth*.4}, cardiganL:.9*p.physChestCloth,cardiganR:.88*p.physChestCloth,
    waistBow:p.physWaistAcc, waistChain:p.physWaistAcc, thighCharm:p.physWaistAcc*.84, skirtWave:p.physWaistAcc*.65,
    wingL:p.physWingsTail*.76, wingR:p.physWingsTail*.76,
    tail:[.40,.60,.82,1].map(w=>p.physWingsTail*w), tailBow:p.physWingsTail,
  };
}
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const smooth=(a,b,v)=>{ const t=clamp((v-a)/(b-a),0,1); return t*t*(3-2*t); };
const rad = Math.PI/180;
export function fitMixedFrame(actual,delta,parent){
  const n=actual.length/2;
  let ax=0,ay=0,dx=0,dy=0;
  for(let k=0;k<actual.length;k+=2){ax+=actual[k];ay+=actual[k+1];dx+=delta[k];dy+=delta[k+1];}
  ax/=n;ay/=n;dx/=n;dy/=n;
  const px=ax-dx,py=ay-dy;
  let dot=0,cross=0,norm=0;
  for(let k=0;k<actual.length;k+=2){
    const x=actual[k]-delta[k]-px,y=actual[k+1]-delta[k+1]-py;
    dot+=x*(actual[k]-ax)+y*(actual[k+1]-ay);
    cross+=x*(actual[k+1]-ay)-y*(actual[k]-ax);
    norm+=x*x+y*y;
  }
  let c=norm?dot/norm:1,s=norm?cross/norm:0,scale=Math.hypot(c,s);
  if(scale<.1 || scale>4){c=1;s=0;scale=1;}
  const tx=ax-c*px+s*py,ty=ay-s*px-c*py;
  const a=parent.angle*Math.PI/180,pc=parent.scale*Math.cos(a),ps=parent.scale*Math.sin(a);
  const state={opacity:0,ox:pc*tx-ps*ty,oy:ps*tx+pc*ty,angle:Math.atan2(s,c)*180/Math.PI,scale:parent.scale*(scale-1)};
  const residual=new Float32Array(actual.length);
  for(let k=0;k<actual.length;k+=2){
    const x=actual[k]-tx,y=actual[k+1]-ty;
    residual[k]=(c*x+s*y)/(scale*scale)-actual[k]+delta[k];
    residual[k+1]=(-s*x+c*y)/(scale*scale)-actual[k+1]+delta[k+1];
  }
  return {state,residual};
}
function localPositions(canvas,positions,state) {
  const out = new Float32Array(positions.length);
  const c=state?Math.cos(state.angle*rad)/state.scale:1, s=state?Math.sin(state.angle*rad)/state.scale:0;
  for(let i=0;i<out.length;i+=2){
    const x=(positions[i]-canvas.originX)/canvas.ppu-(state?.ox??0);
    const y=(positions[i+1]-canvas.originY)/canvas.ppu-(state?.oy??0);
    out[i]=x*c+y*s; out[i+1]=-x*s+y*c;
  }
  return out;
}
function fitGlint(layer, mesh, drive) {
  // Least-squares 2D affine for the whole jewelry plate, including rotations.
  const base=mesh.basePos,cur=mesh.curPos,n=mesh.vCount;
  let bx=0,by=0,px=0,py=0;
  for(let i=0;i<base.length;i+=2){bx+=base[i];by+=base[i+1];px+=cur[i];py+=cur[i+1];}
  bx/=n;by/=n;px/=n;py/=n;
  let xx=0,xy=0,yy=0,ux=0,uy=0,vx=0,vy=0;
  for(let i=0;i<base.length;i+=2){
    const x=base[i]-bx,y=base[i+1]-by,u=cur[i]-px,v=cur[i+1]-py;
    xx+=x*x;xy+=x*y;yy+=y*y;ux+=u*x;uy+=u*y;vx+=v*x;vy+=v*y;
  }
  const det=xx*yy-xy*xy;
  if(Math.abs(det)<1e-6) throw Error('Degenerate sheen target '+mesh.def.id);
  const a=(ux*yy-uy*xy)/det,b=(uy*xx-ux*xy)/det,c=(vx*yy-vy*xy)/det,d=(vy*xx-vx*xy)/det;
  const out=new Float32Array(layer.mesh.verts.length);
  for(let i=0;i<out.length;i+=2){
    const x=layer.mesh.verts[i]-bx+drive*.28*mesh.def.bbox[2];
    const y=layer.mesh.verts[i+1]-by-drive*.13*mesh.def.bbox[3];
    out[i]=px+a*x+b*y;out[i+1]=py+c*x+d*y;
  }
  return out;
}

export function parameterTable(motion, manifest, web=false) {
  const mapping={AngleX:'yawDeg',AngleY:'pitchDeg',AngleZ:'rollDeg',BodyAngleX:'bodyDeg',
    BodyAngleY:'bodyDeg',BodyAngleZ:'bodyDeg',BodyLeanZ:'bodyLeanZ'};
  const overrides=manifest.parameters??{};
  const table=new Map(standard.map(p=>[p.id,{...p}]));
  if(web){
    // Export the controls the normalized solver actually understands.
    motion={yawDeg:15,pitchDeg:12,rollDeg:12,bodyDeg:0,bodyLeanZ:0,...motion};
    Object.assign(table.get('ParamMouthForm'),{keys:[0,.5,1],min:0,default:0});
    Object.assign(table.get('ParamBreath'),{keys:[-1,0,1],min:-1});
    const controls=/^Param(?:Angle[XYZ]|BodyAngle[XYZ]|BodyLeanZ|Eye[LR]Open|EyeBall[XY]|MouthOpenY|MouthForm|Breath|PhysBangs[XY]|AccessoryHide)$/;
    for(const id of table.keys())if(!controls.test(id))table.delete(id);
  }
  if(manifest.physicsZones){
    const zones=new Set(manifest.physicsZones.map(z=>'ParamPhys'+z.name));
    for(const id of table.keys())if(id.startsWith('ParamPhys')&&!zones.has(id))table.delete(id);
    for(const id of zones)if(!table.has(id))table.set(id,{id,key:'phys'+id.slice(9),keys:[-1,0,1],min:-1,max:1,default:0,type:'blendshape'});
  }
  for(const id of Object.keys(overrides))if(!table.has(id))
    table.set(id,{id,key:id,keys:[-1,0,1],min:-1,max:1,default:0,type:'blendshape'});
  for(const p of table.values()){
    const raw=overrides[p.id]??{}, o=Array.isArray(raw)?{min:raw[0],max:raw[1]}:raw;
    const extent=motion[mapping[p.id.slice(5)]];
    const lo=o.min??(extent==null?p.min:-extent),hi=o.max??extent??p.max;
    const def=o.default??Math.max(lo,Math.min(hi,p.default));
    const keys=o.keys??p.keys.map(k=>k===p.min?lo:k===p.max?hi:k<=p.default?def+(k-p.default)*(def-lo)/(p.default-p.min||1):
      def+(k-p.default)*(hi-def)/(p.max-p.default||1));
    Object.assign(p,o,{min:lo,max:hi,default:def,keys:[...new Set([lo,...keys,def,hi])].sort((a,b)=>a-b)});
    if(lo>hi || !p.keys.every(k=>Number.isFinite(k)&&k>=lo&&k<=hi))throw Error('Invalid parameter range: '+p.id);
  }
  return [...table.values()];
}

// Resolve both Studio keys and Cubism IDs against the same table as the baker.
// Collect all unknown keys in a single pass so custom rigs need one mapping edit.
export function checkPresetBindings(manifest,spec,poses,table=parameterTable(spec.motionRange??{},manifest)) {
  const byId=new Map(table.map(p=>[p.id,p]));
  const bindings=new Map();
  for(const {id,key} of table){
    for(const alias of [id,key]){
      if(bindings.has(alias)&&bindings.get(alias)!==id)
        throw Error('Ambiguous parameter mapping: '+alias+' -> '+bindings.get(alias)+' / '+id);
      bindings.set(alias,id);
    }
  }
  const unknown=new Map();
  for(const [name,pose] of Object.entries(poses)){
    if(!pose||typeof pose!=='object'||Array.isArray(pose))
      throw Error('Expected an expression object for '+name);
    const exp3=Object.hasOwn(pose,'Parameters');
    const rows=exp3?pose.Parameters:
      Object.entries(pose).map(([Id,Value])=>({Id,Value}));
    if(!Array.isArray(rows))throw Error('Expected an expression Parameters array for '+name);
    const ids=new Set();
    for(const row of rows){
      if(typeof row?.Id!=='string'||!row.Id||!Number.isFinite(row.Value))
        throw Error('Invalid expression value '+name+' / '+row?.Id);
      const id=bindings.get(row.Id);
      if(!id){
        if(!unknown.has(row.Id))unknown.set(row.Id,{first:name,values:[]});
        unknown.get(row.Id).values.push(row.Value);
        continue;
      }
      if(exp3&&row.Id!==id)throw Error('Expected Cubism ID '+id+' for '+name+' / '+row.Id);
      if(ids.has(id))throw Error('Duplicate expression parameter '+name+' / '+id);
      if(exp3&&!['Add','VTS_Add','Overwrite','Multiply'].includes(row.Blend??'Add'))
        throw Error('Unknown expression blend '+name+' / '+id+': '+row.Blend);
      // Ordinary Studio presets contain absolute values. Silent clipping would
      // compare two equally clamped poses and hide a mismatch with the source.
      const parameter=byId.get(id);
      if((!exp3||row.Blend==='Overwrite')&&
         (row.Value<parameter.min-1e-6||row.Value>parameter.max+1e-6))
        throw Error('Expression outside parameter range: '+name+' / '+id+' = '+row.Value+
                    ', expected ['+parameter.min+', '+parameter.max+']');
      ids.add(id);
    }
  }
  if(unknown.size){
    const details=Array.from(unknown,([key,{first,values}])=>
      key+' ['+Math.min(...values)+', '+Math.max(...values)+'] (first preset: '+first+')');
    throw Error('Unmapped expression parameters: '+details.join(', ')+
      '. Map each Studio key in vts_manifest.json parameters with its Cubism ID, key, bounds and default.');
  }
}

// Least squares maps the neutral pivot into posed canvas space. Rotation and scale
// are computed about the centroids, so an anchor outside the mesh works as well.
export function fitSimilarity(base,posed,pivot,canvas,rollWeight=1){
  let bx=0,by=0,px=0,py=0;
  const n=base.length/2;
  for(let i=0;i<base.length;i+=2){bx+=base[i];by+=base[i+1];px+=posed[i];py+=posed[i+1];}
  bx/=n;by/=n;px/=n;py/=n;
  let dot=0,cross=0,norm=0;
  for(let i=0;i<base.length;i+=2){
    const x=base[i]-bx,y=base[i+1]-by,u=posed[i]-px,v=posed[i+1]-py;
    dot+=x*u+y*v;cross+=x*v-y*u;norm+=x*x+y*y;
  }
  const c=norm?dot/norm:1,s=norm?cross/norm:0;
  const [x,y]=pivot??[bx,by];
  return {ox:(px+c*(x-bx)-s*(y-by)-canvas.originX)/canvas.ppu,
    oy:(py+s*(x-bx)+c*(y-by)-canvas.originY)/canvas.ppu,
    angle:Math.atan2(s,c)/rad*rollWeight,scale:Math.hypot(s,c)||1,opacity:1};
}

export async function createVtsReference(options) {
  const {project,work,model}=options;
  const manifestFile=options.manifestPath??path.join(project,'vts_manifest.json');
  const manifest=options.manifest??(fs.existsSync(manifestFile)?readJSON(manifestFile):{});
  const snapshot=path.join(work,model+'.source_rig.json');
  const rigFile=resolveRig(project,options.rig??manifest.solver?.rigPath);
  const rig=readJSON(fs.existsSync(snapshot)?snapshot:rigFile);
  const prepared=readJSON(path.join(work,'vts_prepared_rig.json'));
  const [width,height]=rig.canvasSize;
  const canvas={width,height,originX:width/2,originY:height/2,ppu:height/2,yReversed:false,...manifest.canvas};
  if(!(canvas.ppu>0))throw Error('ppu must be positive');
  const config=manifest.solver??{}, frames=manifest.frames??{};
  const kind=solverKind({...options,manifest,rig:rigFile}),web=kind==='web_studio';
  const specFile=path.join(project,'rig_spec.json');
  const parameters=parameterTable(web?rig.motionRange:fs.existsSync(specFile)?readJSON(specFile).motionRange??{}:{},manifest,web);
  const {accessories,poses}=metadata(project,manifest,rig,web?parameters:undefined);
  const byParam=new Map(parameters.map(p=>[p.id,p]));
  function studioParams(input) {
    const p={autoBlink:false,keyformWeight:1,synergy:true};
    for(const row of standard)p[row.key]=row.default;
    for(const spec of parameters)p[spec.key]=clamp(input[spec.id]??spec.default,spec.min,spec.max);
    return p;
  }
  const load=file=>import(pathToFileURL(path.resolve(project,file)).href);
  const solverFile=config.solverModule??'src/engine/rig-solver.js';
  let layers,solver;
  const adapter=options.adapter??config.adapterModule;
  if(kind==='studio'){
    const ArtMesh=(await load(config.artMeshModule??'src/engine/webgl-artmesh.js'))[config.artMeshExport??'ArtMeshLayer'];
    const Solver=(await load(solverFile))[config.solverExport??'CommercialRigSolver'];
    const gl=new Proxy({},{get:()=>()=>{}});
    class Headless extends ArtMesh {uploadPositions(){}}
    layers=new Map(rig.layers.map(def=>[def.id,new Headless(gl,def,null)]));
    solver=new Solver(rig,{layers});
  }else{
    layers=new Map(rig.layers.map(def=>{
      const basePos=Float32Array.from(def.mesh.verts);
      return [def.id,{def,basePos,curPos:basePos.slice(),vCount:basePos.length/2}];
    }));
    solver=web?webSolver(rig,path.join(path.dirname(rigFile),'binding.js'),parameters):
      adapter?await (await load(adapter)).createSolverAdapter({rig,prepared,layers,canvas,parameters,manifest,project}):
      {solve:()=>rig.layers.map(l=>({id:l.id,visible:l.defaultVisible??true,opacity:l.opacity??1}))};
  }
  const orders=new Map(prepared.layers.map((l,i)=>[l.id,Math.round(50+i*900/Math.max(1,prepared.layers.length-1))]));
  const rules=manifest.dynamicDrawOrder??['L','R'].map(side=>({layerId:'earring_'+side+'_spade_heart',param:'ParamAngleX',
    op:side==='L'?'<=':'>=',value:byParam.get('ParamAngleX')[side==='L'?'min':'max']/2,belowLayer:'face_skin_base',offset:-2})).filter(r=>orders.has(r.layerId)&&orders.has(r.belowLayer));
  const compare={'<':(a,b)=>a<b,'<=':(a,b)=>a<=b,'>':(a,b)=>a>b,'>=':(a,b)=>a>=b,'==':(a,b)=>a===b};
  function sample(input={}){
    const p=studioParams(input),ph=solver.buildPhysics?.(p)??physics(p);
    const solve=(params,physicsState)=>{
      const rows=solver.sample ? solver.sample(input,physicsState) : solver.solve(params,physicsState,input);
      const result=rows instanceof Map ? Array.from(rows,([id,row])=>({...row,id})) : rows;
      for(const row of result)if(row.positions){
        const layer=layers.get(row.id);
        if(!layer || row.positions.length!==layer.basePos.length)throw Error('Adapter topology mismatch: '+row.id);
        layer.curPos=Float32Array.from(row.positions);
      }
      return result;
    };
    // Sample only the tear meshes at the moving phase so a tear expression
    // cannot inadvertently drive autonomous skirt wind or iris oscillation.
    const tears=new Map();
    if(p.tearAmt>0) {
      const list=solve(p,{...ph,time:p.tearAmt*1.25});
      for(const item of list) if(item.id.endsWith('_tear_drop'))
        tears.set(item.id,{positions:layers.get(item.id).curPos.slice(),opacity:item.opacity});
    }
    const list=solve(p,ph), byId=new Map();
    for (const item of list) if(!byId.has(item.id)) byId.set(item.id,item);
    const out=new Map();
    const yaw=p.angleX/(byParam.get('ParamAngleX').max||1),pitch=p.angleY/(byParam.get('ParamAngleY').max||1),r=Math.hypot(yaw,pitch);
    const dYaw=yaw/(r>1?Math.pow(r,.44):1);
    const selector=Math.max(0,input.ParamAccessoryHide??p.accessoryHide), low=Math.floor(selector), t=selector-low;
    const hideHead=(low&1)*(1-t)+((low+1)&1)*t;
    const hideBody=((low>>1)&1)*(1-t)+(((low+1)>>1)&1)*t;
    for(const layer of prepared.layers){
      const source=layer.sourceLayerId??layer.id,mesh=layers.get(source);
      if(!mesh) throw Error('Prepared rig source missing from current assets: '+source);
      const item=byId.get(source);
      let opacity=item && (item.visible??true)?(item.opacity??1):0, positions;
      if(layer.sourceLayerIds) {
        const buffers=layer.sourceLayerIds.map(id=>layers.get(id).curPos);
        positions=new Float32Array(buffers.reduce((acc,v)=>acc+v.length,0));
        let off=0;
        for(const b of buffers){ positions.set(b,off);off+=b.length; }
      } else if(layer.metalSheen){
        const {zone,strength}=layer.metalSheen;
        const drive=zone==='head'?yaw:p.bodyAngleX/(byParam.get('ParamBodyAngleX').max||1);
        positions=fitGlint(layer,mesh,drive);
        opacity*=smooth(0,1,Math.abs(drive))*strength*.85;
      } else {
        positions=tears.get(source)?.positions??mesh.curPos.slice();
        if(tears.has(source)) opacity=tears.get(source).opacity;
      }
      if(layer.jawRole) {
        const side=layer.jawRole==='L'?dYaw:layer.jawRole==='R'?-dYaw:0;
        opacity=1-smooth(.28,.92,side)*.72;
      }
      if(accessories.head.has(source)) opacity*=1-hideHead;
      if(accessories.body.has(source)) opacity*=1-hideBody;
      let drawOrder=item?.drawOrder??orders.get(layer.id);
      if(item?.drawOrder!=null && layer.metalSheen)drawOrder+=0.1;
      for(const rule of rules)if(rule.layerId===source && compare[rule.op](input[rule.param]??byParam.get(rule.param)?.default,rule.value))
        drawOrder=(byId.get(rule.belowLayer)?.drawOrder??orders.get(rule.belowLayer))+(rule.offset??-1)+(layer.metalSheen ? 0.1 : 0);
      out.set(layer.id,{positions,opacity:layer.emptyClip?0:clamp(opacity,0,1),drawOrder});
    }
    return out;
  }

  const neutral=sample({});
  const roles=new Map(rig.layers.map(l=>[l.id,l.role]));
  const pattern=(regex,fallback,rolesList)=>web&&regex==null?
    {test:id=>rolesList.includes(roles.get(id))}:new RegExp(regex??fallback);
  const faceRoles=['face','sclera','iris','lash','lid','mouth','cavity','brow','feature'];
  const headPattern=pattern(frames.headLayerPattern,'^(?:face_|eye_|brow_|mouth_|back_hair_|hair_|hairpin_|bang_|horn_|ear_|earring_|twintail_|hime_|side_braid_|ahoge_)',
    [...faceRoles,'hair','ear','accessory']);
  const worldPattern=new RegExp(frames.worldLayerPattern??'^leg_');
  const facePattern=pattern(frames.faceCorePattern,'^(?:face_|eye_|brow_|mouth_)',faceRoles);
  const pick=(explicit,preferred,predicate)=>{
    if(explicit && !neutral.has(explicit))throw Error('Missing frame reference '+explicit);
    if(explicit || neutral.has(preferred))return explicit??preferred;
    return prepared.layers.filter(predicate).sort((a,b)=>b.bbox[2]*b.bbox[3]-a.bbox[2]*a.bbox[3])[0]?.id;
  };
  const headRefLayerId=pick(frames.headRefLayer,web?rig.binding.face:'face_skin_base',l=>headPattern.test(l.id)||/head|face/i.test(l.group));
  const bodyRefLayerId=pick(frames.bodyRefLayer,web?undefined:'shirt_torso_base',l=>web?l.role==='body':/torso|upper|body|shirt/i.test(l.group+' '+l.id));
  const stateCache=new Map();
  function state(which,input){
    const hook=solver['get'+which+'Frame'];
    if(hook)return {opacity:1,...hook.call(solver,{...studioParams(input),...input},input)};
    const key=JSON.stringify(Object.entries(input).filter(([k,v])=>v!==byParam.get(k)?.default).sort());
    if(!stateCache.has(key)){
      const sampleMap=key==='[]'?neutral:sample(input);
      const fitted={};
      for(const [name,id,anchor,weight] of [['Head',headRefLayerId,'headPivot',1],['Body',bodyRefLayerId,'waistPivot',frames.bodyRollWeight??1]]){
        fitted[name]=id?fitSimilarity(neutral.get(id).positions,sampleMap.get(id).positions,rig.anchors?.[anchor],canvas,weight):
          {ox:0,oy:0,angle:0,scale:1,opacity:1};
      }
      stateCache.set(key,fitted);
    }
    return stateCache.get(key)[which];
  }
  const active=parameters.filter(p=>{
    if(p.id==='ParamAccessoryHide')return Object.keys(poses).length || accessories.head.size || accessories.body.size;
    if(!p.id.startsWith('ParamPhys'))return true;
    for(const value of [-1,1]){
      for(const [id,mesh] of sample({[p.id]:value})){
        const base=neutral.get(id);
        if(Math.abs(mesh.opacity-base.opacity)>.002)return true;
        for(let k=0;k<base.positions.length;k+=2)if(Math.hypot(mesh.positions[k]-base.positions[k],mesh.positions[k+1]-base.positions[k+1])>.5)return true;
      }
    }
    return false;
  });
  return {rig,prepared,layers,accessories,poses,sample,canvas,parameters:active,headPattern,worldPattern,web,
    headRefLayerId,bodyRefLayerId,headState:p=>state('Head',p),bodyState:p=>state('Body',p),
    isFaceCore:id=>facePattern.test(id),posTol:id=>facePattern.test(id)?frames.facePosTol??.25:frames.bodyPosTol??.55,
    opTol:id=>facePattern.test(id)?frames.faceOpTol??.003:frames.bodyOpTol??.005,
    localPositions:(points,state)=>localPositions(canvas,points,state)};
}
