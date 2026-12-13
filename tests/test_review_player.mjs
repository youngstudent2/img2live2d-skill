// Real renderer timing and download smoke test. Short artificial clips only.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {launch} from '../skills/img2live2d/scripts/studio_audit.mjs';
import {grid} from '../skills/img2live2d/scripts/frame_probe.mjs';
assert.deepEqual(grid('13,4'),[[13,4]]);
assert.equal(grid(null,'1,2,2,3',5).length,6);
assert.throws(()=>grid('1,-1'));
const root=mkdtempSync(join(tmpdir(),'l2d-player-'));
const browser=await launch();
try{
  const template=readFileSync(new URL('../skills/img2live2d/scripts/review_player.html',import.meta.url),'utf8');
  const picture=readFileSync(new URL('mini-rig/master.png',import.meta.url));
  const imgs=['0.png','1.png','2.png'],clips={'close-up':imgs,'full-body':imgs};
  for(const n of [...imgs,'reference.png'])writeFileSync(join(root,n),picture);
  writeFileSync(join(root,'index.html'),template.replace('__MEDIA__',JSON.stringify({info:{fps:24,ticket:'fixture'},clips})));
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.goto(pathToFileURL(join(root,'index.html')).href);
  assert(await page.locator('#export').isDisabled());
  for(let j=0;j<4;j++){
    const section=page.locator('section').nth(j);
    await section.locator('button').click();
    await section.getByText('已播放').waitFor({timeout:8000});
    await section.locator('input').fill('1');
    await section.locator('textarea').fill('Synthetic test clip '+j);
  }
  await page.locator('#who').fill('test');
  await page.locator('#session').fill('test-session');
  await page.locator('#findings').fill('Simulated failure');
  const download=page.waitForEvent('download',{timeout:5000});
  await page.locator('#export').click();
  const receipt=JSON.parse(readFileSync(await (await download).path()));
  assert.equal(receipt.decision,'revise');
  for(const cam of Object.keys(clips))for(const speed of ['1x','0.25x']){
    const times=receipt.playback[cam][speed].durationsMs;
    assert.equal(times.length,3);
    assert(times.reduce((a,b)=>a+b)>=.96*3000/24/parseFloat(speed));
  }
  assert.deepEqual(errors,[]);
  console.log('Review player: separate views, speeds, decoded frame intervals, issue export OK');
}finally{await browser.close();rmSync(root,{recursive:true,force:true})}
