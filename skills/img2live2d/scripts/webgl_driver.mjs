// JSON-lines transport to a disposable browser page. CPU mode never imports Playwright.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const [url,rigPath]=process.argv.slice(2);
const require=createRequire(import.meta.url);
let chromium;
for(const dir of [process.cwd(),path.dirname(path.resolve(rigPath)),path.dirname(fileURLToPath(import.meta.url))]){
  try{({chromium}=require(require.resolve('playwright-core',{paths:[dir]})));break}
  catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error}
}
if(!chromium)throw Error('WebGL requires optional playwright-core in the project or NODE_PATH. Use --renderer cpu for standalone runs.');
const choices=[process.env.CHROMIUM_PATH,chromium.executablePath(),'/usr/bin/google-chrome',
  '/usr/bin/chromium','/usr/bin/chromium-browser','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean)){
  choices.push(path.join(root,'Google','Chrome','Application','chrome.exe'),path.join(root,'Microsoft','Edge','Application','msedge.exe'));
}
const browser=await chromium.launch({executablePath:choices.find(p=>p&&existsSync(p)),headless:true,args:['--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage();
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.addScriptTag({path:fileURLToPath(new URL('./sweep_browser.js',import.meta.url))});
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    try{
      // Compact sweeps already have the solved mesh in Python. Pass one JSON
      // string to Playwright instead of serializing each vertex as an RPC object,
      // and acknowledge the upload without sending every vertex back again.
      const request=JSON.parse(line);
      if(request.op==='upload-solved'){
        await page.evaluate(serialized=>window.l2dQA.pose(JSON.parse(serialized).frame),line);
        process.stdout.write(JSON.stringify({result:true})+'\n');
        continue;
      }
      const result=await page.evaluate(async msg=>{
        if(msg.op==='init'){
          window.l2dQA=await window.L2DSweep.create(msg.rig,msg.atlases.map(a=>'data:image/png;base64,'+a));
          return true;
        }
        if(msg.op==='pose'){
          let frame=msg.frame;
          if(frame.pose){
            if(typeof window.l2dSolveFrame!=='function')throw Error('Provide window.l2dSolveFrame(params,time,index) returning solved layers/order, or use a solved mesh trajectory.');
            frame={...await window.l2dSolveFrame(frame.pose,msg.time,msg.index),label:frame.label};
          }
          window.l2dQA.pose(frame);return frame;
        }
        return window.l2dQA.render(msg);
      },request);
      process.stdout.write(JSON.stringify({result})+'\n');
    }catch(error){process.stdout.write(JSON.stringify({error:error.message})+'\n')}
  }
}finally{await browser.close()}
