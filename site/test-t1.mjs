// Check both characters on one Pages stage, without camera or microphone access.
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
  const page=await browser.newPage({viewport:{width:1440,height:900},hasTouch:true});
  const errors=[];
  page.setDefaultTimeout(60000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('response',r=>{if(r.status()>=400) errors.push(r.status()+' '+r.url())});
  page.on('request',r=>{if(/\/(master[^/]*|[^/]+\.(psd|zip))$/i.test(new URL(r.url()).pathname)) errors.push(r.url())});
  const snap=async name=>{
    if(!dest) return;
    await page.locator('#faces').evaluate(el=>Promise.allSettled(
      el.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished)
    ));
    await page.screenshot({path:join(dest,'t1-'+name+'.png'),fullPage:true});
  };
  const button=(kind,id)=>page.locator('button[data-'+kind+'="'+id+'"]');
  const select=async(kind,id)=>{
    const b=button(kind,id);
    await b.click();
    assert.equal(await b.getAttribute('aria-pressed'),'true');
  };
  const ready=async(model='gemini',lang='zh-CN')=>{
    await page.locator('.stage.ready[data-character="'+model+'"]').waitFor();
    const url=new URL(page.url()),gemini=model==='gemini';
    assert.equal(url.pathname,new URL(lang==='en'?'demo/index.en.html':'demo/',root).pathname);
    assert.equal(url.searchParams.get('model'),gemini?'gemini':null);
    assert.equal(await page.locator('html').getAttribute('lang'),lang);
    assert.equal(await page.locator('.stage canvas:visible').count(),1);
    assert.ok(await page.locator('header .identity').isVisible());
    assert.equal(await page.locator('button[data-model][aria-pressed=true]').getAttribute('data-model'),model);
    assert.equal(await page.locator('button[data-model] img').evaluateAll(async imgs=>{
      await Promise.all(imgs.map(i=>i.decode()));
      return new Set(imgs.map(i=>i.currentSrc)).size;
    }),2);
    assert.equal(await page.locator('#faces [data-pose]:enabled').count(),gemini?6:23);
    const images=await page.locator('#faces img').evaluateAll(async imgs=>{
      await Promise.all(imgs.map(i=>i.decode()));
      return imgs.map(i=>i.currentSrc);
    });
    assert.equal(new Set(images).size,gemini?6:23);
    assert.equal(await page.locator('a[href$="kouhai-vts.zip"]').isVisible(),!gemini);
    assert.equal(await page.locator('[data-direction=auto]').isVisible(),gemini);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  };
  // Existing T1 bookmarks should land directly on the integrated demo.
  await page.goto(new URL('t1/',root).href,{waitUntil:'commit'});
  await page.waitForURL(new URL('demo/?model=gemini',root).href);
  await ready();
  const folds=await page.evaluate(async url=>{
    const rig=await (await fetch(url)).json(), {solve}=window.L2DBinding.create(rig), problems=[];
    if(rig.layers.length!==103) throw Error('Unexpected T1 model');
    for(const angleX of [-1,1])for(const angleY of [-1,1])for(const angleZ of [-1,1]){
      const {layers}=solve({angleX,angleY,angleZ, lagX:angleX*.65, lagY:angleY*.65});
      for(const l of rig.layers.filter(l=>l.role==='hair')){
        const tris=l.mesh.tris;
        for(let j=0;j<tris.length;j+=3){
          const a=tris[j]*2,b=tris[j+1]*2,c=tris[j+2]*2;
          const area=v=>(v[b]-v[a])*(v[c+1]-v[a+1])-(v[b+1]-v[a+1])*(v[c]-v[a]);
          if(area(l.mesh.verts)*area(layers[l.id].verts)<0){
            problems.push([l.id,j/3,angleX,angleY,angleZ]);
            break;
          }
        }
      }
    }
    return problems;
  },new URL('assets/gemini/rig.json',root).href);
  assert.deepEqual(folds,[],'Hair folds at signed extremes: '+JSON.stringify(folds));

  // Follow the face itself so breathing, an idle blink or a moving background
  // can't pass a test for left/right cursor tracking.
  const box=await page.locator('.stage canvas:visible').boundingBox();
  for(const sign of [-1,1]){
    await page.mouse.move(box.x+box.width*(.5+sign*.43),box.y+box.height*.5);
    await page.waitForFunction(dir=>{
      const sample=document.createElement('canvas');
      sample.width=sample.height=128;
      const ctx=sample.getContext('2d');
      ctx.drawImage(document.querySelector('.stage canvas:not([hidden])'),0,0,128,128);
      const pixels=ctx.getImageData(0,0,128,128).data;
      let n=0,x=0;
      for(let i=0;i<pixels.length;i+=4){
        const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
        if(pixels[i+3]>230 && r>210 && g>165 && b>150 && r>g+8 && r>b+8){
          n++; x+=(i/4)%128;
        }
      }
      // The neutral face centroid falls at x≈65, left at 62, right at 68.
      return n>120 && dir*(x/n-65)>1.4;
    },sign,{timeout:10000});
    await snap(sign>0?'right':'left');
  }
  // Freeze at the front view to exclude natural blinking. In this rig the
  // left iris is pink and the right iris is amber. Compare their actual
  // coverage with the neutral frame, independently of the selected button.
  await select('direction','front');
  await page.locator('#freeze').click();
  const irises=()=>page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const sample=document.createElement('canvas');
    sample.width=sample.height=128;
    const ctx=sample.getContext('2d');
    ctx.drawImage(document.querySelector('.stage canvas:not([hidden])'),0,0,128,128);
    const pixels=ctx.getImageData(0,45,128,55).data;
    let pink=0,amber=0;
    for(let i=0;i<pixels.length;i+=4){
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(r>155 && r>g+58 && b>g+15 && r>b+10) pink++;
      if(r>140 && g>b+45 && r>g+24) amber++;
    }
    return {pink,amber};
  });
  await select('pose','neutral');
  const open=await irises();
  assert.ok(open.pink>30 && open.amber>15,'Both eyes should be open '+JSON.stringify(open));
  for(const pose of ['smile','surprised','shy','blink','wink','neutral']){
    await select('pose',pose);
    if(pose==='blink'||pose==='wink'){
      const eye=await irises();
      assert.ok(eye.pink<open.pink*.65,pose+' left eye should close '+JSON.stringify(eye));
      assert.ok(pose==='blink'?eye.amber<open.amber*.45:eye.amber>open.amber*.65,
        pose+' right eye '+JSON.stringify(eye));
    }
    await snap(pose);
  }
  await page.locator('#freeze').click();
  for(const view of ['full','face','bust']) await select('view',view);
  for(const dir of ['front','left','right','up','down','auto']) await select('direction',dir);
  for(const mode of ['mesh','parts','live']){
    await select('mode',mode);
    assert.equal(await button('view','face').isDisabled(),mode==='parts');
  }
  await select('direction','up');
  await select('pose','wink');
  await page.locator('#reset').click();
  assert.equal(await button('direction','auto').getAttribute('aria-pressed'),'true');
  assert.equal(await button('pose','neutral').getAttribute('aria-pressed'),'true');

  const doc=await page.evaluateHandle(()=>document);
  for(const model of ['kouhai','gemini']){
    await select('model',model);
    await ready(model);
  }
  await page.goBack();
  await ready('kouhai');
  await page.goForward();
  await ready();
  assert.ok(await doc.evaluate(d=>d===document),'Changing the model must keep the same document');
  await doc.dispose();

  await page.setViewportSize({width:390,height:844});
  await page.locator('a.lang').tap();
  await page.waitForURL(new URL('demo/index.en.html?model=gemini',root).href);
  await ready('gemini','en');
  await button('pose','wink').tap();
  assert.equal(await button('pose','wink').getAttribute('aria-pressed'),'true');
  await page.waitForTimeout(350);
  await snap('phone');
  await button('model','kouhai').tap();
  await ready('kouhai','en');
  await button('model','gemini').tap();
  await ready('gemini','en');
  await page.locator('a.lang').tap();
  await page.waitForURL(new URL('demo/?model=gemini',root).href);
  await ready();
  await snap('phone-zh');
  assert.deepEqual(errors,[]);
  console.log('Unified demo: T1 bookmark, tracking, hair, expressions, views, model history and language on mobile OK');
}finally{await browser.close()}
