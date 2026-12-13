// Run against _site or the published project URL. No accounts, camera or microphone.
import {chromium} from '../examples/little-devil-kouhai/node_modules/playwright-core/index.mjs';
import {browserPath} from '../examples/little-devil-kouhai/scripts/local_browser.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const root=new URL(process.argv[2] || 'http://127.0.0.1:4277/');
const dest=process.argv[3];
if(dest) await mkdir(dest,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:browserPath(),args:['--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage();
  const errors=[];
  page.setDefaultTimeout(60000);
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
  page.on('requestfailed',r=>{if(!r.failure().errorText.includes('ABORTED')) console.error(r.url(),r.failure().errorText)});
  page.on('response',r=>{if (r.status()>=400) errors.push(r.status()+' '+r.url())});
  const snap=async name=>{if(dest)await page.screenshot({path:join(dest,name+'.png'),fullPage:true})};
  const moveRange=(selector,value)=>page.locator(selector).evaluate((el,n)=>{
    el.value=n;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
  for (const lang of ['zh-CN','en']) for (const slug of ['making-of','quality','downloads','docs','expressions','explorer','home','demo']) {
    const path=(slug==='home'?'':slug+'/')+(lang==='en'?'index.en.html':'');
    const name=slug+'-'+lang;
    await page.setViewportSize({width:1440,height:900});
    await page.goto(new URL(path,root).href,{waitUntil:'domcontentloaded'});
    assert.equal(await page.locator('html').getAttribute('lang'),lang);
    if(['home','docs','downloads'].includes(slug)){
      const intro=await page.locator(slug==='home'?'.model-access':slug==='downloads'?'#skill':'.manual').innerText();
      for(const word of ['Nano Banana 3','Antigravity','API']) assert.ok(intro.includes(word),name+' needs '+word);
    }
    const count=await page.locator('nav a[aria-current]').count();
    assert.equal(count,1);
    const studio=new URL('demo/'+(lang==='en'?'index.en.html':''),root).href;
    assert.equal(await page.locator('nav a').nth(1).evaluate(a=>a.href),studio);
    assert.equal(await page.locator('nav a[href*="/t1/"]').count(),0);
    if(slug==='demo'){
      await page.waitForSelector('.stage.ready[data-character=kouhai],.stage #retry:visible');
      assert.ok(await page.locator('.stage.ready[data-character=kouhai]').count(),await page.locator('.stage .status').innerText());
      assert.equal(await page.locator('button[data-model]').count(),2);
      assert.equal(await page.locator('button[data-model=kouhai]').getAttribute('aria-pressed'),'true');
    }
    if(['home','docs'].includes(slug)){
      const link=page.locator('main .t1-link, .t1-sample p a');
      assert.equal(await link.evaluate(a=>a.href),studio+'?model=gemini');
      const portrait=page.locator('main img[src$="/art/gemini-chibi.png"]');
      assert.ok(await portrait.isVisible());
      await portrait.evaluate(img=>img.decode());
      if(slug==='docs')assert.match(await page.locator('.t1-sample').innerText(),/Antigravity.*Codex/);
    }
    if(await page.locator('canvas').count()){
      await page.waitForSelector('.stage.ready');
      assert.equal(await page.locator('canvas').count(),1);
    }
    await page.waitForTimeout(350);
    await snap(name);
    for(const width of [1440,1030,820,390,320]){
      await page.setViewportSize({width,height:width<600?844:870});
      await page.waitForTimeout(120);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflow '+width);
      if(width===390){
        await snap(name+'-phone');
        await page.click('.menu-toggle');
        assert.ok(await page.locator('#sections').isVisible());
        assert.ok(await page.locator('#sections a').nth(1).isVisible());
        await page.keyboard.press('Escape');
        assert.ok(!await page.locator('#sections').isVisible());
      }
    }
    await page.setViewportSize({width:1280,height:800});
    if (slug==='expressions'){
      assert.equal(await page.locator('[data-pose]').count(),23);
      const poses = await page.locator('[data-pose]').evaluateAll(tiles=>tiles.map(t=>t.dataset.pose));
      assert.equal(new Set(poses).size,23);
      for (const key of ['smirk','holdSmile','deadpan','puzzled','disdain','giggle','laughEyes','puff']) {
        await page.click('[data-pose='+key+']');
        await page.waitForFunction(id=>{
          const image=document.querySelector('[data-pose='+id+'][aria-pressed=true] img');
          return image?.naturalWidth===160 && image.src.endsWith('/loops/'+id+'.webp');
        },key);
      }
      for(const d of ['front','left','up','down','right','default']){
        await page.click('[data-direction='+d+']');
        assert.equal(await page.locator('[data-direction='+d+']').getAttribute('aria-pressed'),'true');
      }
      await page.click('#cycle');
      await page.waitForSelector('[data-pose=puff][aria-pressed=false]');
      await page.click('#cycle');
    }else if(slug==='explorer'){
      assert.equal(await page.locator('#x-groups .x-open').count(),20);
      await page.locator('#x-groups .x-toggle').first().click();
      await page.click('[data-mode=compare]');
      await page.waitForFunction(()=>document.querySelector('#x-original img').naturalWidth>0);
      await moveRange('#x-split input',68);
      await page.click('[data-mode=parts]');
      await moveRange('#x-depth',58);
      await page.click('#x-reset');
    }else if(slug==='making-of'){
      for(let i=2;i<=7;i++){
        await page.click('[data-step="'+i+'"]');
        await page.waitForSelector('#step-'+i+':visible');
        await page.locator('#step-'+i+' img').evaluateAll(els=>Promise.all(els.map(el=>el.decode())));
        if (i===3||i===4){
          await snap(name+i);
          const first=page.locator('#step-'+i+' [data-layer]').first();
          await first.click();
          assert.ok(await page.locator('#step-'+i+' [data-id][hidden]').count()>0);
          await first.click();
        }
      }
      await page.click('#prev-step');
      await page.waitForSelector('#step-6:visible');
    }else if(slug==='quality'){
      for(const [i,n] of [120,219,514].entries()){
        await page.locator('[data-test]').nth(i).click();
        await page.waitForFunction(total=>document.querySelector('#sample').readyState>=2 && +document.querySelector('#scrub').max===total-1,n);
        if(i===2) assert.equal(new URL(page.url()).hash,'#skinning');
        await page.click('#ahead');
        await page.waitForFunction(()=>document.querySelector('#scrub').value==='1');
        await page.selectOption('#speed','.5');
        await moveRange('#scrub',56);
        await page.click('#back');
        await page.waitForFunction(()=>document.querySelector('#scrub').value==='55');
        await page.click('#play-video');
        await page.waitForFunction(()=>+document.querySelector('#scrub').value>56);
        await page.click('#play-video');
      }
      for(let i=3;i<6;i++){
        await page.locator('[data-test]').nth(i).click();
        await page.locator('#still-image').evaluate(el=>el.decode());
        assert.notEqual(new URL(page.url()).hash,'#skinning');
      }
      await page.goto(new URL(path.replace('quality/','making-of/')+'#step-5',root).href,{waitUntil:'domcontentloaded'});
      await page.click('#step-5 a[href$="#skinning"]');
      await page.waitForFunction(()=>document.querySelector('#sample').readyState>=2 &&
        document.querySelector('#scrub').max==='513');
      assert.equal(await page.locator('[data-test="skinning.mp4"]').getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('html').getAttribute('lang'),lang);
      await snap(name+'-skinning');
    }else if(slug==='downloads'){
      const names = await page.locator('a.file').evaluateAll(list => list.map(a=>a.href.split('/').pop()));
      assert.deepEqual(names.sort(), [
        'img2live2d-skill.zip','kouhai-vts.zip','kouhai-vts-2k.zip',
        'kouhai-vbridger.zip','kouhai-vbridger-2k.zip','kouhai-web.zip',
        'kouhai-psd.zip','kouhai-materials.zip','kouhai-full-project.zip'
      ].sort());
      assert.equal(await page.locator('a[href$="SHA256SUMS.txt"]').count(),1);
    }else if(slug==='docs'){
      await page.locator('.copy').first().click();
      await page.locator('summary').first().click();
      assert.equal(await page.locator('.snippet:visible').count(),3);
    }
    if(lang==='en')assert.ok(!/[\u4e00-\u9fff]/.test(await page.locator('main').innerText()),name+' untranslated');
    console.log(name,'ok');
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close()}
