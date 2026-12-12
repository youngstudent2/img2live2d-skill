// node scripts/check_face_boundaries.mjs --model-root DIR --out report.json [--quick | --blink-grid] [--strict]
// --strict rejects core paint outside skin. --strict-lashes also rejects visible liner spill.
// --poses file.json replaces the sweep with [{ "expression":"blep", "angleX":21, "angleY":-38, "angleZ":0 }].
// Uses the package's own mesh solver and atlas decoder. No browser, model mutation, or video capture.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({ options: {
  'model-root': { type: 'string', default: fileURLToPath(new URL('../', import.meta.url)) },
  out: { type: 'string' }, poses: { type: 'string' }, quick: { type: 'boolean' },
  strict: { type: 'boolean' }, 'strict-lashes': { type: 'boolean' }, 'blink-grid': { type: 'boolean' }, settle: { type: 'string', default: '0' },
} });
assert(opts.out && [opts.quick, opts.poses, opts['blink-grid']].filter(Boolean).length <= 1,
  'Supply --out JSON and at most one of --quick, --blink-grid and --poses');
const root = path.resolve(opts['model-root']);
const local = file => path.resolve(root, file);
const { loadModel, integer } = await import(pathToFileURL(local('scripts/inspect_pixel.mjs')));
const settle = integer('settle', opts.settle, 0);
const { layers, atlases, rig, solve, inspector } = await loadModel(root);
const studio = await readFile(local('src/ui/studio.js'), 'utf8');
const sources = {};
const hash = async file => {
  sources[file] = createHash('sha256').update(await readFile(local(file))).digest('hex');
};
for (const file of ['assets/rig_v3.json', 'src/ui/studio.js', 'src/engine/rig-solver.js',
  'src/engine/webgl-artmesh.js', 'src/engine/physics.js', 'scripts/inspect_pixel.mjs']) await hash(file);

