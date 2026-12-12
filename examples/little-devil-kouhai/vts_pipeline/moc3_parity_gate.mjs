// Purism ABI v5 runtime vs. world-space CommercialRigSolver samples, in canvas pixels.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evalCore } from './native_core.mjs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { createReference } from './solver_reference.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const work = path.join(root, 'vts_pipeline/work');
const dir = path.join(root, 'export/vts/kouhai_v3');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const model = read(path.join(dir, 'kouhai_v3.model3.json'));
const moc = path.join(dir, model.FileReferences.Moc);
const harness = (...args) => JSON.parse(evalCore(...args));
const info = harness('info', moc);
const { width, height, originX, originY, ppu } = info.canvas;
assert.deepEqual([width, height, originX, originY, ppu], [2304, 3456, 1152, 1728, 1728]);
assert.equal(info.mocVersion, 5);
const { drawables, parameters } = info;
const param = new Map(parameters.map(p => [p.id, p]));
const idIndex = new Map(drawables.map((d, i) => [d.id, i]));
assert.equal(idIndex.size, 265);
assert.equal(param.size, 48);
const reference = createReference();
assert.deepEqual(new Set(reference.prepared.layers.map(d => d.id)), new Set(idIndex.keys()));

// Core = all face, brow, eye, mouth, torso, arms, skirt/waist and leg layers.
// Use source groups for body coverage, including accessories and clothing inside those groups.
const core = new Set(reference.prepared.layers.filter(d =>
  /^(?:0[3-6]_)/.test(d.group) || /^(?:face|eye|brow|mouth)_/.test(d.id)
).map(d => d.id));
const armTorsoIds=new Set(reference.prepared.layers.filter(l=>/^0[56]_/.test(l.group)).map(l=>l.id));
const studio = fs.readFileSync(path.join(root, 'src/ui/studio.js'), 'utf8');
function literal(name, end) {
  const start = studio.indexOf('const ' + name + ' = ');
  assert.ok(start >= 0, 'Missing Studio declaration ' + name);
  const stop = studio.indexOf(end, start);
  assert.ok(stop > start);
  return studio.slice(start, stop + end.length);
}
const presets = runInNewContext(literal('BASE_EXPR_ZERO', '\n};') + '\n' + literal('EXPRESSIONS', '\n};') + '\nEXPRESSIONS');
const heads = new Set(runInNewContext(literal('HEAD_ACCESSORY_IDS', '\n];') + '\nHEAD_ACCESSORY_IDS'));
const bodies = new Set(runInNewContext(literal('BODY_ACCESSORY_IDS', '\n];') + '\nBODY_ACCESSORY_IDS'));
const sourceIds = new Map(reference.prepared.layers.map(d => [d.id, d.sourceLayerId]));
const mapping = { eyeOpenL: 'ParamEyeLOpen', eyeOpenR: 'ParamEyeROpen', mouthOpen: 'ParamMouthOpenY' };
function studioInputs(expr) {
  const p = { ParamEyeLSmile: expr.eyeSmileL ?? expr.eyeSmile, ParamEyeRSmile: expr.eyeSmileR ?? expr.eyeSmile };
  for (const [key, val] of Object.entries(expr)) {
    if (!key.startsWith('eyeSmile') && key !== 'laughWeight' && key !== 'jawDamping') p[mapping[key] ?? 'Param' + key[0].toUpperCase() + key.slice(1)] = val;
  }
  return p;
}
function expressionInputs(name) {
  const exp = model.FileReferences.Expressions.find(e => path.basename(e.File) === name + '.exp3.json');
  assert.ok(exp, 'Missing expression ' + name);
  const output = {};
  for (const entry of read(path.join(dir, exp.File)).Parameters) {
    assert.ok(param.has(entry.Id), 'Unknown expression parameter ' + entry.Id);
    const initial = param.get(entry.Id).def;
    const mode = entry.Blend ?? 'Add';
    assert.ok(['Add','VTS_Add','Multiply','Overwrite'].includes(mode));
    output[entry.Id] = mode === 'Add' || mode === 'VTS_Add' ? initial + entry.Value : mode === 'Multiply' ? initial * entry.Value : entry.Value;
  }
  return output;
}

