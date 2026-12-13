import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdirSync} from 'node:fs';
import {installSurface} from './surface_probe.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const axes={angleX:'yawDeg',angleY:'pitchDeg',angleZ:'rollDeg'};

// Euler tour of a complete directed graph. n presets need n*(n-1)+1 visits.
export function sequence(names){
  const edges=new Map(names.map(n=>[n,names.filter(m=>m!==n).reverse()]));
  const stack=[names[0]],order=[];
  while(stack.length){
    const out=edges.get(stack.at(-1));
    if(out.length)stack.push(out.pop());else order.push(stack.pop());
  }
  return order.reverse();
}

export function coverage(frames,names,range,fps,cameras){
  // Share the offline verifier's hold, direction and opposite-stop rules. Each
  // camera gets its own continuous clip; never join unrelated clips into a pair.
  const spec={expressions:{names,count:names.length},motionRange:range,
    qaGate:{directedPairTransitions:true,fps,minHoldFrames:3}};
  const code=String.raw`
import sys,json
from motion_coverage import evaluate
data=json.load(sys.stdin)
res={"passed":True,"fps":data["spec"]["qaGate"]["fps"],"frames":0,"cameras":{}}
for name,frames in data["frames"].items():
    spec=data["spec"]
    spec["qaGate"]["cameras"]=[name]
    clip=dict(fps=res["fps"],passed=True,frames=frames)
    c=evaluate([clip],spec,timing_only=True)
    res["frames"]+=c["frames"]
    res["cameras"][name]=c["cameras"][name]
    res["passed"] &= c["passed"]
print(json.dumps(res))
`;
  const payload={spec,frames:Object.fromEntries(cameras.map(c=>[c,frames[c].map(f=>({
    index:f.index,time:f.time,motionHash:f.motionHash,input:f.input,cameras:{[c]:{imageHash:f.imageHash}}}))]))};
  const candidates=process.env.L2D_PYTHON?[[process.env.L2D_PYTHON]]:process.platform==='win32'?
    [['python'],['py','-3'],['python3']]:[['python3'],['python']];
  for(const [exe,...opts] of candidates){
    const p=spawnSync(exe,[...opts,'-B','-c',code],{cwd:here,windowsHide:true,encoding:'utf8',
      input:JSON.stringify(payload),maxBuffer:16*1024*1024,env:{...process.env,PYTHONUTF8:'1'}});
    if(p.error?.code==='ENOENT')continue;
    if(p.error||p.status)throw p.error||Error(p.stderr);
    return JSON.parse(p.stdout);
  }
  throw Error('Set L2D_PYTHON to Python 3.10 or newer.');
}

export function verifyMotion(frames,cov,fps,check){
  const groups=Object.values(frames);
  const distinct=g=>new Set(g).size;
  check('continuous-motion',groups.length===2&&fps>=24&&groups.every(group=>{
    const pointer=group.filter(f=>f.pointer);
    return pointer.length>=15*fps&&group.every((f,i)=>f.time===i/fps&&f.index===i&&f.pixels>0)&&
      distinct(pointer.map(f=>f.motionHash))>=fps*4&&distinct(pointer.map(f=>f.imageHash))>=fps*4&&
      pointer.some(f=>f.input.angleX< -1)&&pointer.some(f=>f.input.angleX>1);
  }));
  const cams=Object.values(cov.cameras);
  check('directed-pairs',cams.length===2&&cams.every(c=>c.observedPairs>=6&&!c.missingPairs.length));
  check('extremes',cams.length===2&&cams.every(c=>Object.keys(c.angles).length>=3&&Object.values(c.angles).every(a=>a.passed)));
  check('coverage',cov.passed);
  check('return-to-center',groups.every(g=>{
    const end=g.filter(f=>f.pointer).at(-1);
    return end&&Object.keys(axes).every(k=>Math.abs(end.input[k])<1);
  }));
  const faults=Object.entries(frames).flatMap(([camera,g])=>g.flatMap(f=>f.defects.map(defect=>({
    camera,index:f.index,time:f.time,defect,frame:f.file}))));
  check('seams',!faults.length,{faultCount:faults.length,first:faults.slice(0,15)});
  return faults;
}

