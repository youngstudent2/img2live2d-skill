import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {createVtsReference, fitMixedFrame} from './solver_adapter.mjs';
import {optionsFromCLI} from './options.mjs';

export function bake(ref, options) {
  const {parameters:PARAMETERS, canvas:CANVAS, headState,bodyState,isFaceCore,posTol,opTol,localPositions}=ref;
  const prefix=path.join(options.work,options.model);
  const specs = new Map(PARAMETERS.map(p => [p.id,p]));
  const axis = (suffix,keys) => ({paramId:'Param'+suffix,keys:keys??specs.get('Param'+suffix).keys});
  const fineHead = [axis('AngleX'),axis('AngleY')];
  const torso = [axis('BodyAngleX'),axis('BodyAngleY',options.manifest?.trackingCorrectives?
    span('ParamBodyAngleY',2):undefined)];
  function span(id, divisions) {
    const p=specs.get(id),keys=[];
    for(const [a,b] of [[p.min,p.default],[p.default,p.max]])
      for(let i=0;i<=divisions;i++)keys.push(a+(b-a)*i/divisions);
    return [...new Set(keys)];
  }
  const bodyRollKeys=span('ParamBodyAngleZ',8);
  function curveKeys(spec,subdivisions){
    const values=new Set(spec.keys);
    for(let i=1;i<spec.keys.length;i++){
      const a=spec.keys[i-1],b=spec.keys[i];
      for(let j=1;j<subdivisions;j++)values.add(a+(b-a)*j/subdivisions);
    }
    values.add((spec.min+spec.default)/2);values.add((spec.max+spec.default)/2);
    if(/^ParamEye[LR]Open$/.test(spec.id) && spec.min<1.04 && spec.max>1.04)values.add(1.04);
    return [...values].sort((a,b)=>a-b);
  }
  const identity = {ox:0,oy:0,scale:1,angle:0,opacity:1};
  function positionError(pos) {
    let peak=0;
    for(let i=0;i<pos.length;i+=2)peak=Math.max(peak,Math.hypot(pos[i],pos[i+1]));
    return CANVAS.ppu*peak;
  }
  const zeroState = {ox:0,oy:0,scale:0,angle:0,opacity:0};
  const subState = (s,b) => Object.fromEntries(Object.entries(s).map(([k,v])=>[k,v-b[k]]));
  // Retain only samples needed to reconstruct the curve within tolerance.
  // Always retain the neutral key so a coupled correction vanishes on each axis.
  function simplifyKeys(keys,neutral,error,tolerance) {
    const mid=keys.indexOf(neutral),selected=new Set([0,mid,keys.length-1]);
    function split(a,b){
      let worst=tolerance,pick=-1;
      for(let i=a+1;i<b;i++){
        const t=(keys[i]-keys[a])/(keys[b]-keys[a]);
        const e=error(i,a,b,t);
        if(e>worst){worst=e;pick=i;}
      }
      if(pick>=0){selected.add(pick);split(a,pick);split(pick,b);}
    }
    split(0,mid);split(mid,keys.length-1);
    return [...selected].sort((a,b)=>a-b);
  }
  function interpolationError(d,a,b,t) {
    // Scale opacity to a .005 tolerance at one pixel.
    let e=200*Math.abs(d.opacity-(a.opacity+(b.opacity-a.opacity)*t));
    if(d.drawOrder!==undefined)
      e=Math.max(e,100*Math.abs(d.drawOrder-(a.drawOrder+(b.drawOrder-a.drawOrder)*t)));
    for(let i=0;i<d.pos.length;i++) e=Math.max(e,CANVAS.ppu*Math.abs(d.pos[i]-(a.pos[i]+(b.pos[i]-a.pos[i])*t)));
    return e;
  }

  function* grid(axes) {
    const count = axes.reduce((n,a)=>n*a.keys.length,1);
    for(let i=0;i<count;i++){
      let index=i;
      const input={};
      for(const a of axes) {
        input[a.paramId]=a.keys[index%a.keys.length];
        index=Math.floor(index/a.keys.length);
      }
      yield input;
    }
  }
  function maxDistance(a,b) {
    let max=0;
    for(let i=0;i<a.length;i+=2) max=Math.max(max,Math.hypot(a[i]-b[i],a[i+1]-b[i+1]));
    return max;
  }
  function getRotations(rig) {
    const state=input=>headState(input);
    const base=state({});
    const head={
      id:'D_Head_Roll',parentPart:'Part_Root',parentDeformer:null,baseAngle:0,
      normalAxes:torso,keyforms:Array.from(grid(torso),state),
      blendshapes:['ParamAngleZ','ParamBodyAngleZ','ParamBodyLeanZ','ParamBreath'].map(paramId=>{
        const {default:def}=specs.get(paramId);
        const keys=paramId==='ParamBodyAngleZ'?bodyRollKeys:specs.get(paramId).keys;
        return {paramId,keys,baseKeyIdx:keys.indexOf(def),deltas:keys.map(k=>subState(state({[paramId]:k}),base))};
      }),
    };
    const body=input=>bodyState(input);
    const bodyBase=body({});
    const out=[head, {id:'D_Body_Roll',parentPart:'Part_Root',parentDeformer:null,baseAngle:0,
      normalAxes:torso,keyforms:Array.from(grid(torso),body),
      blendshapes:['ParamBodyAngleZ','ParamBodyLeanZ','ParamBreath'].map(paramId=>{
        const {keys,default:def}=specs.get(paramId);
        return {paramId,keys,baseKeyIdx:keys.indexOf(def),deltas:keys.map(v=>subState(body({[paramId]:v}),bodyBase))};
      })}];
    for(const group of ['Head','Body']) for(const frame of ['Head','Body','World']){
      const id='D_'+group+'Accessories_'+frame;
      const op=group==='Head'?[0,-1,0,-1]:[0,0,-1,-1];
      out.push({
        id,parentPart:'Part_'+group+'Accessories',parentDeformer:frame==='World'?null:'D_'+frame+'_Roll',baseAngle:0,
        normalAxes:[],keyforms:[identity],blendshapes:[{paramId:'ParamAccessoryHide',keys:[0,1,2,3],baseKeyIdx:0,
          deltas:op.map(opacity=>({...zeroState,opacity}))}],
      });
    }
    return out;
  }
  function setupMesh(ref,l,i,samples,baseState,rollState) {
    const id=l.id,source=l.sourceLayerId??id;
    const base=samples.neutral.get(id);
    const local0=localPositions(base.positions,baseState);
    const localRoll=localPositions(samples.roll.get(id).positions,rollState);
    const head=ref.headPattern.test(source) && maxDistance(local0,localRoll)*CANVAS.ppu<65;
    const bodyBase=localPositions(base.positions,samples.body0);
    const bodyDist=maxDistance(bodyBase,localPositions(samples.bodyRoll.get(id).positions,samples.body1))*CANVAS.ppu;
    const worldDist=maxDistance(base.positions,samples.bodyRoll.get(id).positions);
    const frame=head?'Head':bodyDist<.72*worldDist && (bodyDist<75 || bodyDist<.5*worldDist) && !ref.worldPattern.test(source)?'Body':'World';
    let axes;
    const eye=/^eye_([LR])_/.exec(source);
    if(ref.web){
      // The generic solver explicitly labels layers. IDs need not be English.
      // Bake the rapid opacity ramp of the procedurally generated plates too.
      const open=/^(iris|lash|lid|sclera)$/.test(l.role)&&l.side?'Eye'+l.side+'Open':
        /^(mouth|cavity)$/.test(l.role)?'MouthOpenY':null;
      if(open){
        const ramp=open==='MouthOpenY'?[.01,.035,.065,.095,.12]:[.002,.02,.035,.05,.07,.10,.16,.22,.28,.34];
        const spec=specs.get('Param'+open);
        const keys=[...new Set([...curveKeys(spec,2),...ramp.filter(k=>k>spec.min&&k<spec.max)])].sort((a,b)=>a-b);
        axes=[axis(open,keys),axis('MouthForm')];
      }else axes=head?fineHead:torso;
    }else if(eye && !source.endsWith('_tear_drop')) axes=[axis('Eye'+eye[1]+'Open',curveKeys(specs.get('ParamEye'+eye[1]+'Open'),2)),axis('Eye'+eye[1]+'Smile')];
    else if(source.startsWith('mouth_')) axes=[axis('MouthOpenY',curveKeys(specs.get('ParamMouthOpenY'),2)),axis('MouthForm')];
    else if(head) axes=fineHead;
    else axes=torso;
    const group=ref.accessories.head.has(source)?'Head':ref.accessories.body.has(source)?'Body':null;
    const parentPart=group?'Part_'+group+'Accessories':'Part_'+(l.group??'Layers');
    const parentDeformer=group?'D_'+group+'Accessories_'+frame:(frame==='World'?null:'D_'+frame+'_Roll');
    const mask=l.clipBy||l.inverseClipBy;
    const mesh={id,textureNo:l.atlas,uvs:l.mesh.uvs,indices:l.mesh.tris,parentPart,parentDeformer,
      blendMode:l.blend||'normal',doubleSided:true,invertedMask:!!l.inverseClipBy,masks:l.maskIds??(mask?[mask]:[]),
      normalAxes:axes,keyforms:[],blendshapes:[]};
    return {id,mesh,head,frame,normals:new Set(axes.map(a=>a.paramId)),idx:i};
  }
  function poolWriter() {
    let floats=0;
    const chunks=[],zeros=new Map();
    function store(a) {
      const off=floats;
      floats+=a.length;chunks.push(a);return off;
    }
    function zero(size){
      if(!zeros.has(size)) zeros.set(size,store(new Float32Array(size)));
      return zeros.get(size);
    }
    function write(file){
      const fd=fs.openSync(file,'w');
      try {for(const a of chunks) fs.writeFileSync(fd,Buffer.from(a.buffer,a.byteOffset,a.byteLength));}
      finally {fs.closeSync(fd);}
    }
    return {store,zero,write};
  }
  const pool=poolWriter();
  // Caching all vertex coordinates of all poses costs hundreds of MB. Normal
  // grid requests are dispatched once per pose and only the selected mesh data
  // is retained; the much smaller family of shared probes is cached separately.
  const key=p=>Object.entries(p).filter(([k,v])=>v!==specs.get(k).default)
    .sort(([k],[l])=>k.localeCompare(l)).map(([k,v])=>k+'='+v).join(',');
  const samples=new Map();
  const probe=p=>{
    const id=key(p);
    if(!samples.has(id)) samples.set(id,ref.sample(p));
    return samples.get(id);
  };
  const neutral=probe({}), state0=headState({});
  const rollInput={ParamAngleZ:specs.get('ParamAngleZ').max};
  const bodyInput={ParamBodyAngleZ:specs.get('ParamBodyAngleZ').max, ParamBodyLeanZ:specs.get('ParamBodyLeanZ').max};
  const bodyProbe={body0:bodyState({}),body1:bodyState(bodyInput),bodyRoll:probe(bodyInput)};
  const items=ref.prepared.layers.map((l,i)=>setupMesh(ref,l,i,{neutral,roll:probe(rollInput),...bodyProbe},state0,headState(rollInput)));
  console.log('[bake] D_Body_Roll children:',items.filter(it=>it.frame==='Body').map(it=>it.id).join(' '));
  const rotations=getRotations(ref.rig).filter(d=>!d.id.includes('Accessories_') || items.some(it=>it.mesh.parentDeformer===d.id));
  const [headTable,bodyTable]=rotations;
  // Encode how an off-centre pivot moves when roll and translation act together.
  // This common motion belongs once on the native frame for every child.
  function frameProducts(table, exact){
    const primary=table.blendshapes.slice();
    for(const driver of primary.map(s=>s.paramId)){
      for(const parameter of ['ParamBodyAngleX','ParamBodyAngleY','ParamBodyAngleZ','ParamBodyLeanZ','ParamBreath']){
        if(parameter===driver || primary.findIndex(s=>s.paramId===parameter)>=0 &&
           primary.findIndex(s=>s.paramId===parameter)<primary.findIndex(s=>s.paramId===driver)) continue;
        const other=specs.get(parameter), keys=driver==='ParamBodyLeanZ'||driver==='ParamBreath'?specs.get(driver).keys:
          specs.get(driver).keys.flatMap((v,i,a)=>i?[(a[i-1]+v)/2,v]:[v]);
        for(const value of other.keys.filter(v=>v!==other.default)){
          const deltas=keys.map(k=>{
            const pair=exact({[driver]:k,[parameter]:value});
            const along=exact({[driver]:k}), across=exact({[parameter]:value});
            const rest=exact({});
            return subState(subState(pair,along),subState(across,rest));
          });
          if(!deltas.some(d=>Math.hypot(d.ox,d.oy)*CANVAS.ppu>.025)) continue;
          table.blendshapes.push({paramId:driver,keys,baseKeyIdx:keys.indexOf(specs.get(driver).default),deltas,
            constraints:[{paramId:parameter,keys:other.keys,weights:other.keys.map(k=>+(k===value))}]});
        }
      }
    }
  }
  frameProducts(headTable,headState); frameProducts(bodyTable,bodyState);
  const baseHeadShapes=headTable.blendshapes.slice();
  const baseBodyShapes=bodyTable.blendshapes.slice();
  const parentStates=p=>({Head:nativeState(p,headTable,baseHeadShapes), Body:nativeState(p,bodyTable,baseBodyShapes),World:null});
  // Put rigid travel of the omitted yaw/pitch family on a normal rotation grid.
  // A mesh then needs only the elastic residual of that family and its own grid.
  for(const it of items){
    const axes=it.mesh.normalAxes;
    const hasHead=axes.some(a=>a.paramId==='ParamAngleX');
    if(ref.worldPattern.test(it.id)) continue;
    let auxAxes=hasHead?torso:fineHead;
    const parentId=it.mesh.parentDeformer;
    const base=localPositions(neutral.get(it.id).positions,parentStates({})[it.frame]);
    const center=(v)=>{
      let x=0,y=0;
      for(let i=0;i<v.length;i+=2){x+=v[i];y+=v[i+1];}
      return [2*x/v.length,2*y/v.length];
    };
    const [cx,cy]=center(base);
    function fit(input){
      const ps=parentStates(input)[it.frame];
      const v=localPositions(probe(input).get(it.id).positions,ps), [ox,oy]=center(v);
      let dot=0,cross=0,norm=0;
      for(let i=0;i<v.length;i+=2){
        const x=base[i]-cx,y=base[i+1]-cy;
        dot+=x*(v[i]-ox)+y*(v[i+1]-oy);
        cross+=x*(v[i+1]-oy)-y*(v[i]-ox);
        norm+=x*x+y*y;
      }
      return {ox,oy,angle:Math.atan2(cross,dot)*180/Math.PI,scale:norm?Math.hypot(dot,cross)/norm:1,opacity:1};
    }
    // Select the geometry grid by how much *non-rigid* motion remains after
    // the similarity fit. A crossed normal grid is expensive on wide sleeves.
    // Head diagonals usually have a larger elastic residual than torso pitch.
    function elasticScore(family){
      const [ax,ay]=family;
      const xs=[ax.keys[0],ax.keys.at(-1)], ys=[ay.keys[0],ay.keys.at(-1)];
      let score=0;
      for(const x of xs)for(const y of ys){
        const input={[ax.paramId]:x,[ay.paramId]:y},state=fit(input);
        const points=localPositions(probe(input).get(it.id).positions,parentStates(input)[it.frame]);
        const a=state.angle*Math.PI/180,c=state.scale*Math.cos(a),s=state.scale*Math.sin(a);
        let peak=0;
        for(let i=0;i<base.length;i+=2){
          const dx=base[i]-cx,dy=base[i+1]-cy;
          peak=Math.max(peak,Math.hypot(points[i]-(state.ox+c*dx-s*dy),points[i+1]-(state.oy+s*dx+c*dy)));
        }
        score+=peak;
      }
      return score;
    }
    if(!hasHead && axes[0].paramId==='ParamBodyAngleX' && elasticScore(fineHead)*1.8>elasticScore(axes) && ref.prepared.layers[it.idx].metalSheen===undefined){
      auxAxes=axes; it.mesh.normalAxes=fineHead;
      it.normals=new Set(fineHead.map(a=>a.paramId));
    }
    const rest={...identity,ox:cx,oy:cy};
    const node={id:'D_Local_'+it.idx,parentPart:it.mesh.parentPart,parentDeformer:parentId,baseAngle:0,
      normalAxes:auxAxes,keyforms:Array.from(grid(auxAxes),fit),blendshapes:[]};
    const drives=[['ParamBodyAngleZ',bodyRollKeys],['ParamAngleZ',span('ParamAngleZ',4)],['ParamBodyLeanZ',span('ParamBodyLeanZ',1)]];
    for(const spec of PARAMETERS.filter(s=>s.id.startsWith('ParamPhys'))){
      if(spec.keys.some(value=>maxDistance(neutral.get(it.id).positions,probe({[spec.id]:value}).get(it.id).positions)>2))
        drives.push([spec.id,curveKeys(spec,8)]);
    }
    for(const [paramId,keys] of drives){
      const deltas=keys.map(k=>subState(fit({[paramId]:k}),rest));
      if(deltas.some((d,i)=>i && Math.abs(d.angle-deltas[i-1].angle)>180))continue;
      if(deltas.some(d=>Math.hypot(d.ox,d.oy)*CANVAS.ppu>1 || Math.abs(d.angle)>.5 || Math.abs(d.scale)>.005))
        node.blendshapes.push({paramId,keys,baseKeyIdx:keys.indexOf(0),deltas});
    }
    if(!node.blendshapes.length && node.keyforms.every(d=>Math.hypot(d.ox-cx,d.oy-cy)*CANVAS.ppu<.05 && Math.abs(d.angle)<.01 && Math.abs(d.scale-1)<.0001)) continue;
    it.aux=node; it.mesh.parentDeformer=node.id; rotations.push(node);
  }
  function meshLocal(it,p,world,parents){
    const pos=localPositions(world,parents[it.frame]);
    if(!it.aux)return pos;
    const state=nativeState(p,it.aux,it.aux.blendshapes);
    const rad=state.angle*Math.PI/180, c=Math.cos(rad)/state.scale, s=Math.sin(rad)/state.scale;
    for(let i=0;i<pos.length;i+=2){
      const x=pos[i]-state.ox,y=pos[i+1]-state.oy;
      pos[i]=x*c+y*s;pos[i+1]=-x*s+y*c;
    }
    return pos;
  }
  // Sample nonlinear body pitch and yaw on the native grid. Extra knots cost no per-frame
  // BlendShape binding and are shared across the other axis of this mesh.
  for(const it of items){
    it.mesh.normalAxes=it.mesh.normalAxes.map(ax=>{
      if(!['ParamBodyAngleX','ParamBodyAngleY','ParamAngleX','ParamAngleY'].includes(ax.paramId)) return ax;
      const candidates=[];
      for(let j=1;j<ax.keys.length;j++){
        const a=ax.keys[j-1],b=ax.keys[j];
        for(let k=0;k<4;k++) candidates.push(a+(b-a)*k/4);
      }
      candidates.push(ax.keys.at(-1));
      const rows=candidates.map(v=>{
        const p={[ax.paramId]:v}, w=probe(p).get(it.id);
        return {pos:meshLocal(it,p,w.positions,parentStates(p)),opacity:w.opacity,drawOrder:w.drawOrder};
      });
      const keep=simplifyKeys(candidates,0,(i,a,b,t)=>interpolationError(rows[i],rows[a],rows[b],t),isFaceCore(it.id)?.35:.75);
      return {paramId:ax.paramId,keys:[...new Set([...ax.keys,...keep.map(i=>candidates[i])])].sort((a,b)=>a-b)};
    });
  }
  const families={};
  for(const item of items)(families[JSON.stringify(item.mesh.normalAxes)]??=[]).push(item);
  console.log('[bake] '+items.length+' meshes, '+items.filter(it=>it.head).length+' D_Head_Roll children, '+Object.keys(families).length+' normal grids');
  const jobs=new Map();
  for(const group of Object.values(families)){
    let idx=0;
    for(const p of grid(group[0].mesh.normalAxes)){
      const k=key(p);
      if(!jobs.has(k)) jobs.set(k,{p,assign:[]});
      jobs.get(k).assign.push({group,idx:idx++});
    }
  }
  for(const [k,{p,assign}] of jobs){
    const sample=samples.get(k)??ref.sample(p),parents=parentStates(p);
    for(const {group,idx} of assign) for(const it of group){
      const {positions,opacity,drawOrder}=sample.get(it.id);
      it.mesh.keyforms[idx]={posOff:pool.store(meshLocal(it,p,positions,parents)),opacity,drawOrder};
    }
  }
  const localCache=new Map();
  function weights(keys,value){
    if(value<=keys[0]) return [[0,1]];
    for(let i=1;i<keys.length;i++) if(value<=keys[i]){
      const t=(value-keys[i-1])/(keys[i]-keys[i-1]);
      return [[i-1,1-t],[i,t]];
    }
    return [[keys.length-1,1]];
  }
  function nativeState(p,table,shapes){
    const s={...zeroState};
    function add(row,w) {for(const k of Object.keys(s)) s[k]+=row[k]*w;}
    const [x,y]=table.normalAxes;
    for(const [i,wx] of weights(x.keys,p[x.paramId]??specs.get(x.paramId).default))
      for(const [j,wy] of weights(y.keys,p[y.paramId]??specs.get(y.paramId).default)) add(table.keyforms[i+j*x.keys.length],wx*wy);
    for(const bs of shapes){
      const value=p[bs.paramId]??specs.get(bs.paramId).default;
      if(value===bs.keys[bs.baseKeyIdx]) continue;
      let gain=1;
      for(const c of bs.constraints??[]){
        gain=Math.min(gain,weights(c.keys,p[c.paramId]??specs.get(c.paramId).default)
          .reduce((sum,[i,w])=>sum+c.weights[i]*w,0));
      }
      if(gain) for(const [i,w] of weights(bs.keys,value)) add(bs.deltas[i],w*gain);
    }
    return s;
  }
  const nativeHead=p=>nativeState(p,headTable,baseHeadShapes);

  function locals(p) {
    const k=key(p);
    if(!localCache.has(k)){
      const sample=probe(p),parents=parentStates(p);
      localCache.set(k,items.map(it=>{
        const v=sample.get(it.id);
        return {pos:meshLocal(it,p,v.positions,parents),op:v.opacity,order:v.drawOrder};
      }));
    }
    return localCache.get(k);
  }
  const baseline=locals({});
  function difference(plus,minus,plus2,minus2) {
    const pos=new Float32Array(plus.pos.length);
    let max=0;
    for(let i=0;i<pos.length;i+=2) {
      for(let j=i;j<i+2;j++) pos[j]=plus.pos[j]-minus.pos[j]+(plus2?plus2.pos[j]-minus2.pos[j]:0);
      max=Math.max(max,Math.hypot(pos[i],pos[i+1]));
    }
    const opacity=plus.op-minus.op+(plus2?plus2.op-minus2.op:0);
    const drawOrder=plus.order-minus.order+(plus2?plus2.order-minus2.order:0);
    return {pos,opacity,drawOrder,peak:max*CANVAS.ppu};
  }
  const significant=(d,it)=>d.peak>posTol(it.id) || Math.abs(d.opacity)>opTol(it.id) || Math.abs(d.drawOrder)>=1;
  const stored=d=>({posOff:pool.store(d.pos),opacity:d.opacity,drawOrder:d.drawOrder});
  for(const spec of PARAMETERS.filter(p=>p.type==='blendshape'&&p.id!=='ParamAccessoryHide')){
    const keys=spec.id==='ParamAngleZ'?span('ParamAngleZ',4):
      spec.id==='ParamBodyAngleZ'?bodyRollKeys:curveKeys(spec,spec.id.startsWith('ParamPhys')?8:4);
    const poses=keys.map(v=>locals({[spec.id]:v}));
    for(const it of items){
      const deltas=poses.map(s=>difference(s[it.idx],baseline[it.idx]));
      if(!deltas.some(d=>significant(d,it))) continue;
      // Use the declared three keys when the source's residual is linear;
      // gravity-swinging hair and neck/collar bridges need curvature samples.
      const indices=keys.length===spec.keys.length?keys.map((_,i)=>i):
        simplifyKeys(keys,spec.default,(i,a,b,t)=>interpolationError(deltas[i],deltas[a],deltas[b],t),isFaceCore(it.id)?.25:.60);
      const ks=indices.map(i=>keys[i]);
      it.mesh.blendshapes.push({paramId:spec.id,keys:ks,baseKeyIdx:ks.indexOf(spec.default),deltas:indices.map(i=>stored(deltas[i]))});
    }
  }

  // The Studio jaw and eyelids respond to controls outside their Cubism
  // normal grids. Author those independent responses as sparse native shapes
  // with Cubism BlendShape Weight Limits. Two complementary bindings supply
  // constant unit gain for the entire accessory selector range.
  let supplemental=0;
  function emitConstrained(it,delta,constraints){
    const d=stored(delta),z={posOff:pool.zero(delta.pos.length),opacity:0,drawOrder:0};
    for(const baseKeyIdx of [0,1]){
      it.mesh.blendshapes.push({paramId:specs.has('ParamAccessoryHide')?'ParamAccessoryHide':'ParamBreath',keys:[0,1],baseKeyIdx,constraints,
        deltas:baseKeyIdx===0?[z,d]:[d,z]});
    }
    supplemental++;
  }
  function segments(spec) {
    const i=spec.keys.indexOf(spec.default);
    const out=[];
    for(const dir of [-1,1]){
      for(let j=i+dir;j>=0&&j<spec.keys.length;j+=dir){
        const a=spec.keys[j-dir],b=spec.keys[j];
        out.push({a,b,constraint:{paramId:spec.id,keys:[Math.min(a,b),Math.max(a,b)],weights:dir>0?[0,1]:[1,0]}});
      }
    }
    return out;
  }
  const normal=PARAMETERS.filter(p=>p.type==='normal');
  const coupled=[['MouthOpenY','MouthForm'],['EyeLOpen','EyeLSmile'],['EyeROpen','EyeRSmile'],
    ['EyeLSmile','EyeRSmile'],['AngleX','AngleY'],['BodyAngleX','BodyAngleY']];
  for(const [s,t] of coupled){
    const a=specs.get('Param'+s), b=specs.get('Param'+t);
    if(!a||!b)continue;
    const targets=items.filter(it=>!(it.normals.has(a.id)&&it.normals.has(b.id)));
    for(const u of segments(a)) for(const v of segments(b)){
      const corner=(x,y)=>locals({[a.id]:x,[b.id]:y});
      const hi=corner(u.b,v.b), loX=corner(u.a,v.b), loY=corner(u.b,v.a), origin=corner(u.a,v.a);
      for(const it of targets){
        const i=it.idx;
        const delta=difference(hi[i],loX[i],origin[i],loY[i]);
        if(significant(delta,it))emitConstrained(it,delta,[u.constraint,v.constraint]);
      }
    }
  }
  // Measure each omitted normal control directly relative to its neutral vertex
  // positions. This avoids compounding pruned segment differences and adding
  // midpoint curvature twice. Each spatial direction has one native weight curve.
  for(const spec of normal){
    const divisions=spec.id==='ParamBodyAngleX'?16:['ParamAngleX','ParamAngleY'].includes(spec.id)?4:2;
    const keys=curveKeys(spec,divisions);
    const poses=keys.map(value=>locals({[spec.id]:value}));
    for(const it of items.filter(it=>!it.normals.has(spec.id))){
      const paramId=spec.id,n=it.mesh.uvs.length,budget=posTol(it.id),alphaScale=budget/opTol(it.id);
      const rows=poses.map(p=>{
        const d=difference(p[it.idx],baseline[it.idx]),row=new Float64Array(n+2);
        for(let j=0;j<n;j++)row[j]=d.pos[j]*CANVAS.ppu;
        row[n]=d.opacity*alphaScale;row[n+1]=d.drawOrder;
        return row;
      });
      const peak=row=>{
        let max=Math.max(Math.abs(row[n]),Math.abs(row[n+1]));
        for(let i=0;i<n;i+=2)max=Math.max(max,Math.hypot(row[i],row[i+1]));
        return max;
      };
      for(;;){
        const errors=rows.map(peak), worst=errors.indexOf(Math.max(...errors));
        if(errors[worst]<=budget)break;
        const basis=rows[worst].slice();
        const denom=basis.reduce((sum,v)=>sum+v*v,0);
        const gains=rows.map((row,i)=>{
          const projection=i===worst?1:Math.max(0,Math.min(1,row.reduce((sum,v,j)=>sum+v*basis[j],0)/denom));
          for(let j=0;j<row.length;j++)row[j]-=basis[j]*projection;
          return projection;
        });
        const pos=Float32Array.from(basis.subarray(0,n),v=>v/CANVAS.ppu);
        const d={pos,peak:errors[worst],opacity:basis[n]/alphaScale,drawOrder:basis[n+1]};
        emitConstrained(it,d,[{paramId,keys,weights:gains}]);
      }
    }
  }
  // Secondary-pose couplings measured across the full control domain. Using
  // the actual blendshape channel as driver and one hat-shaped weight limit
  // gives a bilinear tensor product for mixed roll, lean and spring motion.
  let products=0;
  function mixed(driver,keys,parameter,otherKeys,filter){
    const targets=items.filter(filter);
    if(!targets.length || !specs.has(driver) || !specs.has(parameter) || keys.length<2 || otherKeys.length<2)return;
    const dataset=new Map(targets.map(it=>[it,[]]));
    const frameCorrections=[];
    const face=items.find(it=>it.id===ref.headRefLayerId);
    for(let j=0;j<otherKeys.length;j++){
      const v=otherKeys[j];
      const base=locals({[parameter]:v}),anchor=baseline;
      const rows=keys.map(u=>[locals({[driver]:u,[parameter]:v}),locals({[driver]:u})]);
      // Use the common cranial displacement once on its RotationDeformer.
      // Subtract the same vector from all of its child keyforms before
      // sparsifying. Local residuals still capture elastic head accessories.
      const common=rows.map(([full,single],k)=>{
        if(!face)return {x:0,y:0,state:zeroState};
        const ref=difference(full[face.idx],single[face.idx],anchor[face.idx],base[face.idx]);
        let x=0,y=0;
        for(let i=0;i<ref.pos.length;i+=2){x+=ref.pos[i];y+=ref.pos[i+1];}
        x*=2/ref.pos.length;y*=2/ref.pos.length;
        if(!dataset.has(face) || face.aux) x=y=0;
        const h=nativeHead({[driver]:keys[k],[parameter]:v}),a=h.angle*Math.PI/180;
        return {x,y,state:{...zeroState,ox:h.scale*(x*Math.cos(a)-y*Math.sin(a)),oy:h.scale*(x*Math.sin(a)+y*Math.cos(a))}};
      });
      frameCorrections.push(common);
      for(const it of targets){
        const idx=it.idx;
        const ds=rows.map(([full,single],k)=>{
          const d=difference(full[idx],single[idx],anchor[idx],base[idx]);
          if(it.head){
            let {x,y}=common[k];
            if(it.aux && (x||y)){
              const p={[driver]:keys[k],[parameter]:v},h=nativeState(p,it.aux,it.aux.blendshapes);
              const a=h.angle*Math.PI/180,c=Math.cos(a)/h.scale,s=Math.sin(a)/h.scale;
              [x,y]=[c*x+s*y,-s*x+c*y];
            }
            for(let i=0;i<d.pos.length;i+=2){d.pos[i]-=x;d.pos[i+1]-=y;}
          }
          return d;
        });
        const attachment=it.aux;
        if(attachment && v!==specs.get(parameter).default){
          const fitted=ds.map((d,k)=>{
            const input={[driver]:keys[k],[parameter]:v};
            const state=nativeState(input,attachment,attachment.blendshapes);
            return fitMixedFrame(rows[k][0][idx].pos,d.pos,state);
          });
          const limit=driver.startsWith('ParamPhys')?.8:isFaceCore(it.id)?1.2:2.8;
          if(ds.some(d=>positionError(d.pos)>limit) && fitted.every(f=>positionError(f.residual)<=limit)){
            attachment.blendshapes.push({paramId:driver,keys,baseKeyIdx:keys.indexOf(specs.get(driver).default),
              deltas:fitted.map(f=>f.state),constraints:[{paramId:parameter,keys:otherKeys,weights:otherKeys.map(x=>+(x===v))}]});
            ds.forEach((d,k)=>{d.pos=fitted[k].residual;});
          }
        }
        dataset.get(it).push(ds);
      }
    }
    function hat(keySet,j) {
      const v=keySet[j], slice=keySet.slice(Math.max(0,j-1),Math.min(keySet.length,j+2));
      return {paramId:parameter,keys:slice,weights:slice.map(x=>x===v?1:0)};
    }
    for(let j=0;j<otherKeys.length;j++){
      const ds=frameCorrections[j];
      if(!ds.some(c=>Math.hypot(c.state.ox,c.state.oy)*CANVAS.ppu>.04))continue;
      headTable.blendshapes.push({paramId:driver,keys,baseKeyIdx:keys.indexOf(specs.get(driver).default),
        constraints:[hat(otherKeys,j)],deltas:ds.map(c=>c.state)});
    }
    for(const it of targets){
      const ds=dataset.get(it);
      const outer=simplifyKeys(otherKeys,specs.get(parameter).default,
        (j,a,b,t)=>Math.max(...keys.map((_,k)=>interpolationError(ds[j][k],ds[a][k],ds[b][k],t))),isFaceCore(it.id)?1.5:2.2);
      const outerKeys=outer.map(j=>otherKeys[j]);
      const tolerance=driver.startsWith('ParamPhys')?.8:isFaceCore(it.id)?1.2:2.8;
      // One native weight curve can serve multiple outer intervals whenever
      // their entire inner displacement curves are proportional.
      const residual=outer.map(j=>ds[j].map(d=>({...d,pos:d.pos.slice()})));
      const magnitude=row=>Math.max(...row.map(d=>Math.max(positionError(d.pos),Math.abs(d.opacity)*200,Math.abs(d.drawOrder)*100)));
      for(;;){
        const peaks=residual.map(magnitude), idx=peaks.indexOf(Math.max(...peaks));
        if(peaks[idx]<=tolerance)break;
        const basis=residual[idx].map(d=>({...d,pos:d.pos.slice()}));
        let norm=0;
        for(const d of basis)for(const v of d.pos)norm+=v*v;
        const gains=residual.map((row,i)=>{
          let dot=0;
          for(let k=0;k<keys.length;k++)for(let l=0;l<row[k].pos.length;l++)dot+=row[k].pos[l]*basis[k].pos[l];
          const gain=i===idx?1:norm?Math.max(0,Math.min(1,dot/norm)):0;
          if(gain)for(let k=0;k<keys.length;k++){
            for(let l=0;l<row[k].pos.length;l++)row[k].pos[l]-=gain*basis[k].pos[l];
            row[k].opacity-=gain*basis[k].opacity;
            row[k].drawOrder-=gain*basis[k].drawOrder;
          }
          return gain;
        });
        const inner=simplifyKeys(keys,specs.get(driver).default,(k,a,b,t)=>interpolationError(basis[k],basis[a],basis[b],t),
          driver.startsWith('ParamPhys')?.8:isFaceCore(it.id)?1.2:1.8);
        const retained=inner.map(k=>keys[k]);
        it.mesh.blendshapes.push({paramId:driver,keys:retained,baseKeyIdx:retained.indexOf(specs.get(driver).default),
          constraints:[{paramId:parameter,keys:outerKeys,weights:gains}],deltas:inner.map(k=>stored(basis[k]))});
        products++;
      }
    }
  }
  const all=()=>true;
  const yawKeys=span('ParamBodyAngleX',2),rollKeys=span('ParamBodyAngleZ',2),leanKeys=span('ParamBodyLeanZ',1);
  mixed('ParamBodyAngleZ',rollKeys,'ParamBodyAngleX',yawKeys,all);
  mixed('ParamBodyLeanZ',leanKeys,'ParamBodyAngleX',yawKeys,all);
  mixed('ParamBodyAngleZ',rollKeys,'ParamBodyAngleY',span('ParamBodyAngleY',1),all);
  mixed('ParamBodyAngleZ',rollKeys,'ParamBodyLeanZ',leanKeys,all);
  mixed('ParamAngleZ',span('ParamAngleZ',2),'ParamAngleX',span('ParamAngleX',2),all);
  mixed('ParamAngleZ',span('ParamAngleZ',2),'ParamAngleY',span('ParamAngleY',1),all);
  mixed('ParamAngleZ',span('ParamAngleZ',1),'ParamBodyAngleX',span('ParamBodyAngleX',1),all);
  // Unparented neck/upper-arm bridges and long tail strands follow both
  // cervical and thoracic pivots. These rotations and lean do not commute.
  const bridge=it=>!it.head;
  mixed('ParamAngleZ',span('ParamAngleZ',1),'ParamBodyAngleZ',span('ParamBodyAngleZ',1),bridge);
  mixed('ParamAngleZ',span('ParamAngleZ',1),'ParamBodyLeanZ',leanKeys,bridge);
  mixed('ParamBodyLeanZ',leanKeys,'ParamAngleX',span('ParamAngleX',1),bridge);
  mixed('ParamBodyLeanZ',leanKeys,'ParamAngleY',span('ParamAngleY',1),bridge);
  for(const side of ['L','R']){
    const tail=it=>it.id.startsWith('twintail_'+side+'_');
    const tailKeys=[-1,-.5,0,.5,1];
    mixed('ParamPhysTwinTail'+side+'1',tailKeys,'ParamPhysTwinTail'+side+'2',tailKeys,tail);
  }
  console.log('[bake] '+products+' joint roll, lean and secondary-motion bindings');
  const parts=[{id:'Part_Root',parent:null}, ...[...ref.prepared.groups.map(g=>g.id),...['Head','Body'].filter(g=>ref.accessories[g.toLowerCase()].size).map(g=>g+'Accessories')]
    .map(id=>({id:'Part_'+id,parent:'Part_Root'}))];

  const spec={canvas:CANVAS,parameters:PARAMETERS,parts,rotations,meshes:items.map(i=>i.mesh)};
  if(ref.web){
    spec.webStudio=true;
    spec.glues=ref.rig.binding.skeleton?.glues??[];
  }
  // A locked axis contributes its only keyform with unit weight.
  for(const node of [...rotations,...spec.meshes]){
    node.normalAxes=node.normalAxes.filter(axis=>axis.keys.length>1);
    node.blendshapes=node.blendshapes.filter(shape=>shape.keys.length>1);
  }
  pool.write(prefix+'.pos.bin');
  fs.writeFileSync(prefix+'.baked.json',JSON.stringify(spec));
  console.log('[bake] '+jobs.size+' shared normal poses; '+supplemental+' sparse coupled controls; '+spec.parameters.length+' parameters.');
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  const options=optionsFromCLI();
  const reference=await createVtsReference(options);
  bake(reference,options);
  if(!options.skip){
    const {bakePresetCorrectives}=await import('./bake_preset_correctives.mjs');
    bakePresetCorrectives(reference,options);
  }
}