const poses = [];
function add(name, inputs, limit, scope = 'core', extra = {}) {
  poses.push({ name, inputs, refInputs: inputs, limit, scope, ...extra });
}
add('Neutral', {}, 0.05, 'all', { opLimit: 0.002 });
for (const [key, values] of Object.entries({
  AngleX: [-42, 42], AngleY: [-38, 38], AngleZ: [-38, -19, 38],
  BodyAngleX: [-28, 28], BodyAngleY: [-22, 22], BodyAngleZ: [-24, 24], BodyLeanZ: [-1, 1]
})) {
  for (const v of values) add(key + ' ' + v, { ['Param' + key]: v }, 1.5, 'visible', {faceLimit:1});
}
for(const [paramId,extent] of [['ParamAngleX',42],['ParamAngleY',38],['ParamAngleZ',38],['ParamBodyAngleX',28],['ParamBodyAngleY',22],['ParamBodyAngleZ',24],['ParamBodyLeanZ',1]]){
  for(const fraction of [-.75,-.5,-.25,.25,.5,.75]){
    add('Sweep '+paramId.slice(5)+' '+(extent*fraction),{[paramId]:extent*fraction},1.5,'visible',{faceLimit:1});
  }
}
for(const p of parameters.filter(p=>!/^Param(?:Angle[XYZ]|BodyAngle[XYZ]|BodyLeanZ|AccessoryHide)$/.test(p.id))){
  for(const v of [...new Set([p.min,p.max,(p.min+p.def)/2,(p.max+p.def)/2])].filter(v=>Math.abs(v-p.def)>.0001)){
    add('Single '+p.id.slice(5)+' '+Number(v.toFixed(3)),{[p.id]:v},1.5,'visible',{faceLimit:1});
  }
}
for (const x of [-42, 42]) for (const y of [-38, 38]) {
  add('Diagonal ' + x + '/' + y, { ParamAngleX: x, ParamAngleY: y }, 2, 'visible');
}
for (const [name,x,y] of [['TR',1,1],['TL',-1,1],['BR',1,-1],['BL',-1,-1]]) {
  add('Cursor '+name, {ParamAngleX:40*x, ParamAngleY:34*y, ParamAngleZ:-18*x,
    ParamBodyAngleX:24*x, ParamBodyAngleY:16*y, ParamBodyAngleZ:-16*x}, null, 'armTorso');
}
for(const [x,y] of [[.35,.7],[-.7,.35],[.75,-.6],[-.35,-.8]]) {
  add('Cursor interior '+x+'/'+y,{ParamAngleX:40*x,ParamAngleY:34*y,ParamAngleZ:-18*x,
    ParamBodyAngleX:24*x,ParamBodyAngleY:16*y,ParamBodyAngleZ:-16*x},null,'visible');
}
add('Isolated wink', { ParamEyeROpen: 0 }, 1);
add('Isolated blink', { ParamEyeROpen: 0, ParamEyeLOpen: 0 }, 1);
add('Smile closed', { ParamEyeROpen: 0, ParamEyeLOpen: 0, ParamEyeLSmile: 1, ParamEyeRSmile: 1 }, 1);
for (const [name, open, form] of [['A', 1, 0.25], ['I', 0.6, 1], ['U/O', 0.6, -1]]) {
  add('Isolated vowel ' + name, {ParamMouthOpenY:open, ParamMouthForm:form}, 1);
}
for (const name of Object.keys(presets)) {
  const expected = studioInputs(presets[name]);
  const inputs = expressionInputs(name);
  for (const [id, v] of Object.entries(expected)) {
    assert.ok(param.has(id) && Math.abs((inputs[id] ?? param.get(id).def) - v) < 1e-5,
      'Expression ' + name + ' does not reproduce Studio value for ' + id);
  }
  for (const hide of [0,1,2,3]) {
    const title = 'Studio ' + name + (hide ? ' + hide ' + hide : '');
    add(title, {...inputs, ParamAccessoryHide:inputs.ParamAccessoryHide + hide}, 1.5, 'visible', {
      refInputs:expected, faceLimit:1, hide, laughWeight:presets[name].laughWeight, jawDamping:presets[name].jawDamping
    });
  }
}
const phys = parameters.filter(p => p.id.startsWith('ParamPhys'));
assert.equal(phys.length, 18);
add('Peak Physics3 outputs', Object.fromEntries(phys.map((p, i) => [p.id, i % 2 === 0 ? p.max : p.min])));
for (const [hide, exp] of [[1,'hide_head_acc'], [2,'hide_body_acc'], [3,null]]) {
  const drives = {ParamAngleX:42, ParamBodyAngleX:28};
  const selector = exp ? expressionInputs(exp) : {ParamAccessoryHide:hide};
  assert.equal(selector.ParamAccessoryHide, hide);
  add('Accessory hide ' + hide, {...drives, ...selector}, null, 'visible', {refInputs:drives, hide});
}
// Continuous sampled geometry. The Core evaluates the baked controls, not VTS's particle integrator.
for (let frame = 0; frame <= 60; frame++) {
  const t = 2 * Math.PI * frame / 60;
  add('Roll sequence ' + frame, {ParamAngleZ: 30 * Math.sin(t)}, 1.5, 'visible', {faceLimit:1});
  add('Yaw sequence ' + frame, {ParamAngleX: 42 * Math.sin(t)}, 1.5, 'visible', {faceLimit:1});
  add('Lock sequence ' + frame, {ParamAngleZ: 15 * Math.sin(t),
    ParamPhysHimeL: -.12 * Math.cos(t), ParamPhysHimeR: -.12 * Math.cos(t-.08)}, null, 'visible');
}
add('Tracking left/up', {ParamAngleX:-14.6, ParamAngleY:9.2, ParamAngleZ:6.4, ParamBodyAngleX:8.5,
  ParamBodyAngleY:-4.1, ParamEyeLOpen:.69, ParamEyeROpen:.78, ParamEyeLSmile:.28, ParamEyeRSmile:.31,
  ParamEyeBallX:.33, ParamMouthOpenY:.47, ParamMouthForm:.54, ParamBrowRY:.15});
