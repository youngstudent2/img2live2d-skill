import {fileURLToPath} from 'node:url';

// All geometry is in model pixels. Convert thresholds from a 1024 px long edge.
export function evaluateRig(data,check){
  const {scale,meshes,eyes,mouth,legacy,head,summary}=data;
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
    const closed=s.filter(r=>r.blink===1);
    const open=s.filter(r=>!r.blink),half=s.filter(r=>r.blink===.5);
    check('no-residual-eye-'+side,closed.length===3&&closed.every(r=>r.eyePixels===0&&r.lidPixels>0),
      {layers,closed});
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
  const yawFrames=await Promise.all([-1,0,1].map(angleX=>solve({angleX})));
  for(const side of ['L','R']){
    const layers=binding.eyes?.[side]||{};
    const {sclera,iris,lid,lash}=layers;
    const eye=eyes[side]={layers,complete:[sclera,iris,lid].every(id=>defs[id])};
    if(!eye.complete)continue;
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
  evaluateRig(report.measurements,check);
  const poses={neutral:{},left:{angleX:-1},right:{angleX:1},half:{blink:.5,gazeX:.65},
    blink:{blink:1},mouth:{mouth:1},smile:{smile:1}};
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
