import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { PixelAttributionInspector, canvas4KToScreen, screenToCanvas4K } from '../src/engine/pixel-inspector.js';
import { WebGLArtMeshRenderer } from '../src/engine/webgl-artmesh.js';
import { decodePngRgba, loadModel, root } from './inspect_pixel.mjs';
import { scanFrame, unmatched } from './alpha_hole_halo_gate.mjs';

const started = performance.now();
const sha = b => createHash('sha256').update(b).digest('hex');

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), 8 + data.length);
  return bytes;
}

// Forward filter is independent of the decoder, including Paeth's tie order.
function predictor(filter, left, up, ul) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return Math.floor((left + up) / 2);
  const p = left + up - ul, candidates = [left, up, ul];
  return candidates.reduce((best, c) => Math.abs(c - p) < Math.abs(best - p) ? c : best);
}

function testPng() {
  for (const channels of [3, 4]) {
    const width = 5, height = 7, stride = width * channels;
    const rgba = [], rows = Buffer.alloc(stride * height), filtered = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
      const filter = (y + 4) % 5;
      filtered[y * (stride + 1)] = filter;
      for (let x = 0; x < stride; x++) {
        const i = y * stride + x;
        const v = rows[i] = (i * i * 29 + i * 51 + 12) & 255;
        rgba.push(v);
        if (channels === 3 && x % 3 === 2) rgba.push(255);
        filtered[y + 1 + i] = v - predictor(filter, x >= channels ? rows[i - channels] : 0,
          y ? rows[i - stride] : 0, y && x >= channels ? rows[i - stride - channels] : 0);
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
    const compressed = deflateSync(filtered);
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr),
      chunk('IDAT', compressed.subarray(0, 5)), chunk('IDAT', compressed.subarray(5)), chunk('IEND', Buffer.alloc(0))]);
    assert.deepEqual(decodePngRgba(png).data, Buffer.from(rgba));
    assert.throws(() => decodePngRgba(png.subarray(1)), /signature/);
    assert.throws(() => decodePngRgba(png.subarray(0, -6)), /Truncated/);
  }
  const png = readFileSync(path.join(root, 'assets/atlas_0.png'));
  const decoded = decodePngRgba(png);
  const digest = sha(decoded.data);
  // Known compiled atlas verified independently with Pillow. For a newly packed atlas,
  // refilter the decoded pixels against the actual IDAT stream so repacks need no golden update.
  if (sha(png) === '6271e9967632148af94841b1eb16471ccae48f696931d2a59f2abff8e1bcb664') {
    assert.equal(digest, '6cd47414036181161dd5c6e8c296fa003879b9ba6d03bbacfc218e9f9c34eac7');
  } else {
    const parts = [];
    for (let i = 8; i < png.length;) {
      const n = png.readUInt32BE(i);
      if (png.toString('ascii', i + 4, i + 8) === 'IDAT') parts.push(png.subarray(i + 8, i + 8 + n));
      i += n + 12;
    }
    assert.equal(png[25], 6);
    const raw = inflateSync(Buffer.concat(parts)), stride = 4 * decoded.width, d = decoded.data;
    for (let y = 0; y < decoded.height; y++) {
      const start = y * stride, f = raw[start + y];
      for (let x = 0; x < stride; x++) {
        const i = start + x;
        assert.equal((d[i] - predictor(f, x >= 4 ? d[i - 4] : 0, y ? d[i - stride] : 0,
          y && x >= 4 ? d[i - stride - 4] : 0)) & 255, raw[i + y + 1]);
      }
    }
  }
  console.log('PNG filters 0..4, split IDAT, RGB/RGBA and atlas_0', decoded.width, decoded.height, digest);
}

function testProjection(rig) {
  const [cw, ch] = rig.canvasSize;
  let maxRoundTrip = 0, maxGpuMatrix = 0;
  for (const [w, h] of [[760, 760], [1331, 711], [519, 917]]) {
    for (const cam of [{}, { zoom: 1.98, panX: -0.21, panY: -0.52 }, { zoom: 0.73, panX: 0.11, panY: 0.32 }]) {
      const m = WebGLArtMeshRenderer.prototype.buildMvp.call({ viewW: w, viewH: h, canvasW: cw, canvasH: ch }, cam);
      for (const [x, y] of [[0, 0], [cw, ch], rig.anchors.faceCenter, [-12.5, ch / 3]]) {
        const s = canvas4KToScreen(x, y, w, h, cw, ch, cam);
        const p = screenToCanvas4K(s.x, s.y, w, h, cw, ch, cam);
        maxRoundTrip = Math.max(maxRoundTrip, Math.hypot(p.x - x, p.y - y));
        maxGpuMatrix = Math.max(maxGpuMatrix, Math.hypot(s.x - (1 + m[0] * x + m[12]) * w / 2,
          s.y - (1 - m[5] * y - m[13]) * h / 2));
      }
    }
  }
  assert(maxRoundTrip < 1e-4);
  assert(maxGpuMatrix < 0.00025); // Renderer matrices are float32.
  console.log('Max round-trip / actual buildMvp projection error (px)', maxRoundTrip, maxGpuMatrix);
}

