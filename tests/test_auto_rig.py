"""Alpha extraction, normalized overrides and skin weights on synthetic cutouts."""
from pathlib import Path
import sys
import unittest

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"))
from auto_rig import build_skeleton


def cutout(role="hair", size=(25, 170), offset=(30, 60), **props):
    x, y = offset
    w, h = size
    grid = np.mgrid[0:1:17j, 0:1:17j].reshape(2, -1)[::-1].T
    verts = (grid*[w,h]+offset).ravel().tolist()
    return dict(id="subject", role=role, bbox=[x,y,w,h], mesh={"verts": verts}, **props)


class AutoRig(unittest.TestCase):
    def compile(self, layer, image=None, options=None, context=()):
        self.warnings = []
        cfg = {} if options is None else {"skeleton": {"chains": {"subject": options}}}

        def source(_):
            self.assertIsNotNone(image, "Unexpected request for pixels")
            return image

        return build_skeleton([layer, *context], source, cfg, self.warnings)["chains"]

    def test_straight_strand(self):
        image = Image.new("RGBA", (25,170), "navy")
        chain, = self.compile(cutout(), image)
        self.assertFalse(self.warnings)
        self.assertEqual(self.compile(cutout(), image), [chain])
        self.assertEqual(chain["kind"], "hair")
        self.assertEqual(len(chain["points"]), 5)
        self.assertLess(chain["points"][0][1], 80)
        self.assertGreater(chain["points"][-1][1], 210)
        self.assertEqual(len(chain["weights"]), 17*17)
        blend = np.asarray(chain["weights"])
        self.assertTrue((blend[:,1] == blend[:,0]+1).all())
        self.assertTrue(((blend[:,2] >= 0) & (blend[:,2] <= 1)).all())
        f = (blend[:,0]+blend[:,2]).reshape(17,17)
        self.assertTrue((f[0] == 0).all())
        self.assertTrue((f[-1] == 3).all())
        self.assertTrue((np.diff(f, axis=0) >= 0).all())
        self.assertLess(np.max(np.diff(f, axis=0)), .5)

    def test_curve_and_authored_pivot(self):
        image = Image.new("RGBA", (100,150))
        ImageDraw.Draw(image).line([(20,0),(20,70),(27,95),(40,110),(75,120),(94,130)],
                                   "red", width=14, joint="curve")
        image = image.crop(image.getbbox())
        layer = cutout("tail", image.size, drive={"pivot": [105,188]})
        chain, = self.compile(layer, image)
        self.assertEqual(len(chain["points"]), 9)
        self.assertEqual(chain["points"][0], [105,188])
        self.assertLess(chain["points"][-1][1], 80)
        for x,y in chain["points"]:
            self.assertGreater(image.getpixel((int(x-30),int(y-60)))[3], 0)
        other, = self.compile(layer, image, {"root": [.1,0], "segments": 6})
        self.assertEqual(len(other["points"]), 7)
        self.assertAlmostEqual(other["points"][0][0], 30+.1*image.width)
        self.assertEqual(other["points"][0][1], 60)

    def test_above_face_grows_upward(self):
        face = dict(id="face", role="face", bbox=[0, 220, 100, 100])
        chain, = self.compile(cutout(), Image.new("RGBA", (25,170), "black"), context=[face])
        self.assertGreater(chain["points"][0][1], chain["points"][-1][1])

    def test_ambiguous_plates(self):
        two = Image.new("RGBA", (36, 160), "navy")
        ImageDraw.Draw(two).rectangle((12,0,24,159), fill=(0,0,0,0))
        fork = Image.new("RGBA", (216,168))
        draw = ImageDraw.Draw(fork)
        draw.line([(108,0),(108,58),(24,143)], "blue", width=18, joint="curve")
        draw.line([(108,58),(192,143)], "blue", width=18, joint="curve")
        for image in (two, fork.crop(fork.getbbox()), Image.new("RGBA", (100,100), "red")):
            layer = cutout(size=image.size)
            self.assertFalse(self.compile(layer, image))
            self.assertIn("subject", self.warnings[0])
            with self.assertRaisesRegex(ValueError, "Cannot infer"):
                self.compile(layer, image, {"kind":"hair"})
            self.assertFalse(self.compile(layer, options=False))

    def test_ribbon_and_coarse_mesh_fallback(self):
        plate = cutout("custom")
        chain, = self.compile(plate, Image.new("RGBA", (25,170), "red"), {"kind": "ribbon"})
        self.assertEqual(len(chain["points"]), 4)
        quad = cutout()
        quad["mesh"]["verts"] = [30,60, 55,60, 55,230, 30,230]
        self.assertFalse(self.compile(quad))
        with self.assertRaisesRegex(ValueError, "Subdivide"):
            self.compile(quad, options={})

    def test_explicit_arm(self):
        arm = {"kind":"arm", "points":[[0,0],[.5,.5],[1,0]], "strength":.6}
        chain, = self.compile(cutout("body"), options=arm)
        self.assertEqual(chain["points"], [[30,60],[42.5,145],[55,60]])
        self.assertEqual(chain["strength"], .6)
        self.assertAlmostEqual(chain["weights"][17*8+8][2], .5, places=5)
        self.assertFalse(self.compile(cutout("body")))
        self.assertFalse(build_skeleton([cutout()], None, {"skeleton":{"enabled":False}}, [])["chains"])

    def test_bad_configuration(self):
        for config in [{"kind":"arm", "segments":3}, {"kind":"mystery"}, {"segments":True},
                       {"strength":float("nan")}, {"points":None}, {"root":[1,-1]},
                       {"points":[[0,0],[.5,1],[.5,1]]}, {"segments":17}, {"typo":1}]:
            with self.subTest(config=config), self.assertRaises(ValueError):
                self.compile(cutout(), options=config)
        with self.assertRaisesRegex(ValueError, "missing"):
            build_skeleton([], None, {"skeleton":{"chains":{"missing":{}}}}, [])


if __name__ == "__main__":
    unittest.main()
