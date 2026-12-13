import {fileURLToPath} from 'node:url';
import {measureSkeleton} from './skeleton_audit.mjs';

// All geometry is in model pixels. Convert thresholds from a 1024 px long edge.
export function evaluateRig(data,check){
  const {scale,meshes,eyes,mouth,legacy,head,summary}=data;
  function clean(name,trace){
    check('clean-face-'+name,Boolean(trace && trace.tested>0 && trace.matches<trace.limit &&
      trace.largest<trace.clusterLimit),trace??
      {error:'Cannot inspect face backing. Check the face and feature layers.'});
  }
  check('local-mesh',meshes.nonRigid>0,{...meshes});
  for(const row of legacy){
    check(row.code+'-'+row.id,false,row);
  }
  check('face-binding',Boolean(head),{head,warnings:summary.warnings});
  for(const side of ['L','R']){
    const item=eyes[side];
    check('eye-binding-'+side,Boolean(item?.complete),{layers:item?.layers});
    if(!item?.complete)continue;
    const {samples:s,layers}=item;
    if(item.closure){
      const {relaxed,smiling,isolated,fade,ghost}=item.closure;
      check('eyelid-stroke-'+side,relaxed.passed&&smiling.passed&&isolated&&fade.every(s=>s.passed),
        {lid:layers.lid,relaxed,smiling,isolated,fade});
      check('lash-ghost-'+side,!!ghost?.passed,{lash:layers.lash,...ghost});
    }
    const closed=s.filter(r=>r.blink===1);
    const open=s.filter(r=>!r.blink),half=s.filter(r=>r.blink===.5);
    check('no-residual-eye-'+side,closed.length===3&&closed.every(r=>r.eyePixels===0&&r.lidPixels>0),
      {layers,closed});
    clean(side,item.backing);
    check('eyelid-mask-'+side,item.clipped&&half.every((row,i)=>row.eyePixels>0&&
      row.eyePixels<open[i].eyePixels&&row.irisPixels>0)&&open.every(r=>r.irisPixels>0),{layers,samples:s});
    check('gaze-'+side,open.at(-1).irisX-open[0].irisX>scale&&
      Math.abs(open.at(-1).scleraX-open[0].scleraX)<scale,{layers});
  }
  if(eyes.L?.complete&&eyes.R?.complete){
    const left=eyes.L.yawWidths,right=eyes.R.yawWidths;
    // Opposite near and far sides must change scale, not just translate.
    const a=left[2]-left[0],b=right[2]-right[0];
    check('yaw-depth',Math.min(Math.abs(a),Math.abs(b))>.1*scale&&a*b<0,
      {left,right,layers:[eyes.L.layers.sclera,eyes.R.layers.sclera]});
  }
  check('mouth-binding',mouth?.complete,{layers:mouth?.layers});
  if(mouth?.complete){
    clean('mouth',mouth.backing);
    const [rest,half,full]=mouth.samples;
    check('open-cavity',rest.pixels===0&&half.pixels>0&&full.pixels>half.pixels,
      {layers:mouth.layers,samples:mouth.samples});
    check('mouth-anchor',mouth.maxCornerDrift<=2*scale,{layers:mouth.layers,
      maxCornerDrift:mouth.maxCornerDrift,limit:2*scale});
    check('smile-shape',mouth.smileDelta>.1*scale,{layers:mouth.layers,smileDelta:mouth.smileDelta});
  }
}

