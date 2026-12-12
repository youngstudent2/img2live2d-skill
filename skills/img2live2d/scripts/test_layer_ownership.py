"""Synthetic masks test the checker without shipping a character."""
import json
import tempfile
from pathlib import Path
import unittest
import numpy as np
from PIL import Image
from verify_layer_ownership import measure, verify


class Ownership(unittest.TestCase):
    def setUp(self):
        self.a = np.zeros((6,6,4),np.uint8)
        self.b = self.a.copy()
        self.a[:4,:,3] = 255
        self.b[0,:,3] = 255 # valid substrate
        self.m = np.zeros((6,6),np.uint8)
        self.m[0] = 1
        self.m[2] = 3
        self.m[5] = 2
        self.spec = dict(minAlpha=245,traceAlpha=12,limits=dict(missing=0,stray=0,duplicate=0))

    def test_legitimate_overlap(self):
        self.assertTrue(all(v['passed'] for v in measure(self.a,self.b,self.m,self.spec).values()))

    def test_equal_area_displacement_and_translucent_copy(self):
        self.a[0,1,3] = 0
        self.a[5,1,3] = 255
        self.b[2,4,3] = 26
        r = measure(self.a,self.b,self.m,self.spec)
        for k in self.spec['limits']:
            self.assertFalse(r[k]['passed'])
            self.assertEqual(r[k]['pixels'],1)
        self.assertEqual(r['duplicate']['box'],[4,2,5,3])

    def test_single_bad_frame_and_absent_frame(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            Image.fromarray(self.m).save(p/'mask.png')
            Image.fromarray(self.b).save(p/'other.png')
            frames=[]
            for i in range(3):
                a=self.a.copy()
                if i==1:a[5,2,3]=45
                Image.fromarray(a).save(p/f'{i}.png')
                frames.append(dict(id=i,owner=f'{i}.png',other='other.png',mask='mask.png'))
            spec=dict(self.spec,name='test',frames=frames,requiredFrames=[0,1,2])
            file=p/'manifest.json'
            file.write_text(json.dumps(dict(checks=[spec])))
            self.assertEqual([f['frame'] for f in verify(file)['failures']],[1])
            frames.pop()
            file.write_text(json.dumps(dict(checks=[spec])))
            with self.assertRaises(ValueError):
                verify(file)

    def test_empty_or_mismatched_mask(self):
        for m in (np.zeros_like(self.m),self.m[:2]):
            with self.assertRaises(ValueError):
                measure(self.a,self.b,m,self.spec)


if __name__=='__main__':
    unittest.main()
