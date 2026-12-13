"""Regression tests for Studio degree/normalized replay, both cameras and evidence identity."""
from copy import deepcopy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / 'skills' / 'img2live2d'
FIXTURE = ROOT/'tests'/'mini-rig'
sys.path.insert(0, str(SKILL/'scripts'))
from track_bridge import (CAMERAS, FORMAT, UNITS, checksum, read, studio_inputs, validate_sweep)


def write(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False),encoding='utf-8')


def hash_mesh(layers, angle):
    """Reference 1/256-pixel browser hash for one animated layer and a fixed belt."""
    h = 2166136261
    for n,layer in enumerate(layers):
        if layer.get('visible') is False:
            continue
        for i,value in enumerate(layer['mesh']['verts']):
            offset = angle*3 if n==0 and i%2==0 else 0
            h = ((h^round((value+offset)*256))*16777619)&0xffffffff
    return format(h,'x')


class TestStudioTracks(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='Studio track ')
        self.addCleanup(tmp.cleanup)
        self.project = Path(tmp.name)
        self.qa = self.project/'qa'
        self.capture = self.qa/'motion-audit'
        self.capture.mkdir(parents=True)
        self.source = self.capture/'trajectory.json'
        self.web = self.project/'web'
        self.web.mkdir()
        self.rig = self.web/'rig.json'
        self.profile = self.project/'qa_profile.json'
        data = read(FIXTURE/'rig_v3.json')
        data['motionRange'] = dict(yawDeg=30,pitchDeg=25,rollDeg=25)
        data['layers'] = data['layers'][:3]
        data['layers'][0]['drive'] = dict(angleX=[3,0])
        data['layers'][2]['visible'] = False
        write(self.rig,data)
        for f in ('binding.js','studio.js'):
            shutil.copyfile(SKILL/'templates'/'web-studio'/f,self.web/f)
        shutil.copyfile(FIXTURE/'atlas_0.png',self.web/'atlas_0.png')
        build = self.web/'studio-build.json'
        write(build,dict(format="img2live2d-web/1",files={f.name:checksum(f) for f in self.web.iterdir()}))

        cams, zones = [], []
        for i,cam in enumerate(CAMERAS):
            span = 64+i*16
            layer = data['layers'][1]['id']
            cams.append(dict(id=cam,label=cam,anchor=dict(layerId=layer,localUV=[.5,.5]),
                             spanPx=span,width=span,height=span))
            zones.append(dict(id=cam,label=cam,type='must_cover',cameraId=cam,anchorLayerId=layer,
                              localPoly=[[.25,.35],[.75,.35],[.75,.65],[.25,.65]]))
        write(self.profile,dict(schemaVersion=1,cameras=cams,zones=zones,joints=[]))
        self.track = dict(format=FORMAT,frameCount=3,fps=24,units=UNITS.copy(),cameras=CAMERAS.copy(),
                          range=data['motionRange'],buildSha256=checksum(build),rigSha256=checksum(self.rig),
                          inputs=[],frames=[])
        self.rows = {cam:[] for cam in CAMERAS}
        for i,angle in enumerate((-.5,0,1)):
            pose = dict(expression="neutral",angleX=angle,angleY=.25,angleZ=-.5,lagX=0,lagY=0)
            inp = dict(expression="neutral",angleX=angle*30,angleY=6.25,angleZ=-12.5)
            self.track['frames'].append(dict(index=i,time=i/24,label="neutral",pose=pose))
            self.track['inputs'].append(inp)
            for cam in CAMERAS:
                self.rows[cam].append(dict(index=i,time=i/24,normalized=pose,input=inp,pointer=[i/3,.5],
                                           motionHash=hash_mesh(data['layers'],angle),
                                           fileSha256=str(i)*64,imageHash=str(i)))
        self.write_recording()

    def write_recording(self):
        write(self.capture/'frames.json',self.rows)
        self.track['framesSha256'] = checksum(self.capture/'frames.json')
        write(self.source,self.track)

    def sweep(self,mode='transitions',expected=0,folder=None):
        out = self.qa/(folder or mode)
        proc = subprocess.run(['node',SKILL/'scripts'/'l2d.mjs','sweep','--rig',self.rig,'--profile',self.profile,
                               '--trajectory',self.source,'--mode',mode,'--out',out,'--compact'],
                              text=True,encoding='utf-8',capture_output=True,timeout=60,
                              env={**os.environ,'L2D_PYTHON':sys.executable})
        self.assertEqual(proc.returncode,expected,proc.stdout+proc.stderr)
        if expected==2:
            self.assertFalse((out/'summary.json').exists())
            return proc.stderr
        return read(out/'summary.json')

    def test_replay_uses_recorded_units_and_deduplicates_modes(self):
        report = self.sweep()
        self.assertEqual(validate_sweep(self.project,self.qa,report),report['traceHash'])
        self.assertTrue(report['studioTrack']['complete'])
        self.assertEqual(report['frames'][0]['input']['angleX'],-15)
        self.assertEqual(report['frames'][0]['input']['normalized']['angleX'],-.5)
        self.assertEqual(report['distinctMotionFrames'],3)
        self.assertEqual(report['traceHash'],self.sweep('seams')['traceHash'])
        for mutate in (lambda f:f['cameras'].pop('full-body'),lambda f:f['results'].pop(),
                       lambda f:f.update(studioMotionHash="no"),lambda f:f.update(index=0),
                       lambda f:f.update(frameHash="stale")):
            altered = deepcopy(report)
            mutate(altered['frames'][1])
            with self.assertRaises(ValueError):
                validate_sweep(self.project,self.qa,altered)
        stale = deepcopy(report)
        stale['frames'].pop()
        with self.assertRaisesRegex(ValueError,'clock'):
            validate_sweep(self.project,self.qa,stale)
        for key in ('rendererHash','profileHash','traceHash'):
            altered = {**report,key:'stale'}
            with self.subTest(key=key),self.assertRaises(ValueError):
                validate_sweep(self.project,self.qa,altered)

    def test_frozen_solved_recording_replays_without_original_web(self):
        out = self.qa/'frozen'
        def cli(*args):
            run = subprocess.run(['node',SKILL/'scripts'/'l2d.mjs',*args],
                                 capture_output=True,encoding='utf-8',timeout=60,
                                 env={**os.environ,'L2D_PYTHON':sys.executable})
            self.assertEqual(run.returncode,0,run.stdout+run.stderr)
            return json.loads(run.stdout)
        cli('record','--rig',self.rig,'--profile',self.profile,'--trajectory',self.source,
            '--mode','transitions','--out',out)
        self.web.rename(self.project/'offline')
        self.capture.rename(self.qa/'archived')
        result = cli('replay','--recording',out,'--out',self.qa/'replay')
        self.assertTrue(result['matchesRecording'])
        self.assertEqual(result['frames'],3)

    def test_legacy_replays_but_cannot_certify(self):
        old = dict(inputs=self.track['inputs'],fps=24,
                   frames=[dict(pose=r['pose'],label=r['label']) for r in self.track['frames']])
        write(self.source,old)
        report = self.sweep()
        self.assertFalse(report['studioTrack']['complete'])
        self.assertIn('warning',report['studioTrack'])
        with self.assertRaisesRegex(ValueError,'Legacy'):
            validate_sweep(self.project,self.qa,report)

    def test_clock_units_and_camera_identity(self):
        for change,reason in [
            (lambda x:x.update(frameCount=2),'frameCount'),(lambda x:x.update(fps=30),'timestamp'),
            (lambda x:x['frames'][1].update(time=0),'timestamp'),
            (lambda x:x['frames'][1].pop('index'),'index 1'),
            (lambda x:x.update(buildSha256='stale'),'buildSha256'),
            (lambda x:x['units'].update(inputAngles='normalized'),'units'),
            (lambda x:x['inputs'][1].update(angleX=1),'frame 1'),
            (lambda x:x.update(framesSha256='stale'),'digest'),
            (lambda x:x.update(cameras=['full-body']),'cameras')]:
            bad = deepcopy(self.track)
            change(bad)
            with self.subTest(reason=reason),self.assertRaisesRegex(ValueError,reason):
                studio_inputs(bad,self.source,self.rig)
        self.rows['close-up'][1]['normalized'] = dict(self.rows['close-up'][1]['normalized'],blink=1)
        self.write_recording()
        with self.assertRaisesRegex(ValueError,'close-up at frame 1'):
            studio_inputs(self.track,self.source,self.rig)

    def test_pose_mismatch_and_changed_atlas_stop_before_pass(self):
        for cam in CAMERAS:
            self.rows[cam][1]['motionHash'] = 'wrong'
        self.write_recording()
        self.assertIn('mesh differs at frame 1',self.sweep(expected=2))
        with (self.web/'atlas_0.png').open('ab') as f:
            f.write(b'bad')
        with self.assertRaisesRegex(ValueError,'atlas_0'):
            studio_inputs(self.track,self.source,self.rig)


if __name__=='__main__':
    unittest.main()
