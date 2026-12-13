#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {CLI_HELP,optionsFromCLI,python,readJSON,readRigSpec,resolveAtlasSize,atlasSource,scripts,requireFile,solverKind,metadata} from './options.mjs';
import {createVtsReference,checkPresetBindings,parameterTable} from './solver_adapter.mjs';
import {measureParity,verificationPlan,checkParity} from './parity.mjs';

function inputHashes(o){
  const rig=readJSON(o.rig), sources=new Set([o.rig]);
  if(solverKind(o)==='web_studio')sources.add(path.join(path.dirname(o.rig),'binding.js'));
  const add=p=>{if(p&&fs.existsSync(p))sources.add(p);};
  add(o.master);add(o.manifestPath);
  for(const file of ['rig_spec.json','assets/expressions.json'])add(path.join(o.project,file));
  for(const tex of rig.atlases){
    const projectFile=path.resolve(o.project,tex);
    sources.add(requireFile(!rig.binding&&fs.existsSync(projectFile)?projectFile:path.resolve(path.dirname(o.rig),tex),'Rig atlas'));
  }
  const config=o.manifest.solver??{};
  for(const file of [o.adapter??config.adapterModule,config.artMeshModule??'src/engine/webgl-artmesh.js',
    config.solverModule??'src/engine/rig-solver.js',config.studioModule??'src/ui/studio.js']){
    if(file)add(path.resolve(o.project,file));
  }
  function modules(dir){
    if(!fs.existsSync(dir))return;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())modules(file);
      else if(/\.[cm]?js$/.test(entry.name))add(file);
    }
  }
  modules(path.join(o.project,'src'));
  return Object.fromEntries([...sources].sort().map(file=>[path.relative(o.project,file).split(path.sep).join('/'),
    createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
}

function publish(staging,output,model,pack){
  const files=[model,...['face','mouse'].map(mode=>path.join('_presets',model+'.'+mode+'.vtube.json')),
    ...(pack?[model+'_VTS_share.zip']:[]),'_vts_build_report.json'];
  const oldModel=path.join(output,model);
  if(fs.existsSync(oldModel)&&!fs.existsSync(path.join(oldModel,model+'.model3.json')))
    throw Error('Existing destination is not a recognizable VTS model folder: '+oldModel);
  const backup=fs.mkdtempSync(path.join(output,'.vts-backup-')),saved=[],installed=[];
  let success=false;
  try{
    for(const name of files){
      const dest=path.join(output,name),orig=path.join(backup,name);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      if(fs.existsSync(dest)){
        fs.mkdirSync(path.dirname(orig),{recursive:true});
        fs.renameSync(dest,orig);saved.push(name);
      }
      fs.renameSync(path.join(staging,name),dest);installed.push(name);
    }
    success=true;
  }finally{
    if(!success){
      for(const name of installed.reverse())fs.renameSync(path.join(output,name),path.join(staging,name));
      for(const name of saved.reverse())fs.renameSync(path.join(backup,name),path.join(output,name));
    }
    fs.rmSync(backup,{recursive:true,force:true});
  }
}

export async function build(options){
  const o={...options}, ephemeral=!o.work;
  requireFile(o.rig,'Rig');
  if(o.master)requireFile(o.master,'--master');
  const source=solverKind(o);
  if(source==='static_fixture'&&(o.pack||o.parity))
    throw Error('Static fixtures cannot be packaged or verified as moving VTS models.');
  o.parity=source!=='static_fixture';
  const spec=o.spec??readRigSpec(o.project);
  o.atlasSizeSource??=atlasSource(o.atlasSize,o.manifest,spec);
  o.atlasSize=resolveAtlasSize(o.atlasSize,o.manifest,spec);
  const rig=readJSON(o.rig),web=source==='web_studio';
  if(web && spec.motionRange && Object.entries(spec.motionRange).some(([key,v])=>rig.motionRange[key]!==v))
    throw Error('Stale Web motion ranges. Run build-web before exporting.');
  const parameters=web?parameterTable(rig.motionRange,o.manifest,true):undefined;
  const meta=metadata(o.project,o.manifest,rig,parameters);
  const plan=verificationPlan(o.manifest,spec,meta,source);
  checkPresetBindings(o.manifest,spec,meta.poses,parameters);
  const hashes=inputHashes(o);
  fs.mkdirSync(o.output,{recursive:true});
  o.work??=fs.mkdtempSync(path.join(os.tmpdir(),'vts-work-'));
  fs.mkdirSync(o.work,{recursive:true});
  const lock=path.join(o.work,'.vts-build-lock');
  const lockFd=fs.openSync(lock,'wx');
  let staging,outputLock;
  try {
    outputLock=fs.openSync(path.join(o.output,'.vts-publish-lock'),'wx');
    staging=fs.mkdtempSync(path.join(o.output,'.vts-stage-'));
    const common=['--project',o.project,'--model',o.model,'--work',o.work,'--export',staging];
    const manifest=fs.existsSync(o.manifestPath)?['--manifest',o.manifestPath]:[];
    python('vts_asset_prep.py',[...common,'--rig',o.rig,'--atlas-size',String(o.atlasSize),...manifest],{stdio:'inherit'});
    const args=['--project',o.project,'--model',o.model,'--work',o.work,'--rig',o.rig,'--atlas-size',String(o.atlasSize),
      ...manifest,...o.nativeArgs,'--eval-backend',o.backend];
    if(o.adapter)args.push('--adapter',o.adapter);
    if(source==='static_fixture')args.push('--allow-static');
    if(o.skip)args.push('--base-only');
    execFileSync(process.execPath,[path.join(scripts,'moc3_baker.mjs'),...args],{stdio:'inherit'});
    const prefix=path.join(o.work,o.model),file=path.join(staging,o.model,o.model+'.moc3');
    python('compile_moc3_from_baked.py',[prefix+'.baked.json',prefix+'.pos.bin',file,...o.nativeArgs],{stdio:'inherit'});
    python('vts_bundle_exporter.py',[...common,...manifest,'--default-mode',o.mode],{stdio:'inherit'});
    python('pack_vts_share.py',['--project',o.project,'--model',o.model,'--export',staging,'--rig',o.rig,
      ...manifest,'--default-mode',o.mode,...(o.master?['--master',o.master]:[]),...(o.pack?[]:['--icon-only'])],{stdio:'inherit'});
    const native=JSON.parse(python('moc3_eval_bridge.py',['detect',...o.nativeArgs]));
    const verified=native.path?JSON.parse(python('moc3_eval_bridge.py',['verify',file,...o.nativeArgs])):{valid:null,status:'unverified_no_native_core'};
    const benchmark=native.backend==='official_cubism_core'?JSON.parse(python('moc3_eval_bridge.py',['bench',file,...o.nativeArgs])):null;
    const baked=readJSON(prefix+'.baked.json'),ref=await createVtsReference(o);
    const parity=measureParity(ref,o,baked,file,native.backend);
    const model3=readJSON(path.join(staging,o.model,o.model+'.model3.json')).FileReferences;
    const alpha=ref.prepared.alpha0NonBlackPct;
    if(JSON.stringify(inputHashes(o))!==JSON.stringify(hashes))throw Error('Project inputs changed during export');
    const {gates,inactive}=checkParity(plan,parity,model3.Expressions);
    if(web){
      const outputIds=model3.Physics?readJSON(path.join(staging,o.model,model3.Physics))
        .PhysicsSettings.flatMap(s=>s.Output.map(v=>v.Destination.Id)):[];
      const physics=baked.parameters.filter(p=>p.id.startsWith('ParamPhys'));
      if(physics.length)gates.physics=physics.every(p=>outputIds.includes(p.id)&&parity.axisResponse[p.id]?.px>.01);
    }
    gates.straightAlpha=alpha.length>0 && alpha.every(p=>p>95);
    gates.nativeBinary=native.path?verified.valid===true && (verified.nanVerts??0)===0
      && (native.backend!=='official_cubism_core'||verified.csmHasMocConsistency===1):null;
    const failed=Object.keys(gates).filter(k=>gates[k]===false);
    const archive=path.join(staging,o.model+'_VTS_share.zip');
    const report={model:o.model,mode:o.mode,atlasSize:o.atlasSize,atlasSizeSource:o.atlasSizeSource,
      rigPath:path.relative(o.project,o.rig).split(path.sep).join('/'),
      inputHashes:hashes,backend:native.backend,verification:verified,benchmark,parity,gates,
      plan,inactive,failed,fullParityRequired:source!=='static_fixture',offlineEvaluation:native.path?'native_moc3':'baked_data_only',
      liveVTS:'not_run',iconSource:o.master?'master':'rig_composite',
      correctiveEvaluator:o.skip?'skipped':o.backend==='js'||!native.path?'js':native.backend,
      mocBytes:fs.statSync(file).size,mocSHA256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
      artMeshes:baked.meshes.length,parameters:baked.parameters.length,metallicGlints:ref.prepared.metalOverlays.length,
      glueGroups:baked.glues?.length??0,gluePairs:(baked.glues??[]).reduce((n,g)=>n+g.pairs.length,0),
      frames:{head:{reference:ref.headRefLayerId??null,neutral:ref.headState({})},
        body:{reference:ref.bodyRefLayerId??null,neutral:ref.bodyState({})}},
      physics:baked.parameters.filter(p=>p.id.startsWith('ParamPhys')).length,expressions:model3.Expressions.length,
      alpha0NonBlackPct:alpha,premultipliedAlpha:ref.prepared.premultipliedAlpha,
      zip:o.pack?{valid:true,bytes:fs.statSync(archive).size,sha256:createHash('sha256').update(fs.readFileSync(archive)).digest('hex')}:null};
    fs.writeFileSync(path.join(staging,'_vts_build_report.json'),JSON.stringify(report,null,2)+'\n');
    if(failed.length){
      if(!ephemeral)fs.writeFileSync(prefix+'.failed.json',JSON.stringify(report,null,2)+'\n');
      throw Error('VTS export failed verification: '+JSON.stringify({failed,inactive,gates,parity,alpha}));
    }
    publish(staging,o.output,o.model,o.pack);
    console.log(JSON.stringify({...report,inputHashes:undefined},null,2));
    return report;
  }finally{
    if(staging)fs.rmSync(staging,{recursive:true,force:true});
    if(outputLock!==undefined){fs.closeSync(outputLock);fs.unlinkSync(path.join(o.output,'.vts-publish-lock'));}
    fs.closeSync(lockFd);fs.unlinkSync(lock);
    if(ephemeral)fs.rmSync(o.work,{recursive:true,force:true});
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const cli=optionsFromCLI();
  if(cli.help){console.log(CLI_HELP);process.exit(0);}
  await build(cli);
}
