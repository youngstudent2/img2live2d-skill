// Supplemental deterministic stress poses. The ordinary pointer track remains the
// source for timing and directed changes, independent of this controlled comparison.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const worker=fileURLToPath(new URL('./matrix_gate.py',import.meta.url));
function run(command,payload) {
  const candidates=process.env.L2D_PYTHON?[[process.env.L2D_PYTHON]]:process.platform==='win32'?
    [['python'],['py','-3'],['python3']]:[['python3'],['python']];
  for(const [exe,...args] of candidates){
    const p=spawnSync(exe,[...args,'-B',worker,command],{windowsHide:true,encoding:'utf8',
      input:JSON.stringify(payload),maxBuffer:32*1024*1024,env:{...process.env,PYTHONUTF8:'1'}});
    if(p.error?.code==='ENOENT')continue;
    if(p.error||p.status)throw p.error||Error(p.stderr);
    return JSON.parse(p.stdout);
  }
  throw Error('Set L2D_PYTHON to Python 3.10 or newer.');
}

export const matrixPlan=(names,range,fps)=>run('plan',{names,range,fps});

// Inside Playwright. Send only a short batch of frame images at a time, even
// with 24 presets. Hold the camera, gaze, body and all clocks for locked shots.
function captureBatch({camera,steps}){
  const api=window.L2DStudio;
  return steps.map(({pose,kind,phase})=>{
    const body=kind==='body'&&phase==='peak';
    const shot=window.__auditCapture({camera,pose,lossless:kind==='locked'||body});
    if(body&&camera==='full-body'){
      const {layers}=api.getFrame();
      let h=2166136261,n=0;
      for(const layer of api.rig.layers){
        const part=layers[layer.id];
        if(layer.role!=='body'||!part?.visible||part.opacity<=.01)continue;
        for(const v of part.verts){h=Math.imul(h^Math.round(v*256),16777619);n++}
      }
      shot.bodyHash=n?(h>>>0).toString(16):null;
    }
    return shot;
  });
}

export async function captureMatrix({page,profile,names,range,fps,save,check,out,report}){
  const rig=await page.evaluate(()=>{
    const {binding:{head,eyes,mouth},layers,presets,motionRange,canvasSize}=window.L2DStudio.rig;
    return {binding:{head,eyes,mouth},layers:layers.map(({id,bbox})=>({id,bbox})),presets,motionRange,canvasSize};
  });
  const steps=matrixPlan(names,range,fps),cameras={};
  const record={schemaVersion:1,passed:false,fps,names,range,cameras,
    buildSha256:report.buildSha256,rigSha256:report.rigSha256};
  const snapshot=()=>save('matrix.json',JSON.stringify(record));
  for(const camera of ['close-up','full-body']){
    const rows=cameras[camera]=[];
    mkdirSync(join(out,'matrix',camera),{recursive:true});
    await page.evaluate(focus=>{
      const api=window.L2DStudio;
      api.resetClock();api.setView({focus});api.tick(0);
    },camera==='close-up'?'face':'full');
    for(let offset=0;offset<steps.length;offset+=12){
      const batch=steps.slice(offset,offset+12);
      const shots=await page.evaluate(captureBatch,{camera,steps:batch});
      for(const [j,{webp,...shot}] of shots.entries()){
        const {pose,...step}=batch[j];
        const ext=step.kind==='locked'||step.kind==='body'&&step.phase==='peak'?'png':'webp';
        const file='matrix/'+camera+'/'+String(step.index).padStart(4,'0')+'.'+ext;
        const data=Buffer.from(webp,'base64');
        save(file,data);
        rows.push({...step,...shot,file,fileSha256:createHash('sha256').update(data).digest('hex')});
      }
    }
    snapshot();
  }
  const metrics=run('measure',{directory:out,rig,profile});
  Object.assign(record,metrics);
  snapshot();
  check('pose-matrix',!metrics.failures.length,{coverage:metrics.coverage,body:metrics.body,
    faultCount:metrics.failures.length,first:metrics.failures.slice(0,15)});
  check('expression-pixels',!metrics.expressionFailures.length,{pairs:metrics.pairs.length,
    regions:metrics.regions,faultCount:metrics.expressionFailures.length,first:metrics.expressionFailures.slice(0,15)});
  return record;
}
