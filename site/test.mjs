// Exercise a Pages project URL or the local build using the example's Playwright installation.
import { chromium } from '../examples/little-devil-kouhai/node_modules/playwright-core/index.mjs';
import { browserPath } from '../examples/little-devil-kouhai/scripts/local_browser.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
const root=new URL(process.argv[2]||'http://127.0.0.1:4277/');
const dest=process.argv[3];
if(dest) await mkdir(dest,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:browserPath(),args:['--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',err=>{console.error(err.message);errors.push(err.message)});
  page.on('response',r=>{if(r.status()>=400) {console.error(r.status(),r.url());errors.push(r.url())}});
  for(const part of ['','demo/']){
    const tag=part?'demo':'home';
    await page.setViewportSize({width:1440,height:900});
    await page.goto(new URL(part,root).href,{waitUntil:'domcontentloaded',timeout:90000});
    await page.waitForSelector('.stage.ready',{timeout:90000});
    await page.waitForTimeout(550);
    for(const [width,height] of [[1440,900],[390,844],[1024,768],[820,1180],[768,1024],[320,760],[1280,720]]){
      await page.setViewportSize({width,height});
      await page.waitForTimeout(230);
      const metrics=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight,
        [...document.images].every(i=>i.complete&&i.naturalWidth>0)]);
      console.log(tag,width,metrics);
      assert.ok(metrics[0]<=width && metrics[2]);
      if(dest)await page.screenshot({path:path.join(dest,tag+width+'.png'),fullPage:true});
    }
    await page.setViewportSize({width:1280,height:800});
    const button=attr=>page.locator('['+attr+']');
    await page.mouse.move(500,360);
    await page.mouse.move(920,450,{steps:6});
    await page.locator('#freeze').click();
    assert.equal(await page.locator('#freeze').getAttribute('aria-label'),'继续动作');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.waitForTimeout(420);
    const bounds=await page.locator('canvas').boundingBox();
    const crop=()=>page.screenshot({clip:{x:Math.floor(bounds.x+bounds.width*.25),y:Math.floor(bounds.y+bounds.height*.20),
      width:Math.floor(bounds.width*.5),height:Math.floor(bounds.height*.5)}});
    const still=await crop();
    await page.waitForTimeout(250);
    assert.ok(still.equals(await crop()), 'freeze');
    await page.locator('#freeze').click();
    await page.mouse.move(part?210:1070,240);
    await page.waitForTimeout(350);
    assert.ok(!still.equals(await crop()), 'motion');
    for(const mode of ['mesh','parts','live']){
      await button('data-mode='+mode).click();
      assert.equal(await button('data-mode='+mode).getAttribute('aria-pressed'),'true');
      await page.waitForTimeout(480);
      if (dest && !part)await page.screenshot({path:path.join(dest,mode+'.png')});
    }
    if(part){
      const poses=button('data-pose');
      assert.equal(await poses.count(),23);
      for(const pose of await poses.all()){
        await pose.click();
        assert.equal(await pose.getAttribute('aria-pressed'),'true');
      }
      for(const view of ['full','face','bust']) await button('data-view='+view).click();
      await page.locator('#reset').click();
      assert.equal(await button('data-pose=smug').getAttribute('aria-pressed'),'true');
      if(await page.locator('#expand').isVisible()){
        await page.locator('#expand').click();
        await page.waitForFunction(()=>Boolean(document.fullscreenElement));
        await page.locator('#expand').click();
      }
    }
    const link=await page.locator('[download]:visible').getAttribute('href');
    const response=await page.request.head(new URL(link,page.url()).href,{timeout:60000});
    assert.equal(response.status(),200);
    assert.ok(Number(response.headers()['content-length'])>10000);
  }
  assert.deepEqual(errors,[]);
  const mobile=await browser.newPage({hasTouch:true,isMobile:true,viewport:{width:390,height:844},
    deviceScaleFactor:2,reducedMotion:'reduce'});
  mobile.on('pageerror',e=>errors.push(e.message));
  await mobile.goto(new URL('demo/',root).href,{waitUntil:'domcontentloaded',timeout:90000});
  await mobile.waitForSelector('.stage.ready',{timeout:90000});
  const images=mobile.locator('#faces img');
  assert.equal(await images.count(),23);
  await images.evaluateAll(list=>Promise.all(list.map(i=>i.decode())));
  assert.ok(await images.evaluateAll(list=>list.every(i=>i.naturalWidth===216 && i.naturalHeight===216)));
  const freeze=mobile.locator('#freeze');
  assert.equal(await freeze.getAttribute('aria-label'),'继续动作');
  const crop={x:92,y:136,width:210,height:200};
  const neutral=await mobile.screenshot({clip:crop});
  await mobile.locator('[data-pose=puff]').tap();
  await mobile.waitForTimeout(400);
  assert.ok(!neutral.equals(await mobile.screenshot({clip:crop})));
  await freeze.tap();
  await mobile.locator('[data-pose=vowelUO]').tap();
  await mobile.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  await mobile.waitForTimeout(400);
  if(dest) await mobile.screenshot({path:path.join(dest,'touch.png')});
  const box=await mobile.locator('canvas').boundingBox();
  const faces=await mobile.locator('#faces').boundingBox();
  assert.ok(box.y>=-1 && box.height+box.y<=faces.y && faces.y+faces.height<=844, JSON.stringify({box,faces}));
  const input=await mobile.context().newCDPSession(mobile);
  for(const [type,x] of [['touchStart',90],['touchMove',160],['touchMove',280],['touchMove',360],['touchEnd',0]]){
    await input.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:210}]:[]});
    await mobile.waitForTimeout(120);
  }
  await mobile.locator('[data-mode=parts]').tap();
  assert.ok(await mobile.locator('[data-view=face]').isDisabled());
  await mobile.locator('[data-pose=shy]').tap();
  assert.ok(await mobile.locator('[data-view=face]').isEnabled());
  assert.deepEqual(errors,[]);
  console.log('Site interactions passed');
}finally{await browser.close()}
