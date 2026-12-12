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
    throw Error([await page.innerText('#status'),...errors,err.message].join('\n'));
  });
  const canvas=page.locator('#preview');
  const proof=async name=>{
    if(process.argv.includes('--keep-temp'))
      await page.screenshot({path:path.join(temp,name+'.png'),fullPage:true});
  };
  await proof('desktop');
  const shot=()=>canvas.screenshot();
  const neutral=await shot();
  const {x,y,width,height}=await canvas.boundingBox();
  await page.mouse.move(x+width/2,y+height/2);
  await page.mouse.down();
  await page.mouse.move(x+width*.78,y+height*.38,{steps:4});
  await page.mouse.up();
  assert.ok(+await page.inputValue('#angleX')>.5);
  assert.ok(+await page.inputValue('#angleY')>.2);
  assert.ok(!(await shot()).equals(neutral),'Dragging must move visible pixels');
  await page.click('#reset');
  await page.click('[data-preset=smile]');
  assert.equal(await page.getAttribute('[data-preset=smile]','aria-pressed'),'true');
  await page.click('[data-preset=blink]');
  assert.ok(+await page.inputValue('#blink')>0);
  await page.click('#layers');
  const checks=page.locator('#list input[data-layer]');
  assert.equal(await checks.count(),model.layers.length);
  const hidden=await page.evaluate(id=>window.l2dSolveFrame({hiddenLayers:[id]}),model.layers.at(-1).id);
  assert.equal(hidden.order[0],model.layers.at(-1).id);
  assert.equal(hidden.layers[hidden.order[0]].visible,false);
  await page.fill('#filter','no-such-layer-503');
  assert.ok(await page.isVisible('#empty'));
  await page.fill('#filter','');
  for(const check of await checks.all())await check.uncheck();
  const empty=await shot();
  assert.ok(!empty.equals(neutral),'No model was drawn');
  await page.click('#show-all');
  await page.click('#reset');
  assert.ok((await shot()).equals(neutral));
  await page.click('#grid');
  assert.ok(!(await shot()).equals(neutral));
  await page.click('#reset');
  await page.click('#record');
  await page.fill('#angleX','0.35');
  const start=parseInt(await page.innerText('#count'));
  await page.waitForFunction(n=>parseInt(document.querySelector('#count').value)>=n,Math.max(4,start+1));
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
    await proof('mobile-'+width);
    const toolbar=await page.locator('.toolbar').boundingBox();
    const zoom=await page.locator('.zoom').boundingBox();
    assert.ok(toolbar.x+toolbar.width<=zoom.x,'Mobile toolbar overlap');
    const preview=await canvas.boundingBox();
    assert.ok(preview.y+preview.height<=toolbar.y,'Mobile controls obscure model');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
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
  console.log('WebGL Studio OK: drag, presets, layers, reset, mesh, mobile, export + live solver,',clip.frameCount,'ticks');
}finally{
  await browser?.close();
  server.close();
  if(process.argv.includes('--keep-temp'))console.log(temp);
  else await rm(temp,{recursive:true,force:true});
}
