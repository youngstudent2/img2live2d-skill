// Offline adapter for the generated Studio only. Never execute arbitrary JS from a rig.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

const template = new URL('../templates/web-studio/binding.js', import.meta.url);
const text = file => readFileSync(file,'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
const file = process.argv[2];
const binding = join(dirname(file),'binding.js');
// The current solver preserves its old math for rigs without lid profiles.
// Recognize that exact previous template only. Never import the project's JS.
const source = text(binding);
const legacy = '6d1cd50b667607ba211366255ee3f55df52a0dff81a8e0fd4378ac15ecaff0b5';
if (source !== text(template) && createHash('sha256').update(source).digest('hex') !== legacy)
  throw Error('Custom binding: use a solved mesh recording or a trusted Studio URL.');
await import(template.href);
const bytes=readFileSync(file);
if(createHash('sha256').update(bytes).digest('hex')!==process.argv[3])throw Error('Rig changed during track replay');
const rig = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
const solver = globalThis.L2DBinding.create({...rig,layers:rig.layers.map(l=>({...l,visible:true}))});
const initialHidden = rig.layers.filter(l=>l.visible===false).map(l=>l.id);

// Keep visibility, Float32 quantization and motion hash identical to studio.js and
// studio_motion.mjs. The recorded pose already includes preset, lag, time and breath.
function solve(pose) {
  const hidden=new Set(pose.hiddenLayers??initialHidden);
  const raw=solver.solve(pose).layers;
  const layers=Object.create(null), inactive=[], active=[];
  let h=2166136261;
  for(const layer of rig.layers){
    const id=layer.id, part=raw[id], mask=layer.clipBy;
    if(hidden.has(id)||(layer.generated&&hidden.has(layer.owner))||!part.visible||part.opacity<=.004||
        (mask&&(hidden.has(mask)||raw[mask]?.visible===false))){
      inactive.push(id);
      layers[id]={visible:false};
      continue;
    }
    active.push(id);
    const verts=Array.from(new Float32Array(part.verts));
    for(const n of verts){
      if(!Number.isFinite(n))throw Error('Invalid mesh '+id);
      h=Math.imul(h^Math.round(n*256),16777619);
    }
    layers[id]={visible:true,opacity:part.opacity??1,verts};
  }
  return {motion:(h>>>0).toString(16),frame:{layers,order:[...inactive,...active]}};
}

for await(const row of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const result=solve(JSON.parse(row));
  if(!process.stdout.write(JSON.stringify(result)+'\n'))await once(process.stdout,'drain');
}
