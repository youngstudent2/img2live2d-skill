// Reproduce a recorded Studio shot without starting another production run.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,readdirSync,realpathSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {parseArgs} from 'node:util';
import {serveWeb} from './verify_studio.mjs';
import {launch} from './studio_audit.mjs';
import {installSurface} from './surface_probe.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const write=(p,data)=>writeFileSync(p,Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data,null,2),{flag:'wx'});
function requireValue(value,why){if(!value)throw Error(why);return value}
function integer(n,max=1e6){
  const v=Number(n);
  if(!Number.isInteger(v)||v<0||v>max||n==='')throw Error('Invalid number '+n);
  return v;
}
export function grid(point,box,step=5){
  if(point&&box)throw Error('Choose one of --point / --box');
  if(!point&&!box)return [];
  const a=(point||box).split(',').map(n=>integer(n));
  if(point&&a.length===2)return [a];
  const [x,y,w,h]=a,g=integer(step,15);
  if(!box||a.length!==4||!w||!h||!g)throw Error('Expected x,y or x,y,width,height');
  const points=[];
  for(let i=0;i<Math.min(g,h);i++)for(let j=0;j<Math.min(g,w);j++)
    points.push([x+Math.floor((j+.5)*w/Math.min(g,w)),y+Math.floor((i+.5)*h/Math.min(g,h))]);
  return points;
}

async function sample(page,row,size,points,clip){
  return page.evaluate(({row,size,points,clip})=>{
    const a=window.L2DStudio;
    a.setCamera(row.view);a.setPose(row.normalized);a.tick(0);
    const [w,h]=size;
    const map=(x,y)=>a.project(x,y).map((n,i)=>n*(i?h/a.canvas.height:w/a.canvas.width));
    const origin=map(0,0),dx=map(1024,0).map((n,i)=>(n-origin[i])/1024),dy=map(0,1024).map((n,i)=>(n-origin[i])/1024);
    const p=row.projection;
    if(p&&[origin,dx,dy].some((arr,k)=>arr.some((v,i)=>Math.abs(v-p[['origin','dx','dy'][k]][i])>1e-4)))
      throw Error('Camera projection changed at frame '+row.index);
    const d=dx[0]*dy[1]-dx[1]*dy[0];
    if(!Number.isFinite(d)||!d||row.view.orbitPitch||row.view.orbitYaw)throw Error('Expected 2D camera');
    const hits=points.map(([u,v])=>{
      if(u<0||v<0||u>=w||v>=h)throw Error('Pixel outside actual preview');
      const x=u+.5-origin[0],y=v+.5-origin[1];
      return {point:[u,v],...window.__surface.describe((x*dy[1]-y*dy[0])/d,(y*dx[0]-x*dx[1])/d)};
    });
    const surface=window.__surface.candidates(size);
    let image,imageHash;
    if(clip||row.imageHash){
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(a.canvas,0,0,w,h);
      let n=2166136261;
      for(const x of new Uint32Array(ctx.getImageData(0,0,w,h).data.buffer))n=Math.imul(n^x,16777619);
      imageHash=(n>>>0).toString(16);
      if(clip)image=c.toDataURL(clip==='original'&&row.file.endsWith('.png')?'image/png':'image/webp',.88).split(',')[1];
    }
    return {hits,surface,imageHash,image};
  },{row,size,points,clip});
}

