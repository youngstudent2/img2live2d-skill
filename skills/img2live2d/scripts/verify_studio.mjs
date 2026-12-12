// Run each browser audit against the same generated directory on an ephemeral
// loopback port. No persistent service, user profile, or package download.
import {createServer} from 'node:http';
import {realpathSync, readFileSync, existsSync, mkdirSync, lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
import {once} from 'node:events';
import {resolve,join,extname,sep} from 'node:path';
import {run} from './studio_audit.mjs';

const types={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.json':'application/json','.png':'image/png'};
export async function verify(args) {
  const str={type:'string'};
  const {values:v}=parseArgs({args,options:{project:str,out:str,'reference-url':str,help:{type:'boolean',short:'h'}}});
  if(v.help) {
    console.log('l2d verify-studio --project DIR --out NEW_DIR [--reference-url URL]');
    return 0;
  }
  if(!v.project||!v.out)throw Error('Specify --project DIR and --out NEW_DIR');
  const project=realpathSync(v.project),web=realpathSync(join(project,'web')),out=resolve(v.out);
  if(existsSync(out)||out.startsWith(web+sep))throw Error('Choose a new evidence directory outside web/.');
  const manifest='studio-build.json';
  const files=JSON.parse(readFileSync(join(web,manifest),'utf8')).files;
  const bytes=new Map();
  for(const name of [...Object.keys(files),manifest]){
    // Only serve the files needed for rendering. PSDs stay offline.
    if(!Object.hasOwn(types,extname(name)))continue;
    const path=join(web,name);
    if(!/^[\w.-]+$/.test(name)||lstatSync(path).isSymbolicLink()||!realpathSync(path).startsWith(web+sep))
      throw Error('Invalid output file '+name);
    const body=readFileSync(path);
    if(name!==manifest&&createHash('sha256').update(body).digest('hex')!==files[name])
      throw Error('Edited output, rebuild from layers.json: '+name);
    bytes.set('/'+name,body);
  }
  const server=createServer((req,res)=>{
    const url=req.url==='/'?'/index.html':req.url;
    if(!bytes.has(url)||req.method!=='GET')return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':types[extname(url)],'Cache-Control':'no-store'}).end(bytes.get(url));
  });
  mkdirSync(out,{recursive:true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  let code=0;
  try{
    const address='http://127.0.0.1:'+server.address().port+'/';
    for(const step of ['studio-parity','rig-audit','motion-audit']){
      const options=['--studio-url',address,'--out',join(out,step)];
      if(step==='studio-parity'&&v['reference-url'])options.push('--reference-url',v['reference-url']);
      if(step==='motion-audit')options.push('--spec',join(project,'rig_spec.json'),'--profile',join(project,'qa_profile.json'));
      code=Math.max(code,await run(step,options));
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
  if(!code)console.log('Browser checks complete. Review both cameras in motion-audit/review.html before delivery-gate.');
  return code;
}
