"""Build from RGBA, solve through the public entry point, and check actual vertices."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / 'skills/img2live2d/scripts'


class SkinTests(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory(prefix='rig constraints ')
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        layers = []
        for key, x, y, w, h in [('arm', 50, 30, 100, 200), ('bow', 98, 178, 20, 100),
                               ('base', 30, 0, 160, 80), ('edge', 60, 15, 60, 120)]:
            Image.new('RGBA', (w, h), 'red').save(self.root / (key + '.png'))
            layers.append(dict(id=key, file=key+'.png', role='custom', x=x, y=y))
        layers[-1]['drive'] = dict(angleX=[3, 1], angleZ=3)
        chains = dict(arm=dict(kind='arm', points=[[.5, 0], [1, .5], [.5, 1]]),
                      bow=dict(kind='ribbon'))
        glues = [dict(a='edge', b='base', points=[[.2, .15], [.8, .15]], weightB=.75, radius=.4)]
        self.config = dict(width=220, height=300, layers=layers, skeleton=dict(chains=chains, glues=glues))

    def build(self, status=0):
        (self.root/'layers.json').write_text(json.dumps(self.config), encoding='utf-8')
        run = subprocess.run([sys.executable, '-B', SCRIPTS/'project.py', 'build-web', '--project', self.root],
                             text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, status, run.stderr)
        return run.stderr if status else json.loads(run.stdout)

    def test_skin_ik_glue_and_audit(self):
        out = self.build()
        self.assertEqual(out['boneSegments'], dict(arm=2, bow=3))
        self.assertEqual(out['gluePairs'], 2)
        preview = self.root/'preview.html'
        run = subprocess.run(['node', SCRIPTS/'l2d.mjs', 'skeleton-audit', '--project', self.root,
                              '--preview', preview],
                             capture_output=True, text=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr+run.stdout)
        stats = json.loads(run.stdout)
        html=preview.read_text(encoding='utf-8')
        self.assertIn('data:image/png;base64,',html)
        self.assertNotIn('/*DATA*/',html)
        self.assertNotIn('/*SOURCES*/',html)
        self.assertEqual(stats['totalPins'], 2)
        self.assertLess(stats['maxGlueGapPx'], 1e-6)
        self.assertGreater(stats['chains'][1]['tipLagPx'], 2)
        code = """
const rig=require('./rig.json');require('./binding.js');
const assert=require('node:assert/strict');
const {solve}=L2DBinding.create(rig);
const {arm,edge,base}=solve({angleX:1,angleY:1}).layers;
const {grid:[nx,ny]}=rig.layers[0].mesh;
const joint=(x,y)=>arm.verts.slice(2*(x+y*(nx+1)),2*(x+y*(nx+1))+2);
const [sx,sy]=joint(nx/2,0), [ex,ey]=joint(nx,ny/2), [wx,wy]=joint(nx/2,ny);
assert.ok(Math.hypot(sx-100,sy-30)<1e-6);
assert.ok(wx>110 && wy<220);
const length=Math.hypot(50,100);
assert.ok(Math.abs(Math.hypot(ex-sx,ey-sy)-length)<1e-5);
assert.ok(Math.abs(Math.hypot(ex-wx,ey-wy)-length)<1e-5);
for(const [i,j] of rig.binding.skeleton.glues[0].pairs){
  const v=rig.layers[3].mesh.verts;
  assert.ok(Math.abs(edge.verts[i*2]-v[i*2]-.75)<1e-6);
  assert.ok(Math.abs(edge.verts[i*2]-base.verts[j*2])<1e-6);
}
"""
        subprocess.run(['node', '-e', code], cwd=self.root/'web', check=True, timeout=15)

    def test_reject_bad_pins_and_keep_build(self):
        self.build()
        path = self.root/'web/rig.json'
        saved = path.read_bytes()
        seam = self.config['skeleton']['glues'][0]
        for points in [[[.3, .95]], [[.2, .2], [.2, .2]], [[2, .4]]]:
            seam['points'] = points
            self.assertIn('error', self.build(2))
            self.assertEqual(saved, path.read_bytes())
        seam['points'] = [[.5, .25]]
        image = Image.new('RGBA', (60,120), 'red')
        image.putpixel((30,30), (0,0,0,0))
        image.save(self.root/'edge.png')
        self.assertIn('overlapping painted pixels', self.build(2))

    def test_opt_out_and_invalid_anchors(self):
        self.config['skeleton']['enabled'] = False
        self.assertEqual(self.build()['boneSegments'], {})
        self.assertNotIn('skeleton', json.loads((self.root/'web/rig.json').read_bytes())['binding'])
        self.config['skeleton']['enabled'] = True
        self.config['skeleton']['chains']['missing'] = {}
        self.assertIn('missing', self.build(2))


if __name__ == '__main__':
    unittest.main()
