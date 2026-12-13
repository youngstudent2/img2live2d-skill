// Exercise the standalone Studio from a Pages project URL, without camera or microphone access.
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
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];
  page.setDefaultTimeout(30000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('response',r=>{if(r.status()>=400) errors.push(r.status()+' '+r.url())});
  page.on('request',r=>{if(/\/(master[^/]*|[^/]+\.(psd|zip))$/i.test(new URL(r.url()).pathname)) errors.push(r.url())});
  const snap=async name=>{if(dest)await page.screenshot({path:join(dest,'t1-'+name+'.png')})};
  const ready=async()=>{
    await page.waitForFunction(()=>window.L2DStudio?.getFrame()?.layers);
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('#loading-overlay')).opacity==='0');
    assert.equal(await page.title(),'Q版 Gemini娘');
    assert.match(await page.locator('#resolution').innerText(),/^T1\s/);
    assert.match(await page.locator('#meta-layer-count').innerText(),/^103\s/);
    assert.equal(await page.evaluate(()=>L2DStudio.getMode()),'cursor');
    assert.equal(await page.locator('#expressions [data-expr]:enabled').count(),6);
    assert.equal(await page.locator('a[href$=".psd"]:visible,a[href$=".zip"]:visible').count(),0);
  };
  await page.goto(new URL('t1/',root).href,{waitUntil:'domcontentloaded'});
  await ready();
  const folds=await page.evaluate(()=>{
    const rig=L2DStudio.rig, {solve}=L2DBinding.create(rig), problems=[];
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
  });
  assert.deepEqual(folds,[],'Hair folds at signed extremes: '+JSON.stringify(folds));
  for(const [dir,x,y] of [[-1,240,290],[1,990,590]]){
    await page.mouse.move(x,y);
    await page.waitForFunction(d=>{
      const p=L2DStudio.getPose();
      return d*p.angleX>.2 && d*p.gazeX>.2 && d*p.angleY<-.15;
    },dir);
    await snap(dir===1?'right':'left');
  }
  await page.mouse.move(720,450);
  for(const key of ['blink','wink','neutral']){
    await page.click('#expressions [data-expr="'+key+'"]');
    await page.waitForFunction(key=>{
      const p=L2DStudio.getPose();
      return p.expression===key && (key==='blink'?p.blink>.95:
        key==='wink'?Math.abs(p.blinkL-p.blinkR)>.9 && p.smile>.8:p.blink<.1);
    },key);
    await snap(key);
  }
  for(const name of ['wire','explode']){
    const button=page.locator('#btn-'+name+'-quick');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'),'false');
  }
  await page.setViewportSize({width:390,height:844});
  await page.reload({waitUntil:'domcontentloaded'});
  await ready();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.click('#expressions [data-expr="wink"]');
  await page.waitForFunction(()=>L2DStudio.getExpression()==='wink' && L2DStudio.getPose().smile>.8);
  await snap('phone');
  assert.deepEqual(errors,[]);
  console.log('T1 Studio: cursor, gaze, blink, wink, mesh, exploded view and mobile layout OK');
}finally{await browser.close()}
