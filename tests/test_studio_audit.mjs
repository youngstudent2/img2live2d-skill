// Deterministic negative controls. Browser sampling is exercised by the three CLI audits.
import assert from 'node:assert/strict';
import {verifyHover,layoutErrors} from '../skills/img2live2d/scripts/studio_parity.mjs';
import {evaluateRig} from '../skills/img2live2d/scripts/rig_audit.mjs';
import {verifyMotion,sequence,coverage} from '../skills/img2live2d/scripts/studio_motion.mjs';

// Every default roster must visit each ordered pair exactly once per camera.
for(const n of [6,10,16,20,24]){
  const roster=Array.from({length:n},(_,i)=>'expression'+i);
  const tour=sequence(roster);
  const pairs=new Set(tour.slice(1).map((name,i)=>tour[i]+'>'+name));
  assert.equal(tour.length,n*(n-1)+1);
  for(const a of roster)for(const b of roster)assert.equal(pairs.has(a+'>'+b),a!==b);
}

function outcomes(run){
  const issues=[];
  run((id,pass)=>{if(!pass)issues.push(id)});
  return issues;
}
function hover(x,gaze){return {x,gaze,range:15,timing:{buttons:0}}}
const samples={left:hover(-9,-.5),right:hover(6,.4),center:hover(0,0)};
assert.deepEqual(outcomes(check=>verifyHover(samples,{fraction:.1},check,'candidate')),[]);
assert.deepEqual(outcomes(check=>verifyHover(samples,{fraction:0},check,'candidate')),['candidate-visible-motion']);
const drag=structuredClone(samples);drag.left.timing.buttons=1;
assert.deepEqual(outcomes(check=>verifyHover(drag,{fraction:.1},check,'candidate')),['candidate-hover']);
assert(layoutErrors({'#gl-canvas':[0,0,600,480]},{'#gl-canvas':[3,0,600,480]},true).some(e=>e.selector==='#gl-canvas'));

const eyes=Object.fromEntries(['L','R'].map((side,i)=>[side,{
  complete:true,clipped:true,layers:{iris:side},yawWidths:i?[15,18,20]:[20,18,15],
  samples:[0,.5,1].flatMap(blink=>[-1,0,1].map(gazeX=>({
    blink,gazeX,irisX:25+gazeX*5,scleraX:25,irisPixels:50*(1-blink),eyePixels:100*(1-blink),lidPixels:10*blink
  })))
}]));
const mouth={complete:true,layers:{},samples:[0,9,15].map(pixels=>({pixels})),maxCornerDrift:1,smileDelta:2};
const rig={scale:1,meshes:{nonRigid:4},legacy:[],summary:{},head:[1,2,3,4],eyes,mouth};
for(const part of [eyes.L,eyes.R,mouth])part.backing={tested:200,matches:0,limit:8,largest:0,clusterLimit:6};
assert.deepEqual(outcomes(check=>evaluateRig(rig,check)),[]);
const dirty=structuredClone(rig);
dirty.eyes.L.backing.matches=8;dirty.eyes.R.backing.matches=7;dirty.mouth.backing.matches=90;
assert.deepEqual(outcomes(check=>evaluateRig(dirty,check)),['clean-face-L','clean-face-mouth']);
dirty.eyes.R.backing.largest=6;
assert.deepEqual(outcomes(check=>evaluateRig(dirty,check)),['clean-face-L','clean-face-R','clean-face-mouth']);
delete dirty.eyes.R.backing;
assert.deepEqual(outcomes(check=>evaluateRig(dirty,check)),['clean-face-L','clean-face-R','clean-face-mouth']);
const bad=structuredClone(rig);
bad.eyes.L.samples.at(-1).eyePixels=1;
bad.eyes.R.yawWidths=[15,15,15];bad.mouth.samples[2].pixels=0;bad.mouth.maxCornerDrift=16;
assert.deepEqual(outcomes(check=>evaluateRig(bad,check)),['no-residual-eye-L','yaw-depth','open-cavity','mouth-anchor']);

const names=['neutral','smile','blink'],order=sequence(names);
const big=sequence(Array.from({length:16},(_,i)=>String(i)));
assert.equal(new Set(big.slice(1).map((n,i)=>big[i]+'>'+n)).size,240);
const range={yawDeg:15,pitchDeg:12,rollDeg:12},fps=24,cameras=['close-up','full-body'];
const frames=Object.fromEntries(cameras.map(camera=>[camera,Array.from({length:364},(_,i)=>{
  const angle=i===363?0:i%2?-1:1;
  return {index:i,time:i/fps,motionHash:'m'+i,imageHash:'p'+i,input:{
    expression:order[Math.floor(i/52)],angleX:angle*15,angleY:angle*12,angleZ:angle*12},
    pixels:100,pointer:[.5+angle/4,.45],defects:[]};
})]));
function run(f,check){
  const cov=coverage(f,names,range,fps,cameras);
  return verifyMotion(f,cov,fps,check);
}
assert.deepEqual(outcomes(check=>run(frames,check)),[]);
const short=Object.fromEntries(cameras.map(c=>[c,frames[c].slice(0,8)]));
const incomplete=outcomes(check=>run(short,check));
assert(incomplete.includes('continuous-motion')&&incomplete.includes('directed-pairs'));
const frozen=structuredClone(frames);
for(const x of frozen['full-body'])x.imageHash='fixed';
assert(outcomes(check=>run(frozen,check)).includes('continuous-motion'));
frames['close-up'][153].defects.push({id:'one-frame-hole'});
assert.deepEqual(outcomes(check=>{
  const issues=run(frames,check);
  assert.equal(issues[0].index,153);assert.equal(issues[0].camera,'close-up');
}),['seams']);
console.log('Studio audit controls passed: hover, visible pixels, geometry, residual eye, depth, mouth, 8-frame impostor, frozen camera, single-frame defect, ordered pairs.');
