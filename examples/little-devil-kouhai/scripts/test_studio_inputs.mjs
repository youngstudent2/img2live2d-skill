// Device-free Studio integration test. Pass a local, permitted closed-mouth JPG or PNG.
// node scripts/test_studio_inputs.mjs --image sample.jpg [--out report.json] [--server http://127.0.0.1:4174]
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { existsSync,readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const {values} = parseArgs({options:{
  image:{type:'string'},out:{type:'string'},server:{type:'string',default:'http://127.0.0.1:4174'}
}});
const origin = new URL(values.server).origin;
assert.equal(new URL(origin).hostname,'127.0.0.1');
assert(values.image,'Supply --image <closed-mouth test portrait>');
const photo = readFileSync(values.image).toString('base64');
const executablePath = [process.env.CHROMIUM_PATH, process.env.CHROME_PATH,process.env.ProgramFiles &&
  join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),chromium.executablePath()].find(f=>f&&existsSync(f));
assert(executablePath,'Set CHROME_PATH to Chromium');
const browser = await chromium.launch({executablePath,headless:true,args:['--enable-unsafe-swiftshader','--enable-gpu','--mute-audio']});
try {
  const page = await browser.newPage({viewport:{width:1680,height:930},serviceWorkers:'block'});
  const pageErrors=[],networkErrors=[],warnings=[],sources={},phases=[];
  page.on('pageerror',err=>pageErrors.push(err.message));
  page.on('console',m=>{if (m.type()==='error'||m.text().includes('streaming compile failed')) warnings.push(m.text().slice(0,200))});
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url());
    if(url.origin!==origin || route.request().method()!=='GET') {
      networkErrors.push('Blocked non-local or non-GET request');
      return route.abort();
    }
    if(!/\.(js|mjs|wasm|task|css)$/.test(url.pathname)&&url.pathname!=='/')return route.continue();
    const response=await route.fetch({maxRedirects:0});
    if(!response.ok())networkErrors.push(url.pathname);
    const hash=createHash('sha256').update(await response.body()).digest('hex');
    sources[url.pathname]=hash;
    return route.fulfill({response});
  });
  await page.addInitScript(({photo})=>{
    const d=window.testInputs={photo:true,requests:[],tracks:[],draws:0,pcm:0,fft:0,paints:0};
    function count(proto,method,key,check=()=>true) {
      const real=proto[method];
      proto[method]=function(...args) {
        const result=real.apply(this,args);
        if(check(this))d[key]++;
        return result;
      };
    }
    count(WebGL2RenderingContext.prototype,'drawElements','draws',gl=>gl.canvas.id==='gl-canvas');
    count(AnalyserNode.prototype,'getFloatTimeDomainData','pcm');
    count(AnalyserNode.prototype,'getFloatFrequencyData','fft');
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(node,...args){
      if(node instanceof AudioDestinationNode)throw Error('Speaker output is prohibited in this test');
      return connect.call(this,node,...args);
    };
    const getUserMedia=async options=>{
      let stream;
      if(options.video&&!options.audio) {
        d.requests.push('canvas');
        const img=new Image();
        img.src='data:image/'+(photo.startsWith('iVBOR')?'png':'jpeg')+';base64,'+photo;
        await img.decode();
        const canvas=document.createElement('canvas');
        canvas.width=640;canvas.height=480;
        const ctx=canvas.getContext('2d'),scale=Math.min(640/img.width,480/img.height);
        function paint(){
          ctx.fillStyle='#777';ctx.fillRect(0,0,640,480);
          if(d.photo)ctx.drawImage(img,(640-img.width*scale)/2,(480-img.height*scale)/2,img.width*scale,img.height*scale);
          d.paints++;
        }
        stream=canvas.captureStream(24);
        d.interval=setInterval(paint,40);
        paint();
      } else if(options.audio&&!options.video) {
        d.requests.push('web-audio');
        const ctx=d.ctx=new AudioContext();
        await ctx.resume();
        const dest=ctx.createMediaStreamDestination(),gain=ctx.createGain();
        gain.gain.value=0;gain.connect(dest);
        // Synthesized vowel-like harmonics, never connected to output hardware.
        for(const [f,g] of [[188,.45],[376,.32],[752,.95],[1128,.62],[2256,.21]]){
          const src=ctx.createOscillator(),amp=ctx.createGain();
          src.frequency.value=f;amp.gain.value=g;
          src.connect(amp);amp.connect(gain);src.start();
        }
        d.voice=level=>gain.gain.setTargetAtTime(level,ctx.currentTime,.004);
        stream=dest.stream;
      } else throw Error('Unexpected input request');
      d.tracks.push(...stream.getTracks());
      return stream;
    };
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:getUserMedia});
    Object.defineProperty(navigator,'getUserMedia',{value:undefined});
    d.read=()=>{
      const text=id=>document.getElementById(id)?.textContent;
      const pressed=id=>document.getElementById('btn-'+id)?.getAttribute('aria-pressed')==='true';
      return {cam:pressed('cam'),mic:pressed('mic'),face:text('cam-status'),state:text('speech-state'),
        open:document.getElementById('speech-meter')?.value,videoTime:document.getElementById('cam-video')?.currentTime,
        tracks:d.tracks.map(t=>t.kind+'/'+t.readyState),draws:d.draws,pcm:d.pcm,fft:d.fft,paints:d.paints};
    };
  },{photo});
  await page.goto(origin+'/');
  try {
    await page.waitForFunction(()=>window.__COOK__&&window.testInputs?.draws>0);
    const take=async(label,criteria={})=>{
      await page.waitForFunction(c=>{
        const r=window.testInputs.read();
        return Object.entries(c).every(([k,v])=>k==='min'?r.open>=v:r[k]===v);
      },criteria,{timeout:13000});
      const summary=await page.evaluate(async()=>{
        const d=window.testInputs;
        const frames=[];
        for(let i=0;i<7;i++) {
          await new Promise(requestAnimationFrame);
          frames.push(d.read());
        }
        return {...frames.at(-1),peak:Math.max(...frames.map(f=>f.open)),min:Math.min(...frames.map(f=>f.open))};
      });
      phases.push({label,...summary});
      assert(summary.peak<=.54&&summary.min>=0);
      if(criteria.min)assert(summary.min>=criteria.min-.02);
      if(criteria.open===0)assert.equal(summary.peak,0);
    };
    await take('ready',{mic:false,cam:false,open:0});
    await page.locator('#btn-cam').click();
    await take('face-only',{cam:true,face:'面捕跟踪中',state:'停顿',open:0});
    await page.locator('#btn-mic').click();
    await page.waitForFunction(()=>testInputs.pcm>1);
    await take('both-quiet',{cam:true,mic:true,open:0,state:'停顿'});
    const voice=level=>page.evaluate(v=>testInputs.voice(v),level);
    await voice(.09);
    await take('both-voice',{cam:true,mic:true,face:'面捕跟踪中',state:'说话中',min:.16});
    await voice(0);
    await take('both-pause',{state:'停顿',open:0});
    await page.evaluate(()=>{testInputs.photo=false});
    await take('face-lost',{cam:true,mic:true,face:'等待人脸，已回正',open:0});
    await voice(.09);
    await take('lost-with-voice',{mic:true,cam:true,state:'说话中',min:.21});
    await voice(0);
    await page.evaluate(()=>{testInputs.photo=true});
    await take('face-restored',{cam:true,mic:true,face:'面捕跟踪中',state:'停顿',open:0});
    await page.locator('#btn-cam').click();
    await voice(.09);
    await take('mic-only',{mic:true,cam:false,state:'说话中',min:.21});
    await voice(0);
    await take('mic-pause',{mic:true,cam:false,open:0,state:'停顿'});
    await page.locator('#btn-mic').click();
    await take('off',{cam:false,mic:false,state:'未开启',open:0});
    const api=await page.evaluate(async()=>{
      const d=testInputs;
      clearInterval(d.interval);
      await d.ctx.close();
      return {requests:d.requests,videoDetached:document.getElementById('cam-video').srcObject===null,
        glError:document.getElementById('gl-canvas').getContext('webgl2').getError()};
    });
    assert.deepEqual(api.requests,['canvas','web-audio']);
    assert(api.videoDetached&&api.glError===0);
    assert.deepEqual(phases.at(-1).tracks,['video/ended','audio/ended']);
    assert(phases.at(-1).pcm>5&&phases.at(-1).fft>2);
    assert(phases.every((p,i)=>!i||p.draws>phases[i-1].draws));
    assert.deepEqual(networkErrors,[]); assert.deepEqual(pageErrors,[]);
    for(const [key,digest] of Object.entries(sources)) {
      const file=new URL('../'+(key==='/'?'index.html':key.slice(1)),import.meta.url);
      assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),digest,'Studio source changed: '+key);
    }
    const report={origin,inputs:'Generated canvas and synthetic Web Audio harmonic bursts. No physical devices, speaker output or recording.',
      chromium:browser.version(),api,pageErrors,networkErrors,warnings:[...new Set(warnings)],sources,phases};
    if(values.out)writeFileSync(values.out,JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({...report,sources:Object.keys(sources).length}));
  } catch(err) {
    console.error({phases:phases.map(p=>p.label),current:await page.evaluate(()=>window.testInputs?.read()),pageErrors,networkErrors,warnings});
    throw err;
  }
} finally { await browser.close() }
