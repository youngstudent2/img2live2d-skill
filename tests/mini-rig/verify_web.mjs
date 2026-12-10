// Optional browser integration test. Basic HTTP checks need only Node and Python.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here=fileURLToPath(new URL('.',import.meta.url));
const cli=path.resolve(here,'../../skills/img2live2d/scripts/l2d.mjs');
const rig=path.join(here,'rig_v3.json'),profile=path.join(here,'qa_profile.json');
const temp=await mkdtemp(path.join(tmpdir(),'l2d browser QA '));
const server=spawn(process.execPath,[cli,'inspect','--serve','--port','0','--rig',rig,'--profile',profile,
  '--master',path.join(here,'master.png')],{stdio:['ignore','pipe','inherit']});
const exited=once(server,'exit');
let browser,url;
try{
  [url]=await Promise.race([once(createInterface({input:server.stdout}),'line'),
    exited.then(()=>{throw Error('Inspector exited before listening')})]);
  for(const endpoint of ['/inspect-ui.html','/api/meta','/api/rig','/api/pixel?x=83&y=32']){
    const r=await fetch(url+endpoint);
    assert.equal(r.status,200);
    if(endpoint==='/api/meta')assert.equal((await r.json()).layers.length,10);
    if(endpoint.includes('pixel'))assert.deepEqual((await r.json()).stack.map(x=>x.layerId),['bow_long_tail','cardigan_flap']);
    console.log('HTTP 200',endpoint);
  }
  if(process.argv.includes('--webgl')){
    const require=createRequire(import.meta.url),{chromium}=require('playwright-core');
    const paths=[process.env.CHROMIUM_PATH,chromium.executablePath()];
    for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)){
      paths.push(path.join(root,'Google/Chrome/Application/chrome.exe'),path.join(root,'Microsoft/Edge/Application/msedge.exe'));
    }
    browser=await chromium.launch({executablePath:paths.find(p=>p&&existsSync(p)),args:['--enable-unsafe-swiftshader']});
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const views=page.locator('main canvas');
    await views.nth(3).waitFor();
    await page.selectOption('#layer','bow_long_tail');
    await page.selectOption('#bg','green');
    const point=(canvas,x,y)=>canvas.evaluate((c,[x,y])=>{
      const k=Math.min(c.width/128,c.height/128);
      return {x:(c.width-128*k)/2+k*x,y:(c.height-128*k)/2+k*y};
    },[x,y]);
    const pos=await point(views.nth(3),84,32);
    const sample=()=>views.nth(3).evaluate((c,p)=>Array.from(c.getContext('2d').getImageData(p.x,p.y,1,1).data),pos);
    const before=await sample();
    assert(before[0]>before[2]);
    await page.check('#hide');
    const exposed=await sample();
    assert(exposed[0]<exposed[2],'Hiding ribbon must expose purple knit');
    await views.nth(1).click({position:pos});
    await page.waitForFunction(()=>document.querySelector('#stack').textContent.includes('layerCount'));
    assert.match(await page.locator('#stack').innerText(),/bow_long_tail/);
    await page.selectOption('#anchor','shirt_hem');
    await page.selectOption('#tool','must_cover');
    await page.fill('#rule','probe-cover');
    for(const [x,y] of [[10,20],[30,20],[20,25]])await views.nth(1).click({position:await point(views.nth(1),x,y)});
    await page.click('#saveRule');assert.match(await page.locator('#status').innerText(),/Added/);
    await page.selectOption('#tool','joint');
    await page.selectOption('#anchor','tail_base');await page.selectOption('#other','tail_tip');
    await page.fill('#rule','probe-joint');
    for(const x of [90,92])await views.nth(1).click({position:await point(views.nth(1),x,88)});
    await page.click('#saveRule');assert.match(await page.locator('#status').innerText(),/Added/);
    const download=page.waitForEvent('download');await page.click('#download');
    const saved=path.join(temp,'profile.json');await(await download).saveAs(saved);
    await page.setInputFiles('#upload',saved);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Imported'));
    assert.deepEqual(errors,[]);
    console.log('4 synchronized views; ribbon and exposed knit sampled; pixel stack, polygon and joint export/import passed');
    async function sweep(model,out,expected){
      const child=spawn(process.execPath,[cli,'sweep','--renderer','webgl','--studio-url',url,'--rig',model,
        '--trajectory',path.join(here,'trajectory.json'),'--profile',profile,'--out',out],{stdio:'inherit'});
      const [code]=await once(child,'exit');assert.equal(code,expected);
      return JSON.parse(await readFile(path.join(out,'summary.json'),'utf8'));
    }
    const s=await sweep(rig,path.join(temp,'clean'),0);assert.equal(s.frames.length,28);
    const review=await browser.newPage();
    await review.goto(pathToFileURL(path.join(temp,'clean','report','index.html')).href);
    await review.click('#next');assert.match(await review.locator('#frame').innerText(),/#1 /);
    const model=JSON.parse(await readFile(rig,'utf8'));
    model.atlases=[path.join(here,'atlas_0.png')];
    const loop=model.layers.splice(model.layers.findIndex(l=>l.id==='bow_short_loop'),1)[0];
    model.layers.push(loop);
    const changed=path.join(temp,'reordered.json');await writeFile(changed,JSON.stringify(model));
    const bad=await sweep(changed,path.join(temp,'fault'),1);
    assert.equal(bad.checks['short-loop'].worst.wrongPx,108);
    assert(bad.checks['long-tail'].passed);
    console.log('WebGL2: clean 28/28; reordered loop 108 wrong pixels; long-tail passes; offline report navigable');
  }
}finally{
  try{if(browser)await browser.close()}finally{
    server.kill();await exited;
    if(url){
      let stopped=false;
      for(let i=0;i<30&&!stopped;i++){
        try{await fetch(url);await new Promise(r=>setTimeout(r,100))}catch{stopped=true}
      }
      assert(stopped,'Inspector port remained open');
      console.log('Released ephemeral port',new URL(url).port);
    }
    await rm(temp,{force:true,recursive:true});
  }
}