// Injected into the real Studio. Read the last completed draw and the same
// projected camera that users see. Never count the DOM or cursor as motion.
function installCapture({profile,range,fps}){
  const api=window.L2DStudio,rig=api.rig,canvas=api.canvas;
  const layers=Object.fromEntries(rig.layers.map(layer=>[layer.id,layer]));
  const face=rig.layers.find(l=>l.role==='face');
  const down=document.createElement('canvas'),ctx=down.getContext('2d',{willReadFrequently:true});
  down.width=560;down.height=Math.round(down.width*canvas.height/canvas.width);
  const ratio=down.width/canvas.width;
  function hash(values){
    let n=2166136261;
    for(const x of values)n=Math.imul(n^x,16777619);
    return (n>>>0).toString(16);
  }
  const bindings=new Map();
  function anchor(f,id,point){
    const src=layers[id];
    if(!src)throw Error('Unknown profile layer '+id);
    const {mesh}=src, v=f.layers[id]?.verts??mesh.verts;
    const key=id+' '+JSON.stringify(point);
    if(!bindings.has(key)){
      const tri=mesh.tris;
      let ids,w;
      if(point.bary){ids=tri.slice(3*point.triIndex,3*point.triIndex+3);w=point.bary}
      else {
        const [u,t]=point.localUV||point;
        const [x,y,width,h]=src.bbox,X=x+u*width,Y=y+t*h;
        for(let i=0;i<tri.length;i+=3){
          const [a,b,c]=tri.slice(i,i+3).map(index=>2*index),v0=mesh.verts;
          const ax=v0[a]-v0[c],ay=v0[a+1]-v0[c+1],bx=v0[b]-v0[c],by=v0[b+1]-v0[c+1];
          const d=ax*by-bx*ay;if(!d)continue;
          const dx=X-v0[c],dy=Y-v0[c+1];
          const wa=(dx*by-bx*dy)/d,wb=(ax*dy-dx*ay)/d;
          if(Math.min(wa,wb,1-wa-wb)<-1e-5)continue;
          ids=tri.slice(i,i+3);w=[wa,wb,1-wa-wb];break;
        }
      }
      if(ids?.length!==3)throw Error('Invalid profile anchor '+id);
      bindings.set(key,{ids,w});
    }
    const {ids,w}=bindings.get(key);
    return [0,1].map(i=>ids.reduce((a,k,j)=>a+w[j]*v[2*k+i],0));
  }
  const project=p=>api.project(...p).map(n=>n*ratio);
  const zones=(profile?.zones||[]).filter(r=>r.type==='must_cover');
  if(face&&!zones.length)zones.push({id:'face-core',anchorLayerId:face.id,
    localPoly:[[.3,.45],[.7,.45],[.7,.73],[.3,.73]],alphaMin:200});
  const roots=[];
  if(face){
    const [x,y,w,h]=face.bbox;
    for(const l of rig.layers.filter(l=>['hair','ear','neck'].includes(l.role)&&!l.generated)){
      const [a,b,c,d]=l.bbox;
      // Only overlapping roots can share a rest position. Tips may trail.
      const X=Math.max(a,x),Y=Math.max(b,y),R=Math.min(a+c,x+w),B=Math.min(b+d,y+.52*h);
      if(R>X&&B>Y){
        const px=(X+R)/2,py=Y+(B-Y)*.08;
        roots.push({id:l.id,uv:[(px-a)/c,(py-b)/d],face:[(px-x)/w,(py-y)/h]});
      }
    }
  }
  function detect(frame,img,camera){
    const faults=[],width=down.width,height=down.height;
    for(const zone of zones){
      if(zone.cameraId&&zone.cameraId!==camera)continue;
      const id=zone.anchorLayerId;
      const poly=zone.localPoly.map(pt=>project(anchor(frame,id,pt)));
      const minY=Math.max(0,Math.ceil(Math.min(...poly.map(p=>p[1])))),maxY=Math.min(height-1,Math.floor(Math.max(...poly.map(p=>p[1]))));
      let count=0,bounds=[width,height,0,0],sampled=0;
      for(let y=minY;y<=maxY;y++){
        const spans=[];
        for(let i=0;i<poly.length;i++){
          const [x0,y0]=poly[i], [x1,y1]=poly[(i+1)%poly.length];
          if((y0<=y)!==(y1<=y))spans.push(x0+(y-y0)*(x1-x0)/(y1-y0));
        }
        spans.sort((a,b)=>a-b);
        for(let i=1;i<spans.length;i+=2){
          for(let x=Math.max(0,Math.ceil(spans[i-1]));x<Math.min(width,spans[i]);x++){
            sampled++;
            if(img[(y*width+x)*4+3]>=(zone.alphaMin??224))continue;
            count++;bounds=[Math.min(x,bounds[0]),Math.min(y,bounds[1]),Math.max(x,bounds[2]),Math.max(y,bounds[3])];
          }
        }
      }
      if(!sampled||count>(zone.maxGapAreaPx??4))faults.push({rule:zone.id,id,count,bounds,sampled});
    }
    for(const item of profile?.joints||[]){
      if(item.cameraId!==camera)continue;
      const p=anchor(frame,item.sideA.layerId,item.sideA),q=anchor(frame,item.sideB.layerId,item.sideB);
      const cam=profile.cameras.find(c=>c.id===camera);
      const distance=Math.hypot(p[0]-q[0],p[1]-q[1])*cam.width/cam.spanPx;
      if(distance>item.maxSeparationPx)faults.push({rule:item.id,distance});
      if(item.checkGap){
        const a=project(p),b=project(q),n=Math.max(1,Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])));
        for(let j=0;j<=n;j++){
          const x=Math.floor(a[0]+(b[0]-a[0])*j/n),y=Math.floor(a[1]+(b[1]-a[1])*j/n);
          if(x<0||x>=width||y<0||y>=height||img[(y*width+x)*4+3]<16){
            faults.push({rule:item.id,layers:[item.sideA.layerId,item.sideB.layerId],gapAt:[x,y]});
            break;
          }
        }
      }
    }
    for(const root of roots){
      const a=anchor(frame,root.id,root.uv),b=anchor(frame,face.id,root.face);
      const delta=Math.hypot(a[0]-b[0],a[1]-b[1])*1024/Math.max(...rig.canvasSize);
      if(delta>2)faults.push({rule:'root-slip',id:root.id,delta});
    }
    return faults;
  }
  window.__auditCapture=({camera,pose,lossless=false})=>{
    if(pose)api.setPose(pose);
    api.tick(1/fps);
    const frame=api.getFrame(),p=api.getPose(),expression=api.getExpression();
    const input={expression,angleX:p.angleX*range.yawDeg,angleY:p.angleY*range.pitchDeg,angleZ:p.angleZ*range.rollDeg};
    let h=2166136261;
    for(const layer of rig.layers){
      const part=frame.layers[layer.id];
      if(!part?.visible||part.opacity<=0)continue;
      for(const n of part.verts){
        if(!Number.isFinite(n))throw Error('Non-finite mesh '+layer.id);
        h=Math.imul(h^Math.round(n*256),16777619);
      }
    }
    ctx.clearRect(0,0,down.width,down.height);
    ctx.drawImage(canvas,0,0,down.width,down.height);
    const rgba=ctx.getImageData(0,0,down.width,down.height).data;
    let pixels=0;for(let i=3;i<rgba.length;i+=4)if(rgba[i]>128)pixels++;
    // Measure the actual viewport, including panel offset, pan and the two
    // independently rounded capture dimensions. Store an affine model-to-pixel map.
    const map=(x,y)=>api.project(x,y).map((n,i)=>n*(i?down.height/canvas.height:ratio));
    const origin=map(0,0),delta=(x,y)=>map(x,y).map((v,k)=>(v-origin[k])/1024);
    const projection={origin,dx:delta(1024,0),dy:delta(0,1024),size:[down.width,down.height],
      viewport:[canvas.width,canvas.height]};
    return {input,normalized:p,view:api.getCamera(),projection,surface:window.__surface.candidates(projection.size),
      motionHash:(h>>>0).toString(16),imageHash:hash(new Uint32Array(rgba.buffer)),
      pixels,defects:detect(frame,rgba,camera),webp:(lossless?down.toDataURL('image/png'):down.toDataURL('image/webp',.88)).split(',')[1]};
  };
  return {rootLayers:roots.map(r=>r.id),zones:zones.map(r=>r.id),joints:profile?.joints?.map(r=>r.id)||[],
    size:[down.width,down.height]};
}