add('Tracking right/down', {ParamAngleX:24.5, ParamAngleY:-12.2, ParamAngleZ:-15.5, ParamBodyAngleX:-13,
  ParamBodyAngleY:6.4, ParamBodyAngleZ:-5.5, ParamBodyLeanZ:.26, ParamEyeLOpen:.91, ParamEyeROpen:.61,
  ParamEyeBallY:-.35, ParamMouthOpenY:.37, ParamMouthForm:-.44});
add('Tracking shoulder turn', {ParamAngleX:-30.1, ParamAngleY:-15.5, ParamAngleZ:17.6, ParamBodyAngleX:16.3,
  ParamBodyAngleY:12.6, ParamBodyAngleZ:-7.2, ParamEyeLOpen:.35, ParamEyeROpen:.93, ParamEyeRSmile:.39,
  ParamMouthOpenY:.52, ParamMouthForm:.15, ParamBreath:.32});
// Additional, independent coverage for gaps between the authored keys.
const tracking = process.argv.includes('--tracking-diagnostics');
if (tracking) {
  poses.length = 0;
  for (let tick=-112; tick<=112; tick++) {
    add('Torso '+tick/4, {ParamBodyAngleX:tick/4}, null, 'visible');
  }
  for (const gain of [.25,.5,.75]) for (let f=0;f<32;f++) {
    const t=f*2*Math.PI/32;
    const x=gain*Math.sin(t), y=gain*.65*Math.sin(t*2+.14), z=gain*.55*Math.sin(t+.4);
    // Native face profile mapping with synchronized head and torso targets.
    // No smoothing, eye/mouth tracking, spring outputs or camera samples.
    add('Paired '+gain+' '+f, {
      ParamAngleX:40*x, ParamAngleY:34*y, ParamAngleZ:30*z,
      ParamBodyAngleX:24*x, ParamBodyAngleY:16*y, ParamBodyAngleZ:18*z
    }, null, 'visible');
  }
}
for (const p of poses) for (const [id, value] of Object.entries(p.inputs)) {
  const spec = param.get(id);
  assert.ok(spec && Number.isFinite(value) && value >= spec.min - 1e-6 && value <= spec.max + 1e-6, p.name + ': ' + id);
}

