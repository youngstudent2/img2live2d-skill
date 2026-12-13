import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {matrixPlan} from '../skills/img2live2d/scripts/studio_matrix.mjs';
import {validateProfile} from '../skills/img2live2d/scripts/profile_validator.mjs';

const range={yawDeg:30,pitchDeg:25,rollDeg:25,bodyDeg:10,bodyLeanZ:.4};
const names=['neutral',...Array.from({length:23},(_,i)=>'preset'+i)];
const rows=matrixPlan(names,range,24);
for(const name of names){
  const list=rows.filter(row=>row.expression===name);
  assert.equal(list.filter(row=>row.kind==='locked').length,1);
  const stops=list.filter(row=>row.kind==='corner'&&row.phase==='peak');
  const corners=stops.map(({pose:p})=>[p.angleX,p.angleY,p.angleZ]);
  assert.equal(new Set(corners.map(c=>c.join(','))).size,8);
  assert(corners.every(c=>c.every(x=>Math.abs(x)===1)));
  assert.deepEqual(list.filter(row=>row.kind==='pitch'&&row.phase==='peak').map(x=>x.pose.angleY),[-1,1]);
  for(const stop of stops){
    const cycle=rows.slice(stop.index-1,stop.index+8);
    assert.deepEqual(cycle.map(row=>row.phase),['enter','peak','hold','speak','blink','release','return','stop','settled']);
    assert.equal(cycle[3].pose.mouth,.8);
    assert.equal(cycle[4].pose.blinkL,1);
    assert.equal(cycle[4].pose.blinkR,1);
    assert.equal(cycle[3].pose.gazeX,-cycle[5].pose.gazeX);
    assert.notEqual(cycle[7].pose.lagX,0);
    assert.equal(cycle[8].pose.lagX,0);
  }
}
for(const key of ['bodyX','bodyY','bodyZ','bodyLeanZ']){
  const signed=rows.filter(r=>r.kind==='body'&&r.phase==='peak'&&r.target[key]);
  assert.deepEqual(signed.map(r=>r.pose[key]),[-1,1]);
  const opposite=rows.filter(r=>r.kind==='counter'&&r.phase==='peak'&&r.target[key]);
  assert.equal(opposite.length,2);
  assert(opposite.every(r=>[r.pose.angleX,r.pose.angleY,r.pose.angleZ].includes(-r.pose[key])));
}
const fixed=matrixPlan(names.slice(0,3),{...range,bodyDeg:0,bodyLeanZ:0},24);
assert(!fixed.some(r=>r.kind==='body'||r.kind==='counter'));
const profile={schemaVersion:1,cameras:[],zones:[],joints:[],expressionRegions:[
  {id:'left-cheek',anchorLayerId:'cheek',uv:[0,0,1,1],requiredFor:['joy']}]};
validateProfile(profile);
assert.throws(()=>validateProfile({...profile,expressionRegions:[{...profile.expressionRegions[0],uv:[0,2,1,1]}]}));

const folder=fileURLToPath(new URL('../skills/img2live2d/scripts/',import.meta.url));
const controls=String.raw`
import numpy as np
from matrix_gate import measure_faces, measure_body
rig={'binding':{'eyes':{'L':{'center':[22,26],'size':[20,14]},'R':{'center':[78,26],'size':[20,14]}},
 'mouth':{'corners':[[44,53]],'size':[12,6]},'head':[0,0,100,72]},
 'presets':{'neutral':{},'joy':{'mouth':.7},'wink':{'blinkR':1}},
 'canvasSize':[100,100],'layers':[{'id':'cheek','bbox':[16,50,14,12]}]}
projection=dict(origin=[0,0],dx=[1,0],dy=[0,1],size=[100,100])
base=np.zeros((100,100,4),dtype=np.int16)
joy=base.copy();joy[54:58,46:54]=128
wink=base.copy();wink[22:25,73:81]=128
locked=dict(neutral=base,joy=joy,wink=wink)
assert not measure_faces(rig,{},locked,projection)[2]
# All image bytes differ, but changes outside the eyes, brows and mouth cannot prove an expression.
fake=base.copy();fake[90:95]=255
issues=measure_faces(rig,{},dict(locked,joy=fake),projection)[2]
assert any(x['rule']=='duplicate-expression' for x in issues)
assert any(x['rule']=='frozen-region' and x['region']=='mouth' for x in issues)
# Changing the mouth must not hide a frozen wink.
wrong=base.copy();wrong[54:58,46:54]=255
assert any(x.get('region')=='eyeR' for x in measure_faces(rig,{},dict(locked,wink=wrong),projection)[2])
profile={'expressionRegions':[dict(id='left-cheek',anchorLayerId='cheek',uv=[0,0,1,1],requiredFor=['joy'])]}
assert measure_faces(rig,profile,locked,projection)[2][0]['region']=='left-cheek'
joy[51:54,19:26]=255
assert not measure_faces(rig,profile,locked,projection)[2]
moved=base.copy();moved[76:79,35:65]=128
def body(image,h):
    poses={'bodyZ':{-1:dict(index=1,bodyHash='abc',image=base),1:dict(index=2,bodyHash=h,image=image)}}
    return measure_body(rig,poses,projection)[1]
assert not body(moved,'def')
assert body(joy,'def') and body(moved,'abc')
`;
const python=process.env.L2D_PYTHON||(process.platform==='win32'?'python':'python3');
const proc=spawnSync(python,['-B','-c',controls],{cwd:folder,encoding:'utf8',windowsHide:true});
assert.equal(proc.status,0,proc.stderr||proc.error?.message);
console.log('Studio matrix: 24 presets, signed corners, counter-motion, duplicate face and frozen region controls passed.');
