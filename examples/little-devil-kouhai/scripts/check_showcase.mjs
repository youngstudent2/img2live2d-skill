import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
export async function review(page,dir,inputs,movie,strict){
 if(movie)await page.exposeFunction('saveFrame',(index,data)=>{
  assert(Number.isSafeInteger(index)&&index>=0&&index<300);
  fs.writeFileSync(path.join(dir,'t'+String(index).padStart(3,'0')+'.png'),Buffer.from(data,'base64'));
 });
 const result=await page.evaluate(async(movie)=>{
  const s=window.studio,r=s.renderer,render=r.render.bind(r),solve=s.solver.solve.bind(s.solver);
  const presets=s.expressions, btn=k=>document.querySelector('[data-expr="'+k+'"]');
  const out={ticks:[],images:{},peaks:{},presetNames:Object.keys(presets)};
  const options=['angleX','angleY','angleZ','mouthOpen','mouthForm','mouthX','mouthShrug','mouthMood','cheekPuff','laughWeight','jawDamping','eyeSmile','eyeOpenL','eyeOpenR','tongueOut','browLY','browRY','browAngle','tearAmt','gloom','pupilScale'];
  const read=obj=>Object.fromEntries(options.map(k=>[k,+obj[k].toFixed(5)]));
  const frames=[0,204,230,276,322,460,505,540,556,567,576,584,598,628,650,769,795,821,846,870,902,938,1026,1074,1176];
  let pose,phys,drawn;
  // Advance the real Studio mode listener, easing, physics and draw list.
  // Read rendered pixels on selected ticks. No device or renderer emulation.
  r.render=(list)=>{drawn=list};
  s.solver.solve=(p,h)=>{pose={...p};phys=h;return solve(p,h)};
  s.setDriveMode('cursor');
  s.params.autoBlink=false;
  btn('sad').click();
  for(let i=0;i<45;i++)s.advanceFrame((i-45)*1000/60,1/60);
  document.querySelector('#drive-mode-seg [data-mode="idle"]').click();
  s.resetPhysics();
  const take=(list,w=496)=>{
    const l=r.layers.get('face_skin_base'),v=l.basePos;
    let d=Infinity,idx=0;
    for(let j=0;j<v.length;j+=2){
     const t=(v[j]-1195)**2+(v[j+1]-944)**2;
     if(t<d){d=t;idx=j}
    }
    const x=l.curPos[idx]-v[idx]+1195,y=l.curPos[idx+1]-v[idx+1]+934;
    const h=w,span=994;
    r.resize(w,h,1);render(list,{zoom:r.canvasH/span,panX:(r.canvasW-2*x)/r.canvasH,panY:(2*y-r.canvasH)/r.canvasH,orbitPitch:0,orbitYaw:0});
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d');ctx.fillStyle='#eff1f7';ctx.fillRect(0,0,w,h);ctx.drawImage(r.canvas,0,0);
    return c.toDataURL().split(',')[1];
  };
  const markers={276:'blep',576:'vowelA',846:'puff',1074:'joy'};
  for(let i=0;i<1200;i++){
    s.advanceFrame(i*1000/60,1/60);
    const p=read(pose);
    const ink=Object.fromEntries(drawn.filter(x=>x.id.startsWith('mouth_')&&x.opacity>.1).map(x=>[x.id,+x.opacity.toFixed(3)]));
    out.ticks.push({i,...p,ink});
    if(frames.includes(i))out.images['f'+i]=take(drawn);
    if(movie&&i%4===0)await window.saveFrame(i/4,take(drawn,368));
    const name=markers[i];
    if(name){
     const target=presets[name],cmp={...pose,...target};
     for(const axis of ['angleX','angleY','angleZ','bodyAngleX','bodyAngleY','bodyAngleZ','bodyLeanZ','eyeBallX','eyeBallY'])cmp[axis]=pose[axis];
     cmp.eyeSmileL=target.eyeSmileL??target.eyeSmile;cmp.eyeSmileR=target.eyeSmileR??target.eyeSmile;
     const meshes=()=>[...r.layers].filter(([k])=>k==='face_skin_base'||k==='mouth_expr_laugh'||k==='mouth_form_pout').map(([k,l])=>[k,l.curPos.slice()]);
     const a=meshes();const ref=solve(cmp,phys);out.images['ref-'+name]=take(ref);
     const errors={};
     for(const [j,[k,v]] of meshes().entries()){
      const t=a[j][1];let delta=0;
      for(let u=0;u<t.length;u+=2)delta=Math.max(delta,Math.hypot(v[u]-t[u],v[u+1]-t[u+1]));
      errors[k]=delta;
     }
     out.peaks[name]={i,rendered:p,preset:target,errors,ink};
    }
  }
  out.loop=[];
  // Stay in the mode at the wrap. Change frame rate for the second lap.
  for(let i=0;i<600;i++){
   s.advanceFrame(20000+i*1000/30,1/30);
   out.loop.push({i,...read(pose)});
  }
  document.querySelector('#drive-mode-seg [data-mode="cursor"]').click();
  for(let i=0;i<60;i++)s.advanceFrame(40000+i*1000/60,1/60);
  out.restored=read(pose);
  // Exercise all entry points and return transitions separately. Sampling
  // the solved controls here avoids writing another 23 full motion reels.
  s.solver.solve=p=>{pose=p;return []};
  out.switches=[];
  let tick=2460;
  function advance(n){for(let i=0;i<n;i++)s.advanceFrame((tick++)*1000/60,1/60);}
  for(const key of Object.keys(presets)){
   btn(key).click();advance(65);
   document.querySelector('[data-mode="idle"]').click();advance(72);
   const enter=read(pose);
   document.querySelector('[data-mode="cursor"]').click();advance(84);
   const exit=read(pose);
   const keys=['pupilScale','gloom','tearAmt','browAngle','mouthOpen','mouthX','laughWeight','jawDamping','cheekPuff','tongueOut'];
   const stale=keys.filter(k=>Math.abs(enter[k]-presets.smug[k])>.005);
   const lost=keys.filter(k=>Math.abs(exit[k]-presets[key][k])>.005);
   out.switches.push({key,stale,lost});
  }
  return out;
 },movie);
 for(const [name,data] of Object.entries(result.images))fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(data,'base64'));
 delete result.images;
 const {ticks,peaks,restored}=result;
 const peak=k=>Math.max(...ticks.slice(100).map(t=>t[k]));
 const summary={ticks:ticks.length,maxOpen:peak('mouthOpen'),peakPuffYaw:Math.max(...ticks.filter(t=>t.cheekPuff>.6).map(t=>Math.abs(t.angleX))),tears:peak('tearAmt'),
   laugh:peaks.vowelA.rendered.laughWeight,jaw:peaks.joy.rendered.jawDamping,
   face:Object.fromEntries(Object.entries(peaks).map(([k,q])=>[k,q.errors.face_skin_base]))};
 fs.writeFileSync(path.join(dir,'review.json'),JSON.stringify({summary,...result,inputs},null,1));
 console.log(JSON.stringify(summary));
 if(strict){
  const second=result.loop;
  assert.equal(second.length,600);
  for(const k of ['angleX','angleY','angleZ'])assert(Math.abs(second[0][k]-ticks.at(-1)[k])<2,'loop seam '+k);
  for(const {i,preset} of Object.values(peaks)){
   for(const k of ['mouthOpen','mouthX','mouthShrug','cheekPuff','laughWeight','jawDamping','tongueOut','tearAmt']){
    assert(Math.abs(second[i/2][k]-preset[k])<.02,'second lap '+i+' '+k);
   }
  }
  assert(!second.some(t=>t.tearAmt>.001||t.mouthOpen>peaks.vowelA.preset.mouthOpen+.001||(t.cheekPuff>.6&&Math.abs(t.angleX)>18)));
  assert(result.switches.length===23);
  for(const record of result.switches)assert(!record.stale.length&&!record.lost.length,JSON.stringify(record));
  assert(summary.maxOpen<=peaks.vowelA.preset.mouthOpen+.001&&summary.laugh>.99&&summary.jaw>.67);
  assert(summary.peakPuffYaw<18&&summary.tears<.001&&restored.tearAmt>.99);
  assert(peaks.puff.ink.mouth_form_pout>.97&&peaks.vowelA.ink.mouth_expr_laugh>.97);
  for(const [k,r] of Object.entries(peaks)){
   assert(r.errors.face_skin_base<1,k+' geometry');
   for(const f of ['mouthX','mouthShrug','mouthOpen','mouthForm','mouthMood','browAngle','cheekPuff','laughWeight','eyeSmile','eyeOpenL','eyeOpenR','jawDamping','tongueOut']){
     assert(Math.abs(r.rendered[f]-r.preset[f])<.02,k+' '+f);
   }
  }
 }
}