function imageFile(dir,row){
  const file=realpathSync(join(dir,row.file));
  requireValue(file.startsWith(realpathSync(dir)+sep),'Invalid frame path');
  const data=readFileSync(file);
  requireValue(hash(data)===row.fileSha256,'Changed image at frame '+row.index);
  return data;
}
function clipHTML(rows,fps){
  const list=rows.map(({index,file})=>[index,file]);
  return '<!doctype html><html lang="zh"><meta charset="UTF-8"><title>局部回归</title>'+
    '<style>body{font:16px/1.5 system-ui;max-width:1160px;margin:3em auto;background:#eef1f8}img{width:49%}button{padding:.5em}</style>'+
    '<h1>同姿态复测</h1><p>左侧为原始记录，右侧为当前构建。只用于定位，完整交付需要重新录制。</p>'+
    '<img alt="原始帧"><img alt="当前帧"><br><button>播放或暂停</button> <button>下一帧</button> <output></output>'+
    '<script>const frames='+JSON.stringify(list)+',buttons=document.querySelectorAll("button");let i=0,t;'+
    'function draw(){let [n,f]=frames[i];document.images[0].src="before/"+f;document.images[1].src="after/"+i+".webp";'+
    'document.querySelector("output").textContent="第 "+n+" 帧";i=(i+1)%frames.length}draw();'+
    'buttons[0].onclick=()=>{clearInterval(t);t=t?null:setInterval(draw,'+(1000/fps)+')};buttons[1].onclick=()=>{clearInterval(t);t=null;draw()}</script></html>';
}
async function capture(page,v,buildSha256){
  const dir=resolve(v.qa,'motion-audit'),summary=read(join(dir,'summary.json'));
  requireValue(buildSha256===summary.buildSha256,'Changed build. Inspect the source build or use retest.');
  const camera=v.camera??'close-up',index=integer(v.frame);
  const rows=(v.matrix?read(join(dir,'matrix.json')).cameras:read(join(dir,'frames.json')))[camera];
  const current=requireValue(rows?.[index],'Unknown camera or frame');
  const points=grid(v.point,v.box,v.grid);
  const size=current.projection?.size||summary.probes.size;
  imageFile(dir,current);
  const {image,...result}=await sample(page,current,size,points,'original');
  const fps=summary.coverage.fps;
  const matchingFile=hash(Buffer.from(image,'base64'))===current.fileSha256;
  const matchingPixels=current.imageHash===result.imageHash;
  const report={command:'inspect-frame',buildSha256,camera,index,size,legacyProjection:!current.projection,
    passed:matchingPixels||matchingFile,matchingPixels,matchingFile,...result};
  if(v['save-case']){
    const dest=resolve(v['save-case']),padding=integer(v.padding??Math.ceil(fps/2),240);
    requireValue(points.length&&!!v.forbid!==!!v.expect,'Specify a point/box and exactly one of --forbid, --expect');
    const layers=(v.forbid||v.expect).split(',');
    const ids=await page.evaluate(()=>window.L2DStudio.rig.layers.map(l=>l.id));
    requireValue(layers.every(id=>ids.includes(id)),'Unknown case layer');
    requireValue(report.passed,'Frame pixels and file differ. Re-record the take before saving this case.');
    const assertRadius=integer(v['assert-radius']??0,padding);
    const selected=rows.slice(Math.max(0,index-padding),index+padding+1);
    requireValue(!existsSync(dest),'Choose a fresh case folder');
    const frames=selected.map(r=>{
      const {index,normalized,view,projection,fileSha256}=r;
      return {index,normalized,view,projection,fileSha256,file:String(index)+(r.file.endsWith('.png')?'.png':'.webp')};
    });
    mkdirSync(join(dest,'before'),{recursive:true});
    for(const [i,r] of selected.entries())write(join(dest,'before',frames[i].file),imageFile(dir,r));
    write(join(dest,'case.json'),{schemaVersion:1,buildSha256,camera,index,points,size,fps,frames,
      baseline:result.hits,assertRadius,rule:v.forbid?'forbid':'expect',layers});
    report.case=dest;
  }
  if(v.out)write(v.out,report);
  console.log(JSON.stringify(report));return report.passed?0:1;
}

