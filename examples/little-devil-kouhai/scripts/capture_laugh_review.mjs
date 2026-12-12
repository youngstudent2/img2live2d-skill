// Replay the actual Studio expression buttons with a fixed close camera and clock.
// Usage: node scripts/capture_laugh_review.mjs MODEL_ROOT NEW_OUTPUT_DIRECTORY
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [modelArg, outArg, mode, pairs] = process.argv.slice(2);
if (mode && !['--all-expressions', '--mouth-pairs', '--face-drivers'].includes(mode)) throw new Error('Unknown capture mode: ' + mode);
if (pairs && mode !== '--mouth-pairs') throw new Error('A pair filter applies only to --mouth-pairs.');
if (!modelArg || !outArg) throw new Error('Expected MODEL_ROOT and a new output directory.');
const model = path.resolve(modelArg), out = path.resolve(outArg);
await mkdir(path.dirname(out), { recursive: true });
await mkdir(out);
const errors = [], sources = {};
import { browserPath } from './local_browser.mjs';
const chrome = browserPath();
const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 800 }, deviceScaleFactor: 1 });
  page.on('pageerror', err => errors.push(err.message));
  page.on('requestfailed', request => errors.push(request.url()));
  const mime = { '.js':'text/javascript', '.html':'text/html', '.json':'application/json', '.css':'text/css', '.png':'image/png' };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://studio.test') return route.abort();
    const name = url.pathname.slice(1) || 'index.html';
    if (name === 'favicon.ico') return route.fulfill({ status: 204 });
    if (name === 'scripts/expression_regression_browser.js') {
      return route.fulfill({ contentType: 'text/javascript', body: 'export function installExpressionCapture(studio){window.laughStudio=studio}' });
    }
    const body = await readFile(path.join(model, name));
    sources[name] = createHash('sha256').update(body).digest('hex');
    await route.fulfill({ contentType: mime[path.extname(name)], body });
  });
  await page.goto('http://studio.test/?cook=1&regression=expressions');
  await page.waitForFunction(() => window.laughStudio);
  const settings = await page.evaluate(all => {
    const s = window.laughStudio, width = 704, height = 640, centerX = 1195, centerY = 945, verticalSpan = 1000;
    const [w,h] = s.rigData.canvasSize;
    const camera = { zoom: h / verticalSpan, panX: (w - 2*centerX)/h, panY: (2*centerY-h)/h, orbitYaw: 0, orbitPitch: 0 };
    document.body.classList.add('panel-collapsed');
    s.renderer.resize(width, height, 1);
    Object.assign(s.camera, camera); Object.assign(s.targetCamera, camera);
    s.setDriveMode('manual');
    const defaults = { ...s.params, autoBlink:false };
    const layerPose = id => Object.fromEntries(Object.entries(s.expressions[id]).filter(([,v])=>v!==null));
    const click = id => {
      document.querySelector('.expr-btn[data-expr="'+id+'"]').click();
      if (document.querySelector('.expr-btn.active')?.dataset.expr !== id) throw new Error('Button did not select '+id);
    };
    const offscreen=document.createElement('canvas'); offscreen.width=width; offscreen.height=height;
    const ctx = offscreen.getContext('2d', { alpha:false });
    const mouthTile = { x:252, y:390, width:208, height:146, columns:4, rows:4 };
    const shot = () => {
      ctx.fillStyle='#f0f2f8'; ctx.fillRect(0,0,width,height); ctx.drawImage(s.canvas,0,0,width,height);
      if (s.renderer.gl.isContextLost()) throw new Error('WebGL context lost');
      return offscreen.toDataURL('image/jpeg',.97).split(',')[1];
    };
    const fps = 20, ticksPerFrame = 3;
    let ticks=0, seed=4351;
    Math.random = () => { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
    const advance = () => {
      for(let j=0;j<ticksPerFrame;j++) s.advanceFrame(++ticks*1000/(fps*ticksPerFrame),1/(fps*ticksPerFrame));
    };
    const angles = { angleX:0, angleY:0, angleZ:0, bodyAngleX:0, bodyAngleY:0, bodyAngleZ:0, bodyLeanZ:0 };
    window.laughReview = {
      still(id,pose) {
        Object.assign(s.targetParams, defaults);
        click(id);
        window.__COOK__.setPose({ ...s.targetParams, ...pose }, { freeze:true, zeroPhysics:true });
        return {data:shot(), params:{...s.params}};
      },
      transition(from, to, count, mouths = false) {
        window.__COOK__.release();
        s.setDriveMode('manual');
        s.resetPhysics();
        seed = 4351; ticks = 0;
        Object.assign(s.params, defaults);
        Object.assign(s.targetParams, defaults);
        click(from);
        Object.assign(s.params, s.targetParams, angles);
        Object.assign(s.targetParams, angles);
        // Let the preceding button switch and its physics finish before Frame 0.
        for (let i = 0; i < 24; i++) advance();
        const frames = [];
        const tiles = mouths ? document.createElement('canvas') : null;
        if (mouths) {
          tiles.width = mouthTile.columns * mouthTile.width;
          tiles.height = mouthTile.rows * mouthTile.height;
        }
        const tileCtx = tiles?.getContext('2d', {alpha:false});
        for (let i = 0; i < count; i++) {
          if (i === 1) {
            click(to);
            Object.assign(s.targetParams, angles);
          }
          advance();
          if (mouths) {
            const {x,y,width,height,columns} = mouthTile;
            const ox = (i % columns)*width, oy = Math.floor(i/columns)*height;
            tileCtx.fillStyle = '#f0f2f8'; tileCtx.fillRect(ox,oy,width,height);
            tileCtx.drawImage(s.canvas,x,y,width,height,ox,oy,width,height);
          } else {
            frames.push({ data: shot(), params: {...s.params} });
          }
        }
        if (s.renderer.gl.isContextLost()) throw new Error('WebGL context lost during preset switch');
        return mouths ? tiles.toDataURL('image/jpeg',0.98).split(',')[1] : frames;
      },
      start() {
        window.__COOK__.release(); s.setDriveMode('manual'); s.resetPhysics();
        Object.assign(s.params, defaults); Object.assign(s.targetParams, defaults); click('smug');
        for(let i=0;i<30;i++) advance();
      },
      frame(i) {
        if(i===7) click('vowelA');
        if(i===31) Object.assign(s.targetParams,angles);
        if(i===44) Object.assign(s.targetParams,{angleX:-28,angleY:12,angleZ:-10});
        if(i===60) Object.assign(s.targetParams,{angleX:26,angleY:-16,angleZ:9});
        if(i===78) Object.assign(s.targetParams,angles);
        if(i===93) click('smug');
        advance();
        return { data:shot(), params:{...s.params}, button:document.querySelector('.expr-btn.active').dataset.expr };
      },
    };
    const buttons = [...document.querySelectorAll('button.expr-btn[data-expr]')];
    const list = all ? buttons.map(b => b.dataset.expr) : ['smug','vowelA'];
    return { width,height,camera,fps,ticksPerFrame,angles,zero:defaults,
      ...(all ? { labels:Object.fromEntries(buttons.map(b=>[b.dataset.expr,b.textContent.trim()])), mouthTile } : {}),
      expressions:Object.fromEntries(list.map(id=>[id,layerPose(id)])) };
  }, Boolean(mode));
  if (mode === '--face-drivers') {
    const {captureDriverHandoffs} = await import('./check_expression_drivers.mjs');
    await captureDriverHandoffs(page, out, sources, errors);
  } else if (mode) {
    const { captureAll, captureMouthPairs } = await import('./capture_expression_faces.mjs');
    if (mode === '--mouth-pairs') await captureMouthPairs(page, out, settings, sources, errors, pairs?.split(','));
    else await captureAll(page, out, settings, sources, errors);
  } else {
    const stills=[
      ['neutral','smug',settings.angles], ['natural','vowelA',{}], ['front','vowelA',settings.angles],
      ['left','vowelA',{...settings.angles,angleX:-28,angleY:12,angleZ:-10}],
      ['left-neutral','smug',{...settings.angles,angleX:-28,angleY:12,angleZ:-10}],
      ['right','vowelA',{...settings.angles,angleX:26,angleY:-16,angleZ:9}],
      ['right-neutral','smug',{...settings.angles,angleX:26,angleY:-16,angleZ:9}],
      ['speech-a','smug',{...settings.angles,mouthOpen:.85,mouthForm:.05}],
      ['speech-i','smug',{...settings.angles,mouthOpen:.48,mouthForm:.84}],
      ['speech-o','smug',{...settings.angles,mouthOpen:.52,mouthForm:-.82}],
    ];
    const stillParams = {};
    for (const [name,id,pose] of stills) {
      const {data, params}=await page.evaluate(([id,pose])=>window.laughReview.still(id,pose),[id,pose]);
      stillParams[name] = params;
      await writeFile(path.join(out,name+'.jpg'),Buffer.from(data,'base64'));
    }
    await mkdir(path.join(out,'frames'));
    await page.evaluate(()=>window.laughReview.start());
    const frames=[];
    for(let i=0;i<118;i++) {
      const {data,...state}=await page.evaluate(i=>window.laughReview.frame(i),i);
      const file='frames/'+String(i).padStart(3,'0')+'.jpg';
      await writeFile(path.join(out,file),Buffer.from(data,'base64'));
      frames.push({i,file,...state});
    }
    await writeFile(path.join(out,'capture.json'),JSON.stringify({settings,sources,stills,stillParams,frames,errors}));
    if(errors.length) throw new Error(errors.join('\n'));
    console.log(out,frames.length+' frames, '+stills.length+' held poses');
  }
} finally { await browser.close(); }
