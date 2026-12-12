"""Run with python tests/test_sweep_faults.py. No Studio, network or artwork required."""
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'skills/img2live2d/scripts/l2d.mjs'
FIXTURE = ROOT / 'tests/mini-rig'


def read(path):
    return json.loads(path.read_bytes())


class SweepFaults(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='sweep-faults-')
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.rig = self.work/'rig_v3.json'
        for name in ('rig_v3.json', 'atlas_0.png'):
            shutil.copyfile(FIXTURE/name, self.work/name)
        self.track = read(FIXTURE/'trajectory.json')
        self.profile = read(FIXTURE/'qa_profile.json')
        self.joint = self.profile['joints'][0]
        self.count = 0

    def sweep(self, expected, *, base=None, mode='seams', error=None):
        self.count += 1
        out = self.work / f'review-{self.count}'
        for name, data in [('qa_profile', self.profile), ('trajectory', self.track)]:
            (self.work/f'{name}.json').write_text(json.dumps(data), encoding='utf-8')
        cmd = ['node', str(CLI), 'sweep', '--rig', str(self.rig), '--profile', 'qa_profile.json',
               '--mode', mode, '--out', str(out)]
        if base:
            cmd.extend(['--baseline',str(base)])
        run = subprocess.run(cmd, cwd=self.work, env={**os.environ,'L2D_PYTHON':sys.executable},
                             capture_output=True, text=True, encoding='utf-8', timeout=60)
        self.assertEqual(run.returncode, expected, run.stdout+run.stderr)
        if error:
            self.assertIn(error, run.stderr)
            self.assertFalse((out/'summary.json').exists())
            return
        self.assertTrue((out/'report/index.html').is_file())
        summary = read(out/'summary.json')
        self.assertEqual(summary['passed'], expected==0)
        return out, summary

    def test_hidden_tip_on_moving_joint(self):
        self.track['frames'][6]['layers']['tail_tip']['visible'] = False
        self.track['frames'][12]['layers']['tail_tip']['opacity'] = 0
        _, result = self.sweep(1)
        self.assertEqual(result['failingFrames'], [6,12])
        for i, why in [(6,'B.hidden'),(12,'B.transparent')]:
            joint = result['frames'][i]['results'][-1]
            self.assertEqual(joint['failures'], [why])
            self.assertEqual(joint['sides']['B']['pixels'], 0)
            self.assertEqual(joint['gapPixels'], 0)  # The base fills the composite.
        self.joint['allowHidden'] = [dict(side='B',frames=[6],reason='Fold behind body')]
        _, result = self.sweep(1)
        self.assertEqual(result['failingFrames'], [12])
        self.joint['allowHidden'][0]['frames'].append(12)
        _, result = self.sweep(0)
        self.assertEqual(result['frames'][6]['results'][-1]['sides']['B']['exemption'], 'Fold behind body')
        self.track['frames'][6]['layers']['tail_base']['visible'] = False
        _, result = self.sweep(1)
        self.assertEqual(result['failingFrames'], [6])
        self.assertIn('A.hidden', result['checks']['tail-seam']['worst']['failures'])

    def test_only_near_anchor_pixels_are_removed(self):
        # The distal part of the tip is still opaque. The base covers the anchor.
        tip = next(l for l in read(self.rig)['layers'] if l['id']=='tail_tip')
        with Image.open(self.work/'atlas_0.png') as src:
            atlas = src.copy()
        u,v = tip['mesh']['uvs'][:2]
        x,y = round(u*atlas.width),round(v*atlas.height)
        atlas.paste((0,0,0,0),(x,y,x+7,y+12))
        atlas.save(self.work/'atlas_0.png')
        self.track['frames'] = [{}]
        _, result = self.sweep(1)
        self.assertEqual(result['checks']['tail-seam']['worst']['failures'], ['B.transparent'])

    def test_consecutive_position_scale_and_alpha(self):
        self.joint.update(maxStepPx=8, maxScaleChange=.3, maxAlphaChange=50)
        self.sweep(0)  # continuous swing, including rotation and reversal
        verts = [91+(v-91)*2 if i%2==0 else 88+(v-88)*2 for i,v in
                 enumerate(self.track['frames'][0]['layers']['tail_tip']['verts'])]
        jump = {name:{'offset':[10,0]} for name in ('tail_tip','tail_base')}
        self.track['frames'] = [{}, {'layers':jump}, {}, {'layers':{'tail_tip':{'verts':verts}}},
                                {}, {'layers':{'tail_tip':{'opacity':.5}}},{}]
        _, result = self.sweep(1)
        self.assertEqual(result['failingFrames'],list(range(1,7)))
        for i, metric in [(1,'B.stepPx'),(3,'B.scaleChange'),(5,'B.alphaChange')]:
            for n in [i,i+1]:
                self.assertIn(metric,result['frames'][n]['results'][-1]['failures'])

    def test_rejects_missing_frames_and_false_transitions(self):
        self.track = dict(fps=30,frameCount=3,frames=[dict(index=i,time=i/30,label=str(i)) for i in range(3)])
        self.sweep(2,mode='transitions',error='changing actions')
        self.track['inputs'] = [dict(angleX=i) for i in range(3)]
        self.sweep(2,mode='transitions',error='static')
        self.track['frames'][1]['index'] = 2
        self.sweep(2,error='out-of-order')
        self.track['frames'][1].update(index=1,time=0)
        self.sweep(2,error='timestamp')
        self.track['frames'].pop()
        self.sweep(2,error='frameCount')

    def test_clock_alone_does_not_identify_actions_or_renderer(self):
        base,result = self.sweep(0)
        f = result['frames'][3]
        self.assertEqual(len(f['cameras']['tail']['imageHash']),64)
        self.assertNotEqual(f['motionHash'],result['frames'][0]['motionHash'])
        original = copy.deepcopy(self.track)
        self.track['frames'] = [{} for _ in original['frames']]
        self.sweep(2,base=base,error='actions differ')
        self.track = original
        for key,value in [('renderer','webgl'),('rendererHash','0'*64)]:
            (base/'summary.json').write_text(json.dumps({**result,key:value}),encoding='utf-8')
            self.sweep(2,base=base,error='renderer differs')

    def test_compare_inputs_independently_of_candidate_geometry(self):
        self.track['frames'] = self.track['frames'][:4]
        self.track['inputs'] = [dict(angleX=i) for i in range(4)]
        base,old = self.sweep(0,mode='transitions')
        self.assertEqual(old['frames'][2]['input'],{'angleX':2})
        self.track['frames'][2]['layers']['tail_tip']['offset'] = [9,0]
        _, result = self.sweep(1,mode='transitions',base=base)
        self.assertEqual(result['failingFrames'], [2])
        self.assertNotEqual(old['frames'][2]['motionHash'],result['frames'][2]['motionHash'])
        self.track['inputs'].reverse()
        self.sweep(2,mode='transitions',base=base,error='actions differ')

    def test_exemptions_require_a_reason_and_valid_frame(self):
        self.joint['allowHidden'] = [dict(side='A',frames=[0],reason='   ')]
        self.sweep(2,error='requires a reason')
        self.joint['allowHidden'][0].update(frames=[28],reason='Out of bounds')
        self.sweep(2,error='outside trajectory')


if __name__=='__main__':
    unittest.main()
