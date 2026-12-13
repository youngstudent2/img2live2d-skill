// Rebuild the six button portraits from the original Chibi Gemini Studio.
// Run once after changes to its rig. No Pages build or running server required.
import {chromium} from '../examples/little-devil-kouhai/node_modules/playwright-core/index.mjs';
import {browserPath} from '../examples/little-devil-kouhai/scripts/local_browser.mjs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {extname} from 'node:path';

const web = new URL('../examples/gemini-chibi/web/', import.meta.url);
const output = new URL('./art/gemini-faces/', import.meta.url);
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css',
  '.png':'image/png','.json':'application/json'};
const server = createServer(async (req,res)=>{
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  const type = types[extname(name)];
  if (req.method !== 'GET' || !type || !/^[\w-]+\.\w+$/.test(name)) return res.writeHead(404).end();
  try {
    const body = await readFile(new URL(name,web));
    res.writeHead(200,{'Content-Type':type}).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

server.listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:browserPath(),args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({viewport:{width:1366,height:820}});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.waitForFunction(()=>window.L2DStudio?.getFrame()?.layers);
  const keys = ['neutral','smile','blink','wink','surprised','shy'];
  const portraits = await page.evaluate(names=>{
    const stage = window.L2DStudio;
    stage.resetClock();
    stage.setView({focus:'face'});
    // Keep eye level and scale consistent when the preset turns the head.
    const [x,y,w,h] = stage.rig.binding.head;
    const side = Math.max(w,h)*1.30;
    const left = x+w*.5-side/2, top = y+h*.56-side/2;
    const [sx,sy] = stage.project(left,top);
    const [ex,ey] = stage.project(left+side,top+side);
    if (sx<0 || sy<0 || ex>stage.canvas.width || ey>stage.canvas.height) throw Error('Cropped face camera');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 216;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    return names.map(expression=>{
      stage.setPose({expression});
      ctx.clearRect(0,0,216,216);
      ctx.drawImage(stage.canvas,sx,sy,ex-sx,ey-sy,0,0,216,216);
      return canvas.toDataURL('image/webp',.94);
    });
  },keys);
  if (new Set(portraits).size !== keys.length) throw Error('Duplicate expression portraits');
  await mkdir(output,{recursive:true});
  for (const [i,key] of keys.entries()) {
    if (!portraits[i].startsWith('data:image/webp;base64,')) throw Error('WebP capture failed: '+key);
    const bytes = Buffer.from(portraits[i].split(',')[1],'base64');
    if (bytes.length < 1500) throw Error('Empty portrait: '+key);
    await writeFile(new URL(key+'.webp',output),bytes);
    console.log(key,bytes.length);
  }
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
