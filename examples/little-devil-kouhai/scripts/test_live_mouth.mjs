// Run from the model root with node scripts/test_live_mouth.mjs.
import assert from 'node:assert/strict';
import { loadModel } from './inspect_pixel.mjs';
import { checkMeshJacobian } from '../src/engine/deformer-3d.js';

const { solve, layers } = await loadModel();
const face = layers.get('face_skin_base');
const painted = ['mouth_form_U_O_shape', 'mouth_form_I_grin', 'mouth_expr_laugh', 'mouth_form_pout'];
const area = (m) => checkMeshJacobian(m.basePos, m.curPos, m.tris, 0);
const stats = { samples: 0, visibleMeshes: 0, inversions: 0, maxFaceShiftPx: 0, maxFaceShiftY: 0 };
const leakedPreset = { laughWeight: 1, mouthHandoff: { family: 'mouth_form_I_grin', opening: 1 } };

function check(pose) {
  const draw = solve(pose);
  const opacity = id => draw.find(layer => layer.id === id)?.opacity ?? 0;
  for (const id of painted) assert.equal(opacity(id), 0, id);
  const shut = opacity('mouth_closed_smirk_line'), open = opacity('mouth_cavity_mask');
  assert(Math.abs(open + shut - 1) < 1e-6, 'missing or doubled mouth');
  if (!pose.tongueOut && pose.mouthOpen === 0) assert.equal(shut, 1);
  if (pose.mouthOpen > 0.052) assert.equal(open, 1);
  for (const item of draw) {
    if (!item.id.startsWith('mouth_') || item.opacity < 0.01 || !item.visible) continue;
    const layer = layers.get(item.id);
    assert(layer.curPos.every(Number.isFinite));
    const flips = area(layer).invertedCount;
    stats.inversions += flips;
    assert.equal(flips, 0, item.id + ' ' + JSON.stringify(pose));
    stats.visibleMeshes++;
  }
  stats.samples++;
  return opacity;
}

for (const angleX of [-42, 0, 42]) for (const angleY of [-38, 0, 38]) {
  for (const mouthForm of [-0.65, 0, 0.68]) {
    const pose = { liveSpeech: true, angleX, angleY, mouthForm, ...leakedPreset };
    check({ ...pose, mouthOpen: 0 });
    const rest = face.curPos.slice();
    for (const mouthOpen of [0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.17, 0.3, 0.42, 0.54, 0.62, 1, 0]) {
      check({ ...pose, mouthOpen });
      for (let i = 0; i < rest.length; i += 2) {
        const dx = face.curPos[i] - rest[i], dy = face.curPos[i+1] - rest[i+1];
        stats.maxFaceShiftPx = Math.max(stats.maxFaceShiftPx, Math.hypot(dx, dy));
        stats.maxFaceShiftY = Math.max(stats.maxFaceShiftY, Math.abs(dy));
      }
    }
    assert.deepEqual(face.curPos, rest, 'face has not settled after closing');
  }
  const tongue = check({ liveSpeech: 1, angleX, angleY, tongueOut: 1, mouthOpen: 0, mouthX: 0.42 });
  assert.equal(tongue('mouth_tongue_blep'), 1);
  for (const mouthOpen of [0.03, 0.13, 0.45]) {
    for (const k of [-1, 1]) check({ liveSpeech: 1, angleX, angleY, angleZ: k * 30,
      mouthOpen, mouthMood: k, mouthForm: k * 0.62, mouthShrug: k * 0.4, cheekPuff: 0.5 });
  }
}
assert(stats.maxFaceShiftPx < 4.1);
assert(stats.visibleMeshes > stats.samples);
const laugh = { mouthOpen: 0.48, mouthForm: 0.30, laughWeight: 1 };
const normal = solve(laugh);
assert(normal.some(item => item.id === 'mouth_expr_laugh' && item.opacity > 0.99));
assert.deepEqual(normal, solve({ ...laugh, liveSpeech: false }));
console.log(JSON.stringify(stats, null, 2));