async function measure(){
  const rig=window.L2DStudio?.rig||await (await fetch('rig.json')).json();
  const scale=Math.max(...rig.canvasSize)/1024;
  const defs=Object.fromEntries(rig.layers.map(l=>[l.id,l]));
  const solve=async p=>window.l2dSolveFrame({angleX:0,angleY:0,angleZ:0,blink:0,
    gazeX:0,gazeY:0,mouth:0,smile:0,breath:0,lagX:0,lagY:0,...p});
  function points(f,id){
    const v=f.layers[id]?.verts??defs[id].mesh.verts;
    const x=[],y=[];
    for(let i=0;i<v.length;i+=2){x.push(v[i]);y.push(v[i+1])}
    return {x:(Math.max(...x)+Math.min(...x))/2,y:(Math.max(...y)+Math.min(...y))/2,
      w:Math.max(...x)-Math.min(...x),h:Math.max(...y)-Math.min(...y)};
  }
  const binding=rig.binding||{},eyes={},legacy=[];
  const summary={warnings:binding.warnings||[],dimensions:rig.canvasSize};
  const meshes={layers:rig.layers.length,nonRigid:rig.layers.filter(l=>l.mesh.verts.length>8).length,
    triangles:rig.layers.reduce((s,l)=>s+l.mesh.tris.length/3,0)};
  const base=await solve({}),shut=await solve({blink:1}),open=await solve({mouth:1});
  for(const {id,drive:d={}} of rig.layers){
    const b=points(base,id),e=points(shut,id),m=points(open,id);
    const active=shut.layers[id]?.visible!==false&&shut.layers[id]?.opacity>8/255;
    if(!binding.eyes&&d.blink&&active&&e.h<b.h*.16)legacy.push({id,code:'squeezed-eye',height:[b.h,e.h]});
    if(!binding.mouth&&d.mouth&&m.h>b.h*1.5)legacy.push({id,code:'stretched-mouth',height:[b.h,m.h],drift:m.y-b.y});
  }
  const result={scale,summary,meshes,eyes,legacy,head:binding.head||null};
  if(!binding.eyes&&!binding.mouth)return result;
  const urls=rig.atlases.map(a=>new URL(a,location.href).href);
  const sweep=await window.L2DSweep.create(rig,urls);
  const image=document.createElement('canvas'),ctx=image.getContext('2d',{willReadFrequently:true});
  function count(f,id){
    if(!id||!defs[id]||f.layers[id]?.visible===false||f.layers[id]?.opacity<=0)return 0;
    const b=points(f,id);
    // Inspect isolated, stencil-clipped pixels, including highlights and subpixel slivers.
    const origin=[Math.floor(b.x-b.w/2)-2,Math.floor(b.y-b.h/2)-2];
    const size=[Math.ceil(b.w)+5,Math.ceil(b.h)+5];
    if(!size.every(n=>n>0&&n<=16384))throw Error('Invalid projected mesh '+id);
    const canvas=sweep.render({origin,size,scale:1,display:true,solo:id});
    image.width=size[0];image.height=size[1];ctx.drawImage(canvas,0,0);
    const pix=ctx.getImageData(0,0,...size).data;
    let n=0;for(let i=3;i<pix.length;i+=4)if(pix[i]>8)n++;
    return n;
  }
  // A perfectly hidden iris can still be painted into the skin. Compare the
  // actual feature to the registered backing and to the exposed composite.
  // Requiring agreement in all three avoids flagging normal skin variation.
  function backing(id,isEye){
    const face=binding.face;
    if(!defs[face]||!defs[id])return null;
    const b=points(base,id),pad=Math.ceil(b.w*.2)+2;
    const origin=[Math.floor(b.x-b.w/2)-pad,Math.floor(b.y-b.h/2)-pad];
    const size=[Math.ceil(b.w)+2*pad+2,Math.ceil(b.h)+2*pad+2];
    if(!size.every(n=>n>0&&n<=16384))throw Error('Invalid feature bounds '+id);
    // Bound GPU readback and JS memory even on very large texture sheets.
    const zoom=Math.min(1,512/Math.max(...size)),[w,h]=size.map(n=>Math.ceil(n*zoom));
    image.width=w;image.height=h;
    function pixels(f,solo){
      sweep.pose(f);
      const canvas=sweep.render({origin,size:[w,h],scale:zoom,display:true,solo});
      ctx.clearRect(0,0,w,h);ctx.drawImage(canvas,0,0);
      return ctx.getImageData(0,0,w,h).data;
    }
    const feature=pixels(base,id),skin=pixels(base,face);
    const exposed=isEye?shut:{...base,order:(base.order??rig.layers.map(d=>d.id))
      .filter(d=>d!==id&&d!==binding.mouth.cavity)};
    const composite=pixels(exposed);
    const ring=[[],[],[]],indices=[];
    for(let i=0;i<skin.length;i+=4){
      if(skin[i+3]<128)continue;
      if(feature[i+3]>=128)indices.push(i);
      else if(feature[i+3]<8)for(let k=0;k<3;k++)ring[k].push(skin[i+k]);
    }
    if(!ring[0].length||!indices.length)return null;
    const median=ring.map(c=>c.sort((a,b)=>a-b)[Math.floor(c.length/2)]);
    const mask=new Uint8Array(w*h);
    let matches=0,imprinted=0;
    for(const i of indices){
      let contrast=0,copy=0,visible=0;
      for(let k=0;k<3;k++){
        contrast+=Math.abs(skin[i+k]-median[k]);
        copy+=Math.abs(skin[i+k]-feature[i+k]);
        visible+=Math.abs(skin[i+k]-composite[i+k]);
      }
      if(contrast<=3*24||copy>3*12)continue;
      imprinted++;
      if(composite[i+3]>=128 && visible<=3*12){matches++;mask[i/4]=1}
    }
    // Even one narrow crescent can be obvious under a closed lid. Keep
    // disconnected antialiasing specks separate from contiguous copied paint.
    let largest=0;
    for(let p=0;p<mask.length;p++)if(mask[p]){
      const pending=[p];mask[p]=0;
      let area=0;
      while(pending.length){
        const q=pending.pop(),x=q%w,y=Math.floor(q/w);area++;
        for(let v=Math.max(y-1,0);v<=Math.min(y+1,h-1);v++)
          for(let u=Math.max(x-1,0);u<=Math.min(x+1,w-1);u++){
            const t=v*w+u;
            if(mask[t]){mask[t]=0;pending.push(t)}
          }
      }
      largest=Math.max(largest,area);
    }
    return {face,feature:id,view:isEye?'blink':'mouth removed',origin,size,zoom,
      largest,clusterLimit:Math.max(6,Math.ceil(indices.length*.0075)),
      tested:indices.length,imprinted,matches,limit:Math.max(6,Math.ceil(indices.length*.04)),
      hint:'Inspect hidden face paint. Clean the backing without altering the moving layer.'};
  }
  // Inspect the artist's actual stroke, including the exposed outer corner.
  // Opacity of the lid alone misses both a hair-layer imprint and a second lash.
  async function inspectBlink(side,eye) {
    const {lid,lash,sclera,center:[cx,cy],size:[ew,eh]}=eye.layers;
    const zoom=Math.min(3,240/Math.max(ew,eh));
    const origin=[Math.floor(cx-ew*.95),Math.floor(cy-eh*.95)];
    const w=Math.ceil(ew*zoom*1.9),h=Math.ceil(eh*zoom*1.9);
    const width=ew*zoom, outer=side==='L'?1:-1;
    function read(solo){
      const view=sweep.render({origin,size:[w,h],scale:zoom,display:true,solo});
      image.width=w;image.height=h;ctx.drawImage(view,0,0);
      return ctx.getImageData(0,0,w,h).data;
    }
    function connected(bits){
      let largest=0,sample=0,total=0;
      for(let k=0;k<bits.length;k++)if(bits[k]){
        const queue=[k];bits[k]=0;
        for(let i=0;i<queue.length;i++){
          const p=queue[i],x=p%w,y=Math.floor(p/w);
          for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
            for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
              const t=v*w+u;
              if(bits[t]){bits[t]=0;queue.push(t)}
            }
        }
        total+=queue.length;
        if(queue.length>largest){largest=queue.length;sample=queue[Math.floor(largest/2)]}
      }
      return {total,largest,sample};
    }
    function shape(mask){
      const columns=[],bits=new Uint8Array(w*h);
      for(let x=0;x<w;x++){
        let n=0,sum=0,runs=0;
        for(let y=0;y<h;y++){
          const k=y*w+x;
          if(mask[k*4+3]<96)continue;
          if(!bits[k-w])runs++;
          bits[k]=1;n++;sum+=y;
        }
        if(n)columns.push({x,y:sum/n,n,runs});
      }
      if(!columns.length)return {passed:false,reason:'No closed stroke'};
      const {total,largest}=connected(bits);
      if(outer<0)columns.reverse();
      const mid=t=>columns[Math.floor(t*columns.length)];
      const span=(Math.abs(columns.at(-1).x-columns[0].x)+1)/width;
      const thickness=mid(.5).n/width;
      const arch=((mid(.2).y+mid(.8).y)*.5-mid(.5).y)/width;
      const fork=columns.slice(0,Math.ceil(.3*columns.length)).filter(c=>c.runs>1).length;
      const connectedFraction=largest/total;
      const passed=span>.53&&thickness>.022&&connectedFraction>.8&&Math.abs(arch)>.012&&
        (!defs[lid].generated||fork>0);
      return {passed,span,thickness,arch,fork,connectedFraction};
    }
    sweep.pose(base);
    const source=lash?read(lash):null;
    sweep.pose(shut);
    const closed=read(lid), relaxed=shape(closed);
    let ghost=null;
    if(source){
      const final=read(),bits=new Uint8Array(w*h);
      for(let k=0;k<bits.length;k++){
        const i=4*k,x=origin[0]+(k%w+.5)/zoom;
        if(outer*(cx-x)<ew*.25||source[i+3]<190||closed[i+3]>20||final[i+3]<200)continue;
        if(Math.max(...[0,1,2].map(c=>Math.abs(source[i+c]-final[i+c])))<=6)bits[k]=1;
      }
      const {largest,sample}=connected(bits),limit=Math.max(5,Math.ceil(width*eh*zoom*.001));
      ghost={largest,limit,passed:largest<limit};
      if(!ghost.passed){
        const x=origin[0]+(sample%w+.5)/zoom,y=origin[1]+(Math.floor(sample/w)+.5)/zoom;
        ghost.point=[x,y];
        ghost.owner=[...shut.order].reverse().find(id=>{
          if(!shut.layers[id].visible)return false;
          const b=points(shut,id);
          return Math.abs(x-b.x)<=b.w*.5&&Math.abs(y-b.y)<=b.h*.5&&read(id)[4*sample+3]>128;
        });
      }
    }
    const other=binding.eyes[side==='L'?'R':'L'];
    const wink=await solve({['blink'+side]:1,smile:.85});
    sweep.pose(wink);
    const smiling=shape(read(lid));
    const isolated=count(wink,eye.layers.iris)===0&&count(wink,sclera)===0&&
      (!lash||!count(wink,lash))&&count(wink,other?.iris)>0;
    const fade=[];
    for(const blink of [.5,.55,.625,.69,.76,.9,1]){
      const f=await solve({blink});
      const opacity=id=>f.layers[id]?.visible?f.layers[id].opacity:0;
      const a=opacity(lash),b=opacity(lid);
      fade.push({blink,lash:a,lid:b,passed:(!lash||a+b>=.75*Math.min(defs[lash].opacity,defs[lid].opacity))&&
        (blink<.76||!eye.layers.seal||a<=.005)});
    }
    return {relaxed,smiling,isolated,fade,ghost};
  }
  const yawFrames=await Promise.all([-1,0,1].map(angleX=>solve({angleX})));
  for(const side of ['L','R']){
    const layers=binding.eyes?.[side]||{};
    const {sclera,iris,lid,lash}=layers;
    const eye=eyes[side]={layers,complete:[sclera,iris,lid].every(id=>defs[id])};
    if(!eye.complete)continue;
    eye.backing=backing(iris,true);
    eye.closure=await inspectBlink(side,eye);
    eye.clipped=defs[iris].clipBy===sclera;
    eye.yawWidths=yawFrames.map(f=>points(f,sclera).w);
    eye.samples=[];
    const highlights=rig.layers.filter(l=>l.clipBy===sclera&&l.id!==iris&&l.id!==lash).map(l=>l.id);
    for(const blink of [0,.5,1])for(const gazeX of [-1,0,1]){
      const f=await solve({blink,gazeX});sweep.pose(f);
      const irisPixels=count(f,iris);
      eye.samples.push({blink,gazeX,irisX:points(f,iris).x,scleraX:points(f,sclera).x,irisPixels,
        eyePixels:irisPixels+count(f,sclera)+highlights.reduce((n,id)=>n+count(f,id),0),lidPixels:count(f,lid)});
    }
  }
  const layers=binding.mouth||{}, {line,cavity}=layers;
  const m=result.mouth={layers,complete:[line,cavity].every(id=>defs[id])};
  if(m.complete){
    m.backing=backing(line,false);
    const index=(defs[line].mesh.grid?.[0]??1)*2;
    const neutral=base.layers[line].verts;
    m.samples=[];m.maxCornerDrift=0;
    for(const mouth of [0,.5,1]){
      const frame=await solve({mouth});sweep.pose(frame);
      const v=frame.layers[line].verts;
      const cornerDrift=[0,index].map(i=>Math.hypot(v[i]-neutral[i],v[i+1]-neutral[i+1]));
      m.maxCornerDrift=Math.max(...cornerDrift,m.maxCornerDrift);
      m.samples.push({mouth,pixels:count(frame,cavity),cornerDrift});
    }
    const smile=await solve({smile:1});
    m.smileDelta=Math.max(...smile.layers[line].verts.map((v,i)=>Math.abs(v-neutral[i])));
  }
  return result;
}

