// Replay two named mouse targets against the actual baked geometry, with
// Web-generated hair controls. No VTube Studio instance, port or API access.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, WORK, studioParams } from './solver_reference.mjs';
import { evalCore } from './native_core.mjs';
import { CommercialLive2DPhysics } from '../src/engine/physics.js';

const read = name=>JSON.parse(fs.readFileSync(name,'utf8'));
const sha = file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const model = path.join(ROOT,'export/vts/kouhai_v3/kouhai_v3');
const moc = model+'.moc3';
const physicsFile = model+'.physics3.json';
const physics = read(physicsFile);
const config = read(path.join(ROOT,'vts_pipeline/mouse-profile.json'));
const info = JSON.parse(evalCore('info',moc));
const {drawables,parameters} = info;
const channels = new Map(parameters.map(p=>[p.id,p]));
const links = ['BangsX','BangsY','HimeL','HimeR','BraidL','BraidR',
  'TwinTailL1','TwinTailL2','TwinTailR1','TwinTailR2','HairRibbon'];
assert.equal(physics.PhysicsSettings.length,18);
assert.equal(physics.Meta.Fps,60);
assert.equal(physics.Meta.VertexCount,46);
for (const key of links) {
  const group = physics.PhysicsSettings.find(p=>p.Id==='Physics'+key);
  assert.equal(group.Vertices.length,2,key);
  assert.equal(group.Output.length,1);
  const output = group.Output[0];
  assert.equal(output.VertexIndex,1);
  assert.equal(output.Destination.Id,'ParamPhys'+key);
  assert.ok(channels.has(output.Destination.Id));
  assert.equal(group.Input.reduce((sum,p)=>sum+p.Weight,0),100);
  assert.ok(group.Input.every(p=>channels.has(p.Source.Id)));
  const v = group.Vertices[1];
  assert.ok(v.Radius>0 && v.Delay>0 && v.Mobility>0 && v.Acceleration>0 && output.Scale>0);
}
for (const side of ['L','R']) {
  const tails = physics.PhysicsSettings.filter(p=>p.Id.startsWith('PhysicsTwinTail'+side));
  assert.equal(tails.length,2);
  assert.ok(tails[0].Vertices[1].Radius < tails[1].Vertices[1].Radius);
}

