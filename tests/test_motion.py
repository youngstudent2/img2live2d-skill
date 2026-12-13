"""End-to-end coverage using distinct solved poses of the tiny test rig, never the demo."""
import json
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory
import unittest

SKILL = Path(__file__).resolve().parents[1] / 'skills/img2live2d'
CLI = SKILL / 'scripts/l2d.mjs'
RIG = SKILL / 'fixtures/mini-rig'
CAMERAS = ('close-up', 'full-body')


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, data):
    path.write_text(json.dumps(data),encoding='utf-8')


def circuit(n):
    # Euler tour of the directed complete graph. No two clips are joined implicitly.
    edges = [[j for j in range(n) if i != j] for i in range(n)]
    stack, path = [0], []
    while stack:
        if edges[stack[-1]]:
            stack.append(edges[stack[-1]].pop())
        else:
            path.append(stack.pop())
    return path[::-1]


class TestMotion(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        profile = read(RIG/'qa_profile.json')
        self.profile = self.tmp/'profile.json'
        write(self.profile,dict(schemaVersion=1,zones=[],
              cameras=[dict(profile['cameras'][-1],id=k,spanPx=52+i*20) for i,k in enumerate(CAMERAS)],
              joints=[dict(profile['joints'][-1],id='seam-'+k,cameraId=k) for k in CAMERAS]))
        self.poses = read(RIG/'trajectory.json')['frames']
        self.spec = self.tmp/'rig_spec.json'

    def cli(self,*args,code=0):
        p=run(['node',CLI,*args],cwd=self.tmp,text=True,encoding='utf-8',capture_output=True)
        self.assertEqual(p.returncode,code,p.stderr[-600:]+' '+p.stdout[-600:])
        return p

    def plan(self,n,tier='T3'):
        self.cli('plan','--image',RIG/'master.png','--tier',tier,'--expressions',
                 ','.join(f'p{x:02d}' for x in range(n)),'--out',self.tmp)

    def track(self,seq):
        # An explicit input log distinct from the solved geometry.
        frames,inputs=[],[]
        for x in seq:
            sign=1 if x%2 else -1
            for _ in range(2):
                frames.append(self.poses[x])
                inputs.append(dict(expression=f'p{x:02d}',angleX=42*sign,angleY=38*sign,angleZ=34*sign))
        return dict(frames=frames,inputs=inputs,fps=24,frameCount=len(frames))

    def audit(self,track,folder,code=0):
        write(self.tmp/'track.json',track)
        self.cli('motion-audit','--spec',self.spec,'--rig',RIG/'rig_v3.json','--profile',self.profile,
                 '--trajectory','track.json','--mode','transitions','--out',folder,code=code)
        return read(self.tmp/folder/'coverage.json')

    def test_all_480_real_camera_observations(self):
        self.plan(16)
        report=self.audit(self.track(circuit(16)),'all')
        self.assertEqual(report['frames'],482)
        self.assertEqual(set(report['cameras']),set(CAMERAS))
        for cam in report['cameras'].values():
            self.assertEqual(cam['observedPairs'],240)
            self.assertFalse(cam['missingPairs'])
            self.assertTrue(all(v['passed'] for v in cam['angles'].values()))

    def test_top_tier_requires_the_full_stop(self):
        self.plan(2, 'T6')
        track = self.track([0,1,0])
        # The 42/38/34-degree T3 recording is short of the new T4–T6 limits.
        short = self.audit(track, 'short-turn', code=1)
        self.assertFalse(short['cameras']['close-up']['angles']['angleX']['passed'])
        for sample in track['inputs']:
            sign = 1 if sample['angleX'] > 0 else -1
            sample.update(angleX=45*sign, angleY=40*sign, angleZ=38*sign)
        self.assertTrue(self.audit(track, 'full-turn')['passed'])

    def test_partial_clips_and_model_identity(self):
        self.plan(2)
        a=self.audit(self.track([0,1]),'a',code=1)
        self.assertEqual(a['cameras']['close-up']['missingPairs'],[['p01','p00']])
        summary=read(self.tmp/'a/summary.json')
        self.assertTrue(summary['rulesPassed'])
        self.assertFalse(summary['passed'])
        self.cli('replay','--recording','a','--out','copy',code=1)
        self.assertTrue(read(self.tmp/'copy/replay.json')['matchesRecording'])
        self.assertFalse(read(self.tmp/'copy/summary.json')['passed'])
        self.audit(self.track([1,0]),'b',code=1)
        prefix=['coverage','--spec',self.spec,'--summary','a','--summary']
        self.cli(*prefix,'a',code=1)  # End p01 and next start p00 do not constitute a switch.
        self.cli(*prefix,'b')
        summary['modelHash']='different-rig'
        write(self.tmp/'other.json',summary)
        self.assertIn('modelHash',self.cli(*prefix,'other.json',code=2).stderr)

    def test_missing_angles_and_fake_switches(self):
        self.plan(3)
        track=self.track(circuit(3))
        for i,inputs in enumerate(track['inputs']):
            inputs['angleY']=0
            if inputs['expression']=='p02':
                track['frames'][i]=self.poses[0]
        cam=self.audit(track,'missing',code=1)['cameras']['full-body']
        self.assertFalse(cam['angles']['angleY']['passed'])
        self.assertIn(['p00','p02'],cam['missingPairs'])

    def test_exact_replay_of_failing_frame(self):
        track=read(RIG/'trajectory.json')
        track['frames'][6]['layers']['tail_tip']['visible']=False
        write(self.tmp/'raw.json',track)
        self.cli('record','--rig',RIG/'rig_v3.json','--profile',self.profile,
                 '--trajectory','raw.json','--out','take',code=1)
        self.cli('replay','--recording','take','--out','replayed',code=1)
        replay=read(self.tmp/'replayed/replay.json')
        self.assertTrue(replay['matchesRecording'])
        self.assertEqual(replay['failingFrames'],[6])
        self.assertFalse(replay['passed'])


if __name__ == '__main__':
    unittest.main()