export async function rigAudit({load,url,check,report,save}){
  const page=await load(url);
  if(!await page.evaluate(()=>typeof window.l2dSolveFrame==='function')){
    check('missing-solver',false);return;
  }
  await page.addScriptTag({path:fileURLToPath(new URL('./sweep_browser.js',import.meta.url))});
  report.measurements=await page.evaluate(measure);
  const skeleton=await page.evaluate(measureSkeleton);
  if(skeleton){
    report.measurements.skeleton=skeleton;
    check('skeleton-motion',skeleton.passed,skeleton);
  }
  evaluateRig(report.measurements,check);
  const poses={neutral:{},left:{angleX:-1},right:{angleX:1},half:{blink:.5,gazeX:.65},
    blink:{blink:1},mouth:{mouth:1},smile:{smile:1},
    winkL:{blinkL:1,smile:.85},winkR:{blinkR:1,smile:.85},closing:{blink:.76},
    upper:{angleX:-1,angleY:1,angleZ:.72,gazeX:-.85,gazeY:.7},
    lower:{angleX:1,angleY:-1,angleZ:-.72,gazeX:.85,gazeY:-.7}};
  for(const [id,data] of Object.entries(poses)){
    await page.evaluate(pose=>{
      if(window.L2DStudio){
        window.L2DStudio.setView({focus:'face'});
        window.L2DStudio.setPose({angleX:0,angleY:0,angleZ:0,mouth:0,blink:0,gazeX:0,gazeY:0,smile:0,...pose});
      }else{
        document.querySelector('#reset')?.click();
        for(const [key,v] of Object.entries(pose)){
          const el=document.getElementById(key);
          if(el){el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}
        }
      }
    },data);
    save(id+'.png',await page.screenshot());
  }
}