// Two 30 Hz target sequences. Values reproduce the project's mouse exercise,
// including the stop at 7 s. These are targets, without VTS input smoothing.
function smooth(t) {
  const marks = [[0,0],[.55,0],[1,-.88],[1.9,-.88],[2.38,.88],[3.68,.88],[4,0]];
  for (let i=1;i<marks.length;i++) {
    const [a,x] = marks[i-1], [b,y] = marks[i];
    if (t<=b) return x+(y-x)*(.5-.5*Math.cos(Math.PI*(t-a)/(b-a)));
  }
  return t<7?-.86*Math.sin(2*Math.PI*(t-4)):0;
}
function rapid(t) {
  if(t<.55)return 0;
  if(t<2.55)return .42*Math.sin(Math.PI*(t-.55));
  if(t<4.55)return Math.sin(4*Math.PI*(t-2.55));
  return t<5.5?1:t<6.5?-1:t<7?1:0;
}
const clamp = n=>Math.max(-1,Math.min(1,n));
const mean = a=>a.reduce((s,x)=>s+x,0)/a.length;
const round = n=>+n.toFixed(5);
function targets(x) {
  const raw = {MousePositionX:x, MousePositionY:0, EyeOpenLeft:1, EyeOpenRight:1, MouthOpen:0, MouthSmile:.5};
  const mapped = {};
  for (const row of config.ParameterSettings) {
    if (!Object.hasOwn(raw,row.Input)) continue;
    const t=(raw[row.Input]-row.InputRangeLower)/(row.InputRangeUpper-row.InputRangeLower);
    const blend=Math.min(1,Math.max(0,t));
    mapped[row.OutputLive2D]=row.OutputRangeLower+blend*(row.OutputRangeUpper-row.OutputRangeLower);
  }
  return mapped;
}
function extract(state) {
  const values={
    BangsX:mean(state.bangs.map(p=>p.x)), BangsY:mean(state.bangs.map(p=>p.y)),
    HairRibbon:mean([state.hairRibbonL,state.hairRibbonR])
  };
  for (const side of ['L','R']) {
    const strands=state['tt'+side];
    values['Hime'+side]=state['hime'+side].at(-1);
    values['Braid'+side]=state['braid'+side].at(-1);
    values['TwinTail'+side+'1']=mean(strands.map(a=>a[0]));
    values['TwinTail'+side+'2']=mean(strands.map(a=>a.at(-1)));
  }
  return Object.fromEntries(Object.entries(values).map(([key,val])=>['ParamPhys'+key,clamp(val)]));
}
const groups = {
  locks:/^(?:hime_lock_|bang_outer_|bang_inner_|side_braid_)/,
  tails:/^twintail_[LR]_strand_/
};
const posePath=path.join(WORK,'hair-poses.txt'),binPath=path.join(WORK,'hair-eval.bin');
const n=drawables.length;
const stride=n*9+drawables.reduce((sum,d)=>sum+d.verts*8,0);
function evaluatePairs(pairs) {
  const poses=pairs.flat();
  fs.writeFileSync(posePath,poses.map(p=>Object.entries(p).map(([k,v])=>k+'='+v).join('\n')).join('\n---\n'));
  const status=JSON.parse(evalCore('eval',moc,posePath,binPath));
  assert.equal(status.poses,poses.length);
  const bytes=fs.readFileSync(binPath),base=12+4*n;
  assert.equal(bytes.length,base+stride*poses.length);
  return pairs.map((_,index)=>{
    const peaks={locks:0,tails:0};
    let at=base+2*index*stride+n*9;
    for (const d of drawables) {
      const key=Object.keys(groups).find(k=>groups[k].test(d.id));
      if (key) for(let j=0;j<d.verts;j++){
        const k=at+8*j;
        const dx=bytes.readFloatLE(k)-bytes.readFloatLE(k+stride);
        const dy=bytes.readFloatLE(k+4)-bytes.readFloatLE(k+4+stride);
        peaks[key]=Math.max(peaks[key],Math.hypot(dx,dy)*info.canvas.ppu);
      }
      at+=d.verts*8;
    }
    assert.ok(Object.values(peaks).every(Number.isFinite));
    return peaks;
  });
}
const report = {modelSha256:sha(moc), physicsSha256:sha(physicsFile), independentLinks:links,
  method:'Mouse target replay using Web spring outputs. PurismCore evaluates each pose twice with and without the 11 hair channels. This does not emulate the VTS physics integrator or camera smoothing.',
  units:'Maximum vertex distance in native canvas pixels between each pair.',
  fps:30, stopSeconds:7, sequences:{}};
for(const exercise of [smooth,rapid]){
  const simulator=new CommercialLive2DPhysics();
  simulator.resetNeutral();
  const poses=[];
  for (let frame=0;frame<286;frame++) {
    const base=targets(exercise(frame/30));
    const hair=extract(simulator.update(studioParams(base),1/30));
    for(const [key,v] of Object.entries(hair)) assert.ok(Number.isFinite(v) && channels.has(key));
    poses.push([base,{...base,...hair}]);
  }
  const rows=[];
  for(let i=0;i<poses.length;i+=24) rows.push(...evaluatePairs(poses.slice(i,i+24)));
  const summary={frames:rows.length};
  for(const key of Object.keys(groups)){
    const vals=rows.map(r=>r[key]);
    const peak=Math.max(...vals);
    assert.ok(peak>1,'Missing deformation in '+key);
    summary[key]={peakPx:round(peak),peakFrame:vals.indexOf(peak),lastHalfSecondMaxPx:round(Math.max(...vals.slice(-15)))};
  }
  report.sequences[exercise.name]=summary;
}
fs.writeFileSync(path.join(WORK,'hair-motion.json'),JSON.stringify(report,null,2)+'\n');
console.log('Hair controls:',links.length,'independent native groups, 572 paired offline motion samples');
