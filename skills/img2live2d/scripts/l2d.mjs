#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateProfile } from './profile_validator.mjs';

const [command,...args] = process.argv.slice(2);
const local = path => fileURLToPath(new URL(path,import.meta.url));
const help = `l2d inspect (--rig FILE | --layers-dir DIR) [--master PNG] (--serve | --pixel X,Y | --outliers | --ownership --profile FILE)
l2d sweep --rig FILE --profile FILE --out DIR [--trajectory FILE] [--baseline DIR] [--mode seams|boundary|transitions] [--renderer cpu|webgl --studio-url URL]
l2d selftest [--keep-temp]
l2d replay    Phase 3 trajectory recording and replay`;

async function run() {
  if (command==='replay') { console.log('Phase 3 will add interactive trajectory recording and replay. Use l2d sweep --trajectory FILE for fixed-clock playback.'); return 0; }
  if (!['inspect','sweep','selftest'].includes(command)) {
    console.log(help); return !command || ['--help','-h'].includes(command) ? 0 : 2;
  }
  const profileIndex=args.indexOf('--profile');
  const profile=profileIndex>=0?args[profileIndex+1]:args.find(a=>a.startsWith('--profile='))?.slice(10);
  if(profile) validateProfile(JSON.parse(readFileSync(profile,'utf8').replace(/^\uFEFF/,'')));
  const candidates=process.env.L2D_PYTHON?[[process.env.L2D_PYTHON]]:process.platform==='win32'?[['python'],['py','-3'],['python3']]:[['python3'],['python']];
  const py=candidates.find(([exe,...prefix])=>spawnSync(exe,[...prefix,'-c','import sys; sys.exit(sys.version_info.major != 3)'],{windowsHide:true,stdio:'ignore'}).status===0);
  if(!py)throw Error('Python 3 is required. Set L2D_PYTHON to its executable.');
  const script=command==='selftest'?'../../../tests/mini-rig/inject_faults.py':'qa_cli.py';
  const options=command==='selftest'?['--node',process.execPath,...args]:[command,'--node',process.execPath,...args];
  const child=spawn(py[0],[...py.slice(1),local(script),...options],{windowsHide:true,
    env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'},stdio:['pipe','inherit','inherit']});
  const stop=()=>{if(command==='inspect'&&args.includes('--serve'))child.stdin.end();else child.kill()};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  return await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code??2))});
}
try { process.exitCode=await run(); } catch(e) { console.error(e.message);process.exitCode=2; }
