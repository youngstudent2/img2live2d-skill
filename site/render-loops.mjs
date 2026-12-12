// Run after site/build.py with Chromium and FFmpeg (libwebp_anim) installed.
// The same renderer and presets as the live stage produce the gallery loops.
import {chromium} from '../examples/little-devil-kouhai/node_modules/playwright-core/index.mjs';
import {browserPath} from '../examples/little-devil-kouhai/scripts/local_browser.mjs';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolve, sep} from 'node:path';
import {spawnSync} from 'node:child_process';

const dir = new URL('./loops/', import.meta.url);
const output = process.argv[2] ? pathToFileURL(resolve(process.argv[2])+sep) : new URL('../_site/', import.meta.url);
await mkdir(dir, {recursive: true});
const browser = await chromium.launch({headless:true, executablePath:browserPath(), args:['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage();
  await page.route('**/*', route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({contentType:'text/html', body:'<!doctype html><title>Capture</title>'});
    if (!/^\/(?:assets\/|engine\/)?[\w.-]+\.(?:m?js|png|json)$/.test(pathname)) return route.abort();
    const contentType=pathname.endsWith('.mjs') ? 'text/javascript' : undefined;
    return route.fulfill({path:fileURLToPath(new URL(pathname.slice(1), output)),contentType});
  });
  await page.goto('http://127.0.0.1/');
  const keys = await page.evaluate(async() => {
    const {createStage} = await import('./stage.js');
    const {default:presets} = await import('./presets.js');
    const stage = await createStage(document.createElement('canvas'));
    window.capture = (key, count) => {
      const p = presets[key], base = {...p};
      const frames = [];
      // Animate the rig around its preset pose on a periodic curve.
      for (let i=0; i<count; i++) {
        const t = i/count, phase = t*Math.PI*2;
        const blink = Math.abs(t-.625) < .061 ? Math.abs(t-.625)/.061 : 1;
        p.angleX = base.angleX + 13*Math.sin(phase);
        p.angleZ = base.angleZ + 4*Math.sin(phase*2);
        p.angleY = base.angleY + 5*(1-Math.cos(phase));
        p.eyeOpenL = base.eyeOpenL*blink;
        p.eyeOpenR = base.eyeOpenR*blink;
        frames.push(stage.portrait(key));
      }
      Object.assign(p, base);
      return frames;
    };
    return Object.keys(presets);
  });
  for (const key of keys) {
    const frames = await page.evaluate(k => window.capture(k, 24), key);
    const input = Buffer.concat(frames.map(data => Buffer.from(data.split(',')[1],'base64')));
    const result = spawnSync('ffmpeg', [
      '-v','error','-f','image2pipe','-framerate','12','-vcodec','webp','-i','-',
      '-vf','scale=160:160:flags=lanczos','-c:v','libwebp_anim','-quality','76',
      '-compression_level','5','-loop','0','-f','webp','-'
    ], {input, maxBuffer:4*1024**2});
    if (result.error) throw result.error;
    if (result.status || !result.stdout.includes('ANIM') || !result.stdout.includes('ANMF')) {
      throw Error('Failed to encode '+key+': '+result.stderr);
    }
    await writeFile(new URL(key+'.webp',dir),result.stdout);
    console.log(key,result.stdout.length);
  }
} finally {
  await browser.close();
}
