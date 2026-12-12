import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Cubism3DHeadDeformer, WarpDeformer2D, synthesizeCorners,
  checkMeshJacobian, guardPositiveJacobian } from '../src/engine/deformer-3d.js';
import { BlendShapeDrawOrderController, createDefaultHeadOcclusionRules } from '../src/engine/blendshape-order.js';
import { MeshGlueSystem } from '../src/engine/mesh-glue.js';
import { CapsuleCollider2D, DeclarativeChainPhysics } from '../src/engine/chain-physics.js';

const rig = JSON.parse(readFileSync(new URL('../assets/rig_v3.json', import.meta.url), 'utf8'));
const DEG = Math.PI / 180;
const fmt = n => n.toFixed(6);
const span = values => Math.max(...values) - Math.min(...values);
const distance = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
function near(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} expected ${expected} ± ${tolerance}`);
}
function mesh(id) {
  const def = rig.layers.find(l => l.id === id);
  assert.ok(def, id);
  return { id, def, basePos: Float32Array.from(def.mesh.verts), curPos: Float32Array.from(def.mesh.verts),
    tris: Uint32Array.from(def.mesh.tris), vCount: def.mesh.verts.length / 2 };
}

function testHead() {
  const { def, basePos, curPos, tris, vCount } = mesh('face_skin_base');
  const c = { faceCenter: rig.anchors.faceCenter, faceBBox: def.bbox };
  const head = new Cubism3DHeadDeformer(c);
  const vertices = Array.from({ length: vCount }, (_, i) => [basePos[2*i], basePos[2*i+1]]);
  for (const [x, y] of vertices) {
    const p = head.projectDelta(x, y, 0, 0);
    assert.deepEqual([p.dx, p.dy, p.scale, p.x, p.y], [0, 0, 1, x, y]);
  }
  console.log(`Head rest: ${vCount} vertices, ${tris.length/3} triangles, max drift 0.000000 px`);
  function project(yaw, pitch) {
    vertices.forEach(([x, y], i) => curPos.set(head.projectPoint(x, y, yaw*DEG, pitch*DEG), 2*i));
    return checkMeshJacobian(basePos, curPos, tris);
  }
  for (const yaw of [-42, 42]) for (const pitch of [-38, 38]) {
    const j = project(yaw, pitch);
    assert.ok(j.passed, JSON.stringify({ yaw, pitch, ...j }));
    console.log(`Head yaw ${yaw}, pitch ${pitch}: inverted ${j.invertedCount}, collapsed ${j.collapsedCount}, min ratio ${fmt(j.minRatio)}`);
  }
  for (const yaw of [-42, -21, 0, 21, 42]) for (const pitch of [-38, -19, 0, 19, 38]) {
    assert.ok(project(yaw, pitch).passed, `interior pose ${yaw}/${pitch}`);
  }
  const band = (low, high) => vertices.filter(([, y]) => {
    const v = (y - def.bbox[1]) / def.bbox[3];
    return v >= low && v <= high;
  });
  const jaw = band(0.82, 0.92), forehead = band(0.10, 0.19);
  assert.ok(jaw.length > 1 && forehead.length > 1);
  const jawWidth = span(jaw.map(([x]) => x));
  const jawDown = span(jaw.map(p => head.projectDelta(...p, 0, -38*DEG).x));
  const taper = 100 * (1-jawDown/jawWidth);
  assert.ok(taper >= 6 && taper <= 22);
  const rollback = Math.min(...forehead.map(p => head.projectDelta(...p, 0, 38*DEG).dy));
  assert.ok(rollback > 5);
  head.setConfig({ foreheadRollback: 0, chinPitchTaper: 0 });
  assert.ok(span(jaw.map(p => head.projectDelta(...p, 0, -38*DEG).x)) > jawDown);
  assert.ok(Math.min(...forehead.map(p => head.projectDelta(...p, 0, 38*DEG).dy)) < rollback);
  console.log(`Jaw (${jaw.length} vertices): ${fmt(jawWidth)} -> ${fmt(jawDown)} px, taper ${fmt(taper)}%; forehead (${forehead.length} vertices): min dy +${fmt(rollback)} px`);

  // Reference SO(3) and perspective with only the rigid transform active.
  const [cx, cy] = c.faceCenter, x = cx+70, y = cy+55, a = 0.47, b = -0.31;
  const z0 = head.evalSurfaceZ(x, y, 0.8), relZ = z0 + 160;
  near(head.evalSurfaceZ(cx-70, y, 0.8), z0);
  near(head.evalSurfaceZ(x, y, 1.6), 2*z0);
  const zp = Math.sin(b)*55 + Math.cos(b)*relZ;
  const z = -160 - Math.sin(a)*70 + Math.cos(a)*zp;
  const focal = 2400/(0.35+0.28*1.4), scale = (focal-z0)/(focal-z);
  const p = head.projectDelta(x, y, a, b, 0.8);
  near(p.z, z); near(p.scale, scale);
  near(p.x, cx + scale*(Math.cos(a)*70 + Math.sin(a)*zp));
  near(p.y, cy + scale*(Math.cos(b)*55 - Math.sin(b)*relZ));
  const grid = head.sampleDepthGrid(5, 4, a, b);
  assert.equal(grid.points.length, 20);
  for (const pt of grid.points) {
    assert.deepEqual([pt.x, pt.y], head.projectPoint(pt.bx, pt.by, a, b));
    assert.ok(pt.zNorm >= 0 && pt.zNorm <= 1);
  }
  head.setConfig({ enabled: false, ellipsoidDepth: 0 });
  assert.deepEqual(head.projectPoint(x, y, a, b), [x, y]);
  assert.ok(head.sampleDepthGrid().points.every(pt => pt.zNorm === 0));
  const auto = new Cubism3DHeadDeformer();
  auto.setConfig({ faceCenter: [95, 80], perspectiveStrength: 4 });
  assert.deepEqual(auto.getConfig().faceBBox, [-255, -370, 700, 900]);
  auto.getConfig().faceCenter[0] = -10;
  assert.equal(auto.getConfig().faceCenter[0], 95);
  assert.equal(auto.getConfig().perspectiveStrength, 1);
}

function testWarpAndJacobian() {
  const bbox = [10, 20, 100, 80];
  const parent = new WarpDeformer2D({ id: 'parent', bbox, cols: 2, rows: 2 });
  const child = new WarpDeformer2D({ id: 'child', bbox, cols: 2, rows: 2, parent });
  for (const pt of [[10, 20], [51.123456789, 68.321], [-10, 188]]) {
    assert.deepEqual(child.evalPoint(...pt), pt);
  }
  parent.setControlDelta(1, 0, 10, 0);
  parent.setControlDelta(1, 1, 10, 0);
  child.setControlPoint(1, 1, 130, 100);
  assert.deepEqual(child.getControlPoints()[3], [130, 100]);
  assert.deepEqual(child.evalPoint(60, 60), [70.5, 60]); // Local +5 then parent +5.5.
  child.reset(); parent.reset();
  assert.deepEqual(child.evalPoint(60, 60), [60, 60]);

  const n = [[4, 7], [6, 9]];
  const forms = { neutral: n, xPos: [[14, 7], [16, 9]], xNeg: [[-6, 7], [-4, 9]],
    yPos: [[4, 27], [6, 29]], yNeg: [[4, -13], [6, -11]] };
  assert.deepEqual(synthesizeCorners({ ...forms, nx: 0, ny: 0 }), n);
  for (const [nx, ny, key] of [[1,0,'xPos'], [-1,0,'xNeg'], [0,1,'yPos'], [0,-1,'yNeg']]) {
    assert.deepEqual(synthesizeCorners({ ...forms, nx, ny }), forms[key]);
  }
  const flat = Object.fromEntries(Object.entries(forms).map(([k, v]) => [k, Float32Array.from(v.flat())]));
  for (const nx of [-1, 1]) for (const ny of [-1, 1]) {
    const options = { nx, ny, diagShear: 0 };
    const pairs = synthesizeCorners({ ...forms, ...options });
    near(pairs[0][0], 4 + 10*nx/Math.SQRT2);
    near(pairs[0][1], 7 + 20*ny/Math.SQRT2);
    const typed = synthesizeCorners({ ...flat, ...options });
    assert.ok(typed instanceof Float32Array);
    assert.deepEqual(typed, Float32Array.from(pairs.flat()));
    assert.notEqual(synthesizeCorners({ ...forms, nx, ny })[0][0], pairs[0][0]);
  }
  const base = Float32Array.of(0,0, 10,0, 0,10, 50,50, 50,60, 60,50);
  const tris = [0,1,2, 3,4,5, 1,1,2]; // Mixed winding and a degenerate reference.
  const healthy = base.slice();
  healthy[0] = 1;
  const snapshot = healthy.slice();
  assert.equal(guardPositiveJacobian(base, healthy, tris).fixed, false);
  assert.deepEqual(healthy, snapshot);
  const cur = base.slice();
  cur[5] = -10;
  const bad = cur.slice();
  const impossible = guardPositiveJacobian(base, bad, tris, { pinnedVerts: [0,1,2] });
  assert.equal(impossible.after.passed, false);
  assert.deepEqual(bad, cur);
  const repaired = guardPositiveJacobian(base, cur, tris, { pinnedVerts: new Set([0,1]) });
  assert.equal(repaired.before.invertedCount, 1);
  assert.ok(repaired.fixed && repaired.after.passed);
  assert.deepEqual(cur.slice(0, 4), base.slice(0, 4));
  assert.deepEqual(cur.slice(6), base.slice(6));
  assert.equal(checkMeshJacobian(base, base, [0,0,0]).minRatio, 1);
  const collapsed = base.slice();
  collapsed[5] = 0.1;
  assert.equal(checkMeshJacobian(base, collapsed, tris).collapsedCount, 1);
  console.log(`Warp rest: 0.000000 px; flipped triangle: 1 -> ${repaired.after.invertedCount}, repaired ratio ${fmt(repaired.after.minRatio)}; healthy edits: 0`);
}

function testDrawOrder() {
  const rules = createDefaultHeadOcclusionRules();
  const controller = new BlendShapeDrawOrderController(rig.layers, rules);
  const real = rig.layers.map(d => ({ id: d.id, opacity: d.opacity ?? 1, clipBy: d.clipBy }));
  const ids = list => list.map(d => d.id);
  for (const yaw of [-0.149, 0, 0.149]) {
    const neutral = controller.apply(real, { dYaw: yaw });
    assert.equal(neutral.activeRules.length, 0);
    assert.equal(neutral.orderChanges.length, 0);
    assert.deepEqual(ids(neutral.drawList), ids(real));
  }
  assert.equal(controller.getBaseOrder(real[0].id), 0);
  assert.equal(controller.getBaseOrder(real.at(-1).id), 1000);
  // On the shipped rig both ears already sit behind skin. Also exercise a
  // front-to-back crossing, with the near side staying in front.
  const front = ['face_skin_base', ...rules.flatMap(rule => rule.targetLayers)];
  const crossing = new BlendShapeDrawOrderController(front, rules);
  for (const [side, yaw] of [['R', 0.85], ['L', -0.85]]) {
    const out = crossing.apply(front.map(id => ({ id })), { dYaw: yaw });
    const sorted = ids(out.drawList);
    const realOut = controller.apply(real, { dYaw: yaw });
    const realSorted = ids(realOut.drawList);
    for (const rule of rules) for (const id of rule.targetLayers) {
      const far = rule.id.includes(`_${side}_`);
      assert.equal(sorted.indexOf(id) < sorted.indexOf(front[0]), far);
      if (far) {
        assert.ok(realSorted.indexOf(id) < realSorted.indexOf(front[0]));
        assert.ok(realOut.drawList.find(d => d.id === id).drawOrder < controller.getBaseOrder(id));
      }
    }
    assert.equal(out.activeRules.length, 2);
  }
  const custom = createDefaultHeadOcclusionRules({ faceLayer: 'skin', ears: { R: ['jewel'] }, braids: { R: [] } });
  assert.deepEqual(custom.find(r => r.id === 'far_R_ear').targetLayers, ['jewel']);
  assert.ok(custom.every(r => r.behindLayer === 'skin'));
  const passes = [{ id: 'base', opacity: 0.8 }, { id: 'smile', opacity: 0.6, clipBy: 'mask' },
    { id: 'base', inverseClipBy: 'mask', opacity: 0.4 }];
  const original = structuredClone(passes);
  const mix = new BlendShapeDrawOrderController(['base', 'smile']);
  mix.setRules([{ id: 'expression', type: 'blendshape', layerId: 'smile', weightFn: c => c.w,
    muteLayers: ['base'], muteStrength: 0.5 }]);
  mix.addRule({ id: 'missing', type: 'blendshape', layerId: 'absent', weightFn: () => 1, muteLayers: ['base'] });
  assert.equal(mix.getRules().length, 2);
  const blended = mix.apply(passes, { w: 0.5 });
  assert.deepEqual(ids(blended.drawList), ids(passes));
  near(blended.drawList[0].opacity, 0.6); near(blended.drawList[1].opacity, 0.3);
  near(blended.drawList[2].opacity, 0.3);
  assert.equal(blended.drawList[2].inverseClipBy, 'mask');
  assert.deepEqual(passes, original);
  const rule = { id: 'raise', type: 'drawOrder', targetLayers: ['base', 'absent'], when: c => c.w, deltaOrder: 1000 };
  mix.setRules([rule, { ...rule, id: 'absolute', mode: 'override', threshold: 0.5 }]);
  assert.equal(mix.apply(passes, { w: 0.5 }).drawList[0].drawOrder, 500);
  const tied = mix.apply(passes, { w: 1 }).drawList;
  assert.ok(tied.every(d => d.drawOrder === 1000));
  assert.deepEqual(ids(tied), ids(passes));
  console.log(`Draw order: ${real.length} layers, 0 neutral changes; ±0.85 yaw: 5 far-side layers behind face per side; blend opacities 0.60/0.30/0.30`);
}

function testGlue() {
  const a = mesh('arm_R_upper_sleeve'), b = mesh('arm_R_forearm_sleeve');
  const binding = { id: 'cuff', layerA: a.id, layerB: b.id };
  const glue = new MeshGlueSystem(new Map([[a.id,a], [b.id,b]]), [binding, { ...binding, layerA: 'absent' }]);
  glue.prepare();
  const rest = glue.getDebugBands();
  assert.ok(rest.some(s => s.layer === a.id) && rest.some(s => s.layer === b.id));
  glue.apply();
  assert.deepEqual(a.curPos, a.basePos); assert.deepEqual(b.curPos, b.basePos);
  for (let i = 0; i < b.curPos.length; i += 2) b.curPos[i] += 25;
  // Subtract the rest-space offset of each correspondence, including feathered
  // outer-band vertices. Compare every binding, without filtering by weight.
  const slip = () => glue.getDebugBands().reduce((sum, p, i) => sum +
    Math.hypot(...p.from.map((n, axis) => n - p.to[axis] - rest[i].from[axis] + rest[i].to[axis])), 0) / rest.length;
  const before = slip();
  glue.apply();
  const after = slip(), reduction = 100 * (1-after/before);
  near(before, 25, 1e-5); assert.ok(reduction >= 70);
  console.log(`Sleeve glue: rest 0.000000 px; ${rest.length} correspondences, mean slip ${fmt(before)} -> ${fmt(after)} px (${fmt(reduction)}% reduction)`);
  for (const mode of ['A_to_B', 'B_to_A', 'bidirectional']) {
    const layer = (id, y) => ({ id, basePos: [0,y], curPos: [0,y] });
    const layers = { a: layer('a',0), b: layer('b',1) };
    const directed = new MeshGlueSystem(layers, [{ layerA: 'a', layerB: 'b', mode, seamBandPx: 2,
      weightCurve: 'linear', strength: 0.8 }]).prepare();
    layers.a.curPos[0] = 10;
    directed.apply();
    const expected = { A_to_B: [10,4], B_to_A: [6,0], bidirectional: [8,2] }[mode];
    near(layers.a.curPos[0], expected[0]); near(layers.b.curPos[0], expected[1]);
    assert.deepEqual([layers.a.curPos[1], layers.b.curPos[1]], [0,1]);
  }
  const src = { basePos: [0,0,10,0,0,10], curPos: [0,0,30,0,0,30], tris: [0,1,2] };
  const dst = { basePos: [2,3,100,100], curPos: [2,3,100,100] };
  new MeshGlueSystem({ src, dst }, [{ layerA: 'src', layerB: 'dst', mode: 'A_to_B', seamBandPx: 1 }])
    .prepare().apply();
  near(dst.curPos[0], 6); near(dst.curPos[1], 9);
  assert.deepEqual(dst.curPos.slice(2), [100,100]);
}

function testPhysics() {
  const cheek = new CapsuleCollider2D({ id: 'cheek', ax: 0, ay: 8, bx: 0, by: 18, radius: 3 });
  const config = { chains: [{ id: 'hair', links: 4 }, { id: 'lace', maxAngleRad: 0.3 }], colliders: [cheek] };
  const physics = new DeclarativeChainPhysics(config);
  const neutral = physics.getNeutralState(), input = { headAccel: 6, bodyAccel: 2, worldTiltRad: 0.5, windPhase: 1 };
  assert.deepEqual(physics.update(input, 0), neutral);
  assert.deepEqual(physics.update({}, 0.1), neutral);
  const huge = physics.update(input, 50);
  physics.resetNeutral();
  assert.deepEqual(physics.update(input, 0.1), huge);
  let peak = 0;
  for (let frame = 0; frame < 360; frame++) {
    const state = physics.update(input, frame % 2 ? 1/60 : 3);
    assert.ok(state.hair.every(a => Math.abs(a) <= 0.95));
    assert.ok(state.lace.every(a => Math.abs(a) <= 0.3));
    peak = Math.max(peak, ...state.hair.map(Math.abs));
    assert.deepEqual(physics.update({}, 0), state);
  }
  assert.ok(peak > 0.01);
  physics.resetNeutral();
  assert.deepEqual(physics.update(input, -1), neutral);
  for (const drive of [{ headAccel: 3 }, { bodyAccel: 3 }, { worldTiltRad: 0.5 }, { windPhase: 1 }]) {
    physics.resetNeutral();
    assert.notDeepEqual(physics.update(drive, 0.1), neutral);
  }
  const points = [[0,0], [0,6], [0,12], [0,18], [3,24], [3,24], [7,35]];
  assert.deepEqual(physics.skinPolyline(points, neutral.hair), points);
  const angles = [0.10, -0.18, 0.24, 0.50];
  const bent = physics.skinPolyline(points, angles, { colliders: [], gravityMix: 0.2, gravityRad: -0.4 });
  const errors = bent.slice(1).map((p, i) => Math.abs(distance(p, bent[i]) - distance(points[i+1], points[i])));
  const error = Math.max(...errors);
  assert.ok(error < 1e-4 && distance(bent.at(-1), points.at(-1)) > 0.1);
  const free = physics.skinPolyline(points, angles, { colliders: [] });
  const hits = free.filter(p => cheek.resolvePoint(...p).hit).length;
  assert.ok(hits > 0);
  const corrected = physics.skinPolyline(points, angles);
  const radial = ([x,y]) => Math.hypot(x, y - Math.min(18, Math.max(8,y)));
  assert.ok(corrected.every(p => radial(p) > cheek.radius));
  assert.ok(corrected.every(p => radial(p.map(Math.fround)) > cheek.radius));
  const overlapping = [-1.5, 1.5].map(x =>
    new CapsuleCollider2D({ ax: x, ay: 9, bx: x, by: 15, radius: 2 }));
  const [, tip] = physics.skinPolyline([[0,0], [0,10]], [0], { gravityMix: 1, colliders: overlapping });
  for (const c of overlapping) assert.equal(c.resolvePoint(...tip.map(Math.fround)).hit, false);
  const center = cheek.resolvePoint(0, 12, 1);
  near(center.penetration, 4);
  assert.ok(radial([center.x,center.y]) > 4);
  cheek.updateEndpoints(5, 12, 5, 12);
  assert.ok(cheek.resolvePoint(5,12).x > 8);
  assert.equal(cheek.resolvePoint(50,20).hit, false);
  const pivot = [1, 3], short = [[4,7], [8,10]];
  const moved = physics.skinPolyline(short, [0.4], { anchor: pivot, colliders: [] });
  near(distance(pivot, moved[0]), distance(pivot, short[0]));
  near(distance(...moved), distance(...short));
  console.log(`Chain: rest 0.000000 px, max segment error ${error.toExponential(3)} px, peak |angle| ${fmt(peak)} rad; capsule: ${hits} initial contacts, min resolved radius ${Math.min(...corrected.map(radial)).toPrecision(17)} px (radius 3)`);
}

testHead();
testWarpAndJacobian();
testDrawOrder();
testGlue();
testPhysics();
console.log('Cubism 5 primitive checks passed.');
