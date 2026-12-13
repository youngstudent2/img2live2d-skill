"""Closed plates, manual smile control, legacy compatibility and one-sided visibility."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import numpy as np
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"
sys.path.insert(0, str(SCRIPTS))
from project import pack, drive_for
from layer_binding import lid_plate, rest_composite, recover_face_edges
sys.path.pop(0)


class EyelidTests(unittest.TestCase):
    def test_rest_image_clips_iris_without_baking_closed_lid_or_mouth(self):
        rows = [dict(id=k, role=k, visible=True, opacity=1, bbox=[x, 0, w, 3], clipBy=clip)
                for k, x, w, clip in [('sclera', 2, 3, None), ('iris', 0, 4, 'sclera'),
                                     ('lid', 0, 6, None), ('cavity', 0, 6, None)]]
        colors = {'sclera': 'white', 'iris': 'navy', 'lid': 'black', 'cavity': 'red'}
        plates = {r['id']: Image.new('RGBA', r['bbox'][2:], colors[r['id']]) for r in rows}
        image = rest_composite((6, 3), rows, lambda r: plates[r['id']])
        self.assertEqual(image.getpixel((0, 0))[3], 0)
        self.assertEqual(image.getpixel((2, 0)), (0, 0, 128, 255))
        self.assertEqual(image.getpixel((4, 0)), (255, 255, 255, 255))
        self.assertEqual(plates['iris'].getpixel((0, 0))[3], 255)
        brow = dict(id='brow', role='brow', bbox=[10, 10, 20, 10])
        overrides = {}
        recover_face_edges([brow], None, overrides)
        self.assertFalse(overrides)
        self.assertEqual(brow['bbox'], [10, 10, 20, 10])

    def test_outer_ink_and_mirror(self):
        tone = np.array([42., 22., 47.])
        left = np.asarray(lid_plate(tone, "L", 120, 80))
        right = np.asarray(lid_plate(tone, "R", 120, 80))
        np.testing.assert_array_equal(left, right[:, ::-1])
        ink = left[:, :, 3] > 128
        h, w = ink.shape
        starts = (~ink[:-1] & ink[1:]).sum(axis=0)
        self.assertGreater((starts[:w//3] > 1).sum(), 3)
        self.assertGreater(ink[:, w//2].sum(), ink[:, -3].sum())
        self.assertGreater(ink[:, w//2].sum(), h*.06)

    def test_opt_in_drive(self):
        for role, value in [("body", .2), ("lid", -.2), ("lid", .6), ("lid", True)]:
            with self.assertRaises(ValueError):
                drive_for(dict(id="x", role=role, drive={"lidSmile": value}))

    def test_authored_and_procedural_closure(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            layers = []

            def add(key, role, x, y, w, h, color, **opts):
                file = key+".png"
                Image.new("RGBA", (w, h), color).save(root/file)
                layers.append(dict(id=key, role=role, x=x, y=y, file=file, **opts))

            add("skin", "face", 20, 18, 180, 148, "bisque")
            for side, x in (("L", 48), ("R", 130)):
                add("white"+side, "sclera", x, 57, 40, 32, "white", side=side)
                add("disc"+side, "iris", x+5, 57, 30, 30, "navy", side=side)
                add("edge"+side, "lash", x, 56, 40, 4, "maroon", side=side)
            add("paint", "lid", 46, 70, 42, 7, "purple", side="L", drive={"lidSmile": .4})
            source = dict(width=220, height=188, layers=layers, coverageMaster=False)
            sys.path.insert(0, str(SCRIPTS))
            try:
                rig = pack(root, root, source, 2048)
            finally:
                sys.path.pop(0)
            eye = rig["binding"]["eyes"]
            self.assertEqual(eye["L"]["lid"], "paint")
            self.assertTrue(eye["R"]["lid"].startswith("auto_lid_"))
            layer = next(l for l in rig["layers"] if l["id"] == "paint")
            self.assertTrue(layer["visible"])
            self.assertFalse(layer["defaultVisible"])
            self.assertNotIn("generated", layer)
            rig["motionRange"] = dict(yawDeg=30, pitchDeg=25, rollDeg=25)
            node = r"""
const assert=require('node:assert/strict');
const rig=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
require('../templates/web-studio/binding.js');
const {solve}=L2DBinding.create(rig);
const neutral=solve({}).layers;
assert.equal(neutral.paint.visible,false);
const blink=solve({blink:1}).layers;
const original=rig.layers.find(l=>l.id==='paint').mesh.verts;
const wink=solve({blinkL:1,blinkR:0,smile:1}).layers;
const close=(a,b)=>assert(Math.abs(a-b)<1e-5);
blink.paint.verts.forEach((v,i)=>close(v,original[i]));
close(wink.paint.verts[1],original[1]);
close(wink.paint.verts[25],original[25]-.4*32);
close(wink.paint.verts[49],original[49]);
assert(wink.discR.visible&&!wink.discL.visible&&!wink.edgeL.visible&&wink.paint.visible);
for(const t of [.5,.55,.6,.63,.67,.72,.76,.85,1]){
  const s=solve({blink:t}).layers;
  assert(s.paint.opacity+s.edgeL.opacity>.85);
  if(t>=.72)assert(!s.edgeL.visible && s.paint.visible);
}
// Removing the opt-in parameter must leave a painted stroke in its authored position.
delete rig.binding.eyes.L.seal;
const still=L2DBinding.create(rig).solve({blink:1,smile:1}).layers.paint;
still.verts.forEach((v,i)=>close(v,original[i]));
"""
            subprocess.run(["node", "-e", node], cwd=SCRIPTS, text=True, input=json.dumps(rig), check=True)


if __name__ == "__main__":
    unittest.main()