function testBlending() {
  const layers = new Map(), atlases = [], draw = [];
  function layer(id, rgba, blend, extra = {}) {
    const def = { id, atlas: atlases.length, bbox: [0, 0, 10, 10], blend };
    layers.set(id, { def, curPos: [0, 0, 10, 0, 10, 10, 0, 10], tris: [0, 1, 2, 0, 2, 3],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1], localUV: [0, 0, 1, 0, 1, 1, 0, 1] });
    atlases.push({ width: 1, height: 1, data: Uint8Array.from(rgba) });
    draw.push({ id, visible: true, opacity: 1, ...extra });
  }
  layer('base', [200, 100, 50, 128], 'normal');
  layer('multiply', [0, 255, 255, 255], 'multiply', { opacity: 0.5 });
  layer('light', [20, 0, 50, 255], 'add');
  const inspector = new PixelAttributionInspector({}, atlases);
  inspector.prepareFrame(layers);
  const point = () => inspector.inspectPoint(5, 5, layers, draw);
  assert.deepEqual(point().finalRgba, [70, 50, 75, 128]);
  assert.equal(inspector.sampleLayerAt(layers.get('base'), 9, 5, [1, 1, 0.2, 0.4]).rgba[3], 0);
  layer('opaque', [12, 78, 145, 255], 'normal', { drawOrder: 99 });
  const result = point();
  assert.equal(result.topContributors[0].drawOrder, 99);
  assert(result.allHits.slice(0, -1).every(h => h.contributionScore === 0));
  assert.deepEqual(result.finalRgba, [12, 78, 145, 255]);
  const region = inspector.inspectRegion(1, 1, 9, 9, layers, draw);
  assert.equal(region.topContributors[0].hitCount, 25);
  assert.deepEqual(region.topContributors[0].meanLocalRgba, result.finalRgba);
  atlases[0] = { width: 2, height: 2, data: Uint8Array.from([0, 0, 0, 40, 100, 0, 0, 41, 0, 0, 0, 40, 100, 0, 0, 41]) };
  const m = layers.get('base');
  assert.equal(inspector.sampleLayerAt(m, 5, 5).rgba[0], 50);
  assert.equal(inspector.sampleLayerAt(m, 0, 0).rgba[0], 0);
  assert.equal(inspector.sampleLayerAt(m, 10, 10).rgba[0], 100);
  const clipped = [{ ...draw[3], clipBy: 'base' }];
  assert.equal(inspector.inspectPoint(0, 0, layers, clipped).totalLayersHit, 0);
  assert.equal(inspector.inspectPoint(10, 10, layers, clipped).totalLayersHit, 1);
  // Two distinct triangles fold onto one another. The second island is opaque
  // enough to open the stencil even though the first island has zero alpha.
  const folded = { ...m, curPos: [0, 0, 10, 0, 0, 10, 0, 0, 10, 0, 0, 10],
    tris: [0, 1, 2, 3, 4, 5], uvs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1], localUV: null };
  layers.set('base', folded);
  atlases[0] = { width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 0, 255, 0, 0, 128]) };
  assert.equal(inspector.inspectPoint(2, 2, layers, clipped).totalLayersHit, 1);
  assert.deepEqual(inspector.inspectPoint(2, 2, layers, [draw[0]]).finalRgba, [128, 0, 0, 128]);
  atlases[0].data[3] = 128;
  assert.deepEqual(inspector.inspectPoint(2, 2, layers, [draw[0]]).finalRgba, [128, 0, 0, 192]);
}

function testScanner() {
  const w = 96, h = 72, pixels = new Uint8Array(w * h * 4);
  function fill(x, y, width, height, alpha) {
    for (let yy = y; yy < y + height; yy++) {
      for (let xx = x; xx < x + width; xx++) pixels[(yy * w + xx) * 4 + 3] = alpha;
    }
  }
  fill(18, 12, 46, 45, 240);
  fill(29, 23, 12, 8, 0);
  fill(20, 12, 6, 7, 0); // slot connected to the border via the exterior
  fill(66, 22, 8, 12, 100);
  fill(67, 41, 2, 13, 100); // crisp lineart disappears in erosion
  const stats = scanFrame(pixels, w, h, { minHoleArea: 18, maxHoleArea: 9000, minHaloArea: 45 });
  assert.deepEqual(stats.holes.map(h => h.area), [96]);
  assert.equal(stats.holes[0].rim.opaqueFraction, 1);
  assert(stats.holes[0].rim.meanOpaqueThicknessPx > 4);
  assert.deepEqual(stats.halos.map(h => h.area), [60]);
  assert.deepEqual(stats.halos[0].bbox, [67, 23, 73, 33]);
  assert.equal(stats.halos[0].meanAlpha, 100);
  assert.equal(stats.halos[0].meanLuminance, 0);
  assert.equal(unmatched(stats.halos, stats.halos).length, 0);
  assert.equal(unmatched([...stats.holes, ...stats.holes], stats.holes).length, 1);
  assert.equal(unmatched([{ ...stats.holes[0], centroid: [1, 1] }], stats.holes).length, 1);
  assert.equal(unmatched([{ ...stats.holes[0], area: 154 }], stats.holes).length, 1);
  console.log('Synthetic scanner: 96px enclosed hole, 60px eroded halo, open slot and 2px line rejected');
}

