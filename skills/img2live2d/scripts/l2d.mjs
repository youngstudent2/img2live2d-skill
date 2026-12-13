#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateProfile } from './profile_validator.mjs';

const [command,...args] = process.argv.slice(2);
const local = path => fileURLToPath(new URL(path,import.meta.url));
const help = `l2d init --project DIR (--image PNG [--layers-dir DIR] | --fixture) [--tier T1..T6 (default T3)] [--route antigravity|api]
l2d check-access --project DIR [--probe]
l2d generate|retry|resume --project DIR [--id ID] [--execute]
l2d resume --project DIR --conversation PARENT_UUID  (local Antigravity attempt count)
l2d import-plate --project DIR --id ID --artifact ORIGINAL_AG_IMAGE [--fit]
l2d validate-plate --project DIR [--id ID] [--accept | --reject]
l2d psd --project DIR [--out FILE]
l2d validate-psd --file FILE [--project DIR]
l2d build-web --project DIR
l2d skeleton-audit --project DIR [--out NEW_FILE] [--preview NEW.html [--trajectory TRAJECTORY]]
l2d verify-studio --project DIR --out NEW_DIR [--reference-url URL]
l2d studio-original --source DIR --out DIR
l2d inspect-frame --project DIR --qa TAKE --camera close-up --frame N [--matrix] [--archive] [--point X,Y | --box X,Y,W,H] [--save-case DIR --forbid IDS|--expect IDS]
l2d retest --project DIR --cases DIR --out NEW_DIR
l2d review-pack --project DIR --qa TAKE --out NEW_DIR
l2d surface-plan --project DIR --out NEW_FILE [--limit N]
l2d delivery-gate --project DIR --qa DIR [--review FILE] [--prepare-review | --critic RECEIPT ...] [--complete]
l2d delivery-bundle --project DIR [--qa TAKE] [--out FILE]
l2d studio-parity --studio-url URL --out NEW_DIR [--reference-url URL [--same-model]]
l2d rig-audit --studio-url URL --out NEW_DIR
l2d motion-audit --studio-url URL --out NEW_DIR [--spec FILE] [--profile FILE]
l2d inspect (--rig FILE | --layers-dir DIR) [--master PNG] (--serve | --pixel X,Y | --outliers | --ownership --profile FILE)
l2d sweep --rig FILE --profile FILE --out DIR [--trajectory FILE] [--baseline DIR] [--mode seams|boundary|transitions] [--renderer cpu|webgl --studio-url URL]
l2d selftest [--keep-temp]
l2d doctor [--project DIR] [--require handoff,webgl,vts]
l2d plan --image FILE --tier T1..T6 [--expressions NAME,NAME,...] [--out DIR]
l2d record --rig FILE --profile FILE --trajectory FILE --out NEW_DIR
l2d replay --recording DIR --out NEW_DIR
l2d motion-audit --rig FILE --profile FILE --trajectory FILE --spec rig_spec.json --out NEW_DIR
l2d coverage --summary FILE [--summary FILE ...] --spec rig_spec.json [--out FILE]
Use l2d <command> --help for options. Exit 0 = pass, 1 = findings, 2 = invalid/unavailable.`;

async function run() {
  if(command==='inspect-frame'||command==='retest')return (await import('./frame_probe.mjs')).probe(command,args);
  if(command==='skeleton-audit')return (await import('./skeleton_audit.mjs')).audit(args);
  if(command==='verify-studio')return (await import('./verify_studio.mjs')).verify(args);
  if (command==='studio-parity'||command==='rig-audit'||
      command==='motion-audit'&&args.some(a=>a==='--studio-url'||a.startsWith('--studio-url='))&&
      !args.some(a=>a==='--trajectory'||a.startsWith('--trajectory='))) {
    return (await import('./studio_audit.mjs')).run(command,args);
  }
  const handlers = new Map([
    ['delivery-bundle','delivery_bundle.py'],['review-pack','review_pack.py'],
    ['surface-plan','surface_plan.py'],
    ['studio-original','studio_original.py'],['delivery-gate','delivery_gate.py'],
    ['doctor','doctor.py'],['plan','plan.py'],['selftest','../fixtures/mini-rig/inject_faults.py'],
    ['init','project.py'],['build-web','project.py'],
    ['psd','psd.py'],['validate-psd','psd.py'],
    ...['check-access','generate','import-plate','validate-plate','retry','resume'].map(key=>[key,'plates.py']),
    ...['inspect','sweep','record','replay','coverage','motion-audit'].map(key=>[key,'qa_cli.py'])
  ]);
  if (!handlers.has(command)) {
    console.log(help); return !command || ['--help','-h'].includes(command) ? 0 : 2;
  }
  const profileIndex=args.indexOf('--profile');
  const profile=profileIndex>=0?args[profileIndex+1]:args.find(a=>a.startsWith('--profile='))?.slice(10);
  if(profile) validateProfile(JSON.parse(readFileSync(profile,'utf8').replace(/^\uFEFF/,'')));
  if(command==='replay'){
    const index=args.indexOf('--recording');
    const dir=index>=0 ? args[index+1] : args.find(a=>a.startsWith('--recording='))?.slice(12);
    if(dir) validateProfile(JSON.parse(readFileSync(dir+'/profile.json','utf8').replace(/^\uFEFF/,'')));
  }
  const candidates=process.env.L2D_PYTHON?[[process.env.L2D_PYTHON]]:process.platform==='win32'?[['python'],['py','-3'],['python3']]:[['python3'],['python']];
  const py=candidates.find(([exe,...prefix])=>spawnSync(exe,[...prefix,'-c','import sys; sys.exit(sys.version_info < (3,10))'],{windowsHide:true,stdio:'ignore'}).status===0);
  if(!py)throw Error('Python 3.10 or newer is required. Set L2D_PYTHON to its executable.');
  const script=handlers.get(command);
  const options=['doctor','plan','selftest'].includes(command)?args:[command,...args];
  const child=spawn(py[0],[...py.slice(1),local(script),...options],{windowsHide:true,
    env:{...process.env,L2D_NODE:process.execPath,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'},stdio:['pipe','inherit','inherit']});
  const stop=()=>{if(command==='inspect'&&args.includes('--serve'))child.stdin.end();else child.kill()};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  return await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code??2))});
}
try { process.exitCode=await run(); } catch(e) { console.error(e.message);process.exitCode=2; }
