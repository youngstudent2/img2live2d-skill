// Drive the UI as a user first. Never substitute setPose for a pointer event.
const shells=['#gl-canvas','.hud-top-left','.hud-top-right','#btn-panel-toggle',
  '#btn-wire-quick','#btn-explode-quick','#studio-panel','.panel-tabs','.hud-bottom'];
const move=async(page,r,x,y=.45)=>page.mouse.move(r.x+x*r.width,r.y+y*r.height);
async function pose(page){
  return page.evaluate(()=>{
    const studio=window.L2DStudio;
    if(studio){
      const p=studio.getPose();
      const range=studio.rig.motionRange?.yawDeg||15;
      return {x:p.angleX*range,y:p.angleY,gaze:p.gazeX,range,mode:studio.getMode(),camera:studio.getCamera()};
    }
    const old=[...document.querySelectorAll('#param-sliders input')].map(e=>+e.value);
    const field=id=>+document.getElementById(id)?.value||0;
    return old.length?{x:old[0],y:old[1],gaze:old[11],range:42}:
      {x:field('angleX')*15,y:field('angleY'),range:15};
  });
}

async function watch(page){
  await page.evaluate(()=>{
    const api=window.L2DStudio;
    // Track a specific face vertex in addition to the slider, avoiding changes from unrelated UI.
    const id=api?.rig.layers.find(l=>l.role==='face')?.id;
    const point=()=>api?.getFrame()?.layers?.[id]?.verts?.[0];
    window.addEventListener('pointermove',function(e){
      const start=performance.now(),x=point(),yaw=api?.getPose()?.angleX;
      const data=window.__auditTiming={buttons:e.buttons,samples:[],onsetMs:null};
      function sample(){
        const p=api?.getPose(),dt=performance.now()-start;
        if(p){
          data.samples.push([+dt.toFixed(2),p.angleX,p.gazeX]);
          if(data.onsetMs==null&&Math.abs(p.angleX-yaw)>.01&&Math.abs(point()-x)>.05)data.onsetMs=+dt.toFixed(2);
        }
        if(dt<540&&api)requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    },{capture:true,once:true});
  });
}

export function verifyHover(samples,pixels,check,prefix){
  const {left:l,right:rgt,center:c}=samples;
  check(prefix+'-hover',l.x<=-4&&rgt.x>=4&&Math.abs(c.x)<1.5&&l.x>=-l.range&&rgt.x<=rgt.range&&
    [l,rgt,c].every(p=>p.timing?.buttons===0),{samples});
  check(prefix+'-eye-direction',l.gaze<0&&rgt.gaze>0,{observed:[l.gaze,rgt.gaze]});
  check(prefix+'-visible-motion',pixels.fraction>=.002,pixels);
}

async function follow(page,ctx,prefix,isReference=false){
  const {check,save}=ctx;
  const canvas=page.locator('#gl-canvas,#preview').first(),r=await canvas.boundingBox();
  const wait=await page.evaluate(()=>!!window.__COOK__&&!window.L2DStudio)?1300:650;
  await move(page,r,.5);await page.waitForTimeout(wait);
  const samples={},shots={},crop={};
  for(const [id,x] of [['left',.21],['right',.71],['center',.5]]){
    await watch(page);await move(page,r,x);await page.waitForTimeout(wait);
    samples[id]={...await pose(page),timing:await page.evaluate(()=>window.__auditTiming)};
    const clip={x:r.x+r.width*.2,y:r.y+r.height*.18,width:r.width*.38,height:r.height*.45};
    crop[id]=await page.screenshot({clip});
    shots[id]=await page.screenshot();save(prefix+'-'+id+'.png',shots[id]);
  }
  const {left:l,right:rgt,center:c}=samples;
  verifyHover(samples,await compareImages(page,crop.left,crop.right),check,prefix);
  if(isReference)return;
  if(!await page.evaluate(()=>!!window.L2DStudio))return;
  const timing=[l,rgt,c].map(p=>{
    const t=p.timing;
    const stable=t?.samples.find(([ms])=>ms>=400);
    const approach=(key,target,epsilon)=>t?.samples.find(row=>Math.abs(row[key]-target)<=epsilon)?.[0];
    return {firstVertexMs:t?.onsetMs,errorAt400Deg:stable?Math.abs(stable[1]*p.range-p.x):null,
      headArrival:approach(1,p.x/p.range,.05),eyeArrival:approach(2,p.gaze,.05)};
  });
  check('first-movement-100ms',timing.every(t=>t.firstVertexMs!=null&&t.firstVertexMs<=100),{timing});
  check('settles-in-400ms',timing.every(t=>t.errorAt400Deg!=null&&t.errorAt400Deg<=1));
  check('eyes-lead',timing.every(t=>t.eyeArrival<=t.headArrival)&&timing.some(t=>t.eyeArrival<t.headArrival));
  check('cursor-default',l.mode==='cursor');
  for(const [x,y] of [[.5,.21],[.5,.72],[.21,.21],[.71,.21],[.21,.72],[.71,.72]]){
    await move(page,r,x,y);await page.waitForTimeout(520);
    const p=await pose(page);
    check('direction-'+x+'-'+y,p.y*(.5-y)>0&&((x===.5)||p.x*(x-.5)>0),{x:p.x,y:p.y});
  }
  await move(page,r,.4);await page.waitForTimeout(550);
  const baseline=await pose(page);
  await page.locator('.panel-tabs').hover();await page.waitForTimeout(450);
  const hud=await pose(page);
  check('hud-does-not-steer',Math.abs(hud.x-baseline.x)<1,{before:baseline.x,after:hud.x});
  await move(page,r,.4);await page.mouse.down();await move(page,r,.55);await page.mouse.up();
  await page.waitForTimeout(600);
  const drag=await pose(page);
  check('drag-pans',Math.abs(drag.camera.panX-baseline.camera.panX)>.005,{camera:drag.camera});
  check('drag-does-not-steer',Math.abs(drag.x-baseline.x)<1,{before:baseline.x,after:drag.x});
  await page.mouse.wheel(0,-200);await page.waitForTimeout(550);
  const wheel=await pose(page);
  check('wheel-zooms',wheel.camera.zoom>drag.camera.zoom,{camera:wheel.camera});
  await page.mouse.dblclick(r.x+.4*r.width,r.y+.45*r.height);await page.waitForTimeout(600);
  const reset=await pose(page);
  check('reset-view',['panX','panY','zoom'].every(k=>Math.abs(reset.camera[k]-baseline.camera[k])<.03),
    {baseline:baseline.camera,reset:reset.camera});
  await page.locator('[data-mode="manual"]').first().click();
  const slider=page.locator('input[data-param="angleX"],input#angleX').first();
  await slider.focus();await page.keyboard.press('End');await page.waitForTimeout(500);
  const manual=await pose(page);
  await move(page,r,.21);await page.waitForTimeout(550);
  const locked=await pose(page);
  check('manual-lock',locked.mode==='manual'&&manual.x>0&&Math.abs(locked.x-manual.x)<.2,{manual,locked});
  await page.locator('[data-mode="cursor"]').first().click();
  await move(page,r,.5);await page.waitForTimeout(550);
  const idle=await page.evaluate(()=>{
    const a=window.L2DStudio;
    let maxBlink=0,minBlink=1,minBreath=Infinity,maxBreath=-Infinity;
    for(let i=0;i<360;i++){
      a.tick(1/24);
      const p=a.getPose();
      maxBlink=Math.max(maxBlink,p.blink);minBlink=Math.min(minBlink,p.blink);
      minBreath=Math.min(minBreath,p.breath);maxBreath=Math.max(maxBreath,p.breath);
    }
    a.resume();return {maxBlink,minBlink,minBreath,maxBreath};
  });
  check('blink-and-breathe',idle.maxBlink>.8&&idle.minBlink<.1&&idle.maxBreath-idle.minBreath>.1,{idle});
}

async function layout(page){
  return page.evaluate(selectors=>Object.fromEntries(selectors.map(s=>{
    const el=document.querySelector(s);if(!el)return [s,null];
    const {x,y,width,height}=el.getBoundingClientRect();return [s,[x,y,width,height]];
  })),shells);
}
export function layoutErrors(reference,current,sameModel){
  const errors=[];
  for(const s of shells){
    if(!current[s]||!reference[s]){errors.push({selector:s,reason:'missing'});continue}
    const [x,y,w,h]=current[s], [a,b,u,v]=reference[s];
    // Without identical content, compare the attachment points only for content-sized groups.
    let delta=[x-a,y-b,w-u,h-v];
    if(!sameModel){
      if(s==='.hud-top-left')delta=[x-a,y-b];
      if(s==='.hud-top-right')delta=[x+w-a-u,y-b];
      if(s==='.hud-bottom')delta=[x+w/2-a-u/2,y+h-b-v];
      if(s.startsWith('#btn-'))delta=[y-b,h-v];
    }
    if(delta.some(d=>Math.abs(d)>2))errors.push({selector:s,delta});
  }
  return errors;
}

async function compareImages(page,one,two){
  return page.evaluate(async encoded=>{
    const [a,b]=await Promise.all(encoded.map(async value=>{
      const image=new Image();image.src='data:image/png;base64,'+value;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
      return ctx.getImageData(0,0,image.width,image.height).data;
    }));
    let diff=0;
    for(let i=0;i<a.length;i+=4){
      if(Math.max(...[0,1,2,3].map(j=>Math.abs(a[i+j]-b[i+j])))>16)diff++;
    }
    return {changedPixels:diff,fraction:4*diff/a.length};
  },[one,two].map(b=>b.toString('base64')));
}
async function setWidth(page,width,height){
  await page.setViewportSize({width,height});await page.waitForTimeout(450);
}

export async function parity(ctx){
  const {url,ref,check,save,load,report,sameModel}=ctx;
  const page=await load(url);
  const kind=await page.evaluate(()=>window.L2DStudio?'adapter':window.__COOK__?'original':'legacy');
  report.kind=kind;
  const base=await layout(page);
  check('studio-shell',shells.every(s=>base[s]&&base[s][2]>0),{rects:base});
  await follow(page,ctx,'candidate');
  if(kind==='legacy'){
    check('legacy-drag-only',false,{reason:'Missing Studio controls and independent eye driver.'});return;
  }
  const original=ref?await load(ref):null;
  if(original)await follow(original,ctx,'reference',true);
  report.visualComparison=ref?sameModel?'same-model':'attachment-points':'not-measured';
  for(const width of [1366,1920]){
    const height=width===1366?820:1080;
    const pages=original?[original,page]:[page];
    for(const p of pages)await setWidth(p,width,height);
    // FPS is a live counter. Give both labels equal width before measuring the badge.
    if(sameModel)for(const p of pages)await p.addStyleTag({content:'#meta-fps{display:inline-block!important;width:54px!important}'});
    if(original){
      const errors=layoutErrors(await layout(original),await layout(page),sameModel);
      check('layout-'+width,!errors.length,{errors});
    }
    for(const p of pages){
      if(sameModel)await p.addStyleTag({content:'#gl-canvas,#demo-cursor-overlay,#meta-fps{visibility:hidden!important} *{animation:none!important;transition:none!important}'});
    }
    const states=[['default',null],['wire','#btn-wire-quick'],['layers','[data-tab="tab-layers"]'],
      ['export','[data-tab="tab-stage"]'],['collapsed','#btn-panel-toggle']];
    for(const [state,selector] of states){
      if(selector)for(const p of pages){
        await p.locator(selector).first().click();
        await p.mouse.move(170,240);await p.waitForTimeout(340);
      }
      const image=await page.screenshot();
      save('ui-'+width+'-'+state+'.png',image);
      if(sameModel){
        const expected=await original.screenshot();
        save('reference-'+width+'-'+state+'.png',expected);
        const diff=await compareImages(page,expected,image);
        check('pixels-'+width+'-'+state,diff.fraction<=.01,diff);
      }
    }
    for(const p of pages){
      await p.locator('#btn-panel-toggle').click();await p.waitForTimeout(380);
      await p.locator('[data-tab="tab-drive"]').click();
      await p.locator('#btn-wire-quick').click();
    }
  }
  if(kind==='adapter'){
    for(const width of [390,320]){
      await setWidth(page,width,844);
      save('mobile-'+width+'.png',await page.screenshot());
      const faults=await page.evaluate(()=>{
        const errors=[];
        if(document.documentElement.scrollWidth>innerWidth)errors.push('horizontal-overflow');
        for(const selector of ['#btn-panel-toggle','#gl-canvas','[data-preset]']){
          const el=document.querySelector(selector),r=el?.getBoundingClientRect();
          if(!r||!r.width||!r.height||r.left<0||r.right>innerWidth||r.bottom>innerHeight||r.top<0)errors.push(selector);
        }
        return errors;
      });
      check('mobile-'+width,!faults.length,{faults});
    }
  }
}
