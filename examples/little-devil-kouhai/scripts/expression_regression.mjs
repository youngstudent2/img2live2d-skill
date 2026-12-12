import { browserPath } from './local_browser.mjs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({ options: {
  out: { type: 'string' }, presets: { type: 'string' }, browser: { type: 'string' }, overview: { type: 'boolean' },
  details: { type: 'boolean' }, 'model-root': { type: 'string' }, 'detail-set': { type: 'string' },
  'solo-layers': { type: 'string' }, 'hide-layers': { type: 'string' },
  'camera-baseline': { type: 'string' },
  fps: { type: 'string', default: '24' }, width: { type: 'string', default: '704' },
  height: { type: 'string', default: '960' }, smoke: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (values.help || !values.out) {
  console.log('node scripts/expression_regression.mjs --out NEW_DIR [--presets joy,lean] [--fps 24] [--width 704 --height 960] [--browser CHROME_PATH] [--overview | --details [--detail-set costume|neckline]] [--smoke]');
  process.exit(values.help ? 0 : 2);
}
function integer(value, min, max, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return n;
}
const fps = integer(values.fps, 8, 60, 'fps');
const width = integer(values.width, 128, 4096, 'width');
const height = integer(values.height, 128, 4096, 'height');
const out = path.resolve(values.out);
const modelRoot = values['model-root'] ? path.resolve(values['model-root']) : root;
const detailSet = values['detail-set'];
if (detailSet && (!values.details || !['costume', 'neckline'].includes(detailSet))) throw new Error('--detail-set accepts costume or neckline and requires --details');
const detailFraming = detailSet || 'seams';
if (values.details && values.overview) throw new Error('Choose one framing: --details or --overview.');
if (!values.details && (values['solo-layers'] || values['hide-layers'])) throw new Error('Layer isolation requires --details.');
let cameraBaseline = null;
if (values['camera-baseline']) {
  cameraBaseline = JSON.parse(await readFile(path.resolve(values['camera-baseline'],'manifest.json'),'utf8'));
  if (!values.details || !cameraBaseline.completed || cameraBaseline.framing !== detailFraming || cameraBaseline.fps !== fps) {
    throw new Error('Camera baseline must be a completed detail capture at the same frame rate.');
  }
}
const hash = async name => createHash('sha256').update(await readFile(path.join(root,name))).digest('hex');

