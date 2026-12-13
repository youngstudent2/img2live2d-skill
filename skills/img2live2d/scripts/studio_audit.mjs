// Node entry point. Optional browser QA stays outside the offline CPU toolchain.
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {existsSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve, join} from 'node:path';
import {validateProfile} from './profile_validator.mjs';
import {parity} from './studio_parity.mjs';
import {rigAudit} from './rig_audit.mjs';
import {motionAudit} from './studio_motion.mjs';

const require=createRequire(import.meta.url);
const local=dirname(fileURLToPath(import.meta.url));
const readJson=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export async function launch(){
  let chromium;
  for(const dir of [process.cwd(),local]){
    try{({chromium}=require(require.resolve('playwright-core',{paths:[dir]})));break}
    catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e}
  }
  if(!chromium)throw Error('Install playwright-core in the project or in NODE_PATH for browser QA.');
  const paths=[process.env.CHROMIUM_PATH,chromium.executablePath(),'/usr/bin/google-chrome',
    '/usr/bin/chromium','/usr/bin/chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)){
    paths.push(join(root,'Google','Chrome','Application','chrome.exe'),join(root,'Microsoft','Edge','Application','msedge.exe'));
  }
  return chromium.launch({executablePath:paths.find(p=>p&&existsSync(p)),headless:true,
    args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']});
}

export async function run(command,args){
  const text={type:'string'},flag={type:'boolean'};
  const options={help:{...flag,short:'h'},'studio-url':text,out:text};
  if(command==='studio-parity')Object.assign(options,{'reference-url':text,'same-model':flag});
  if(command==='motion-audit')Object.assign(options,{spec:text,profile:text});
  const {values}=parseArgs({args,options});
  if(values.help){
    const optional=command==='studio-parity'?' [--reference-url URL [--same-model]]':
      command==='motion-audit'?' [--spec rig_spec.json] [--profile qa_profile.json]':'';
    console.log('l2d '+command+' --studio-url URL --out NEW_DIR'+optional+
      '\nUse a trusted local HTTP Studio. Writes summary.json and evidence. Browser QA requires playwright-core and Chrome/Chromium.');
    return 0;
  }
  const url=values['studio-url'],ref=values['reference-url'];
  if(!url||!values.out)throw Error('Specify --studio-url URL and --out NEW_DIR.');
  if(values['same-model']&&!ref)throw Error('Use --same-model only together with --reference-url.');
  for(const u of [url,ref].filter(Boolean)){
    if(!['http:','https:'].includes(new URL(u).protocol))throw Error('Use a trusted http(s) URL.');
  }
  const profile=values.profile?validateProfile(readJson(values.profile)):null;
  const spec=values.spec?readJson(values.spec):null;
  const out=resolve(values.out);
  if(existsSync(out))throw Error('Output already exists. Supply a new directory.');
  const browser=await launch();
  const report={schemaVersion:1,command,browser:browser.version(),passed:false,issues:[],checks:[],manualReviewRequired:true};
  for(const key of ['profile','spec'])if(values[key]){
    report[key+'Sha256']=createHash('sha256').update(readFileSync(values[key])).digest('hex');
  }
  function check(id,pass,evidence={}){
    report.checks.push({id,passed:Boolean(pass),...evidence});
    if(!pass)report.issues.push(id);
  }
  function save(name,data){writeFileSync(join(out,name),Buffer.isBuffer(data)||typeof data==='string'?data:JSON.stringify(data,null,2))}
  async function load(target,width=1366,height=820){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
    page.setDefaultTimeout(5000);
    page.on('pageerror',err=>check('page-error',false,{error:err.message.slice(0,220)}));
    const files=new Map();
    const sha=data=>createHash('sha256').update(data).digest('hex');
    page.on('response',res=>{
      if(res.status()===200&&target===url){
        const path=new URL(res.url()).pathname;
        if(path.endsWith('rig.json')||path.endsWith('studio.js')||path.endsWith('binding.js')){
          files.set(path.split('/').at(-1),res.body().then(sha).catch(()=>null));
        }
      }
    });
    await page.goto(target,{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForFunction(()=>!!window.L2DStudio||!!window.__COOK__||
      (document.body.dataset.ready==='true'&&!!window.l2dSolveFrame),null,{timeout:45000});
    await page.evaluate(()=>document.fonts.ready);
    if(target===url&&await page.evaluate(()=>!!window.L2DStudio)){
      const manifest=await page.request.get(new URL('studio-build.json',page.url()).href);
      if(!manifest.ok())check('build-manifest',false);
      else {
        const bytes=await manifest.body(),declared=JSON.parse(bytes).files;
        report.buildSha256=sha(bytes);
        report.rigSha256=await files.get('rig.json');
        for(const name of ['rig.json','binding.js','studio.js']){
          const actual=await files.get(name);
          check('build-'+name,actual&&actual===declared?.[name],{actual,expected:declared?.[name]});
        }
      }
    }
    return page;
  }
  try{
    mkdirSync(dirname(out),{recursive:true});mkdirSync(out);
    const ctx={url,ref,sameModel:values['same-model'],spec,profile,out,check,save,load,report};
    try{
      await ({'studio-parity':parity,'rig-audit':rigAudit,'motion-audit':motionAudit})[command](ctx);
      if(!report.checks.length)check('missing-evidence',false);
      report.passed=!report.issues.length;
    }catch(e){
      report.error=e.message;
      save('summary.json',report);
      throw e;
    }
    save('summary.json',report);
    console.log(JSON.stringify({command,passed:report.passed,issues:report.issues,checks:report.checks.length,
      manualReviewRequired:true,summary:join(out,'summary.json')}));
    return report.passed?0:1;
  }finally{await browser.close()}
}
