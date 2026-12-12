import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { PixelAttributionInspector } from '../src/engine/pixel-inspector.js';

export const root = fileURLToPath(new URL('..', import.meta.url));
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Non-interlaced 8-bit truecolor PNG. Keep straight RGB even under transparent pixels. */
export function decodePngRgba(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!bytes.subarray(0, 8).equals(signature)) throw new Error('Invalid PNG signature');
  const chunks = [];
  let width, height, channels, colorKey, ended = false;
  for (let p = 8; p < bytes.length;) {
    if (p + 12 > bytes.length) throw new Error('Truncated PNG chunk header');
    const length = bytes.readUInt32BE(p), type = bytes.toString('ascii', p + 4, p + 8);
    if (p + 12 + length > bytes.length) throw new Error('Truncated PNG ' + type);
    const data = bytes.subarray(p + 8, p + 8 + length);
    if (p === 8 && type !== 'IHDR') throw new Error('Missing PNG IHDR');
    if (type === 'IHDR') {
      if (length !== 13 || p !== 8) throw new Error('Invalid PNG IHDR');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (!width || !height || data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12])
        throw new Error('Expected non-interlaced 8-bit RGB/RGBA PNG');
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'tRNS' && channels === 3) {
      if (length !== 6) throw new Error('Invalid RGB transparency key');
      colorKey = [data.readUInt16BE(0), data.readUInt16BE(2), data.readUInt16BE(4)];
    } else if (type === 'IDAT') chunks.push(data);
    else if (type === 'IEND') { ended = true; break; }
    p += length + 12;
  }
  if (!ended || !chunks.length) throw new Error('Incomplete PNG');
  const stride = width * channels, expected = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected });
  if (raw.length !== expected) throw new Error('Unexpected PNG scanline length');
  const pixels = Buffer.allocUnsafe(stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride, end = start + stride, filter = raw[start + row];
    const inputOffset = row + 1;
    raw.copy(pixels, start, start + inputOffset, end + inputOffset);
    // The first row has an implicit zero predecessor, as do the first pixel's left channels.
    switch (filter) {
      case 0: break;
      case 1:
        for (let i = start + channels; i < end; i++) pixels[i] += pixels[i - channels];
        break;
      case 2:
        if (row) for (let i = start; i < end; i++) pixels[i] += pixels[i - stride];
        break;
      case 3:
      case 4:
        for (let i = start; i < end; i++) {
          const left = i >= start + channels ? pixels[i - channels] : 0;
          const up = row ? pixels[i - stride] : 0;
          if (filter === 3) pixels[i] += (left + up) >> 1;
          else {
            const ul = row && i >= start + channels ? pixels[i - stride - channels] : 0;
            const dl = Math.abs(up - ul), du = Math.abs(left - ul), dul = Math.abs(left + up - 2 * ul);
            pixels[i] += dl <= du && dl <= dul ? left : du <= dul ? up : ul;
          }
        }
        break;
      default: throw new Error('Unknown PNG filter ' + filter);
    }
  }
  if (channels === 4) return { width, height, data: pixels };
  const data = Buffer.allocUnsafe(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    data[j] = pixels[i]; data[j + 1] = pixels[i + 1]; data[j + 2] = pixels[i + 2];
    data[j + 3] = colorKey && colorKey[0] === data[j] && colorKey[1] === data[j + 1] && colorKey[2] === data[j + 2] ? 0 : 255;
  }
  return { width, height, data };
}

export const neutral = {
  angleX: 0, angleY: 0, angleZ: 0, bodyAngleX: 0, bodyAngleY: 0, bodyAngleZ: 0, bodyLeanZ: 0,
  eyeOpenL: 1, eyeOpenR: 1, eyeSmile: 0, eyeSmileL: null, eyeSmileR: null, pupilScale: 1,
  eyeBallX: 0, eyeBallY: 0, browLY: 0, browRY: 0, browAngle: 0,
  mouthOpen: 0, mouthForm: 0.25, mouthMood: 0, mouthX: 0, cheekPuff: 0, tongueOut: 0, mouthShrug: 0,
  shyBlush: 0, eyeSparkle: 0, gloom: 0, tearAmt: 0, keyformWeight: 1, autoBlink: false, synergy: true,
};

// Keep the inspection poses synchronized with the real button definitions.
import { EXPRESSIONS } from '../src/ui/studio.js';
export const presets = {
  neutral: {}, yawL: { angleX: -42 }, yawR: { angleX: 42 }, pitchD: { angleY: -38 }, pitchU: { angleY: 38 },
  cornerBR: { angleX: 42, angleY: -38, eyeBallX: 1, eyeBallY: -0.9 },
  ...EXPRESSIONS,
};
presets.laugh = presets.vowelA;

