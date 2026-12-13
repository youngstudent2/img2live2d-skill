"""Review integrity, label-only counterexample, and saved-motion cases."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1] / 'skills/img2live2d/scripts'
sys.path.insert(0,str(ROOT))
from review_pack import create, digest, validate_critics
from acceptance import verify_cases, verify_surfaces
from motion_coverage import evaluate
sys.path.pop(0)


def write(file, data):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(data), encoding='utf8')


class ReviewTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.project = p = Path(folder.name)
        self.qa = qa = p/'take'
        self.receipt = p/'receipt.json'
        self.cameras = ['close-up','full-body']
        write(p/'web/studio-build.json',{})
        write(p/'assets/master.png',{})
        build = digest(b'{}')
        d = qa/'motion-audit'
        write(d/'summary.json',dict(buildSha256=build,profileSha256='a',specSha256='b',coverage=dict(fps=24)))
        rows = {cam:[] for cam in self.cameras}
        for cam in rows:
            for i in range(2):
                file = cam+'/'+str(i)+'.webp'
                write(d/file,dict(i=i))
                rows[cam].append(dict(index=i,time=i/24,file=file,fileSha256=digest((d/file).read_bytes())))
        write(d/'frames.json',rows)
        write(d/'matrix.json',dict(buildSha256=build,fps=24,cameras=rows))
        info = create(p,qa,p/'packet')
        self.record = dict(**info,mode='blind',decision='pass',openFindings=[],reviewer='B',reviewerType='agent',
                           session='independent',playback={cam:{k:dict(first=0,last=3,frame=1,
                           observation=f'{cam} simulated {k}',durationsMs=[ms]*4)
                           for k,ms in [('1x',42),('0.25x',167)]} for cam in self.cameras})

    def accept(self,record):
        write(self.receipt,record)
        return validate_critics(self.project,self.qa,[self.receipt],'A',1)

    def test_receipts(self):
        self.assertEqual(self.accept(self.record),1)
        for change in (dict(reviewer='a'),dict(mode='targeted'),dict(decision='revise'),dict(openFindings=['seam']),
                       dict(packetSha256='stale'),dict(ticket='../bad'),dict(buildSha256='old')):
            with self.assertRaises(ValueError):
                self.accept({**self.record,**change})
        with self.assertRaises(ValueError):
            validate_critics(self.project,self.qa,[],'A',1)
        write(self.receipt,self.record)
        with self.assertRaises(ValueError):
            validate_critics(self.project,self.qa,[self.receipt,self.receipt],'A',2)

    def test_mislabeled_speed_and_missing_frames(self):
        for change in (dict(durationsMs=[42]*4),dict(durationsMs=[167]*3),dict(first=1),dict(last=5),
                       dict(durationsMs=[0,167,167,334]),dict(observation='ok'),dict(frame=99)):
            r=copy.deepcopy(self.record)
            r['playback']['close-up']['0.25x'].update(change)
            with self.assertRaises(ValueError):
                self.accept(r)

    def test_surface_disposition(self):
        groups={'test':dict(rule='neck-edge',layer='collar',samples={'motion/full-body':[dict(first=5,end=7)]})}
        response={'decision':'intentional','reason':'Simulated clothing edge','frame':6,'track':'motion/full-body'}
        verify_surfaces(groups,{'surfaceDecisions':{'test':response}})
        for change in (dict(decision='pending'),dict(frame=1),dict(track='other')):
            with self.assertRaises(ValueError):
                verify_surfaces(groups,{'surfaceDecisions':{'test':{**response,**change}}})

    def test_no_relabeling(self):
        # Only the expression labels change. All movement is head rotation.
        names=['neutral','smile','blink']
        frames=[]
        for i in range(132):
            name=names[[0,1,0,2,1,2,0][min(i//4,6)]]
            frames.append(dict(index=i,time=i/24,cameras={'face':dict(imageHash=str(i))},
                               input=dict(expression=name,angleX=(-1)**i*30),motionHash=str(i)))
        spec=dict(expressions=dict(names=names,count=3),qaGate=dict(directedPairTransitions=True,fps=24),
                  motionRange=dict(yawDeg=30))
        self.assertFalse(evaluate([dict(frames=frames,fps=24,passed=True)],spec)['passed'])

    def test_case_padding_is_context(self):
        source=self.project/'qa/regressions/eye'
        out=self.qa/'retest'
        frames,checks=[],[]
        for i,owner in enumerate(['iris','lid','iris']):
            write(source/'before'/f'{i}.webp',{})
            write(out/'eye/after'/f'{i}.webp',{})
            frames.append(dict(index=i,file=f'{i}.webp',fileSha256=digest(b'{}')))
            checks.append(dict(index=i,failed=[],asserted=i==1,hits=[dict(point=[1,1],owner=owner)],imageSha256=digest(b'{}')))
        write(source/'case.json',dict(index=1,frames=frames,rule='forbid',layers=['iris'],points=[[1,1]]))
        case=dict(name='eye',passed=True,caseSha256=digest((source/'case.json').read_bytes()),checks=checks)
        report=dict(cases=[case],buildSha256='fixture',passed=True)
        write(out/'summary.json',report)
        self.assertEqual(verify_cases(self.project,self.qa,'fixture'),1)
        checks[1]['hits'][0]['owner']='iris'
        write(out/'summary.json',report)
        with self.assertRaises(ValueError):
            verify_cases(self.project,self.qa,'fixture')
        with self.assertRaises(ValueError):
            verify_cases(self.project,self.qa,'wrong-build')
