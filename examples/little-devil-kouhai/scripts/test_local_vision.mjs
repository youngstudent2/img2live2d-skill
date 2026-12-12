// Offline inference smoke test. No camera or microphone is requested.
// node scripts/test_local_vision.mjs [--server http://127.0.0.1:4174] [--image path/to/test.jpg] [--gpu] [--nosimd]
// --tracker --image closed-lips.jpg exercises the same model loader and frame loop as Studio.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: {
  server: { type:'string' }, image: { type:'string' }, gpu: { type:'boolean' }, nosimd: { type:'boolean' },
  tracker: { type:'boolean' }
}});
const origin = new URL(values.server || 'http://127.0.0.1:4174').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const root = new URL('../assets/vision/', import.meta.url);
const pinned = JSON.parse(readFileSync(new URL('sha256.json',root)));
const hash = b => createHash('sha256').update(b).digest('hex');
const files = new Map();
for (const [name, digest] of Object.entries(pinned)) {
  const data = readFileSync(new URL(name, root));
  assert.equal(hash(data), digest, name);
  files.set('/assets/vision/'+name, data);
}
const image = values.image ? readFileSync(values.image).toString('base64') : '';
if (values.tracker) {
  assert(image && !values.gpu && !values.nosimd, 'Use --tracker with --image and default delegate settings');
  files.set('/src/engine/tracking.js',readFileSync(new URL('../src/engine/tracking.js',import.meta.url)));
}
const executablePath = [process.env.CHROMIUM_PATH, process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  chromium.executablePath()].find(p=>p && existsSync(p));
assert(executablePath, 'Set CHROME_PATH to a local Chromium executable');
const browser = await chromium.launch({executablePath,headless:true,args:['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({serviceWorkers:'block'});
  const errors = [], loaded = [];
  let mime;
  page.on('pageerror', e=>errors.push(String(e)));
  await page.route('**/*', async route=>{
    const url = new URL(route.request().url());
    const name = url.pathname;
    if (url.origin === origin && name === '/test') {
      return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="icon" href="data:,">'});
    }
    if (url.origin !== origin || !files.has(name) || route.request().method() !== 'GET') {
      errors.push('Unexpected request: '+url.href);
      return route.abort();
    }
    const body = files.get(name);
    const contentType = name.endsWith('.wasm') ? 'application/wasm'
      : name.endsWith('.task') ? 'application/octet-stream' : 'text/javascript';
    loaded.push(name);
    if (values.server) {
      const response = await route.fetch({maxRedirects:0});
      if (!response.ok() || hash(await response.body()) !== hash(body)) {
        errors.push('Server file mismatch: '+name);
        return route.abort();
      }
      if (name.endsWith('.wasm')) mime = response.headers()['content-type'];
      return route.fulfill({response});
    }
    if (name.endsWith('.wasm')) mime = contentType;
    return route.fulfill({body,contentType});
  });
  await page.goto(origin+'/test');
  const result = await page.evaluate(async ({image,delegate,nosimd,studio})=>{
    let model, tracker;
    if (studio) {
      const { WebcamFaceTracker } = await import('/src/engine/tracking.js');
      tracker = new WebcamFaceTracker();
      model = await tracker.createLandmarker(()=>true);
    } else {
      const { FaceLandmarker, FilesetResolver } = await import('/assets/vision/vision_bundle.mjs');
      const base = location.origin+'/assets/vision/';
      const fileset = nosimd ? {
        wasmLoaderPath:base+'wasm/vision_wasm_nosimd_internal.js',
        wasmBinaryPath:base+'wasm/vision_wasm_nosimd_internal.wasm',
      } : await FilesetResolver.forVisionTasks(base+'wasm');
      model = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions:{delegate,modelAssetPath:base+'face_landmarker.task'},
        runningMode:'VIDEO',numFaces:1,
        outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true,
      });
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 600;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#777';
      ctx.fillRect(0,0,512,600);
      const blank = model.detectForVideo(canvas,100).faceLandmarks.length;
      if (!image) return {blank,delegate};
      const img = new Image();
      img.src = 'data:image/'+(image.startsWith('iVBOR') ? 'png' : 'jpeg')+';base64,'+image;
      await img.decode();
      const scale = Math.min(512/img.width,600/img.height);
      const w = img.width*scale, h = img.height*scale;
      ctx.drawImage(img,(512-w)/2,(600-h)/2,w,h);
      const out = model.detectForVideo(canvas,200);
      let recovery;
      if (tracker) {
        // A canvas is a valid MediaPipe source. Simulate only the HTMLVideoElement clock.
        Object.assign(canvas,{videoWidth:512,videoHeight:600,currentTime:0,readyState:3});
        Object.assign(tracker,{video:canvas,active:true,landmarker:model});
        function sample(start,end) {
          for(let t=start;t<=end;t+=30) {
            canvas.currentTime=t/1000;
            tracker.update(t);
          }
          const pose = tracker.result;
          if (!Object.values(pose).every(Number.isFinite)) throw Error('Nonfinite pose');
          return {tracked:tracker.tracked, open:pose.mouthOpen,
            eyes:[pose.eyeOpenL,pose.eyeOpenR], angles:[pose.angleX,pose.angleY,pose.angleZ]};
        }
        const initial = sample(300,600);
        ctx.fillRect(0,0,512,600);
        const missing = sample(630,1860);
        ctx.drawImage(img,(512-w)/2,(600-h)/2,w,h);
        const restored = sample(1900,2240);
        recovery = {initial,missing,restored};
      }
      const rows = out.faceBlendshapes[0]?.categories ?? [];
      const matrix = out.facialTransformationMatrixes[0]?.data ?? [];
      const points = out.faceLandmarks[0] ?? [];
      const keys = rows.map(r=>r.categoryName);
      return {blank,delegate:studio?'Studio':delegate,recovery,points:points.length,coefficients:keys.length,
        matrix:matrix.length,finite:[...matrix,...rows.map(r=>r.score),...points.flatMap(p=>[p.x,p.y,p.z])].every(Number.isFinite),
        mouthAndEye:['jawOpen','mouthClose','eyeBlinkLeft','eyeBlinkRight'].every(k=>keys.includes(k))};
    } finally { model.close() }
  },{image,delegate:values.gpu?'GPU':'CPU',nosimd:!!values.nosimd,studio:!!values.tracker});
  assert.deepEqual(errors,[]);
  assert.equal(result.blank,0);
  if (image) {
    assert.equal(result.points,478);
    assert.equal(result.coefficients,52);
    assert.equal(result.matrix,16);
    assert(result.finite && result.mouthAndEye);
  }
  if (values.tracker) {
    const {initial,missing,restored} = result.recovery;
    assert(initial.tracked && restored.tracked);
    assert(initial.open<0.05 && restored.open<0.05,'Use a closed-mouth test portrait');
    assert.deepEqual(missing,{tracked:false,open:0,eyes:[1,1],angles:[0,0,0]});
  }
  assert(mime);
  console.log(JSON.stringify({mode:values.server?'server':'offline',mime,loaded,...result}));
} finally { await browser.close() }
