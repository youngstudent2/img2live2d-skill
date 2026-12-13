import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {isWebRig,webPresets} from './web_studio.mjs';

export const scripts = path.dirname(fileURLToPath(import.meta.url));
export const readJSON = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export function readRigSpec(project){
  const file=path.join(project,'rig_spec.json');
  return fs.existsSync(file)?readJSON(file):{};
}
export function resolveAtlasSize(override,manifest,spec){
  const size=Number(override??manifest.atlasSize??spec.deliverables?.vtsAtlasSize??4096);
  if(![2048,4096].includes(size))throw Error('VTS atlas size must be 2048 or 4096');
  return size;
}
export function atlasSource(override,manifest,spec){
  if(override!=null)return 'override';
  if(manifest.atlasSize!=null)return 'manifest';
  return spec.deliverables?.vtsAtlasSize!=null?'rig_spec':'default';
}
export function resolveRig(project,file){
  return path.resolve(project,file??
    ['assets/rig_v3.json','rig_v3.json','web/rig.json'].find(f=>fs.existsSync(path.join(project,f)))??'rig_v3.json');
}
export function componentName(value) {
  if (!value || /[<>:"\/\\|?*\x00-\x1f]|[ .]$/.test(value) || /^\.|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(value))
    throw Error('Invalid portable filename: '+value);
  return value;
}
export const CLI_HELP = `Usage: node build_vts.mjs [options]

Build a drop-in Cubism 5.0 (.moc3 ABI v5) + VTube Studio runtime package and optional share ZIP.

Options:
  --project DIR          Project directory (default: .)
  --model NAME           Output model name (default: manifest.modelName or project folder name)
  --rig FILE             Defaults to assets/rig_v3.json, rig_v3.json or build-web's web/rig.json
  --manifest FILE        Optional vts_manifest.json (default: <project>/vts_manifest.json)
  --adapter FILE         Optional custom JS solver adapter module
  --master FILE          Master PNG for icon.png (otherwise composite the rig)
  --allow-static         Permit a solver-free test fixture only (no ZIP or parity certification)
  --out DIR              Export directory (default: <project>/export/vts)
  --work DIR             Persistent work directory (default: ephemeral temp dir)
  --atlas-size N         2048 or 4096 (default: manifest.atlasSize, then rig_spec.deliverables.vtsAtlasSize, then 4096)
  --default-mode MODE    Default active .vtube.json mode: face | mouse (default: face)
  --pack-zip             Also package clean <model>_VTS_share.zip with alternate preset & README
  --skip-correctives     Skip preset corrective pass (alias: --base-only)
  --parity-check         Require a dynamic model (all dynamic exports enforce full offline parity)
  --eval-backend MODE    Corrective evaluator: auto | js (default: auto)
  --core-dll FILE        Explicit path to Live2DCubismCore.dll
  --harness FILE         Explicit path to PurismCore harness executable
  -h, --help             Show this help and exit`;

export function optionsFromCLI(argv=process.argv.slice(2)) {
  const flags = Object.fromEntries('project model rig manifest adapter master out work atlas-size default-mode core-dll harness eval-backend'.split(' ').map(k=>[k,{type:'string'}]));
  for(const k of ['pack-zip','skip-correctives','base-only','parity-check','allow-static']) flags[k]={type:'boolean'};
  flags.help={type:'boolean',short:'h'};
  const {values:v}=parseArgs({args:argv,options:flags});
  if(v.help)return {help:true};
  const project=path.resolve(v.project??'.');
  const manifestPath=path.resolve(project,v.manifest??'vts_manifest.json');
  const manifest=fs.existsSync(manifestPath)||v.manifest?readJSON(manifestPath):{};
  if((manifest.schemaVersion??1)!==1)throw Error('Unsupported VTS manifest schemaVersion');
  for(const key of ['facePosTol','bodyPosTol','faceOpTol','bodyOpTol']){
    if(key in (manifest.frames??{}) && !(manifest.frames[key]>0))throw Error(key+' must be positive');
  }
  const model=componentName(v.model??manifest.modelName??path.basename(project));
  if(['_presets','_vts_build_report.json','alt_face_tracking_preset','alt_mouse_9axis_preset'].includes(model))throw Error('Reserved model name');
  const output=path.resolve(v.out??path.join(project,'export','vts'));
  const rig=resolveRig(project,v.rig??manifest.solver?.rigPath);
  const mode=v['default-mode']??manifest.defaultMode??'face';
  const backend=v['eval-backend']??'auto';
  if(!['face','mouse'].includes(mode)||!['auto','js'].includes(backend))throw Error('Invalid mode or evaluator');
  const spec=readRigSpec(project);
  return {project,manifest,manifestPath,spec,model,rig,output,mode,backend,work:v.work&&path.resolve(v.work),
    master:v.master&&path.resolve(v.master),adapter:v.adapter,atlasSize:resolveAtlasSize(v['atlas-size'],manifest,spec),
    atlasSizeSource:atlasSource(v['atlas-size'],manifest,spec),
    nativeArgs:['core-dll','harness'].flatMap(k=>v[k]?['--'+k,path.resolve(v[k])]:[]),
    pack:v['pack-zip'],allowStatic:v['allow-static'],skip:v['skip-correctives']||v['base-only'],parity:v['parity-check']};
}

export function requireFile(file,label) {
  if (!fs.statSync(file,{throwIfNoEntry:false})?.isFile()) throw Error(label+' file not found: '+file);
  return file;
}

export function solverKind(o) {
  const c=o.manifest?.solver??{};
  const resolved=p=>path.resolve(o.project,p);
  for(const key of ['solverModule','artMeshModule','studioModule','adapterModule']){
    if(c[key]!=null) requireFile(resolved(c[key]),'solver.'+key);
  }
  if(o.adapter!=null) requireFile(resolved(o.adapter),'--adapter');
  if(o.adapter||c.adapterModule) return 'adapter';
  if(!c.solverModule && o.rig && isWebRig(readJSON(o.rig))){
    requireFile(path.join(path.dirname(o.rig),'binding.js'),'Web Studio binding');
    return 'web_studio';
  }
  const file=resolved(c.solverModule??'src/engine/rig-solver.js');
  if(fs.existsSync(file)){
    requireFile(file,'Rig solver');
    requireFile(resolved(c.artMeshModule??'src/engine/webgl-artmesh.js'),'ArtMesh');
    return 'studio';
  }
  if(o.allowStatic) return 'static_fixture';
  throw Error('Missing rig solver: '+file+'. Provide --adapter or solver.solverModule. Use --allow-static only for a static fixture.');
}
export function python(script,args,options={}) {
  return execFileSync(process.env.PYTHON??(process.platform==='win32'?'python':'python3'),
    ['-B',path.join(scripts,script),...args],{encoding:'utf8',maxBuffer:32<<20,...options});
}
export function metadata(project,manifest,rig,webParameters) {
  const studioFile=path.resolve(project,manifest.solver?.studioModule??'src/ui/studio.js');
  const studio=fs.existsSync(studioFile)?fs.readFileSync(studioFile,'utf8'):'';
  const literal=name=>{
    const start=new RegExp('\\bconst\\s+'+name+'\\s*=\\s*').exec(studio);
    if(!start)return null;
    // Parse the Studio literal subset without loading browser code or executing JavaScript.
    let raw=studio.slice(start.index+start[0].length).split(';')[0].replace(/\/\/[^\n]*/g,'');
    raw=raw.replace(/\.\.\.BASE_EXPR_ZERO\s*,?/g,'').replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g,'$1"$2":')
      .replace(/'([^'\\]*)'/g,'"$1"').replace(/,(\s*[}\]])/g,'$1');
    return JSON.parse(raw);
  };
  const sets=manifest.accessories??rig.accessories??{};
  const accessories=Object.fromEntries(['head','body'].map(k=>[k,new Set((sets[k]??literal(k.toUpperCase()+'_ACCESSORY_IDS')??[]).filter(id=>rig.layers.some(l=>l.id===id)))]));
  const config=manifest.expressions??{}, file=path.join(project,'assets','expressions.json');
  let poses={};
  if(config.source!=='none') {
    if(config.presets!==undefined || config.source==='manifest')poses=config.presets??{};
    else if(webParameters)poses=webPresets(rig,webParameters);
    else if(fs.existsSync(file)){const data=readJSON(file);poses=data.presets??data;}
    else {
      const base=literal('BASE_EXPR_ZERO')??{};
      for(const [name,fields] of Object.entries(literal('EXPRESSIONS')??{})){
        const p={...base,...fields};
        if(p.eyeSmile!=null){p.eyeSmileL??=p.eyeSmile;p.eyeSmileR??=p.eyeSmile;delete p.eyeSmile;}
        poses[name]=p;
      }
    }
  }
  for(const name of Object.keys(poses))componentName(name);
  return {accessories,poses};
}
