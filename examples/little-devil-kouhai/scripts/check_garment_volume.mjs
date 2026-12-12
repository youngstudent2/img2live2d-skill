import { loadModel, neutral } from './inspect_pixel.mjs';
import { buildMotionFrames, applyMotionPose } from '../src/engine/expression-regression.js';
import { CommercialLive2DPhysics } from '../src/engine/physics.js';
import { checkMeshJacobian } from '../src/engine/deformer-3d.js';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';

const root = fileURLToPath(new URL('..', import.meta.url));
const before = process.argv[2] ? await prepare(process.argv[2]) : null;
const after = await prepare(root);
const physics = new CommercialLive2DPhysics();
const zero = physics.getNeutralState();
const { headPivot, waistPivot, shoulderL, shoulderR } = after.rig.anchors;
const span = 0.27 * (shoulderR[0] - shoulderL[0]);
const row = headPivot[1] + 0.45 * (waistPivot[1] - headPivot[1]);
const [bx, by, bw, bh] = after.layers.get('chest_bow_knot').def.bbox;
const axis = [];
const checks = { samples: 0, headLayers: 0, maxHeadDrift: 0, maxNeutralDrift: 0, maxBroochDrift: 0, bowInversions: 0 };
// The back collar sits in the rear-hair draw group but follows the sailor collar.
const unchanged = [...after.layers.keys()].filter(id => id !== 'back_collar_inner' && /^(01|07|08|09|10)_/.test(after.layers.get(id).def.group));
checks.headLayers = unchanged.length;

async function prepare(directory) {
  const model = await loadModel(path.resolve(directory));
  const { CommercialRigSolver } = await import(pathToFileURL(path.resolve(directory, 'src/engine/rig-solver.js')));
  return { ...model, solver: new CommercialRigSolver(model.rig, { layers: model.layers }) };
}
function drift(a, b) {
  const p = a.curPos, q = b.curPos;
  assert.equal(p.length, q.length);
  let max = 0;
  for (let k = 0; k < p.length; k += 2) {
    const dx = p[k] - q[k], dy = p[k+1] - q[k+1];
    max = Math.max(max, dx*dx + dy*dy);
  }
  return Math.sqrt(max);
}
function station(model, id, x, y) {
  const m = model.layers.get(id);
  const p = model.inspector.sampleLayerAt({ ...m, curPos: m.basePos, localUV: m.curPos }, x, y);
  assert.ok(p.hit, id + ' missing at ' + [x, y]);
  return [p.localU, p.localV];
}
function measure(model) {
  const shirt = 'shirt_torso_base';
  const [l, c, r] = [-1,0,1].map(i => station(model, shirt, waistPivot[0] + i * span, row)[0]);
  const knot = station(model, 'chest_bow_knot', bx + bw/2, by + bh/2);
  const behind = station(model, shirt, bx + bw/2, by + bh/2);
  const round = n => Number(n.toFixed(2));
  return { leftWidth: round(c-l), rightWidth: round(r-c), totalWidth: round(r-l),
    bowDx: round(knot[0] - behind[0]), bowDy: round(knot[1] - behind[1]) };
}
function step(params, state, rest = false) {
  after.solver.solve(params, state);
  checks.samples++;
  const knot = after.layers.get('chest_bow_knot');
  const metal = after.layers.get('chest_bow_brooch_bat_heart');
  checks.maxBroochDrift = Math.max(checks.maxBroochDrift, drift(knot, metal));
  for (const [id, m] of after.layers) {
    if (!id.startsWith('chest_bow_')) continue;
    const { invertedCount } = checkMeshJacobian(m.basePos, m.curPos, m.tris);
    checks.bowInversions += invertedCount;
  }
  if (!before) return;
  before.solver.solve(params, state);
  const key = rest ? 'maxNeutralDrift' : 'maxHeadDrift';
  for (const id of (rest ? after.layers.keys() : unchanged)) {
    checks[key] = Math.max(checks[key], drift(before.layers.get(id), after.layers.get(id)));
  }
}
for (const [x,y] of [[0,0],[-28,0],[-14,0],[14,0],[28,0],[0,-22],[0,22]]) {
  step({ ...neutral, bodyAngleX: x, bodyAngleY: y }, zero, !x && !y);
  const sample = { x, y, before: before && measure(before), after: measure(after) };
  axis.push(sample);
}
physics.resetNeutral();
for (const frame of buildMotionFrames({ fps: 30 })) {
  const pose = applyMotionPose(neutral, frame);
  step(pose, physics.update(pose, 1 / 30));
}
for (const bodyAngleX of [-28, 0, 28]) for (const bodyAngleY of [-22, 0, 22])
  for (const bodyAngleZ of [-24, 0, 24]) for (const bodyLeanZ of [-1, 1])
    step({ ...neutral, bodyAngleX, bodyAngleY, bodyAngleZ, bodyLeanZ,
      angleX: bodyAngleX * 1.5, angleY: bodyAngleY * 38/22, angleZ: bodyAngleZ * 38/24 }, zero);
console.log(JSON.stringify({ checks, axis }, null, 2));
assert.equal(checks.maxBroochDrift, 0);
assert.equal(checks.bowInversions, 0);
assert.equal(checks.maxHeadDrift, 0);
assert.equal(checks.maxNeutralDrift, 0);
for (const { x, y, after: p } of axis) {
  if (x) {
    assert.ok(x * (p.leftWidth - p.rightWidth) > 0, 'Incorrect far side at ' + x);
    assert.ok(x * p.bowDx > 0, 'Bow behind blouse at ' + x);
  }
  if (y) assert.ok(y * p.bowDy < 0, 'Pitch sign at ' + y);
}
