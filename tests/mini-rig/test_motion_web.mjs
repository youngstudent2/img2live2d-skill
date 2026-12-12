// Run with node tests/mini-rig/test_motion_web.mjs after installing playwright-core.
// Drive the example's renderer with synthetic meshes. No live Studio or site is required.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.',import.meta.url));
const studio = path.resolve(here,'../../examples/little-devil-kouhai');
const scripts = path.resolve(here,'../../skills/img2live2d/scripts');
const require = createRequire(import.meta.url);
const pw = require.resolve('playwright-core',{paths:[here,studio]});
const {chromium} = require(pw);
const paths = [process.env.CHROMIUM_PATH,chromium.executablePath(),
  '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
for (const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)){
  paths.push(path.join(root,'Google/Chrome/Application/chrome.exe'),path.join(root,'Microsoft/Edge/Application/msedge.exe'));
}
const executablePath = paths.find(p=>p && existsSync(p));
const env = {...process.env,CHROMIUM_PATH:executablePath,
  NODE_PATH:[path.dirname(path.dirname(pw)),process.env.NODE_PATH].filter(Boolean).join(path.delimiter)};
const temp = await mkdtemp(path.join(tmpdir(),'l2d motion QA '));
const read = async file=>JSON.parse(await readFile(file,'utf8'));
const rig = path.join(here,'rig_v3.json');
const profile = path.join(temp,'profile.json');
const input = await read(path.join(here,'trajectory.json'));
const model = await read(rig);
const clip = name=>path.join(temp,name);
const errors = [];
let browser;

function cli(expected,...args){
  const result = spawnSync(process.execPath,[path.join(scripts,'l2d.mjs'),...args],
    {cwd:temp,env,encoding:'utf8',timeout:90000,windowsHide:true});
  if (result.error) throw result.error;
  assert.equal(result.status,expected,result.stderr+' '+result.stdout);
  return JSON.parse(result.stdout);
}

async function capture(page, name, hidden){
  await page.click('#reset');
  for (let i=0;i<input.frames.length;i++){
    await page.setChecked('#hide',hidden.includes(i));
    await page.click('#tick');
  }
  assert.equal(await page.locator('output').innerText(),String(input.frames.length));
  const download = page.waitForEvent('download');
  await page.click('#save');
  const file = await download;
  assert.equal(file.suggestedFilename(),'trajectory.json');
  await file.saveAs(clip(name+'.json'));
  const shot = await read(clip(name+'.json'));
  assert.deepEqual(shot.initial,{seed:17,zoom:1});
  assert.equal(shot.frameCount,input.frames.length);
  assert.equal(shot.fps,input.fps);
  for (const [i,frame] of shot.frames.entries()){
    assert.equal(frame.index,i);
    assert.equal(frame.time,i/input.fps);
    assert.equal(frame.label,input.frames[i].label);
    assert.equal(frame.order.length,model.layers.length);
    assert.equal(frame.layers.tail_tip.visible,!hidden.includes(i));
    assert.equal(shot.inputs[i].hideTip,hidden.includes(i));
    assert.deepEqual(frame.layers.tail_base.verts,Array.from(new Float32Array(input.frames[i].layers.tail_base.verts)));
  }
  console.log(name,shot.frameCount,'ticks captured via the browser download');
}

async function roundTrip(name, failures, studioPage){
  const expected = failures.length?1:0;
  const dir = clip(name);
  const result = cli(expected,'record','--renderer','webgl','--rig',rig,'--profile',profile,
    '--trajectory',clip(name+'.json'),'--out',dir,
    ...(studioPage?['--studio-url',pathToFileURL(studioPage).href]:[]));
  assert.deepEqual(result.failingFrames,failures);
  const original = await read(path.join(dir,'summary.json'));
  assert.equal(original.renderer,'webgl');
  assert.ok(original.distinctMotionFrames>1);
  const moved = clip(name+' relocated');
  await rename(dir,moved);
  if (studioPage) await rm(studioPage);
  const replayDir = clip(name+' replay');
  const replay = cli(expected,'replay','--recording',moved,'--out',replayDir);
  assert.equal(replay.matchesRecording,true);
  assert.equal(replay.rendererMatches,true);
  assert.equal(replay.inputsMatch,true);
  assert.deepEqual(replay.differentFrames,[]);
  assert.deepEqual(replay.failingFrames,failures);
  const actual = await read(path.join(replayDir,'summary.json'));
  for(const key of ['modelHash','trajectoryHash','rendererHash','frames']) assert.deepEqual(actual[key],original[key],key);
  console.log(name,'WebGL record and detached replay match all inputs, checks and camera hashes');
  return path.join(replayDir,'report/index.html');
}

