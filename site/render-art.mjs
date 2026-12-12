// Capture transparent fallback artwork and button thumbnails with the real model renderer.
// Run after site/build.py with the output served locally. Rebuild once to include these files.
import {chromium} from '../examples/little-devil-kouhai/node_modules/playwright-core/index.mjs';
import {browserPath} from '../examples/little-devil-kouhai/scripts/local_browser.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
const dir = new URL('./art/',import.meta.url);
const url = new URL(process.argv[2] || 'http://127.0.0.1:4277/');
if (url.hostname!=='127.0.0.1') throw Error('Serve the local build on loopback');
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:browserPath(),args:['--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage();
  await page.goto(new URL('artwork-license.txt',url).href);
  const portraits=await page.evaluate(async()=>{
    const {createStage}=await import('./stage.js');
    const {default:expressions}=await import('./presets.js');
    const canvas=document.createElement('canvas');
    const stage=await createStage(canvas);
    const out={kouhai:stage.portrait('smug',true)};
    for(const key in expressions) out[key]=stage.portrait(key);
    return out;
  });
  for(const [key,uri] of Object.entries(portraits)){
    if (!uri.startsWith('data:image/webp;base64,')) throw Error('WebP capture failed: '+key);
    const data=Buffer.from(uri.split(',')[1],'base64');
    if (data.length < 1500) throw Error('Empty render: '+key);
    await writeFile(new URL(key+'.webp',dir),data);
    console.log(key,data.length);
  }
} finally {await browser.close()}
