import { browserPath } from './local_browser.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { integer, loadModel, neutral, presets, root } from './inspect_pixel.mjs';
import { screenToCanvas4K, canvas4KToScreen } from '../src/engine/pixel-inspector.js';

function cursorCorner(cx, cy, extra = {}) {
  return {
    angleX: Math.max(-42, Math.min(42, cx * 40)),
    angleY: Math.max(-38, Math.min(38, cy * 34)),
    angleZ: Math.max(-28, Math.min(28, -cx * 18 + cx * cy * 7)),
    bodyAngleX: Math.max(-28, Math.min(28, cx * 24)),
    bodyAngleY: Math.max(-22, Math.min(22, cy * 16)),
    bodyAngleZ: Math.max(-24, Math.min(24, -cx * 16)),
    eyeBallX: Math.max(-1, Math.min(1, cx * 0.95)),
    eyeBallY: Math.max(-1, Math.min(1, cy * 0.85)),
    browLY: Math.max(-1, Math.min(1, cy * 0.24)),
    browRY: Math.max(-1, Math.min(1, cy * 0.24)),
    ...extra,
  };
}

const CASES = [
  { id: '01_head_TL_macro', pose: { angleX: -42, angleY: 38, eyeBallX: -1.0, eyeBallY: -0.3 }, panY: -0.52, zoomOverride: 1.98 },
  { id: '02_head_TR_macro', pose: { angleX: 42, angleY: 38, eyeBallX: 1.0, eyeBallY: -0.3 }, panY: -0.52, zoomOverride: 1.98 },
  { id: '03_head_BL_macro', pose: { angleX: -42, angleY: -38, eyeBallX: -1.0, eyeBallY: -0.9 }, panY: -0.50, zoomOverride: 1.98 },
  { id: '04_head_BR_macro', pose: { angleX: 42, angleY: -38, eyeBallX: 1.0, eyeBallY: -0.9 }, panY: -0.50, zoomOverride: 1.98 },

  { id: '05_cursor_BL', pose: cursorCorner(-1, -1), panY: -0.44, zoomOverride: 1.72 },
  { id: '06_cursor_BR', pose: cursorCorner(1, -1), panY: -0.44, zoomOverride: 1.72 },
  { id: '07_cursor_TL', pose: cursorCorner(-1, 1), panY: -0.44, zoomOverride: 1.72 },
  { id: '08_cursor_TR', pose: cursorCorner(1, 1), panY: -0.44, zoomOverride: 1.72 },

  { id: '09_max_yawL_macro', pose: { angleX: -42, angleY: 10, eyeBallX: -1.0, eyeBallY: -0.2 }, panY: -0.52, zoomOverride: 1.98 },
  { id: '10_max_roll_open', pose: { angleX: 42, angleY: -36, angleZ: -34, bodyAngleX: 24, bodyAngleY: -16, bodyAngleZ: -18, eyeBallX: 1.0, eyeBallY: -0.8, mouthOpen: 0.85, mouthForm: 0.30 }, panY: -0.42, zoomOverride: 1.65 },
  { id: '11_wink_corner', pose: cursorCorner(-0.9, -0.85, { eyeOpenL: 1.02, eyeOpenR: 0.0, eyeSmileL: 0.14, eyeSmileR: 0.88, browLY: 0.32, browRY: -0.08, browAngle: 0.20, mouthOpen: 0.34, mouthForm: 0.56, mouthMood: 0.38, eyeSparkle: 0.72 }), panY: -0.48, zoomOverride: 1.85 },
  { id: '12_lean_BL', pose: { angleX: -36, angleY: -30, angleZ: 20, bodyAngleX: -18, bodyAngleY: -12, bodyAngleZ: 14, bodyLeanZ: 1.0, eyeBallX: -0.8, eyeBallY: -0.6, mouthOpen: 0.30, mouthForm: 0.52 }, panY: -0.34, zoomOverride: 1.38 },
];