try {
  const rules = await read(path.join(here,'qa_profile.json'));
  rules.joints[0].allowHidden = [{side:'B',frames:[4],reason:'Folded behind body'}];
  await writeFile(profile, JSON.stringify(rules));
  browser = await chromium.launch({headless:true,executablePath,args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({offline:true});
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<canvas></canvas><button id="reset">Reset</button><input type="checkbox" id="hide">'+
    '<button id="tick">Advance</button><button id="save">Save</button><output></output>');
  await page.addScriptTag({path:path.join(scripts,'motion_capture.js')});
  const engine = await readFile(path.join(studio,'src/engine/webgl-artmesh.js'));
  const atlas = await readFile(path.join(here,'atlas_0.png'));
  await page.evaluate(async ({url,model,input})=>{
    const {WebGLArtMeshRenderer} = await import(url);
    const $ = id=>document.getElementById(id);
    const renderer = new WebGLArtMeshRenderer(document.querySelector('canvas'),...model.canvasSize);
    renderer.resize(...model.canvasSize,1);
    await renderer.loadRig(model);
    const recorder = L2DMotion.create(renderer,{fps:input.fps,maxFrames:input.frames.length});
    const probe = L2DMotion.create(renderer,{fps:input.fps,maxFrames:1});
    const sample = {id:'tail_tip'};
    const rejected = fn=>{try{fn()}catch{return true}return false};
    if (!rejected(()=>probe.push([sample],{angleX:0},1)) ||
        !rejected(()=>probe.push([sample,sample],{angleX:0},0)) || probe.length!==0)
      throw Error('An invalid tick changed the recording');
    probe.push([sample],{angleX:0});
    if (!probe.snapshot().frames[0].layers.tail_tip.visible ||
        !rejected(()=>probe.push([sample],{angleX:1})))
      throw Error('Visibility default or clip length limit failed');
    $('reset').onclick=()=>recorder.reset({seed:17,zoom:1});
    $('tick').onclick=()=>{
      const i=recorder.length, pose=input.frames[i], hideTip=$('hide').checked;
      const draw=model.layers.map(({id,opacity})=>{
        const mesh=renderer.layers.get(id);
        if(pose.layers[id]){
          mesh.curPos.set(pose.layers[id].verts);
          mesh.uploadPositions();
        }
        return {id,opacity,visible:!(hideTip && id==='tail_tip')};
      });
      renderer.render(draw,{zoom:1});
      recorder.push(draw,{expression:pose.label,hideTip},i);
      document.querySelector('output').value=recorder.length;
    };
    $('save').onclick=()=>recorder.save();
  },{url:'data:text/javascript;base64,'+engine.toString('base64'),input,
    model:{...model,atlases:['data:image/png;base64,'+atlas.toString('base64')]}});
  await capture(page,'control',[]);
  await capture(page,'fault',[4,6,12]);
  assert.deepEqual(errors,[]);
  await page.close();
  await roundTrip('control',[]);
  const report = await roundTrip('fault',[6,12]);
  // Exercise the separate Studio pose callback as well as the frozen mesh path.
  // The callback file is removed before replay to prove it is no longer needed.
  const host = clip('solver.html');
  const samples = input.frames.slice(0,6);
  await writeFile(host,`<!doctype html><script>
    const samples=${JSON.stringify(samples)};
    window.l2dSolveFrame=(pose,t,i)=>{
      if (i!==pose.tick || Math.abs(t-i/${input.fps})>1e-7) throw Error('Unexpected clock');
      return samples[pose.tick];
    };
  </script>`);
  await writeFile(clip('pose.json'), JSON.stringify({
    fps:input.fps,frames:samples.map(({label},tick)=>({label,pose:{tick,expression:label}}))
  }));
  await roundTrip('pose',[],host);
  const review = await browser.newPage({offline:true});
  review.setDefaultTimeout(8000);
  review.on('pageerror',e=>errors.push(e.message));
  await review.goto(pathToFileURL(report).href);
  const text = sel=>review.locator(sel).innerText();
  assert.match(await text('#verdict'),/^FAIL .*webgl/);
  await review.getByRole('button',{name:/tail-seam/}).click();
  assert.equal(await review.inputValue('#camera'),'tail');
  assert.match(await text('#faults'),/B.hidden/);
  await review.selectOption('#checks select','12');
  assert.equal(await review.inputValue('#timeline'),'12');
  assert.match(await text('#frame'),/#12 /);
  await review.click('#prev');
  assert.equal(await text('#faults'),'');
  await review.click('#next');
  assert.match(await text('#faults'),/B.hidden/);
  await review.click('summary');
  const hash=JSON.parse(await text('#fingerprints'));
  assert.match(hash.rgba,/^[0-9a-f]{64}$/);
  await review.selectOption('#camera','hem');
  assert.notEqual(JSON.parse(await text('#fingerprints')).rgba,hash.rgba);
  await review.selectOption('#camera','tail');
  await review.locator('#timeline').fill('4');
  assert.match(await text('#notes'),/Folded behind body/);
  assert.equal(await text('#faults'),'');
  await review.selectOption('#speed','.25');
  await review.click('#play');
  await review.waitForFunction(()=>document.getElementById('timeline').value!=='4');
  await review.click('#play');
  assert.equal(await text('#play'),'Play');
  await review.locator('#timeline').fill('0');
  assert.ok(await review.isDisabled('#prev'));
  await review.locator('#images img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
  await review.locator('figure').filter({hasText:'Topmost layer ID'}).locator('img').hover();
  await review.waitForFunction(()=>/tail_(tip|base)/.test(document.getElementById('probe').textContent));
  assert.deepEqual(errors,[]);
  console.log('Offline report: failures, exemption, camera, hashes, frame seeking, playback and pixel ID passed');
}finally{
  try{await browser?.close()}finally{
    if(process.argv.includes('--keep-temp')) console.log('Recording evidence:',temp);
    else await rm(temp,{recursive:true,force:true});
  }
}