export async function loadModel(modelRoot = root) {
  const rig = JSON.parse(readFileSync(path.join(modelRoot, 'assets/rig_v3.json'), 'utf8'));
  const engine = name => import(pathToFileURL(path.join(modelRoot, 'src/engine', name)));
  const [{ ArtMeshLayer }, { CommercialRigSolver }, { CommercialLive2DPhysics }] = await Promise.all([
    engine('webgl-artmesh.js'), engine('rig-solver.js'), engine('physics.js'),
  ]);
  // Reuse the actual pin, cage and Jacobian math. Only GPU setup/upload is omitted.
  class HeadlessMeshLayer extends ArtMeshLayer {
    uploadPositions() {}
  }
  const layers = new Map();
  for (const def of rig.layers) {
    const ml = Object.create(HeadlessMeshLayer.prototype);
    const { verts, uvs, tris } = def.mesh;
    const [x, y, w, h] = def.bbox;
    Object.assign(ml, { def, basePos: Float32Array.from(verts), curPos: Float32Array.from(verts),
      uvs: Float32Array.from(uvs), tris: Uint16Array.from(tris), vCount: verts.length / 2,
      kf: def.keyforms && Object.fromEntries(Object.entries(def.keyforms).map(([key, array]) => [key, Float32Array.from(array)])),
      localUV: Float32Array.from(verts, (v, i) => i % 2 ? (v - y) / (h || 1) : (v - x) / (w || 1)) });
    layers.set(def.id, ml);
  }
  // Point queries pay only for atlases whose triangles contain the point.
  const atlases = [];
  for (const [index, file] of rig.atlases.entries()) {
    Object.defineProperty(atlases, index, { configurable: true, get() {
      const atlas = decodePngRgba(readFileSync(path.resolve(modelRoot, file)));
      Object.defineProperty(atlases, index, { value: atlas });
      return atlas;
    } });
  }
  const inspector = new PixelAttributionInspector(rig, atlases);
  const solver = new CommercialRigSolver(rig, { layers });
  function solve(overrides = {}, settle = 0) {
    const params = { ...neutral, ...overrides };
    params.eyeSmileL ??= params.eyeSmile;
    params.eyeSmileR ??= params.eyeSmile;
    const physics = new CommercialLive2DPhysics();
    physics.resetNeutral();
    let state = physics.getNeutralState();
    // Studio setPose starts from a rendered neutral frame and draws once more at strength .65.
    solver.solve(neutral, state);
    if (settle > 0) {
      physics.breathPhase = Math.asin(2 * 0.45 - 1);
      for (let i = 0; i < settle; i++) physics.update(params, 0.016, 0.85);
      state = physics.update(params, 0.016, 0.65);
    }
    const drawList = solver.solve(params, state);
    inspector.prepareFrame(layers);
    return drawList;
  }
  return { rig, layers, atlases, inspector, solve };
}

export function integer(name, value, min = 1) {
  const n = Number(value);
  if (String(value).trim() === '' || !Number.isSafeInteger(n) || n < min) throw new Error(name + ' must be an integer >= ' + min);
  return n;
}

async function main() {
  const { values: v } = parseArgs({ options: {
    x: { type: 'string' }, y: { type: 'string' }, box: { type: 'string' }, pose: { type: 'string', default: '{}' },
    preset: { type: 'string', default: 'neutral' }, top: { type: 'string', default: '5' },
    'model-root': { type: 'string' }, json: { type: 'boolean' }, settle: { type: 'string', default: '0' },
  } });
  const started = performance.now();
  if (!Object.hasOwn(presets, v.preset)) throw new Error('Unknown preset ' + v.preset);
  if (v.box !== undefined && (v.x !== undefined || v.y !== undefined)) throw new Error('Choose a point or a box');
  const coords = v.box !== undefined ? v.box.split(',') : [v.x, v.y];
  if (coords.length !== (v.box !== undefined ? 4 : 2) || coords.some(c => !c?.trim() || !Number.isFinite(Number(c))))
    throw new Error('Supply --x X --y Y or --box X0,Y0,X1,Y1 with finite coordinates');
  const options = { topK: integer('--top', v.top) }, settle = integer('--settle', v.settle, 0);
  const override = JSON.parse(v.pose);
  if (!override || Array.isArray(override) || typeof override !== 'object') throw new Error('--pose needs a JSON object');
  for (const [key, value] of Object.entries(override)) {
    if (!Object.hasOwn(neutral, key) || !(Number.isFinite(value) || (['synergy', 'autoBlink'].includes(key) && typeof value === 'boolean')
      || (['eyeSmileL', 'eyeSmileR'].includes(key) && value === null))) throw new Error('Invalid pose parameter ' + key);
  }
  const { layers, inspector, solve } = await loadModel(v['model-root'] ? path.resolve(v['model-root']) : root);
  const drawList = solve({ ...presets[v.preset], ...override }, settle);
  const args = [...coords.map(Number), layers, drawList, options];
  const result = v.box !== undefined ? inspector.inspectRegion(...args) : inspector.inspectPoint(...args);
  result.elapsedMs = +(performance.now() - started).toFixed(2);
  if (v.json) console.log(JSON.stringify(result));
  else {
    console.log(v.preset, coords.join(','), '|', result.totalLayersHit, 'layers |', result.elapsedMs, 'ms',
      result.finalRgba ? '| framebuffer RGBA ' + result.finalRgba.join(',') : '| samples ' + result.sampleCount);
    console.table(result.topContributors.map(h => ({ id: h.id, group: h.group, order: h.drawOrder, blend: h.blend,
      opacity: +h.opacity.toFixed(3), localRGBA: (h.localRgba || h.meanLocalRgba).map(Math.round).join(','),
      score: +h.contributionScore.toFixed(4), ...(h.hitCount ? { samples: h.hitCount } : {}) })));
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
