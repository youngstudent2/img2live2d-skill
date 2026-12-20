"""Exercise the compiled browser binding on newly created, non-demo layers."""
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import unittest

from PIL import Image, ImageDraw


BUILD = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts/project.py"


class FaceBinding(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory(prefix="semantic rig ")
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        (self.root / 'assets').mkdir()
        self.layers = []
        self.spec = dict(width=240, height=280, name="独立角色", layers=self.layers)
        self.part('paint1', (25, 25, 190, 192), 'bisque', role='face')
        self.part('paint2', (88, 208, 64, 56), 'wheat', role='neck')
        for side,x in [('L',56),('R',144)]:
            self.part('white_'+side, (x, 95, 40, 36), 'white', name='眼白')
            self.part('iris_'+side, (x+6, 97, 28, 32), 'navy', side=side)
            self.part('lash_'+side, (x, 92, 40, 4), 'black', role='lash')
        self.part('face_icon', (110, 156, 20, 5), 'maroon', role='mouth')
        self.part('hair', (8, 15, 28, 220), 'brown', role='hair')
        self.part('paint4', (0, 270, 22, 6), 'blue', role='custom',
                  drive={'angleX':[12,1]})
        (self.root/'rig_spec.json').write_text(json.dumps(dict(tier='T1',
            motionRange=dict(yawDeg=15,pitchDeg=12,rollDeg=12))))

    def part(self, name_, box, color, **props):
        x,y,w,h=box
        filename = name_ + '.png'
        Image.new('RGBA', (w,h), color).save(self.root/filename)
        self.layers.append(dict(id=name_,file=filename,x=x,y=y,**props))

    def build(self,code=0):
        (self.root/'layers.json').write_text(json.dumps(self.spec),encoding='utf-8')
        p=subprocess.run([sys.executable,BUILD,'build-web','--project',self.root],
                         encoding='utf-8',capture_output=True,timeout=60)
        self.assertEqual(p.returncode,code,p.stderr)
        if code:
            return p.stderr
        self.assertEqual(json.loads(p.stdout)['bindingWarnings'],[])
        return json.loads((self.root/'web/rig.json').read_bytes())

    @unittest.skipUnless(os.getenv('CHROMIUM_PATH') and os.getenv('NODE_PATH'),
                         'needs the browser dependencies used by Studio CI')
    def test_face_backing_in_browser(self):
        # Never ship the user's failed take. Recreate the error with flat colors.
        class Handler(SimpleHTTPRequestHandler):
            def log_message(self, *args):
                pass
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(self.root/'web'))) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for dirty in [False, True]:
                    if dirty:
                        with Image.open(self.root/'paint1.png') as im:
                            skin = im.copy()
                        for feature in ('iris_L', 'iris_R', 'face_icon'):
                            part = next(l for l in self.layers if l['id'] == feature)
                            with Image.open(self.root/part['file']) as im:
                                # One connected strip on the right. Less than 4% of the iris.
                                if feature == 'iris_R':
                                    im = im.crop((0, 0, im.width, 1))
                                skin.alpha_composite(im, (part['x']-25, part['y']-25))
                        skin.save(self.root/'paint1.png')
                    self.build()
                    out = self.root/('dirty' if dirty else 'clean')
                    p = subprocess.run(['node', BUILD.with_name('l2d.mjs'), 'rig-audit', '--studio-url',
                                        f'http://127.0.0.1:{server.server_port}/', '--out', out],
                                       encoding='utf-8', capture_output=True, timeout=90)
                    self.assertTrue((out/'summary.json').exists(), p.stderr)
                    result = json.loads((out/'summary.json').read_bytes())
                    errors = {c['id'] for c in result['checks'] if not c['passed']}
                    expected = {'clean-face-L', 'clean-face-R', 'clean-face-mouth'} if dirty else set()
                    self.assertEqual(errors, expected, p.stdout + p.stderr)
                    self.assertEqual(result['passed'], not dirty)
                    self.assertEqual(bool(p.returncode), dirty)
            finally:
                server.shutdown()
                thread.join()

    def test_compile_and_solve(self):
        self.spec['presets'] = {
            'smile':dict(angleX=.28,angleY=.06,angleZ=-.18,blink=.14,mouth=.42),
            'wink':dict(blinkL=1,blinkR=0,gazeX=-.5,bodyY=.2),
        }
        rig = self.build()
        self.assertEqual(rig['tier'],'T1')
        self.assertEqual(rig['name'],'独立角色')
        self.assertEqual(rig['presets']['wink'],self.spec['presets']['wink'])
        self.assertIn('smile',rig['presets']['smile'])
        rows = {r['id']:r for r in rig['layers']}
        self.assertEqual(rows['iris_L']['clipBy'],'white_L')
        self.assertEqual(rows['white_R']['side'],'R')
        self.assertEqual(rows['face_icon']['role'],'mouth')
        self.assertEqual(sum(bool(l.get('generated')) for l in rig['layers']),3)
        code = """
const assert = require('node:assert/strict');
const rig = require('./rig.json');
require('./binding.js');
const {solve}=globalThis.L2DBinding.create(rig);
const at = p => solve(p).layers;
const rest=at({}),shut=at({blink:1}),wink=at({blinkL:1}),speak=at({mouth:1});
assert.deepEqual(at({}),rest);
for (const side of ['L','R']) {
  const {iris,lash,sclera,lid}=rig.binding.eyes[side];
  for(const id of [iris,lash,sclera]) assert.equal(shut[id].opacity,0);
  assert.ok(shut[lid].visible && !rest[lid].visible);
  assert.equal(wink[iris].visible,side==='R');
  const q=at({gazeX:1});
  assert.notDeepEqual(q[iris].verts,rest[iris].verts);
  assert.deepEqual(q[sclera].verts,rest[sclera].verts);
}
const {line,cavity}=rig.binding.mouth;
assert.ok(speak[cavity].visible && !rest[cavity].visible);
assert.deepEqual(speak[line].verts,rest[line].verts);
assert.notDeepEqual(at({smile:1})[line].verts,rest[line].verts);
const turn=at({angleX:1});
assert.equal(turn.paint4.verts[0]-rest.paint4.verts[0],12);
const span=(p,id)=> {
 const xs=p[id].verts.filter((_,i)=>i%2===0);
 return Math.max(...xs)-Math.min(...xs);
};
const deltas=['L','R'].map(s=>span(turn,'white_'+s)-span(at({angleX:-1}),'white_'+s));
assert.ok(deltas[0]*deltas[1]<0);
for(const angleX of [-1,1]) for(const angleY of [-1,1]) for(const angleZ of [-1,1])
 for(const blink of [0,.5,1]) {
  const layers=at({angleX,angleY,angleZ,blink,mouth:.6,lagX:1,lagY:-1});
  for(const {id,mesh} of rig.layers) {
    const {verts:v,visible}=layers[id]; if(!visible) continue;
    for(let j=0;j<mesh.tris.length;j+=3){
      const i=2*mesh.tris[j],k=2*mesh.tris[j+1],m=2*mesh.tris[j+2];
      const area=(v[k]-v[i])*(v[m+1]-v[i+1])-(v[k+1]-v[i+1])*(v[m]-v[i]);
      assert.ok(area>0,'Folded or missing triangle in '+id);
    }
  }
}
"""
        p=subprocess.run(['node','-e',code],cwd=self.root/'web',
                         encoding='utf-8',capture_output=True,timeout=30)
        self.assertEqual(p.returncode,0,p.stderr)

    def test_vts_hair_lag_does_not_move_hidden_lids_or_cavity(self):
        self.build()
        code = """
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {parameterTable} from './vts/solver_adapter.mjs';
import {webSolver} from './vts/web_studio.mjs';
const web=process.argv[1], rig=JSON.parse(fs.readFileSync(path.join(web,'rig.json')));
const solver=webSolver(rig,path.join(web,'binding.js'),parameterTable(rig.motionRange,{},true));
const at=inputs=>new Map(solver.sample(inputs).map(row=>[row.id,row]));
const rest=at({}), swing=at({ParamPhysBangsX:1});
const active=at({ParamEyeLOpen:0,ParamEyeROpen:0,ParamMouthOpenY:1});
assert.notDeepEqual(swing.get('hair').positions,rest.get('hair').positions);
const {eyes,mouth}=rig.binding;
for(const id of [eyes.L.lid,eyes.R.lid,mouth.cavity]){
  assert.equal(rest.get(id).opacity,0,id);
  assert.deepEqual(swing.get(id).positions,rest.get(id).positions,id);
  assert.ok(active.get(id).opacity>0,id);
  assert.notDeepEqual(active.get(id).positions,rest.get(id).positions,id);
}
"""
        subprocess.run(['node','--input-type=module','-e',code,self.root/'web'],
                       cwd=BUILD.parent,check=True,timeout=30)

    def test_explicit_lid_and_cavity_take_priority(self):
        self.part('custom_closed',(52,108,44,4),'brown',role='lid',side='L')
        self.part('inside',(110,156,20,18),'maroon',role='cavity')
        rig=self.build()
        self.assertEqual(rig['binding']['eyes']['L']['lid'],'custom_closed')
        self.assertEqual(rig['binding']['mouth']['cavity'],'inside')
        self.assertEqual(sum(bool(l.get('generated')) for l in rig['layers']),1)

    def test_unknown_clip_and_invalid_side_preserve_existing_build(self):
        self.build()
        before=(self.root/'web/rig.json').read_bytes()
        for prop,value in [('clipBy','missing'),('clipBy','paint1'),('side','unknown'),
                           ('role','not-a-part')]:
            self.layers[0][prop]=value
            self.build(2)
            self.layers[0].pop(prop)
            self.assertEqual(before,(self.root/'web/rig.json').read_bytes())

    def test_restore_opaque_omission_only(self):
        master=Image.new('RGBA',(240,280))
        for l in self.layers:
            with Image.open(self.root/l['file']) as part:
                master.alpha_composite(part,(l['x'],l['y']))
        # The master has an intentional opening beside a later accidental hole.
        ImageDraw.Draw(master).rectangle((80,60,82,63),fill=(0,0,0,0))
        master.save(self.root/'assets/master_rgba.png')
        with Image.open(self.root/'paint1.png') as im:
            plate=im.copy()
        for x in (80,100):
            ImageDraw.Draw(plate).rectangle((x-25,35,x-23,38),fill=(0,0,0,0))
        plate.save(self.root/'paint1.png')
        original=(self.root/'paint1.png').read_bytes()
        fixes=self.build()['binding']['repairs']
        self.assertEqual([(r['owner'],r['pixels']) for r in fixes],[('paint1',12)])
        self.assertGreater(fixes[0]['bbox'][0],82)
        self.assertEqual(original,(self.root/'paint1.png').read_bytes())
        self.spec['coverageMaster']=False
        self.assertEqual(self.build()['binding']['repairs'],[])


if __name__=='__main__':
    unittest.main()
