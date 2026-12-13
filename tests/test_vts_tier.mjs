// Offline VTS checks. Use temporary projects and the bundled synthetic rig only.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {optionsFromCLI,python,readJSON,scripts} from '../skills/img2live2d/scripts/vts/options.mjs';

const fixture=path.resolve(scripts,'../../fixtures/mini-rig');
function project(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vts-tier-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('VTS uses the atlas from each generated plan',t=>{
  const root=project(t);
  const tiers=readJSON(path.resolve(scripts,'../../presets/tiers.json'));
  for(const [tier,preset] of Object.entries(tiers)){
    const dir=path.join(root,tier);
    python('../plan.py',['--image',path.join(fixture,'master.png'),'--tier',tier,
      '--cook-dir',root,'--out',dir]);
    const options=optionsFromCLI(['--project',dir]);
    assert.equal(options.spec.deliverables.vtsAtlasSize,preset.atlas,tier);
    assert.equal(options.atlasSize,preset.atlas,tier);
    t.diagnostic(tier+' '+options.atlasSize+'px');
  }
});

test('VTS atlas precedence is CLI, manifest, saved plan, legacy default',t=>{
  const root=project(t);
  const size=(...args)=>optionsFromCLI(['--project',root,...args]).atlasSize;
  const save=(file,value)=>fs.writeFileSync(path.join(root,file),JSON.stringify(value));
  assert.equal(size(),4096);
  save('rig_spec.json',{deliverables:{vtsAtlasSize:null}});
  assert.equal(size(),4096);
  save('rig_spec.json',{tier:'custom',deliverables:{vtsAtlasSize:2048}});
  assert.equal(size(),2048);
  save('vts_manifest.json',{atlasSize:4096});
  assert.equal(size(),4096);
  assert.equal(size('--atlas-size','2048'),2048);
  assert.throws(()=>size('--atlas-size','1024'),/atlas size/);
});

function verifyExport(t,plan,expected){
  const root=project(t);
  for(const file of ['rig_v3.json','atlas_0.png'])fs.copyFileSync(path.join(fixture,file),path.join(root,file));
  if(plan)fs.writeFileSync(path.join(root,'rig_spec.json'),JSON.stringify(plan));
  // Keep this fixture independent of installed Cubism runtimes.
  const missing=path.join(root,'no-native-runtime');
  execFileSync(process.execPath,[path.join(scripts,'build_vts.mjs'),'--project',root,
    '--model','sample','--allow-static','--eval-backend','js'],{
    env:{...process.env,CUBISM_CORE_DLL:missing,PURISM_HARNESS:missing},
  });
  const out=path.join(root,'export','vts');
  const report=readJSON(path.join(out,'_vts_build_report.json'));
  assert.equal(report.atlasSize,expected);
  const model=path.join(out,'sample');
  const textures=readJSON(path.join(model,'sample.model3.json')).FileReferences.Textures;
  assert.ok(textures.length);
  for(const file of textures){
    const png=fs.readFileSync(path.join(model,file));
    assert.equal(png.toString('ascii',12,16),'IHDR');
    assert.equal(png.readUInt32BE(16),report.atlasSize);
    assert.equal(png.readUInt32BE(20),report.atlasSize);
  }
}

test('offline export reports and packs 2048px PNGs for a 2048px plan',t=>{
  verifyExport(t,{deliverables:{vtsAtlasSize:2048}},2048);
});

test('legacy export without a plan still reports and packs 4096px PNGs',t=>{
  verifyExport(t,null,4096);
});