// Read the same static fields as Studio, including laughWeight and jawDamping. Reject unknown syntax.
function fields(s) {
  return Object.fromEntries(s.split(',').map(t => t.trim()).filter(Boolean).map(pair => {
    const m = pair.match(/^(\w+):\s*(null|-?\d+(?:\.\d+)?)$/);
    assert(m, 'Unsupported Studio expression field: ' + pair);
    return [m[1], JSON.parse(m[2])];
  }));
}
const base = fields(studio.match(/const BASE_EXPR_ZERO = \{([^}]+)\}/)[1]);
const presets = {};
const block = studio.match(/const EXPRESSIONS = \{([\s\S]+?)\n\};/)[1];
const remaining = block.replace(/(\w+):\s*\{\s*\.\.\.BASE_EXPR_ZERO,([^}]+)\},?/g, (_, key, body) => {
  presets[key] = { ...base, ...fields(body) };
  return '';
});
assert(!remaining.trim() && presets.smug && presets.vowelA && presets.blep, 'Unexpected Studio preset syntax');

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
function pointerPose(expression, cx, cy) {
  const e = presets[expression];
  const proximity = clamp(1 - Math.hypot(cx * .9, cy - .15) * 1.15, 0, 1);
  const brow = clamp(cy * .24, -.22, .28);
  return { expression, source: 'pointer', cx, cy,
    angleX: clamp(cx * 40 + e.angleX * (1 - .35 * Math.abs(cx)), -42, 42),
    angleY: clamp(cy * (Math.abs(e.bodyLeanZ) > .5 ? 24 : 34) + e.angleY * (1 - .4 * Math.abs(cy)), -38, 38),
    angleZ: clamp(-cx * 18 + cx * cy * 7 + e.angleZ * (1 - .35 * Math.abs(cx)), -28, 28),
    bodyAngleX: clamp(cx * 24 + e.bodyAngleX, -28, 28), bodyAngleY: clamp(cy * 16 + e.bodyAngleY, -22, 22),
    bodyAngleZ: clamp(-cx * 16 + e.bodyAngleZ, -24, 24),
    bodyLeanZ: clamp(e.bodyLeanZ + proximity * .26 - Math.max(0, cy - .4) * .18, -1, 1),
    eyeBallX: cx * .95, eyeBallY: cy * .85,
    browLY: clamp(e.browLY + brow, -1, 1), browRY: clamp(e.browRY + brow, -1, 1) };
}
function plan() {
  const poses = [];
  const pose = (expression, angleX, angleY, angleZ = 0, extra = {}) =>
    poses.push({ expression, angleX, angleY, angleZ, ...extra });
  const angles = [-42, 0, 42];
  if (opts['blink-grid']) {
    for (const x of [-8, -4, 0, 4, 8]) for (const y of [-10, -14, -18, -22, -26, -30, -34, -38]) {
      for (const open of [0, .2, .4, .6]) for (const z of [-38, 0, 38]) {
        pose('blink', x, y, z, { eyeOpenL: open, eyeOpenR: open });
      }
    }
    return poses;
  }
  if (opts.quick) {
    for (const x of angles) for (const y of [-38, 0, 38]) pose('smug', x, y);
    for (const z of [-38, 38]) for (const x of angles) pose('smug', x, -38, z);
    for (const e of Object.keys(presets)) if (e !== 'smug') pose(e, 0, -38);
    for (const x of [-21, 21]) pose('blep', x, -38);
    pose('blink', 0, -26);
    pose('blink', 0, -38, -38);
    for (const x of [-1, 0, 1]) poses.push(pointerPose('smug', x, -1));
    return poses;
  }
  for (const e of Object.keys(presets)) {
    for (const x of angles) for (const y of [-38, 0, 38]) for (const z of [-38, 0, 38]) pose(e, x, y, z);
    for (const x of [-32, -21, -10, 10, 21, 32]) pose(e, x, -38);
    for (const cx of [-1, -.5, 0, .5, 1]) for (const cy of [-1, 1]) poses.push(pointerPose(e, cx, cy));
  }
  for (let y = -36; y <= 36; y += 4) for (const x of [-42, -28, -14, 0, 14, 28, 42]) {
    if (!y && angles.includes(x)) continue;
    pose('smug', x, y);
  }
  for (let x = -36; x <= 36; x += 6) if (x) pose('smug', x, 0);
  for (const e of ['blink', 'angry', 'sad', 'vowelA', 'blep']) {
    for (const x of [-10, 0, 10]) for (const y of [-34, -30, -26, -22, -18, -14]) pose(e, x, y);
  }
  for (const x of [-42, -21, 0, 21, 42]) for (const y of [-38, 38]) for (const mouthX of [-1, 1]) {
    for (const mouthForm of [-1, 0, 1]) pose('smug', x, y, 0, { source: 'speech', mouthX, mouthForm, mouthOpen: 1 });
    pose('smug', x, y, 0, { source: 'tongue', mouthX, tongueOut: 1 });
  }
  return poses;
}
const poses = opts.poses ? JSON.parse(await readFile(opts.poses, 'utf8')) : plan();
assert(Array.isArray(poses) && poses.length, 'Expected a non-empty array of poses');

const faceId = 'face_skin_base';
const maskAlpha = .16;      // FRAG_MASK in webgl-artmesh.js
const paintAlpha = .25;     // Count strong paint, omit antialias fringes.
const visibleAlpha = .16;   // Remaining alpha after the normal passes above it.
function category(id, throughHair = false) {
  if (/^eye_[LR]_tear_/.test(id) || throughHair) return 'decoration';
  if (/^eye_[LR]_lash_outer_wing$/.test(id)) return 'outerWing';
  if (/^eye_[LR]_(lash_lower|lash_upper_main|eyelid_crease)$/.test(id)) return 'lash';
  if (/^eye_[LR]_(sclera_base|iris_base|pupil_core|closed_smile_arc)$/.test(id)) return 'eye';
  if (/^brow_[LR]_base$/.test(id)) return 'brow';
  if (id === 'face_cheek_heart_sticker' || id === 'face_nose_dot') return 'cheekOrNose';
  if (/^mouth_/.test(id) && !/_hl$|highlight|skin_mask/.test(id)) return 'mouth';
  return null;
}
for (const id of [faceId, 'face_cheek_heart_sticker', 'face_nose_dot', 'eye_L_sclera_base',
  'eye_R_sclera_base', 'mouth_cavity_mask', 'mouth_tongue_blep']) assert(layers.has(id), 'Missing ' + id);
