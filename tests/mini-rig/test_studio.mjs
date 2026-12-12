// Exercise the installed template, including both exported meshes and the live pose adapter.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root=fileURLToPath(new URL('../../',import.meta.url));
const cli=path.join(root,'skills/img2live2d/scripts/l2d.mjs');
const require=createRequire(import.meta.url);
const pw=require.resolve('playwright-core',{paths:[root,path.join(root,'examples/little-devil-kouhai')]});
const {chromium}=require(pw);
const paths=[process.env.CHROMIUM_PATH,chromium.executablePath(),'/usr/bin/google-chrome',
  '/usr/bin/chromium','/usr/bin/chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
for(const base of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean))
  paths.push(path.join(base,'Google/Chrome/Application/chrome.exe'),path.join(base,'Microsoft/Edge/Application/msedge.exe'));
const executablePath=paths.find(p=>p&&existsSync(p));
const env={...process.env,CHROMIUM_PATH:executablePath,
  NODE_PATH:[path.dirname(path.dirname(pw)),process.env.NODE_PATH].filter(Boolean).join(path.delimiter)};
const temp=await mkdtemp(path.join(tmpdir(),'l2d studio '));
const project=path.join(temp,'fixture'),web=path.join(project,'web');
const rig=path.join(web,'rig.json'),profile=path.join(project,'qa_profile.json');
const json=async name=>JSON.parse(await readFile(name,'utf8'));
const run=(...args)=>promisify(execFile)(process.execPath,[cli,...args],
  {cwd:temp,env,windowsHide:true,timeout:90000});
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.png':'image/png'};
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');
    const file=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
    const type=mime[path.extname(file)];
    if(!type||path.basename(file)!==file)throw Error('Bad test file');
    const bytes=await readFile(path.join(web,file));
    res.writeHead(200,{'Content-Type':type}).end(bytes);
  }catch{res.writeHead(404).end()}
});
let browser;
try{
  await run('init','--project',project,'--fixture');
  await run('build-web','--project',project);
  const model=await json(rig);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,executablePath,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1250,height:760}});
  const errors=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',res=>{if(!res.ok())errors.push(res.url())});
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(()=>document.body.dataset.ready==='true').catch(async err=>{
    throw Error([await page.innerText('#loading-text'),...errors,err.message].join('\n'));
  });
  const canvas=page.locator('#gl-canvas');
  const proof=async name=>{
    if(process.argv.includes('--keep-temp'))
      await page.screenshot({path:path.join(temp,name+'.png'),fullPage:true});
  };
  await proof('desktop');
  // Pixels inside the WebGL buffer only. FPS, slider text and pointer dots cannot pass this test.
  const shot=()=>canvas.evaluate(c=>c.toDataURL());
  const neutral=await shot();
  const {x,y,width,height}=await canvas.boundingBox();
  const move=(x0,y0=.45)=>page.mouse.move(x+width*x0,y+height*y0);
  const camera=()=>page.evaluate(()=>L2DStudio.getCamera());
  await move(.21);
  await page.waitForFunction(()=>L2DStudio.getPose().angleX<-.42);
  const left=await shot();
  await move(.71);
  await page.waitForFunction(()=>L2DStudio.getPose().angleX>.37);
  assert.notEqual(await shot(),left,'The rendered character must follow without a mouse button');
  const startCam=await camera();
  await page.mouse.down();
  await move(.29,.3);
  await page.mouse.up();
  assert.ok(+await page.inputValue('#angleX')>.35,'dragging should not steal gaze');
  assert.notEqual((await camera()).panX,startCam.panX);
  await page.mouse.wheel(0,-150);
  await page.waitForFunction(z=>L2DStudio.getCamera().zoom>z,startCam.zoom);
  await page.mouse.dblclick(x+width*.4,y+height*.4);
  assert.deepEqual(await camera(),startCam);
  await page.click('[data-mode=manual]');
  await page.click('#btn-reset-params');
  await move(.21);
  assert.equal(+await page.inputValue('#angleX'),0);
  // The square mini-rig has no face. Unbound presets must not look actionable.
  for(const name of ['smile','blink']){
    const button=page.locator('[data-preset='+name+']');
    if (await button.isEnabled()) {
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'),'true');
    } else assert.ok(await button.getAttribute('title'));
  }
  await page.click('[data-preset=neutral]');
  const numberOfHits=await page.evaluate(()=>{
    const {rig,project}=L2DStudio;
    const [x,y,w,h]=rig.layers[0].bbox;
    const [sx,sy]=project(x+w*.5,y+h*.5);
    const c=L2DStudio.canvas;
    c.dispatchEvent(new PointerEvent('pointerdown',{clientX:sx,clientY:sy,altKey:true}));
    return document.querySelectorAll('#pixel-result button').length;
  });
  assert.ok(numberOfHits>0,'pixel attribution should identify a layer');
  await page.click('[data-tab=tab-layers]');
  const checks=page.locator('#layer-tree input[data-layer]');
  assert.equal(await checks.count(),model.layers.length);
  const hidden=await page.evaluate(id=>window.l2dSolveFrame({hiddenLayers:[id]}),model.layers.at(-1).id);
  assert.equal(hidden.order[0],model.layers.at(-1).id);
  assert.equal(hidden.layers[hidden.order[0]].visible,false);
  await page.fill('#layer-search','no-such-layer-503');
  assert.ok(await page.isVisible('#empty'));
  await page.fill('#layer-search','');
  for(const button of await page.locator('.group-title-wrap').all()) await button.click();
  for(const check of await checks.all())await check.uncheck();
  const empty=await shot();
  assert.notEqual(empty,neutral,'No model was drawn');
  await page.click('#btn-all-on');
  assert.equal(await shot(),neutral);
  // Pause RAF. Mesh and explosion controls must redraw in the event handler.
  await page.evaluate(()=>L2DStudio.tick(0));
  await page.click('#btn-wire-quick');
  assert.ok((await shot())!==neutral,'Wireframe did not draw');
  await page.click('#btn-wire-quick');
  await page.click('#btn-explode-quick');
  assert.ok((await shot())!==neutral,'Exploded view did not draw');
  await page.click('#btn-reset-cam');
  assert.ok((await shot())===neutral,'Reset did not redraw');
  const takes=await page.evaluate(()=>{
    const play=()=>{
      L2DStudio.resetClock();
      return Array.from({length:12},()=>L2DStudio.tick(1/24));
    };
    const a=play();L2DStudio.tick(.55);const b=play();
    L2DStudio.setPose({});L2DStudio.resume();
    return [a,b];
  });
  assert.deepEqual(takes[0],takes[1]);
  await page.click('[data-tab=tab-stage]');
  await page.click('[data-bg=bg-checker]');
  assert.ok(await page.locator('body.bg-checker').count());
  const png=page.waitForEvent('download');
  await page.click('#btn-snapshot');
  assert.ok((await png).suggestedFilename().endsWith('.png'));
  await page.click('#record');
  await page.click('[data-tab=tab-drive]');
  await page.fill('#angleX','0.35');
  const start=parseInt(await page.locator('#count').textContent());
  await page.waitForFunction(n=>parseInt(document.querySelector('#count').value)>=n,Math.max(4,start+1));
  await page.click('[data-tab=tab-stage]');
  await page.click('#record');
  const download=page.waitForEvent('download');
  await page.click('#save');
  const traj=path.join(temp,'trajectory.json');
  await (await download).saveAs(traj);
  const clip=await json(traj);
  assert.ok(clip.frameCount>=4);
  assert.equal(clip.inputs.length,clip.frames.length);
  assert.equal(clip.inputs[0].normalized.angleX,0);
  const last=clip.inputs.at(-1);
  assert.equal(last.normalized.angleX,.35);
  assert.equal(last.angleX,.35*model.motionRange.yawDeg);
  const solved=await page.evaluate(input=>window.l2dSolveFrame(input),last);
  assert.deepEqual(solved.layers,clip.frames.at(-1).layers);
  for(const width of [390,320]){
    await page.setViewportSize({width,height:720});
    await page.waitForTimeout(320);
    await proof('mobile-'+width);
    const toolbar=await page.locator('.hud-top-right').boundingBox();
    const badge=await page.locator('.hud-top-left').boundingBox();
    assert.ok(badge.y+badge.height<=toolbar.y,'Mobile toolbar overlap');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
    await page.click('#btn-panel-toggle');
    await page.click('#close-sheet');
  }

  assert.equal(await canvas.evaluate(el=>el.getContext('webgl2').getError()),0);
  await page.route('**/rig.json',route=>route.fulfill({json:{
    ...model,layers:model.layers.map(layer=>({...layer,drive:{}}))
  }}));
  await page.reload();
  await page.waitForFunction(()=>document.body.dataset.ready==='true');
  assert.ok(await page.isVisible('#unbound'));
  assert.ok(await page.isDisabled('#angleX'));
  assert.deepEqual(errors,[]);
  await browser.close();browser=null;
  const poses=path.join(temp,'poses.json');
  await writeFile(poses,JSON.stringify({fps:clip.fps,frames:clip.inputs.map(pose=>({pose,label:pose.expression}))}));
  async function record(name,trajectory,...extra){
    const dir=path.join(temp,name);
    await run('record','--renderer','webgl','--rig',rig,'--profile',profile,
      '--trajectory',trajectory,'--out',dir,...extra);
    const result=await json(path.join(dir,'summary.json'));
    assert.equal(result.renderer,'webgl');
    assert.equal(result.frames.length,clip.frameCount);
    assert.ok(result.distinctMotionFrames>=2);
    return result.frames.map(f=>f.motionHash);
  }
  const recorded=await record('export',traj);
  assert.deepEqual(await record('live',poses,'--studio-url',origin),recorded);
  console.log('WebGL Studio OK: hover, pan, pixel inspector, download, presets, layers, reset, mesh, mobile, export + live solver,',clip.frameCount,'ticks');
}finally{
  await browser?.close();
  server.close();
  if(process.argv.includes('--keep-temp'))console.log(temp);
  else await rm(temp,{recursive:true,force:true});
}