async function rerun(page,v,buildSha256){
  const root=realpathSync(v.cases),out=resolve(v.out);
  const list=existsSync(join(root,'case.json'))?['.']:readdirSync(root,{withFileTypes:true})
    .filter(d=>d.isDirectory()).map(d=>d.name).sort();
  requireValue(list.length&&!existsSync(out),'Need at least one case and a new output directory');
  const cases=[];
  for(const name of list){
    const dir=join(root,name),file=join(dir,'case.json'),spec=read(file),dest=join(out,name==='.'?'single':name);
    const {frames,size,points,layers,rule,index,fps}=spec;
    const assertRadius=integer(spec.assertRadius??0,240);
    requireValue(spec.schemaVersion===1&&['expect','forbid'].includes(rule)&&layers.length&&points.length&&
      Number.isFinite(fps)&&fps>0&&frames.length&&frames.some(r=>r.index===index),'Malformed case '+name);
    for(const folder of ['before','after'])mkdirSync(join(dest,folder),{recursive:true});
    const checks=[];
    for(const [i,row] of frames.entries()){
      requireValue(/^\d+\.(webp|png)$/.test(row.file)&&(!i||row.index===frames[i-1].index+1),'Invalid frame sequence');
      write(join(dest,'before',row.file),imageFile(join(dir,'before'),row));
      const {image,hits,surface}=await sample(page,row,size,points,true);
      const bytes=Buffer.from(image,'base64');
      write(join(dest,'after',i+'.webp'),bytes);
      const asserted=Math.abs(index-row.index)<=assertRadius;
      const failed=asserted?hits.filter(h=>rule==='forbid'?layers.includes(h.owner):!layers.includes(h.owner)).map(h=>h.point):[];
      checks.push({index:row.index,asserted,hits,surface,failed,imageSha256:hash(bytes)});
    }
    const first=checks.find(r=>r.failed.length);
    const same=checks.find(r=>r.index===index).hits.every((h,i)=>h.owner===spec.baseline[i].owner&&
      h.rgba.every((c,k)=>Math.abs(c-spec.baseline[i].rgba[k])<=1));
    const result={name,caseSha256:hash(readFileSync(file)),passed:!first,baselineUnchanged:same,
      firstFailure:first?.index??null,checks};
    write(join(dest,'clip.html'),clipHTML(frames,fps));
    cases.push(result);
  }
  const summary={command:'retest',buildSha256,passed:cases.every(t=>t.passed),cases};
  write(join(out,'summary.json'),summary);
  console.log(JSON.stringify({...summary,cases:cases.map(({checks,...c})=>c)}));return summary.passed?0:1;
}

export async function probe(command,args){
  const options=Object.fromEntries('project qa frame camera point box grid out save-case padding assert-radius expect forbid cases'.split(' ').map(k=>[k,{type:'string'}]));
  options.matrix={type:'boolean'};options.archive={type:'boolean'};options.help={type:'boolean',short:'h'};
  const {values:v}=parseArgs({args,options});
  if(v.help){console.log('inspect-frame --project DIR --qa TAKE --frame N [--matrix] [--camera close-up|full-body] [--point X,Y | --box X,Y,W,H] [--out JSON] [--save-case NEW_DIR --forbid IDS|--expect IDS --padding CONTEXT --assert-radius N]\nAssertions cover the selected frame by default. Padding adds playback context.\nretest --project DIR --cases DIR --out NEW_DIR');return 0}
  if(v.archive&&command!=='inspect-frame')throw Error('Retest uses the current build');
  const web=realpathSync(v.archive?join(v.qa,'snapshot'):join(v.project,'web')),build=hash(readFileSync(join(web,'studio-build.json')));
  for(const target of [v.out,v['save-case']].filter(Boolean))
    requireValue(!resolve(target).startsWith(web+sep),'Write evidence outside web/');
  const server=await serveWeb(web);
  let browser;
  try{
    browser=await launch();
    const page=await browser.newPage({viewport:{width:1366,height:820},deviceScaleFactor:1});
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.waitForFunction(()=>!!window.L2DStudio?.tick);
    await page.evaluate(()=>window.L2DStudio.resetClock());
    await page.evaluate(installSurface);
    return command==='inspect-frame'?await capture(page,v,build):await rerun(page,v,build);
  }finally{
    server.close();server.closeAllConnections();await browser?.close();
  }
}