const blocking = c => ['eye', 'mouth', 'brow', 'cheekOrNose'].includes(c);
const round = n => Math.round(n * 100) / 100;
const usedAtlases = new Set();

// Project original UVs through each solved triangle. Sample at 4K model pixel centers,
// independent of viewport zoom. Reuse scratch buffers and limit occluders to the feature box.
const pool = new Map();
function buffer(key, Type, n, fill) {
  let b = pool.get(key);
  if (!b || b.length < n) {
    b = new Type(Math.ceil(n / 65536) * 65536);
    pool.set(key, b);
  }
  if (fill !== undefined) b.fill(fill, 0, n);
  return b;
}
function raster(ml, box, target, touched, stamp = false) {
  const { curPos: p, tris, uvs: uv } = ml;
  usedAtlases.add(ml.def.atlas);
  const { data, width: w, height: h } = atlases[ml.def.atlas];
  const { x0, y0, stride, left, right, top, bottom } = box;
  let count = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const a = 2 * tris[i], b = 2 * tris[i + 1], c = 2 * tris[i + 2];
    const ax = p[a], ay = p[a + 1], bx = p[b] - ax, by = p[b + 1] - ay;
    const cx = p[c] - ax, cy = p[c + 1] - ay, det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-9) continue;
    const l = Math.max(left, Math.ceil(ax + Math.min(0, bx, cx) - .5));
    const t = Math.max(top, Math.ceil(ay + Math.min(0, by, cy) - .5));
    const r = Math.min(right, ax + Math.max(0, bx, cx) - .5);
    const bot = Math.min(bottom, ay + Math.max(0, by, cy) - .5);
    if (l > r || t > bot) continue;
    for (let y = t; y <= bot; y++) {
      const dy = y + .5 - ay;
      let j = (y - y0) * stride + l - x0;
      for (let x = l; x <= r; x++, j++) {
        const dx = x + .5 - ax;
        const f = (dx * cy - dy * cx) / det, g = (dy * bx - dx * by) / det, k = 1 - f - g;
        if (Math.min(f, g, k) < -1e-7) continue;
        const u = clamp((k * uv[a] + f * uv[b] + g * uv[c]) * w - .5, 0, w - 1);
        const v = clamp((k * uv[a + 1] + f * uv[b + 1] + g * uv[c + 1]) * h - .5, 0, h - 1);
        const col = Math.floor(u), row = Math.floor(v), du = u - col, dv = v - row;
        const A = (row * w + col) * 4 + 3, B = col === w - 1 ? A : A + 4;
        const offset = row === h - 1 ? 0 : w * 4;
        const alpha = (((1 - du) * data[A] + du * data[B]) * (1 - dv)
          + ((1 - du) * data[A + offset] + du * data[B + offset]) * dv) / 255;
        if (stamp) {
          if (alpha >= maskAlpha) target[j] = 1;
        } else if (alpha >= .004 && alpha > target[j]) {
          if (!target[j]) touched[count++] = j;
          target[j] = alpha;
        }
      }
    }
  }
  return count;
}
function bounds(ids) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const id of ids) {
    const [x, y, x1, y1] = inspector.bounds.get(layers.get(id));
    left = Math.min(left, Math.floor(x)); top = Math.min(top, Math.floor(y));
    right = Math.max(right, Math.ceil(x1)); bottom = Math.max(bottom, Math.ceil(y1));
  }
  assert(Number.isFinite(left + top + right + bottom), 'Invalid solved bounds');
  return { left, top, right, bottom };
}