// Mark and drain a 4-connected component. The queue retains its member indices for measurement.
function flood(mask, queue, start, w, h) {
  let count = 1;
  mask[start] = 0;
  queue[0] = start;
  function add(i) {
    if (mask[i]) { mask[i] = 0; queue[count++] = i; }
  }
  for (let k = 0; k < count; k++) {
    const i = queue[k], x = i % w;
    if (x > 0) add(i - 1);
    if (x + 1 < w) add(i + 1);
    if (i >= w) add(i - w);
    if (i + w < w * h) add(i + w);
  }
  return count;
}

function clearBorderComponents(mask, queue, w, h) {
  function clear(i) { if (mask[i]) flood(mask, queue, i, w, h); }
  for (let x = 0; x < w; x++) { clear(x); clear((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { clear(y * w); clear(y * w + w - 1); }
}

function luminance(data, i) {
  return data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
}

// Probe outward normal to each exposed pixel edge. Allow two transition pixels
// before measuring the consecutive opaque run, capped at 16 capture pixels.
function measureRim(data, pixels, count, w, h) {
  let edges = 0, high = 0, alphaSum = 0, thickness = 0;
  for (let k = 0; k < count; k++) {
    const i = pixels[k], x = i % w, y = Math.floor(i / w);
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const step = dx + dy * w;
      const a = data[(i + step) * 4 + 3];
      if (a < 20) continue;
      edges++;
      alphaSum += a;
      if (a >= 180) high++;
      let run = 0;
      for (let d = 1; d <= 18; d++) {
        const xx = x + dx * d, yy = y + dy * d;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) break;
        if (data[(i + d * step) * 4 + 3] >= 180) {
          if (++run === 16) break;
        } else if (run || d > 2) break;
      }
      thickness += run;
    }
  }
  return { edges, meanAlpha: alphaSum / edges, opaqueFraction: high / edges, meanOpaqueThicknessPx: thickness / edges };
}

function components(mask, queue, w, h, data, min, max, kind) {
  const blobs = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const area = flood(mask, queue, i, w, h);
    if (area < min || area > max) continue;
    let left = w, top = h, right = 0, bottom = 0, sx = 0, sy = 0, alpha = 0, lum = 0;
    for (let j = 0; j < area; j++) {
      const p = queue[j], x = p % w, y = Math.floor(p / w);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
      sx += x + 0.5; sy += y + 0.5;
      alpha += data[p * 4 + 3]; lum += luminance(data, p * 4);
    }
    // Box uses pixel edges (right and bottom exclusive); centroid uses continuous screen coordinates.
    const centroid = [sx / area, sy / area];
    const blob = { kind, area, bbox: [left, top, right + 1, bottom + 1], centroid,
      relativeCentroid: [centroid[0] / w, centroid[1] / h], meanAlpha: alpha / area, meanLuminance: lum / area };
    if (kind === 'hole') blob.rim = measureRim(data, queue, area, w, h);
    blobs.push(blob);
  }
  return blobs.sort((a, b) => b.area - a.area);
}

export function scanFrame(data, w, h, { minHoleArea, maxHoleArea, minHaloArea }) {
  if (data.length !== w * h * 4) throw new Error('Incomplete RGBA capture');
  const n = w * h, queue = new Int32Array(n), empty = new Uint8Array(n), nonCore = new Uint8Array(n);
  // Summed-area table gives exact square dilation at both radii with four reads per box.
  const stride = w + 1, coreIntegral = new Uint32Array(stride * (h + 1));
  let zeroAlpha = 0, solidCore = 0;
  for (let y = 0, i = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++, i++) {
      const a = data[i * 4 + 3];
      empty[i] = a < 20;
      nonCore[i] = a < 200;
      if (a === 0) zeroAlpha++;
      if (a >= 200) { solidCore++; sum++; }
      coreIntegral[(y + 1) * stride + x + 1] = coreIntegral[y * stride + x + 1] + sum;
    }
  }
  clearBorderComponents(empty, queue, w, h);
  const holes = components(empty, queue, w, h, data, minHoleArea, maxHoleArea, 'hole');
  clearBorderComponents(nonCore, queue, w, h); // remaining non-core islands are enclosed
  function nearCore(x, y, r) {
    const l = Math.max(0, x - r), t = Math.max(0, y - r) * stride;
    const right = Math.min(w, x + r + 1), b = Math.min(h, y + r + 1) * stride;
    return coreIntegral[b + right] - coreIntegral[t + right] - coreIntegral[b + l] + coreIntegral[t + l] > 0;
  }
  const dark = new Uint8Array(n), thick = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    if (a < 10 || a > 185 || nonCore[i] || luminance(data, 4 * i) >= 118) continue;
    const x = i % w, y = Math.floor(i / w);
    dark[i] = nearCore(x, y, 16) && !nearCore(x, y, 2);
  }
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      thick[i] = dark[i] && dark[i - 1] && dark[i + 1] &&
        dark[i - w - 1] && dark[i - w] && dark[i - w + 1] &&
        dark[i + w - 1] && dark[i + w] && dark[i + w + 1];
    }
  }
  return { zeroAlpha, solidCore, holes, halos: components(thick, queue, w, h, data, minHaloArea, Infinity, 'halo') };
}