export async function motionAudit({url,load,out,check,save,spec,profile,report}){
  const page=await load(url);
  if(!await page.evaluate(()=>!!window.L2DStudio?.tick)){
    check('continuous-motion',false,{reason:'No fixed-clock Studio bridge'});return;
  }
  const info=await page.evaluate(()=>{
    const a=window.L2DStudio;
    return {names:[...document.querySelectorAll('[data-preset]:not([disabled])')].map(b=>b.dataset.preset),
      range:a.rig.motionRange,hasHead:!!a.rig.binding?.head};
  });
  const names=info.names;
  check('presets',names.length>=3&&names.length===new Set(names).size&&names.includes('neutral')&&
    (!spec?.expressions||spec.expressions.count===names.length&&
      (!spec.expressions.names?.length||spec.expressions.names.every(n=>names.includes(n)))),{names});
  check('head',info.hasHead);
  if(report.issues.length)return;
  const range={yawDeg:15,pitchDeg:12,rollDeg:12,...info.range};
  if(!Object.values(axes).every(k=>Number.isFinite(range[k])&&range[k]>0&&
      (!spec?.motionRange?.[k]||range[k]>=spec.motionRange[k]))){
    check('motion-range',false,{range,expected:spec?.motionRange});return;
  }
  const fps=Math.max(24,spec?.qaGate?.fps||0),cameras=['close-up','full-body'];
  if(!Number.isInteger(fps)||fps>120)throw Error('Expected integer fps between 24 and 120');
  const order=sequence(names);
  const hold=Math.max(Math.ceil(fps*.5),Math.ceil(fps*15/order.length));
  const frames={};
  report.probes=await page.evaluate(installCapture,{profile,range,fps});
  await page.evaluate(installSurface);
  report.scope={fps,cameras,range,orderedPresets:order,samplesPerPreset:hold,
    zones:'Projected must_cover and joint distances. Run sweep separately for ownership and z-order.'};
  const buttons=page.locator('[data-preset]:not([disabled])');
  const canvas=await page.locator('#gl-canvas').boundingBox();
  for(const [j,camera] of cameras.entries()){
    mkdirSync(join(out,camera));const group=frames[camera]=[];
    await page.evaluate(focus=>{
      const a=window.L2DStudio;
      if(a.resetClock)a.resetClock();
      else {a.setPose({});a.setMode('cursor')}
      a.setView({focus});a.tick(0);
    },j?'full':'face');
    async function step(pointer,pose){
      const index=group.length;
      const sample=await page.evaluate(values=>window.__auditCapture(values),{camera,pose});
      const bytes=Buffer.from(sample.webp,'base64');
      const file=camera+'/'+String(index).padStart(4,'0')+'.webp';
      save(file,bytes);
      delete sample.webp;
      const fileSha256=createHash('sha256').update(bytes).digest('hex');
      group.push({index,time:index/fps,pointer,file,fileSha256,...sample});
    }
    for(let k=0;k<order.length;k++){
      await buttons.nth(names.indexOf(order[k])).click();
      for(let i=0;i<hold;i++){
        const t=i/(hold-1);
        const stop=k===order.length-1&&t>=.45;
        const x=stop ? .5 : .46+.25*Math.sin(Math.PI*2*(t*.8+k*.8));
        const y=stop ? .5 : .45+.19*Math.sin(Math.PI*2*(t*.42+k*.42));
        await page.mouse.move(canvas.x+x*canvas.width,canvas.y+y*canvas.height);
        await step([x,y],null);
      }
    }
    // Manual sweeps supplement the actual pointer arc. The HUD prevents a cursor
    // from reaching both normalized limits. These never count toward the 15 s.
    const n=Math.ceil(fps*.5);
    const poses=[[0,0,0],[-1,-1,-1],[1,-1,1],[1,1,-1],[-1,1,1],[0,0,0]];
    for(let i=1;i<poses.length;i++)for(let s=1;s<=n;s++){
      const q=.5-.5*Math.cos(s*Math.PI/n);
      const [angleX,angleY,angleZ]=poses[i].map((stop,d)=>q*stop+(1-q)*poses[i-1][d]);
      await step(null,{angleX,angleY,angleZ,expression:'neutral'});
    }
    save('frames.json',frames);
  }
  report.coverage=coverage(frames,names,range,fps,cameras);
  const faults=verifyMotion(frames,report.coverage,fps,check);
  save('review.html',review(frames,fps,faults));
  save('trajectory.json',{format:'img2live2d-studio-track/2',fps,frameCount:frames['full-body'].length,
    units:{inputAngles:'degrees',poseAngles:'normalized'},range,buildSha256:report.buildSha256,
    rigSha256:report.rigSha256,framesSha256:createHash('sha256').update(JSON.stringify(frames,null,2)).digest('hex'),cameras,
    frames:frames['full-body'].map(f=>({index:f.index,time:f.time,pose:f.normalized,label:f.input.expression})),
    inputs:frames['full-body'].map(f=>f.input)});
  const {captureMatrix}=await import('./studio_matrix.mjs');
  await captureMatrix({page,profile,names,range,fps,save,check,out,report});
}