// Signed distance to the opposite mask in an 8-neighbour grid. The chamfer distance is
// approximate, the pixel counts themselves use the mask directly.
function measureSkin(mask, w, h) {
  const n = w * h, dist = buffer('dist', Float32Array, n, 1e5);
  let left = w, top = h, right = 0, bottom = 0, area = 0;
  for (let y = 1, j = w + 1; y < h - 1; y++, j += 2) {
    for (let x = 1; x < w - 1; x++, j++) {
      const m = mask[j];
      if (m) {
        area++;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      const side = Math.min(mask[j - 1] === m ? dist[j - 1] : 0, mask[j - w] === m ? dist[j - w] : 0);
      const diag = Math.min(mask[j - w - 1] === m ? dist[j - w - 1] : 0, mask[j - w + 1] === m ? dist[j - w + 1] : 0);
      dist[j] = Math.min(side + 1, diag + Math.SQRT2);
    }
  }
  for (let y = h - 2, j = n - w - 2; y > 0; y--, j -= 2) {
    for (let x = w - 2; x > 0; x--, j--) {
      const m = mask[j];
      const side = Math.min(mask[j + 1] === m ? dist[j + 1] : 0, mask[j + w] === m ? dist[j + w] : 0);
      const diag = Math.min(mask[j + w + 1] === m ? dist[j + w + 1] : 0, mask[j + w - 1] === m ? dist[j + w - 1] : 0);
      dist[j] = Math.min(dist[j], side + 1, diag + Math.SQRT2);
    }
  }
  assert(area > 0, 'Empty face mask');
  return { dist, skin: { width: right - left + 1, height: bottom - top + 1, area } };
}

function check(input, index) {
  const { expression = 'smug', source, cx, cy, ...overrides } = input;
  assert(Object.hasOwn(presets, expression), 'Unknown expression ' + expression);
  const params = { ...presets[expression], ...overrides };
  const draw = solve(params, settle).filter(m => m.visible && m.opacity >= .004);
  const relevant = draw.filter(m => category(m.id) && m.opacity >= paintAlpha).map(m => m.id);
  const featureBox = bounds(relevant), full = bounds([...relevant, faceId]);
  const x0 = full.left - 2, y0 = full.top - 2;
  const stride = full.right - x0 + 3, h = full.bottom - y0 + 3, n = stride * h;
  assert(n < 12000000, 'Unexpected face size');
  const box = { ...featureBox, x0, y0, stride };
  const pixel = i => [x0 + i % stride + .5, y0 + Math.floor(i / stride) + .5];
  const masks = new Map();
  function getMask(id) {
    if (!masks.has(id)) {
      assert(layers.has(id), 'Missing mask ' + id);
      const target = buffer('mask:' + id, Uint8Array, n, 0);
      raster(layers.get(id), id === faceId ? { ...box, ...full } : box, target, null, true);
      masks.set(id, target);
    }
    return masks.get(id);
  }
  const face = getMask(faceId), { dist, skin } = measureSkin(face, stride, h);
  const trans = buffer('trans', Float32Array, n, 1);
  const alpha = buffer('alpha', Float32Array, n, 0);
  const touched = buffer('touched', Int32Array, n);
  const rows = [];
  const first = draw.findIndex(item => category(item.id));
  assert(first >= 0, 'No facial features');
  for (let i = draw.length - 1; i >= first; i--) {
    const item = draw[i], id = item.id, ml = layers.get(id);
    const throughHair = id.endsWith('lash_outer_wing') && item.clipBy?.startsWith('hime_lock_');
    const cat = category(id, throughHair), over = item.blend !== 'multiply' && item.blend !== 'add';
    if (!cat && !over) continue;
    const [l, t, r, b] = inspector.bounds.get(ml);
    if (l > box.right || t > box.bottom || r < box.left || b < box.top) continue;
    const inv = item.inverseClipBy || ml.def.inverseClipBy;
    const clip = item.clipBy || ml.def.clipBy || inv;
    const stencil = clip && getMask(clip);
    const count = raster(ml, box, alpha, touched);
    let paint = 0, outside = 0, exposed = 0, worst = Infinity, visibleWorst = Infinity;
    let at, exposedAt;
    for (let k = 0; k < count; k++) {
      const j = touched[k];
      const a = Math.min(1, alpha[j] * item.opacity);
      alpha[j] = 0;
      if (a < .004 || (stencil && Boolean(stencil[j]) === Boolean(inv))) continue;
      if (cat && a >= paintAlpha) {
        paint++;
        const d = face[j] ? dist[j] : -dist[j];
        if (d < worst) { worst = d; at = j; }
        if (!face[j]) {
          outside++;
          if (a * trans[j] >= visibleAlpha) {
            exposed++;
            if (d < visibleWorst) { visibleWorst = d; exposedAt = j; }
          }
        }
      }
      if (over) trans[j] *= 1 - a;
    }
    if (cat && paint) rows.push({ id, category: cat, ...(throughHair && { throughHair: true }),
      paint, outside, exposed, clearance: round(worst), at: pixel(at),
      ...(exposed && { exposedClearance: round(visibleWorst), exposedAt: pixel(exposedAt) }) });
  }
  assert(rows.some(r => r.category === 'mouth') && rows.some(r => r.category === 'brow'), 'Missing active features');
  return { index, pose: { expression, angleX: params.angleX, angleY: params.angleY, angleZ: params.angleZ, ...input }, skin, rows };
}

const frames = poses.map(check);
for (const index of [...usedAtlases].sort((a, b) => a - b)) await hash(rig.atlases[index]);
const summary = {};
for (const cat of ['eye', 'brow', 'mouth', 'cheekOrNose', 'lash', 'outerWing', 'decoration']) {
  let outsideFrames = 0, exposedFrames = 0, sampledFrames = 0, worst = null, mostExposed = null;
  for (const { index, pose, rows } of frames) {
    const group = rows.filter(r => r.category === cat);
    if (!group.length) continue;
    sampledFrames++;
    if (group.some(r => r.outside)) outsideFrames++;
    if (group.some(r => r.exposed)) exposedFrames++;
    for (const r of group) {
      const hit = { index, pose, ...r };
      if (!worst || r.clearance < worst.clearance) worst = hit;
      if (r.exposed && (!mostExposed || r.exposed > mostExposed.exposed)) mostExposed = hit;
    }
  }
  summary[cat] = { sampledFrames, outsideFrames, exposedFrames, worst, mostExposed };
}
const failed = frames.filter(f => f.rows.some(r => blocking(r.category) && r.outside)).map(f => f.index);
const exposed = frames.filter(f => f.rows.some(r => blocking(r.category) && r.exposed)).map(f => f.index);
const advisories = frames.flatMap(({ index, pose, rows }) => rows
  .filter(r => ['lash', 'outerWing'].includes(r.category) && r.exposed)
  .map(({ id, category, exposed, exposedAt, exposedClearance }) =>
    ({ index, pose, id, category, exposed, exposedAt, exposedClearance })));
const report = {
  method: 'Solved 4K model-pixel centers with bilinear atlas alpha and active stencil passes. Negative clearance means outside skin. Distances use an 8-neighbour chamfer metric. Exposed counts residual alpha after later normal passes. Add and multiply do not occlude. Core gate covers eye, brow, mouth, cheek sticker and nose. Exposed primary lashes and wings are advisories. Deliberate hair-stencilled wing passes and tears are decorations. Hair ornaments are not facial features. Static CPU samples do not reproduce GPU antialiasing.',
  thresholds: { maskAlpha, paintAlpha, visibleAlpha }, model: rig.name, sources, settle,
  plan: opts.poses ? 'custom' : opts.quick ? 'quick' : opts['blink-grid'] ? 'blink-grid' : 'full',
  presets, count: frames.length,
  passed: !failed.length, outsideCoreFrames: failed, exposedCoreFrames: exposed, advisories, summary, frames,
};
await mkdir(path.dirname(path.resolve(opts.out)), { recursive: true });
await writeFile(opts.out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ count: frames.length, outsideCoreFrames: failed.length,
  exposedCoreFrames: exposed.length, corePassed: report.passed, lashAdvisories: advisories.length, out: path.resolve(opts.out) }));
for (const [cat, s] of Object.entries(summary)) {
  if (!s.worst) continue;
  const w = s.worst;
  console.log(cat, 'outside', s.outsideFrames, 'exposed', s.exposedFrames, 'min', w.clearance, 'px',
    w.id, w.pose.expression, [w.pose.angleX, w.pose.angleY, w.pose.angleZ].join('/'));
}
if ((opts.strict || opts['strict-lashes']) && failed.length || opts['strict-lashes'] && advisories.length) process.exitCode = 1;