// One neutral component can explain at most one current component.
export function unmatched(blobs, baseline) {
  const candidates = blobs.map(blob => {
    const nearby = [];
    for (const [j, ref] of baseline.entries()) {
      const ratio = Math.max(blob.area / ref.area, ref.area / blob.area);
      const distance = Math.hypot(blob.centroid[0] - ref.centroid[0], blob.centroid[1] - ref.centroid[1]);
      if (ratio <= 1.6 && distance <= 28) nearby.push({ j, distance });
    }
    return nearby.sort((a, b) => a.distance - b.distance);
  });
  // Reassign an ambiguous neighbor when another component has only that match.
  const owners = new Map();
  function assign(i, visited) {
    for (const { j } of candidates[i]) {
      if (visited.has(j)) continue;
      visited.add(j);
      if (!owners.has(j) || assign(owners.get(j), visited)) {
        owners.set(j, i);
        return true;
      }
    }
    return false;
  }
  const order = blobs.map((_, i) => i).sort((a, b) =>
    (candidates[a][0]?.distance ?? Infinity) - (candidates[b][0]?.distance ?? Infinity));
  for (const i of order) assign(i, new Set());
  const matched = new Set(owners.values());
  return blobs.filter((_, i) => !matched.has(i));
}

async function startServer() {
  const probe = createServer();
  await new Promise((ok, fail) => probe.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise(ok => probe.close(ok));
  const url = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port) },
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((ok, fail) => {
      const timeout = setTimeout(() => fail(new Error('Studio server startup timed out')), 12000);
      child.once('error', e => { clearTimeout(timeout); fail(e); });
      child.once('exit', code => { clearTimeout(timeout); fail(new Error('Studio server exited ' + code)); });
      let log = '';
      child.stdout.on('data', chunk => {
        log += chunk;
        if (log.includes(url)) { clearTimeout(timeout); ok(); }
      });
    });
    return { child, url };
  } catch (e) { child.kill(); throw e; }
}