fs.mkdirSync(work, {recursive:true});
const prefix=tracking?'kouhai_v3.tracking_':'kouhai_v3.parity_';
const posesFile = path.join(work,prefix+'poses.txt');
const binFile = path.join(work,prefix+'eval.bin');
fs.writeFileSync(posesFile, poses.map(p => Object.entries(p.inputs).map(([k,v]) => k+'='+v).join('\n')).join('\n---\n'));
const evalInfo = harness('eval', moc, posesFile, binFile);
assert.ok(evalInfo.ok && evalInfo.poses === poses.length && evalInfo.drawables === drawables.length);
const data = fs.readFileSync(binFile);
const n = drawables.length;
assert.equal(data.toString('ascii',0,4),'PEVL');
assert.equal(data.readUInt32LE(4), poses.length);
assert.equal(data.readUInt32LE(8), n);
let offset = 12;
for (const d of drawables) { assert.equal(data.readInt32LE(offset), d.verts); offset += 4; }
const failures = [];
const posesReport = [];
function summarize(errors) {
  assert.ok(errors.length);
  errors.sort((a,b) => a-b);
  return { vertices:errors.length, max:errors.at(-1), p95:errors[Math.ceil(0.95*errors.length)-1] };
}
for (const pose of poses) {
  const expected = reference.sample(pose.refInputs, pose.laughWeight, pose.jawDamping);
  assert.equal(expected.size,n);
  const frame = offset;
  offset += n*9; // opacities, render order, dynamic flags
  const visible = [], coreVisible = [], all = [];
  const byMesh = [];
  let maxOp = 0, worstOp = null, hiddenMax = 0, hiddenLayers = 0;
  for (let i=0; i<n; i++) {
    const d=drawables[i], ref=expected.get(d.id);
    assert.ok(ref && ref.positions.length === d.verts*2, 'Reference topology ' + d.id);
    const source=sourceIds.get(d.id);
    const hidden = Boolean((pose.hide & 1) && heads.has(source) || (pose.hide & 2) && bodies.has(source));
    const actual=data.readFloatLE(frame+i*4);
    const wanted=hidden ? 0 : ref.opacity;
    assert.ok(Number.isFinite(actual) && Number.isFinite(wanted), 'Non-finite opacity ' + d.id);
    const opError=Math.abs(actual-wanted);
    if (opError > maxOp) { maxOp=opError; worstOp=d.id; }
    if (hidden) { hiddenLayers++; hiddenMax = Math.max(hiddenMax, Math.abs(actual)); }
    // Union visibility catches a mesh that vanished unexpectedly in either runtime.
    const isVisible = Math.max(actual,wanted) > 0.001;
    let max=0, worstVertex=0;
    for (let k=0; k<d.verts; k++) {
      const x=data.readFloatLE(offset)*ppu+originX;
      const y=originY-data.readFloatLE(offset+4)*ppu;
      offset+=8;
      const err=Math.hypot(x-ref.positions[k*2],y-ref.positions[k*2+1]);
      assert.ok(Number.isFinite(err), 'Non-finite vertex ' + d.id + '[' + k + ']');
      all.push(err);
      if (isVisible) { visible.push(err); if (core.has(d.id)) coreVisible.push(err); }
      if (err>max) { max=err; worstVertex=k; }
    }
    byMesh.push({id:d.id, max, worstVertex, visible:isVisible, core:core.has(d.id), opacityError:opError});
  }
  const metrics={all:summarize(all), visible:summarize(visible), core:summarize(coreVisible)};
  for (const [group,filter] of Object.entries({
    face:m=>/^(?:face_|eye_|brow_|mouth_)/.test(m.id),
    sideLocks:m=>/^(?:hime_lock|bang_outer|bang_inner|side_braid)_/.test(m.id),
    wrists:m=>/^arm_[LR]_hand_behind$/.test(m.id),
    armTorso:m=>armTorsoIds.has(m.id)
  })) {
    const visibleGroup=byMesh.filter(m=>m.visible && filter(m)).sort((a,b)=>b.max-a.max);
    metrics[group]={max:visibleGroup[0]?.max ?? 0, worst:visibleGroup[0]?.id ?? null};
  }
  const ranked=byMesh.sort((a,b)=>b.max-a.max);
  const result={name:pose.name, inputs:pose.inputs, metrics, maxOpacity:maxOp, worstOpacityMesh:worstOp,
    hands:['L','R'].map(side=>{
      const id='arm_'+side+'_hand_behind';
      return {id, actual:data.readFloatLE(frame+idIndex.get(id)*4), web:expected.get(id).opacity};
    }),
    worstVisible:ranked.filter(m=>m.visible).slice(0,8), worstCore:ranked.filter(m=>m.visible && m.core).slice(0,8),
    limit:pose.limit ?? null, scope:pose.scope, opacityLimit:pose.opLimit ?? null};
  const errors=[];
  if (pose.limit != null && metrics[pose.scope].max>pose.limit) errors.push('vertex > '+pose.limit+'px');
  if (pose.faceLimit != null && metrics.face.max>pose.faceLimit) errors.push('face > '+pose.faceLimit+'px');
  if (pose.scope==='armTorso' && metrics.armTorso.max>=15) errors.push('arm/torso >= 15px');
  if (pose.opLimit != null && maxOp>pose.opLimit) errors.push('opacity > '+pose.opLimit);
  if (pose.hide && (hiddenMax>0.002 || !hiddenLayers)) errors.push('accessory opacity '+hiddenMax);
  if (pose.hide) Object.assign(result,{hiddenLayers, hiddenMax});
  const yaw=pose.inputs.ParamAngleX ?? 0;
  if (pose.name === 'Neutral' || (Math.abs(yaw)>=21 && Object.keys(pose.inputs).length===1)) {
    const order=id => data.readInt32LE(frame+n*4+4*idIndex.get(id));
    for (const side of ['L','R']) {
      const id='earring_'+side+'_spade_heart';
      const behind=expected.get(id).drawOrder<expected.get('face_skin_base').drawOrder;
      if ((order(id)<order('face_skin_base'))!==behind) errors.push(side+' earring order');
    }
  }
  if (errors.length) failures.push(pose.name+': '+errors.join(', '));
  result.errors=errors;
  posesReport.push(result);
  console.log(pose.name.padEnd(24)+' visible max/p95 '+metrics.visible.max.toFixed(4)+'/'+metrics.visible.p95.toFixed(4)+
    ' px; core '+metrics.core.max.toFixed(4)+'/'+metrics.core.p95.toFixed(4)+' px; max opacity '+maxOp.toFixed(5)+
    '; face '+metrics.face.max.toFixed(4)+'; arm/torso '+metrics.armTorso.max.toFixed(4)+'; worst '+result.worstVisible[0].id+(errors.length?'  FAIL '+errors.join(', '):''));
}
assert.equal(offset,data.length);
const report={modelSha256:createHash('sha256').update(fs.readFileSync(moc)).digest('hex'), canvas:info.canvas,
  poses:posesReport, visible:'max(source opacity, runtime opacity) > 0.001', coreDrawableIds:[...core], failures};
const out=path.join(work,prefix+'report.json');
fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
console.log('Layer 2: '+poses.length+' poses, '+failures.length+' failures. '+out);
if (failures.length) process.exitCode=1;
