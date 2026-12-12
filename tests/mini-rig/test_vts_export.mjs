import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {python,readJSON,scripts} from '../../skills/img2live2d/scripts/vts/options.mjs';
import {evalBakedInJS,evalBakedPoses,readPEVL} from '../../skills/img2live2d/scripts/vts/bake_preset_correctives.mjs';
import {fitSimilarity,checkPresetBindings} from '../../skills/img2live2d/scripts/vts/solver_adapter.mjs';
import {checkParity,verificationPlan} from '../../skills/img2live2d/scripts/vts/parity.mjs';

const project=path.dirname(fileURLToPath(import.meta.url)), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vts-mini-'));
const run=(exe,args)=>execFileSync(exe,args,{encoding:'utf8',stdio:['ignore','pipe','inherit']});
const model='mini_fixture', rig=readJSON(path.join(project,'rig_v3.json'));
const native=JSON.parse(python('moc3_eval_bridge.py',['detect']));
try{
  const points=[2,1,3,7,-4,2],pivot=[-3,8],canvas={originX:5,originY:2,ppu:4};
  assert.deepEqual(fitSimilarity(points,points,pivot,canvas),{ox:-2,oy:1.5,angle:0,scale:1,opacity:1});
  const moved=points.map((v,i)=>i%2 ? 2*points[i-1]+3 : -2*points[i+1]+4);
  const fit=fitSimilarity(points,moved,pivot,canvas);
  assert.ok(Math.abs(fit.angle-90)<1e-10 && Math.abs(fit.scale-2)<1e-10);
  assert.ok(Math.abs(fit.ox-(-17/4))<1e-10 && Math.abs(fit.oy-(-5/4))<1e-10);
  const adapter=path.join(tmp,'adapter.mjs'), manifest=path.join(tmp,'manifest.json');
  fs.writeFileSync(adapter,`export function createSolverAdapter({rig}){
    return {solve(p){
      const yaw=p.angleX/22,roll=p.bodyAngleZ/6;
      return rig.layers.map((l,i)=>({
        id:l.id,visible:true,drawOrder:i*5+(i===1&&yaw>.5?12:0),
        positions:l.mesh.verts.map((v,k)=>v+(i===0&&k%2===0?5*yaw+1.2*yaw*roll:0)+(i===1&&k%2===1?3*roll:0)),
        opacity:i===0?1-.15*Math.abs(yaw):l.opacity
      }));
    }};
  }`);
  const config={atlasSize:2048,verification:{requiredParameters:['ParamAngleX','ParamBodyAngleZ'],expectedExpressionCount:1},
    parameters:{ParamAngleX:{min:-22,max:22},ParamBodyAngleZ:{min:-6,max:6}},
    frames:{headRefLayer:rig.layers[0].id,bodyRefLayer:rig.layers[1].id},
    hitAreas:[{name:'Front',layerId:rig.layers[0].id}]};
  const pythonExe=process.env.PYTHON??(process.platform==='win32'?'python':'python3');
  async function test(backend){
    const output=path.join(tmp,backend),work=path.join(output,'work'),dir=path.join(output,model);
    const mouse=backend==='js';
    fs.writeFileSync(manifest,JSON.stringify({...config,canvas:{yReversed:mouse},expressions:
      {source:'manifest',presets:{turn:{ParamAngleX:11,ParamBodyAngleZ:3}},hotkeys:{turn:'N1'}}}));
    const args=['--project',project,'--model',model,'--work',work,'--out',output,'--pack-zip',
      '--manifest',manifest,'--adapter',adapter,'--eval-backend',backend,'--parity-check','--default-mode',mouse?'mouse':'face'];
    if(!mouse)args.push('--master',path.join(project,'master.png'));
    run(process.execPath,[path.join(scripts,'build_vts.mjs'),...args]);
    const report=readJSON(path.join(output,'_vts_build_report.json')),baked=readJSON(path.join(work,model+'.baked.json'));
    assert.equal(report.artMeshes,rig.layers.filter(l=>l.bbox[2]>4||l.bbox[3]>4).length);
    assert.equal(report.premultipliedAlpha,false);
    assert.equal(report.correctiveEvaluator,mouse||!native.path?'js':native.backend);
    assert.ok(report.parity.neutralPx<=.05 && report.parity.neutralOpacity<=.002);
    assert.ok(report.parity.bodyPx<=1.5);
    assert.equal(report.liveVTS,'not_run');
    assert.equal(report.offlineEvaluation,native.path?'native_moc3':'baked_data_only');
    assert.equal(report.iconSource,mouse?'rig_composite':'master');
    assert.ok(report.gates.motion&&report.gates.mixed&&report.gates.expressions);
    assert.equal(report.gates.nativeBinary,native.path?true:null);
    assert.deepEqual(report.failed,[]);
    assert.ok(report.parity.mixedPoseCount>=8);
    assert.ok(report.parity.axisResponse.ParamAngleX.px>4);
    assert.deepEqual(report.plan.presetNames,['turn']);
    // A valid export still fails a spec requiring an inactive additional axis.
    const axisSpec={...report.plan,requiredParameters:['ParamAngleY']};
    const inactive=checkParity(axisSpec,report.parity,[{Name:'turn'}]);
    assert.deepEqual(inactive.inactive,['ParamAngleY']);
    assert.equal(inactive.gates.motion,false);
    assert.equal(checkParity(report.plan,report.parity,[]).gates.expressionInventory,false);
    assert.equal(report.physics,0);
    assert.ok(baked.parameters.some(p=>p.id==='ParamAccessoryHide'));
    assert.ok(report.alpha0NonBlackPct.every(p=>p>95));
    if(native.path){
      assert.equal(report.verification.valid,true);
      if(native.backend==='official_cubism_core')assert.equal(report.verification.csmHasMocConsistency,1);
      assert.ok(report.parity.nativeJsMaxPx<.01);
    }
    const cv=baked.canvas,poses=[{}, {ParamAngleX:11,ParamBodyAngleZ:3},{ParamAngleX:-18,ParamBodyAngleZ:-4.2},{ParamAngleX:22}];
    poses.push({ParamAngleX:11,ParamBodyAngleZ:3,ParamAccessoryHide:4});
    const pos=path.join(work,model+'.pos.bin'), js=evalBakedInJS(baked,pos,poses);
    let delta=null;
    if(native.path){
      const frames=evalBakedPoses(baked,pos,poses,path.join(dir,model+'.moc3'),{work,model,nativeArgs:[]},true);
      assert.ok(frames[0][1].renderOrder<frames[0][2].renderOrder && frames[3][1].renderOrder>frames[3][2].renderOrder);
      delta=0;
      frames.forEach((frame,j)=>frame.forEach((m,i)=>{
        const expected=js[j][i];
        for(let k=0;k<m.coordinates.length;k+=2)delta=Math.max(delta,cv.ppu*Math.hypot(
          m.coordinates[k]-expected.coordinates[k],m.coordinates[k+1]-expected.coordinates[k+1]));
        assert.ok(Math.abs(m.opacity-expected.opacity)<.002);
      }));
      assert.ok(delta<.01,'Coupled native/JS discrepancy '+delta);
      if(process.env.PURISM_HARNESS && fs.existsSync(process.env.PURISM_HARNESS)){
        const poseFile=path.join(work,model+'.poses.txt'),pevl=poseFile+'.purism';
        run(process.env.PURISM_HARNESS,['eval',path.join(dir,model+'.moc3'),poseFile,pevl]);
        const alternate=readPEVL(pevl,baked,poses.length);
        const offset=12+4*baked.meshes.length;
        assert.deepEqual(fs.readFileSync(pevl).subarray(0,offset),fs.readFileSync(poseFile+'.pevl').subarray(0,offset));
        alternate.forEach((frame,j)=>frame.forEach((m,i)=>{
          assert.equal(m.renderOrder,frames[j][i].renderOrder);
          for(let k=0;k<m.coordinates.length;k++)assert.ok(Math.abs(m.coordinates[k]-frames[j][i].coordinates[k])*cv.ppu<.01);
          assert.ok(Math.abs(m.opacity-frames[j][i].opacity)<.002);
        }));
      }
    }
    const refs=readJSON(path.join(dir,model+'.model3.json')).FileReferences;
    assert.ok(!refs.Physics);
    for(const rel of [refs.Moc,refs.DisplayInfo,...refs.Textures,...refs.Expressions.map(e=>e.File)])assert.ok(fs.statSync(path.join(dir,rel)).size>0);
    const vts=readJSON(path.join(dir,model+'.vtube.json'));
    assert.equal(vts.FileReferences.Icon,'icon.png');
    assert.equal(vts.Hotkeys.find(h=>h.File==='turn.exp3.json').Triggers.Trigger1,'N1');
    const params=new Set(baked.parameters.map(p=>p.id));
    const doc=readJSON(path.join(dir,model+'.model3.json'));
    assert.ok(doc.Groups.every(g=>g.Ids.every(id=>params.has(id))));
    assert.ok(doc.HitAreas.every(a=>baked.meshes.some(m=>m.id===a.Id)));
    for(const expr of refs.Expressions)assert.ok(readJSON(path.join(dir,expr.File)).Parameters.every(p=>params.has(p.Id)));
    assert.ok(vts.ParameterSettings.filter(p=>p.OutputLive2D==='ParamAngleX').every(p=>Math.max(Math.abs(p.OutputRangeLower),Math.abs(p.OutputRangeUpper))<=22));
    assert.deepEqual(fs.readdirSync(dir).filter(s=>s.endsWith('.vtube.json')),[model+'.vtube.json']);
    const archive=path.join(output,model+'_VTS_share.zip');
    run(pythonExe,['-B','-c',`import json,sys,zipfile
from pathlib import Path
from PIL import Image
import numpy as np
folder,archive=map(Path,sys.argv[1:3]); model=folder.name
assert Image.open(folder/'icon.png').size==(512,512)
for tex in folder.glob('*/texture_*.png'):
    page=np.array(Image.open(tex)); empty=page[...,3]==0
    assert np.any(page[...,:3],axis=2)[empty].mean()>.95
with zipfile.ZipFile(archive) as z:
    names=z.namelist()
    assert z.testzip() is None
    assert {n for n in names if n.startswith(model+'/')}=={model+'/'+f.relative_to(folder).as_posix() for f in folder.rglob('*') if f.is_file()}
    assert [n for n in names if n.startswith(model+'/') and n.endswith('.vtube.json')]==[model+'/'+model+'.vtube.json']
    assert sys.argv[3]+'/'+model+'.vtube.json' in names
    assert not any('_qa' in n or 'token' in n.lower() for n in names)
    assert '快捷键' in z.read('README_VTS_IMPORT.txt').decode('utf8')
`,dir,archive,mouse?'alt_face_tracking_preset':'alt_mouse_9axis_preset']);
    console.log(backend,'passed; neutral px',report.parity.neutralPx,'native/JS max px',native.path?Math.max(delta,report.parity.nativeJsMaxPx):'unavailable');
  }
  await test('auto');
  await test('js');
  const out=path.join(tmp,'static'),absent=path.join(tmp,'absent');
  run(process.execPath,[path.join(scripts,'build_vts.mjs'),'--project',project,'--model','static_fixture',
    '--out',out,'--atlas-size','2048','--core-dll',absent,'--harness',absent,'--allow-static']);
  const report=readJSON(path.join(out,'_vts_build_report.json'));
  assert.equal(report.verification.status,'unverified_no_native_core');
  assert.equal(report.offlineEvaluation,'baked_data_only');
  assert.equal(report.plan.solver,'static_fixture');
  assert.equal(report.parity.mixedPoseCount,3);
  assert.equal(report.gates.motion,null);
  assert.equal(report.liveVTS,'not_run');
  assert.equal(report.correctiveEvaluator,'js');
  assert.equal(report.expressions,0);
  assert.equal(report.physics,0);
  assert.ok(!readJSON(path.join(out,'static_fixture','static_fixture.cdi3.json')).Parameters.some(p=>p.Id==='ParamAccessoryHide'));
  assert.equal(report.parity.neutralPx,0);
  console.log('Manifest-free static rig passed without either native backend.');
  // Use a clean directory so these failures cannot accidentally read the example solver.
  const bad=path.join(tmp,'negative'), work=path.join(bad,'work'), dest=path.join(bad,'output');
  fs.mkdirSync(bad);
  for(const name of ['rig_v3.json',...rig.atlases])fs.copyFileSync(path.join(project,name),path.join(bad,name));
  const preset={expressions:{source:'manifest',presets:{turn:{ParamAngleX:11,ParamBodyAngleZ:3}}}};
  const badManifest=path.join(bad,'vts_manifest.json');
  const writeConfig=value=>fs.writeFileSync(badManifest,JSON.stringify(value));
  const fail=(name,args,pattern,pack=true)=>{
    const cmd=[path.join(scripts,'build_vts.mjs'),'--project',bad,'--model',name,'--work',work,'--out',dest,
      '--atlas-size','2048',...(pack?['--pack-zip']:[]),...args];
    assert.throws(()=>execFileSync(process.execPath,cmd,{encoding:'utf8',stdio:'pipe'}),
      e=>e.status===1&&pattern.test(e.stderr),name+' must fail for '+pattern);
    for(const rel of [name,name+'_VTS_share.zip','_vts_build_report.json'])
      assert.equal(fs.existsSync(path.join(dest,rel)),false,'Published failed export: '+rel);
  };
  fail('absent',[],/Missing rig solver/);
  fail('static_zip',['--allow-static'],/Static fixtures cannot be packaged/);
  fail('static_parity',['--allow-static','--parity-check'],/Static fixtures cannot be packaged/,false);
  fail('missing_master',['--master',absent],/--master file not found/);
  fail('missing_adapter',['--allow-static','--adapter',absent],/--adapter file not found/);
  writeConfig({...preset,solver:{solverModule:'does-not-exist.js'}});
  fail('misspelled',['--allow-static'],/solver\.solverModule file not found/);
  writeConfig({...preset,verification:{expectedExpressionCount:2}});
  fail('wrong_count',['--adapter',adapter],/expects 2 expression presets/);
  const extra={smile:{laughWeight:0,jawDamping:.68},laugh:{laughWeight:1,jawDamping:0}};
  writeConfig({expressions:{source:'manifest',presets:extra}});
  fail('unmapped',['--adapter',adapter],/Unmapped expression parameters: laughWeight \[0, 1\].*jawDamping \[0, 0\.68\]/);
  assert.equal(fs.existsSync(work),false,'Preset check must run before atlas packing');
  assert.equal(fs.existsSync(dest),false);
  checkPresetBindings({parameters:{
    ParamLaughWeight:{key:'laughWeight',min:0,max:1},ParamJawDamping:{key:'jawDamping',min:0,max:1}
  }},{},extra);
  assert.throws(()=>checkPresetBindings({}, {}, {turn:{Parameters:[{Id:'angleX',Value:4}]}}),/Expected Cubism ID ParamAngleX/);
  assert.throws(()=>checkPresetBindings({}, {}, {turn:{angleX:1,ParamAngleX:2}}),/Duplicate expression parameter/);
  assert.throws(()=>checkPresetBindings({}, {}, {turn:{angleX:220}}),/outside parameter range/);
  assert.throws(()=>checkPresetBindings({}, {}, {turn:{Parameters:[{Id:'ParamAngleX',Value:4,Blend:'typo'}]}}),/Unknown expression blend/);
  writeConfig(preset);
  const badSpec=path.join(bad,'rig_spec.json');
  fs.writeFileSync(badSpec,JSON.stringify({expressions:{count:1,names:['another']}}));
  fail('wrong_names',['--adapter',adapter],/expressions.names mismatch/);
  fs.writeFileSync(badSpec,JSON.stringify({expressions:{count:1,names:['turn']}}));
  const noMotion={poses:{turn:{}},accessories:{head:new Set(['x']),body:new Set()}};
  const declared=verificationPlan({}, {motionRange:{yawDeg:20,bodyDeg:6,bodyLeanZ:0},
    expressions:{count:1,names:[]}}, noMotion, 'adapter');
  assert.deepEqual(declared.requiredParameters,['ParamAngleX','ParamBodyAngleX','ParamBodyAngleZ']);
  assert.deepEqual(declared.toggles,['hide_head_acc']);
  const broken=path.join(bad,'coupling.mjs');
  // This joint effect is correct in the authored pose, but wrong once tracking
  // cancels one angle and the preset selector is still active.
  fs.writeFileSync(broken,`export function createSolverAdapter({rig}){
    return {solve(p){
      const active=p.angleX>5 && p.bodyAngleZ>1;
      return rig.layers.map((l,i)=>({id:l.id,visible:true,opacity:i===0&&active?0:1,
        positions:l.mesh.verts.map((v,k)=>v+(i===1&&active&&k%2===0?30:0))}));
    }};
  }`);
  for(const skip of [false,true]){
    const name=skip?'uncorrected':'coupled';
    fail(name,['--adapter',broken,...(skip?['--skip-correctives']:['--parity-check'])],/VTS export failed verification/);
    const failure=readJSON(path.join(work,name+'.failed.json'));
    assert.equal(failure.gates.neutral,true);
    assert.equal(failure.gates.singleAxis,true);
    assert.equal(failure.gates.expressions,!skip);
    assert.equal(failure.gates.mixed,false);
    const key=skip?'expression':'mixed';
    assert.ok(failure.parity[key+'Px']>29);
    assert.equal(failure.parity[key+'Opacity'],1);
    if(!skip)assert.match(failure.parity.mixedPxWorst.step,/cancel|center/);
    else assert.equal(failure.gates.motion,false);
  }
  // Tracking without any authored expression must still exercise both diagonals.
  writeConfig({expressions:{source:'none'}});
  fs.writeFileSync(badSpec,JSON.stringify({expressions:{count:0,names:[]}}));
  fs.writeFileSync(broken,`export function createSolverAdapter({rig}){
    return {solve(p){
      const coupling=p.angleX>5 && p.bodyAngleZ>1 ? 30 : 0;
      return rig.layers.map((l,i)=>({id:l.id,visible:true,opacity:1,
        positions:l.mesh.verts.map((v,k)=>v+(i===1&&k%2===0?p.angleX*.1+coupling:0))}));
    }};
  }`);
  // Even an unpacked folder without --parity-check must block bad motion.
  fail('tracking_only',['--adapter',broken],/VTS export failed verification/,false);
  const tracking=readJSON(path.join(work,'tracking_only.failed.json'));
  assert.deepEqual(tracking.failed,['mixed']);
  if(native.path)assert.equal(tracking.gates.nativeJs,true);
  assert.equal(tracking.parity.mixedPoseCount,3);
  assert.equal(tracking.parity.expressionPoseCount,0);
  assert.ok(tracking.parity.mixedPx>29);
  assert.equal(tracking.parity.mixedPxWorst.step,'turn');
  console.log('VTS negative controls passed: solver, master, adapter, motion, expressions and tracking.');
  const effects=path.join(tmp,'effects'), altered=structuredClone(rig);
  fs.mkdirSync(effects);
  altered.layers[1].shader='metallic';
  const rigFile=path.join(effects,'rig.json'), spec=path.join(effects,'manifest.json');
  fs.writeFileSync(rigFile,JSON.stringify(altered));
  fs.writeFileSync(spec,JSON.stringify({jawContourLayer:altered.layers[0].id}));
  const prep=path.join(scripts,'vts_asset_prep.py');
  run(pythonExe,['-B','-c',"import runpy,sys; sys.modules['scipy']=None; sys.argv=sys.argv[1:]; sys.path.insert(0,sys.argv.pop(1)); runpy.run_path(sys.argv[0],run_name='__main__')",
    prep,scripts,'--project',project,'--rig',rigFile,'--manifest',spec,'--work',effects,'--export',effects,'--model','effects','--atlas-size','2048']);
  const prepared=readJSON(path.join(effects,'vts_prepared_rig.json'));
  assert.equal(prepared.jawSplit.parts.length,3);
  assert.equal(prepared.metalOverlays.length,1);
  assert.ok(prepared.uniqueClipMasks.length<=36 && prepared.alpha0NonBlackPct.every(p=>p>95));
  console.log('Jaw split, clipped metallic overlay and SciPy-free atlas fill passed.');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