async function startStudio() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root, env: { ...process.env, PORT: String(port) }, windowsHide: true, stdio: ['ignore','pipe','pipe'],
  });
  const url = `http://127.0.0.1:${port}`;
  let message = '';
  child.stderr.on('data', d => { message += d; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Local Studio failed to start: ' + message)), 12000);
      child.once('error', err => { clearTimeout(timer); reject(err); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Studio exited (${code}): ${message}`)); });
      child.stdout.on('data', d => { if (String(d).includes(url)) { clearTimeout(timer); resolve(); } });
    });
  } catch (err) { child.kill(); throw err; }
  return { child, url };
}

const browserExecutable = () => browserPath(values.browser);

async function snapshot() {
  const rigBytes = await readFile(path.join(modelRoot,'assets/rig_v3.json'));
  const rig = JSON.parse(rigBytes);
  const sourceFiles = [];
  for (const dir of ['src/ui', 'src/engine']) {
    const entries = await readdir(path.join(modelRoot, dir), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.js')) sourceFiles.push(path.posix.join(dir, entry.name));
    }
  }
  const files = [...sourceFiles.sort(), 'index.html','styles.css','assets/master_4k.png',
    'scripts/expression_regression_browser.js',
    ...rig.atlases.map(atlas => path.posix.normalize(typeof atlas === 'string' ? atlas : atlas.file))];
  const data = new Map([['assets/rig_v3.json',rigBytes], ...await Promise.all(files.map(async file =>
    [file, await readFile(path.join(modelRoot,file))]))]);
  if (values.details) data.set('scripts/seam_detail_browser.js', await readFile(path.join(root,'scripts/seam_detail_browser.js')));
  const hashes = Object.fromEntries([...data].map(([name,bytes]) => [name,createHash('sha256').update(bytes).digest('hex')]));
  return { data, hashes };
}

await mkdir(path.dirname(out), { recursive: true });
await mkdir(out); // Per-run directory. Preserve earlier evidence even for a failed/interrupted take.
const manifest = {
  schema: 1, started: new Date().toISOString(), fps, width, height, completed: false,
  expectedPresets: [], presets: [], errors: [], scenario: {
    version: 1, motionSha256: await hash('src/engine/expression-regression.js'), seed: 20261210,
    driverSha256: await hash('scripts/expression_regression_browser.js'), smoke: Boolean(values.smoke),
  },
};
async function checkpoint() {
  await writeFile(path.join(out,'manifest.pending.json'), JSON.stringify(manifest));
  await rename(path.join(out,'manifest.pending.json'), path.join(out,'manifest.json'));
}
let server, browser;
try {
  const inputs = await snapshot();
  manifest.sources = inputs.hashes;
  manifest.scenario.motionSha256 = inputs.hashes['src/engine/expression-regression.js'];
  manifest.scenario.driverSha256 = inputs.hashes['scripts/expression_regression_browser.js'];
  server = await startStudio();
  browser = await chromium.launch({
    executablePath: browserExecutable(), headless: true, args: ['--no-proxy-server','--enable-unsafe-swiftshader'],
  });
  manifest.chromium = browser.version();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(30000);
  page.on('pageerror', err => manifest.errors.push(String(err)));
  page.on('console', msg => { if (msg.type() === 'error') manifest.errors.push(msg.text()); });
  page.on('requestfailed', req => manifest.errors.push(req.url() + ' ' + req.failure()?.errorText));
  page.on('response', res => { if (res.status() >= 400) manifest.errors.push(res.status() + ' ' + res.url()); });
  const mime = { '.js':'text/javascript', '.json':'application/json', '.html':'text/html', '.css':'text/css', '.png':'image/png' };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || 'index.html';
    if (url.origin === server.url && inputs.data.has(file)) {
      await route.fulfill({ contentType: mime[path.extname(file)], body: inputs.data.get(file) });
    } else if (file === 'favicon.ico') {
      await route.fulfill({ status: 204 });
    } else {
      await route.abort('blockedbyclient');
    }
  });
  const detailQuery = values.details ? '&seamDetails=1&detailSet=' + detailFraming : '';
  await page.goto(server.url + '/?cook=1&regression=expressions' + detailQuery, {waitUntil:'load'});
  await page.waitForFunction(() => window.__EXPRESSION_CAPTURE__, null, { timeout: 90000 });
  const state = await page.evaluate(overview => {
    const api = window.__EXPRESSION_CAPTURE__;
    if (overview) api.camera.zoom = 0.56;
    return { presets: api.presets, camera: api.camera, modelSize: api.modelSize };
  }, Boolean(values.overview));
  manifest.framing = values.details ? detailFraming : values.overview ? 'overview' : 'studio';
  if (values.details) {
    const ids = key => values[key] ? values[key].split(',').map(id => id.trim()).filter(Boolean) : [];
    manifest.details = await page.evaluate(([solo, hide]) => {
      const api = window.__SEAM_DETAILS__;
      api.setVisibility(solo, hide);
      return api.spec;
    }, [ids('solo-layers'), ids('hide-layers')]);
    if (cameraBaseline) {
      for (const field of ['width','height','columns','panels']) {
        if (JSON.stringify(manifest.details[field]) !== JSON.stringify(cameraBaseline.details[field])) throw new Error('Detail camera layout differs: ' + field);
      }
      manifest.lockedCameraBaseline = path.basename(path.resolve(values['camera-baseline']));
    }
  }
  const ids = state.presets.map(p => p.id);
  const schedule = await page.evaluate(async rate => {
    const { buildMotionFrames } = await import('/src/engine/expression-regression.js');
    return JSON.stringify(buildMotionFrames({ fps: rate }));
  }, fps);
  manifest.motionPlanSha256 = createHash('sha256').update(schedule).digest('hex');
  const selected = values.presets ? values.presets.split(',') : (values.smoke ? [ids[1] || ids[0]] : ids);
  if (!selected.length || new Set(selected).size !== selected.length || selected.some(id => !ids.includes(id))) {
    throw new Error('Unknown or duplicate preset. Available: ' + ids.join(','));
  }
  manifest.availablePresets = state.presets;
  manifest.expectedPresets = selected;
  manifest.modelSize = state.modelSize;
  manifest.scenario.camera = state.camera;
  const frozen = await page.evaluate(() => window.__EXPRESSION_CAPTURE__.frozenNeutral());
  manifest.fixedNeutral = 'fixed-neutral.png';
  await writeFile(path.join(out,manifest.fixedNeutral), Buffer.from(frozen,'base64'));
  const clickPreset = async id => {
    await page.locator(`button.expr-btn[data-expr="${id}"]`).click();
    if (await page.locator('button.expr-btn.active').getAttribute('data-expr') !== id) {
      throw new Error('Dock failed to select preset ' + id);
    }
  };
  await checkpoint();
  for (const id of selected) {
    const previous = ids[(ids.indexOf(id) + ids.length - 1) % ids.length];
    const entry = { ...state.presets.find(p => p.id === id), predecessor: previous, frames: [] };
    const config = { id, width, height, rate: fps, randomSeed: manifest.scenario.seed, smoke: Boolean(values.smoke) };
    const plan = await page.evaluate(c => window.__EXPRESSION_CAPTURE__.prepare(c), config);
    manifest.scenario.substeps = plan.substeps;
    manifest.probes = plan.coverage;
    entry.expectedFrames = plan.count;
    const reference = cameraBaseline?.presets.find(p => p.id === id);
    if (cameraBaseline && (reference?.frames.length !== plan.count || reference.predecessor !== previous)) {
      throw new Error('Missing matching camera track for ' + id);
    }
    manifest.presets.push(entry);
    await mkdir(path.join(out,'frames',id), {recursive:true});
    await clickPreset(previous);
    await page.evaluate(() => window.__EXPRESSION_CAPTURE__.prime());
    for (let first = 0; first < plan.count;) {
      if (first === 1 || first === plan.neutralClick) {
        // Exercise the normal cursor-mode HUD handler from a bottom-edge pointer position.
        await page.evaluate(() => window.__EXPRESSION_CAPTURE__.cursorMode());
        await page.mouse.move(500, 833);
        await clickPreset(first === 1 ? id : 'smug');
      }
      const boundary = first === 0 ? 1 : first < plan.neutralClick ? plan.neutralClick : plan.count;
      const last = Math.min(first + (values.details ? 1 : 4), boundary);
      const centers = reference?.frames[first].centers ?? null;
      if (reference && (!Array.isArray(centers) || centers.length !== manifest.details.panels.length
          || centers.some(p => !Array.isArray(p) || p.length !== 2 || p.some(value => !Number.isFinite(value))))) {
        throw new Error('Invalid baseline camera centers: ' + id + ' #' + first);
      }
      const frames = await page.evaluate(([start,end,details,centers]) => {
        const frames = [];
        for (let i = start; i < end; i++) {
          const frame = window.__EXPRESSION_CAPTURE__.step(i);
          if (details) Object.assign(frame, window.__SEAM_DETAILS__.capture(centers, frame.landmark));
          frames.push(frame);
        }
        return frames;
      }, [first,last,Boolean(values.details),centers]);
      for (const {data,...frame} of frames) {
        frame.file = `frames/${id}/${String(frame.index).padStart(4,'0')}.${values.details ? 'png' : 'jpg'}`;
        await writeFile(path.join(out,frame.file), Buffer.from(data,'base64'));
        entry.frames.push(frame);
      }
      first = last;
    }
    await checkpoint();
    console.log(`${id}: ${plan.count} frames (${manifest.presets.length}/${selected.length})`);
  }
  const latestSources = (await snapshot()).hashes;
  manifest.sourceChangesAfterSnapshot = Object.keys({...manifest.sources,...latestSources}).filter(
    key => latestSources[key] !== manifest.sources[key]);
  if (manifest.errors.length) throw new Error('Browser errors occurred during capture.');
  manifest.completed = true;
} catch (err) {
  manifest.errors.push(String(err));
  console.error(err);
  process.exitCode = 1;
} finally {
  manifest.finished = new Date().toISOString();
  await checkpoint();
  if (browser) await browser.close();
  if (server) server.child.kill();
}