// A welded cuff can still look detached if the shader fades the palm.
// Sample the same material point even when no grid vertex coincides with it.
// Interpolate the current position on the resting triangle at each solve.
function bindWrist(hand, x, y) {
  const { basePos: p, tris } = hand;
  for (let n = 0; n < tris.length; n += 3) {
    const a = 2 * tris[n], b = 2 * tris[n + 1], c = 2 * tris[n + 2];
    const bx = p[b] - p[a], by = p[b + 1] - p[a + 1];
    const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-12) continue;
    const u = ((x - p[a]) * cy - (y - p[a + 1]) * cx) / det;
    const v = ((y - p[a + 1]) * bx - (x - p[a]) * by) / det;
    if (Math.min(u, v, 1 - u - v) < -1e-8) continue;
    return pos => [0, 1].map(d => (1 - u - v) * pos[a + d] + u * pos[b + d] + v * pos[c + d]);
  }
  assert.fail(`${hand.def.id} has no triangle covering the wrist anchor`);
}

function testBehindHeadHands({ rig, layers, inspector, solve }) {
  for (const side of ['L', 'R']) {
    const id = `arm_${side}_hand_behind`;
    const hand = layers.get(id);
    const [x, y] = rig.anchors[`wrist${side}`];
    const locate = bindWrist(hand, x, y);
    const [px, py] = locate(hand.basePos);
    assert(Math.hypot(px - x, py - y) < 1e-5, `${id} wrist anchor mismatch`);
    for (const yaw of [0, 6, 10, 12, 14, 18, 22, 27, 30, 36, 42]) {
      const angleX = side === 'L' ? -yaw : yaw;
      const draw = solve({ angleX });
      const [wx, wy] = locate(hand.curPos);
      const pixel = inspector.inspectPoint(wx, wy, layers, draw);
      const top = pixel.topContributors[0];
      assert.equal(top?.id, id, `Wrist covered at yaw ${angleX}° by ${top?.id}`);
      assert(top.effectiveAlpha > 0.98, `${id} faded at yaw ${angleX}° to ${top.effectiveAlpha}`);
      const index = name => draw.findIndex(d => d.id === name && d.visible && d.opacity > 0);
      for (const front of ['face_skin_base', `side_braid_${side}`, `arm_${side}_cuff_stripes`]) {
        assert(index(front) > index(id), `${front} must cover ${id} at yaw ${angleX}°`);
      }
    }
  }
  console.log('Behind-head wrists visible under face, braids and cuffs through ±42°');
}

testPng();
testBlending();
testScanner();
const model = await loadModel();
const { rig, layers, inspector, solve } = model;
testProjection(rig);
const draw = solve();
const face = inspector.inspectPoint(1164, 1060, layers, draw);
assert.equal(face.topContributors[0].id, 'face_skin_base');
const iris = layers.get('eye_L_iris_base');
const mask = layers.get(iris.def.clipBy);
const item = draw.find(h => h.id === iris.def.id);
const [x, y, w, h] = iris.def.bbox;
const cx = x + w / 2, cy = y + h / 2;
const eye = inspector.inspectPoint(cx, cy, layers, draw);
assert(eye.topContributors.some(l => l.id === iris.def.id && l.contributionScore > 0));
assert(eye.allHits.some(l => l.id.includes('eye_L_pupil')));
let outside;
for (let yy = y; !outside && yy < y + h; yy += 3) {
  for (let xx = x; xx < x + w; xx += 3) {
    if (inspector.sampleLayerAt(iris, xx, yy).rgba?.[3] > 100 && !(inspector.sampleLayerAt(mask, xx, yy).rgba?.[3] >= 41)) {
      outside = [xx, yy]; break;
    }
  }
}
assert(outside, 'Real iris should extend outside painted sclera');
assert.equal(inspector.inspectPoint(...outside, layers, [item]).totalLayersHit, 0);
const inverse = [{ ...item, inverseClipBy: mask.def.id }];
assert.equal(inspector.inspectPoint(...outside, layers, inverse).totalLayersHit, 1);
assert.equal(inspector.inspectPoint(cx, cy, layers, inverse).totalLayersHit, 0);
const warm = performance.now();
for (let i = 0; i < 200; i++) inspector.inspectPoint(cx + (i % 5), cy, layers, draw);
const queryMs = (performance.now() - warm) / 200;
assert(queryMs < 1, 'Mean prepared point query exceeded 1ms: ' + queryMs);
console.log('Real face / eye', face.topContributors[0].id, eye.topContributors.slice(0, 2).map(l => l.id).join(', '),
  '| clip / inverse clip at', outside, '| prepared point', queryMs.toFixed(3), 'ms');
testBehindHeadHands(model);
console.log('PASS in', (performance.now() - started).toFixed(1), 'ms');