function review(frames,fps,faults){
  // Paths are generated locally; do not inject arbitrary layer or preset names as HTML.
  const clips=Object.values(frames).map(g=>g.map(f=>[f.file,f.index,f.defects.length]));
  const first=faults.length?clips.flat().findIndex(c=>c[0]===faults[0].frame):0;
  return `<!doctype html><html lang="zh"><meta charset="UTF-8"><meta name=viewport content="width=device-width">
<title>Studio 动态验收</title>
<style>body{background:#f0f2f8;color:#211d24;max-width:960px;margin:2rem auto;padding:0 1rem;font:16px/1.6 system-ui}
img{width:100%;display:block}button,select{padding:8px 14px;margin:6px 8px 6px 0;font:inherit}
input{width:100%;accent-color:#b01a49}output{display:block}</style>
<h1>Studio 动态验收</h1><output></output><img alt="模型回放" id="frame"><input type="range" min="0" step="1" aria-label="帧">
<button id="play">播放</button><button id="next">下一帧</button><button id="full">全身</button><button id="fault">下一处异常</button>
<select aria-label="倍速"><option value="1">1 ×</option><option value="0.25">0.25 ×</option></select>
<p>取自真实画布的固定步长采样，浏览器播放速度受解码性能影响。逐帧的输入、图层和错误位置见 frames.json。</p>
<script>
const a=${JSON.stringify(clips[0])},b=${JSON.stringify(clips[1])},list=a.concat(b),bar=document.querySelector('input');
let timer=0,i=${first};bar.max=list.length-1;
function show(n){i=n%list.length;bar.value=i;document.getElementById('frame').src=list[i][0];
 document.querySelector('output').textContent=(i<a.length?'近景':'全身')+' · 帧 '+list[i][1]+' · '+(list[i][1]/${fps}).toFixed(2)+'s · '+list[i][2]+' 处异常'}
function stop(){clearInterval(timer);timer=0;play.textContent='播放'}
function start(){timer=setInterval(()=>show(i+1),1000/${fps}/document.querySelector('select').value);play.textContent='暂停'}
play.onclick=()=>timer?stop():start();bar.oninput=()=>{stop();show(+bar.value)};
document.querySelector('select').onchange=()=>{if(timer){stop();start()}};
next.onclick=()=>{stop();show(i+1)};full.onclick=()=>{stop();show(a.length)};
fault.disabled=!list.some(f=>f[2]);fault.onclick=()=>{stop();let n=i;do{n=(n+1)%list.length}while(!list[n][2]);show(n)};show(i);
</script></html>`;
}