async function capture(page, size, camera, pose) {
  const encoded = await page.evaluate(async ({ size, camera, pose, neutral }) => {
    const cook = window.__COOK__, canvas = document.getElementById('gl-canvas');
    // Force a square drawing buffer as well as a square readback (no stretched viewport).
    if (canvas.width !== size || canvas.height !== size) throw new Error('Unexpected WebGL viewport ' + canvas.width + 'x' + canvas.height);
    cook.setView({ ...camera, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, cleanHud: true });
    // Studio resets all springs, but its autonomous saccade/blink countdowns
    // survive resetNeutral. Restart those clocks for this isolated capture.
    const { CommercialLive2DPhysics } = await import('/src/engine/physics.js');
    const proto = CommercialLive2DPhysics.prototype, reset = proto.resetNeutral;
    const initial = new CommercialLive2DPhysics();
    proto.resetNeutral = function () {
      reset.call(this);
      this.saccadeTimer = initial.saccadeTimer;
      this.blinkTimer = initial.blinkTimer;
    };
    try { cook.setPose(neutral, { freeze: true, zeroPhysics: true }); }
    finally { proto.resetNeutral = reset; }
    cook.setPose({ ...neutral, ...pose }, { freeze: true, zeroPhysics: false, breath: 0.45, settleTicks: 26, physicsStrength: 0.85 });
    const off = document.createElement('canvas');
    off.width = off.height = size;
    const ctx = off.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(canvas, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const bytes = new Uint8Array(data.buffer);
    if (bytes.toBase64) return bytes.toBase64();
    let raw = '';
    for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(raw);
  }, { size, camera, pose, neutral });
  return Buffer.from(encoded, 'base64');
}

async function addTile(page, size, index, count, id, defects) {
  // Keep the source framebuffer untouched. Only this diagnostic sheet has a dark backing.
  await page.evaluate(({ size, index, count, id, defects }) => {
    const tile = Math.min(420, size), header = 27, cols = Math.min(count, 4);
    let sheet = document.getElementById('alpha-ci-sheet');
    if (!sheet) {
      sheet = document.createElement('canvas'); sheet.id = 'alpha-ci-sheet';
      sheet.width = cols * tile; sheet.height = Math.ceil(count / cols) * (tile + header);
      sheet.hidden = true; document.body.appendChild(sheet);
    }
    const ctx = sheet.getContext('2d');
    ctx.save();
    ctx.translate(index % cols * tile, Math.floor(index / cols) * (tile + header));
    ctx.fillStyle = '#363642'; ctx.fillRect(0, 0, tile, tile + header);
    ctx.fillStyle = 'white'; ctx.font = '15px sans-serif'; ctx.fillText(id + '  (' + defects.length + ')', 8, 19);
    ctx.translate(0, header); ctx.scale(tile / size, tile / size);
    ctx.drawImage(document.getElementById('gl-canvas'), 0, 0, size, size);
    ctx.lineWidth = 2 * size / tile;
    for (const { kind, bbox: [l, t, r, b] } of defects) {
      ctx.strokeStyle = kind === 'hole' ? '#ff25ca' : '#26ffff';
      ctx.strokeRect(l - 2, t - 2, r - l + 4, b - t + 4);
    }
    ctx.restore();
  }, { size, index, count, id, defects });
}

async function main() {
  const { values: v } = parseArgs({ options: {
    out: { type: 'string', default: 'cook/boundary/alpha_ci' }, report: { type: 'string' },
    size: { type: 'string', default: '760' }, cases: { type: 'string', default: 'all' },
    'min-hole-area': { type: 'string', default: '18' }, 'max-hole-area': { type: 'string', default: '9000' },
    'min-halo-area': { type: 'string', default: '45' }, 'warn-only': { type: 'boolean' },
  } });
  const size = integer('--size', v.size);
  const thresholds = { minHoleArea: integer('--min-hole-area', v['min-hole-area']),
    maxHoleArea: integer('--max-hole-area', v['max-hole-area']), minHaloArea: integer('--min-halo-area', v['min-halo-area']) };
  if (thresholds.maxHoleArea < thresholds.minHoleArea) throw new Error('Invalid hole area range');
  if (!['all', 'corners', 'quick'].includes(v.cases)) throw new Error('Unknown --cases ' + v.cases);
  const base = { id: 'neutral', pose: {} };
  const expressions = ['joy', 'angry', 'sad', 'vowelA', 'lean', 'puff'].map(id => ({ id, pose: presets[id] }));
  const cases = v.cases === 'quick' ? [base, CASES[3], CASES[9], expressions[5]]
    : [base, ...CASES, ...(v.cases === 'all' ? expressions : [])];
  const out = path.resolve(root, v.out), reportPath = path.resolve(root, v.report ?? path.join(out, 'alpha_hole_halo_report.json'));
  await mkdir(out, { recursive: true });
  await mkdir(path.dirname(reportPath), { recursive: true });
  const { rig, layers, inspector, solve } = await loadModel();
  const [cw, ch] = rig.canvasSize;
  const report = { size, thresholds, physics: { settleTicks: 26, dt: 0.016, strength: 0.85, renderStrength: 0.65, breath: 0.45 },
    baselineMatch: { distancePx: 28, maxAreaRatio: 1.6 },
    severityRule: 'P0 for every above-threshold component unmatched in the same-view neutral frame',
    baselines: {}, cases: [], totals: { holes: 0, halos: 0, p0: 0 } };
  let browser, server;
  try {
    server = await startServer();
    browser = await chromium.launch({ executablePath: browserPath(), headless: true,
      args: ['--no-proxy-server', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const u = new URL(route.request().url());
      if (u.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
      return u.origin === server.url || ['data:', 'blob:'].includes(u.protocol) ? route.continue() : route.abort();
    });
    await page.goto(server.url + '/?cook=1', { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__COOK__), null, { timeout: 60000 });
    await page.addStyleTag({ content: '#gl-canvas {position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;}' });
    await page.evaluate(() => dispatchEvent(new Event('resize')));
    for (const [index, c] of cases.entries()) {
      const camera = { zoom: c.zoomOverride ?? 1, panX: c.panX ?? 0, panY: c.panY ?? 0 };
      const view = [camera.zoom, camera.panX, camera.panY].join(',');
      let data;
      if (!report.baselines[view]) {
        data = await capture(page, size, camera, {});
        const baseline = scanFrame(data, size, size, { minHoleArea: Math.ceil(thresholds.minHoleArea / 1.6),
          maxHoleArea: Math.floor(thresholds.maxHoleArea * 1.6), minHaloArea: Math.ceil(thresholds.minHaloArea / 1.6) });
        report.baselines[view] = { camera, ...baseline };
      }
      if (!data || c !== base) data = await capture(page, size, camera, c.pose);
      const frame = scanFrame(data, size, size, thresholds);
      if (!frame.zeroAlpha || !frame.solidCore) throw new Error('Invalid transparent character frame for ' + c.id);
      const baseline = report.baselines[view];
      const holes = unmatched(frame.holes, baseline.holes), halos = unmatched(frame.halos, baseline.halos);
      const drawList = solve(c.pose, 26);
      const toModel = (x, y) => screenToCanvas4K(x, y, size, size, cw, ch, camera);
      // Include a two-pixel collar of painted neighbors around otherwise empty holes.
      for (const d of [...holes, ...halos]) {
        d.severity = 'P0';
        d.canvasCentroid = toModel(...d.centroid);
        const [l, t, r, b] = d.bbox;
        const a = toModel(l - 2, t - 2), z = toModel(r + 2, b + 2);
        const region = inspector.inspectRegion(a.x, a.y, z.x, z.y, layers, drawList);
        d.suspectedLayers = region.topContributors;
      }
      const result = { id: c.id, pose: c.pose, view, zeroAlpha: frame.zeroAlpha, solidCore: frame.solidCore,
        matchedBaseline: { holes: frame.holes.length - holes.length, halos: frame.halos.length - halos.length }, holes, halos };
      if (c === base) {
        const anchor = canvas4KToScreen(...rig.anchors.faceCenter, size, size, cw, ch, camera);
        const x = Math.floor(anchor.x), y = Math.floor(anchor.y), p = toModel(x + 0.5, y + 0.5);
        const hit = inspector.inspectPoint(p.x, p.y, layers, drawList);
        const rgba = [...data.subarray(4 * (y * size + x), 4 * (y * size + x + 1))];
        result.faceCenter = { screenPixel: [x, y], capturedRgba: rgba, inspectorRgba: hit.finalRgba, layer: hit.topContributors[0]?.id };
        if (rgba[3] < 180 || !hit.totalLayersHit || hit.finalRgba[3] < 180) throw new Error('Projected faceCenter missed');
      }
      report.cases.push(result);
      report.totals.holes += holes.length; report.totals.halos += halos.length;
      await addTile(page, size, index, cases.length, c.id, [...holes, ...halos]);
      console.log(c.id, '| new holes', holes.length, '| new halos', halos.length, '| transparent pixels', frame.zeroAlpha);
    }
    if (errors.length) throw new Error(errors.join('\n'));
    const sheet = await page.evaluate(() => document.getElementById('alpha-ci-sheet').toDataURL('image/png').split(',')[1]);
    await writeFile(path.join(out, 'alpha_hole_halo_overlay.png'), Buffer.from(sheet, 'base64'));
    report.totals.p0 = report.totals.holes + report.totals.halos;
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
    console.log(reportPath, report.totals);
    if (report.totals.p0 && !v['warn-only']) process.exitCode = 1;
  } finally {
    try { await browser?.close(); } finally { server?.child.kill(); }
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
  main().catch(e => { console.error(e); process.exitCode = 1; });
