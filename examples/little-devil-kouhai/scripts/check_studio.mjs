// Exercise a real local HTTP load, independent of the fixed-clock snapshot runner.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { browserPath } from './local_browser.mjs';
import { EXPRESSIONS } from '../src/ui/studio.js';
import { EXPRESSION_CATALOG } from '../src/ui/demo-recorder.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const { values: { plates } } = parseArgs({options:{plates:{type:'string'},showcase:{type:'boolean'}}});
if (plates) {
  await mkdir(path.dirname(plates), { recursive: true });
  await mkdir(plates);
}
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: root, env: { ...process.env, PORT: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const origin = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Studio startup timed out')), 12000);
    server.once('error', reject);
    server.once('exit', code => reject(Error('Studio exit ' + code)));
    server.stdout.on('data', data => {
      const url = /http:\/\/127\.0\.0\.1:\d+/.exec(String(data));
      if (url) { clearTimeout(timeout); resolve(url[0]); }
    });
  });
  browser = await chromium.launch({executablePath:browserPath(), headless:true, args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({viewport:{width:1600, height:900}});
  await page.addInitScript(() => {
    window.__deviceRequests = 0;
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        window.__deviceRequests++;
        throw Error('Unexpected camera or microphone request');
      }
    });
  });
  const errors = [], atlases = new Set(), modules = new Set();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => {
    // The WASM runtime logs this successful CPU initialization via stderr.
    if (event.type() === 'error' && event.text() !== 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.') {
      errors.push(event.text());
    }
  });
  page.on('requestfailed', req => errors.push(req.url()));
  page.on('response', res => {
    if (res.status() >= 400) errors.push(res.status() + ' ' + res.url());
    if (/\/atlas_\d+\.png$/.test(res.url())) atlases.add(res.url());
    const engine = new URL(res.url()).pathname.match(/^\/src\/engine\/([a-z0-9_-]+\.mjs)$/);
    if (engine && res.ok()) modules.add(engine[1]);
  });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort('blockedbyclient'));
  await page.goto(origin);
  await page.waitForFunction(() => window.__COOK__ && document.querySelectorAll('.expr-btn').length === 23);
  const metrics = await page.evaluate(() => window.__COOK__.getMetrics());
  assert.equal(metrics.layerCount, 265);
  assert.equal(metrics.groupCount, 10);
  assert.equal(metrics.atlasCount, 12);
  assert.equal(atlases.size, metrics.atlasCount);
  for (const name of ['hair.mjs', 'hair_data.mjs', 'tail.mjs', 'tail_weights.mjs', 'seams.mjs']) {
    assert.ok(modules.has(name), 'Studio did not load ' + name);
  }
  const buttons = await page.locator('.expr-btn').evaluateAll(items => items.map(item => item.dataset.expr));
  assert.deepEqual([...buttons].sort(), Object.keys(EXPRESSIONS).sort());
  assert.deepEqual([...buttons].sort(), EXPRESSION_CATALOG.map(entry => entry.key).sort());
  for (const id of buttons) {
    if (await page.locator('#extra-expressions [data-expr="' + id + '"]').count()) {
      await page.locator('#more-expressions').click();
    }
    await page.locator('.expr-btn[data-expr="' + id + '"]').click();
    assert.equal(await page.locator('.expr-btn.active').getAttribute('data-expr'), id);
  }
  for (const key of ['wire','explode']) {
    const control = page.locator('#btn-' + key + '-quick');
    for (const expected of [true,false]) {
      await control.click();
      assert.equal(await control.evaluate(el => el.classList.contains('active')),expected);
    }
  }
  const preview = page.locator('#btn-try-speech');
  await preview.click();
  await page.waitForFunction(() => document.querySelector('#speech-state').textContent === '说话中'
    && document.querySelector('#speech-meter').value > 0.04);
  await page.waitForFunction(() => document.querySelector('#speech-state').textContent === '停顿');
  await page.waitForFunction(() => document.querySelector('#speech-state').textContent === '未开启'
    && document.querySelector('#speech-meter').value === 0);
  assert.equal(await preview.getAttribute('aria-pressed'), 'false');
  // Start the actual bundled classifier on silence. No audio device or network.
  const classification = await page.evaluate(async () => {
    const worker = new Worker('./src/engine/laughter-worker.js');
    try {
      return await new Promise((resolve, reject) => {
        worker.onerror = e => reject(Error(e.message));
        worker.onmessage = ({data}) => {
          if (data.error) reject(Error(data.error));
          else if (data.ready) worker.postMessage({pcm:new Float32Array(15600), at:1});
          else resolve(data);
        };
        setTimeout(() => reject(Error('Audio test timeout')), 30000);
      });
    } finally { worker.terminate(); }
  });
  assert.ok(Number.isFinite(classification.laugh) && classification.laugh < .5);
  const deviceRequests = await page.evaluate(() => window.__deviceRequests);
  assert.equal(deviceRequests, 0);
  const downloads = await page.locator('a[download]').evaluateAll(items => items.map(item => item.href));
  assert.equal(downloads.length, 2);
  for (const link of downloads) {
    const url = new URL(link);
    assert.equal(url.origin, origin);
    const response = await fetch(url,{method:'HEAD'});
    assert.equal(response.status,200,link);
    assert.equal(Number(response.headers.get('content-length')), (await stat(path.join(root,url.pathname))).size);
  }
  const saved = new Set();
  if (plates) {
    await page.exposeFunction('saveCookPlate', async (name, dataURL) => {
      assert.match(name,/^S\d{2}_[a-zA-Z0-9_-]+\.png$/);
      assert.ok(dataURL.startsWith('data:image/png;base64,'));
      await writeFile(path.join(plates,name), Buffer.from(dataURL.split(',')[1],'base64'), {flag:'wx'});
      saved.add(name);
    });
    await page.goto(origin + '/?cook=1');
    await page.waitForFunction(() => !!window.__COOK__);
    await page.evaluate(() => window.__COOK__.captureAll());
    assert.equal(saved.size, 45);
    assert.ok(saved.has('S01_full.png') && saved.has('S05_wire.png'));
  }
  if (process.argv.includes('--showcase')) {
    const { review } = await import('./check_showcase.mjs');
    await page.route('**/scripts/expression_regression_browser.js', route => route.fulfill({
      contentType:'text/javascript', body:'export function installExpressionCapture(s){window.studio=s}'
    }));
    await page.goto(origin + '/?cook=1&regression=expressions');
    await page.waitForFunction(() => window.studio);
    const dir = path.join(root, 'build/showcase');
    await mkdir(dir, {recursive:true});
    await review(page,dir,{},false,true);
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:browser.version(), ...metrics, buttons, downloads:downloads.length,
    bindingModules:[...modules].sort(), speechPreview:true, deviceRequests,
    captured:saved.size, errors}));
} finally {
  await browser?.close();
  server.kill();
}
