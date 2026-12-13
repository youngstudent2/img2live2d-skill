"""Synthetic moving contacts exercise rest discovery, review hints and real profile validation."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"
sys.path.insert(0, str(SCRIPTS))
from artmesh import Rig
from inspect_layers import ownership
from surface_plan import surface_plan


def save(path, obj):
    path.write_text(json.dumps(obj), encoding="utf8")


class SurfaceTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.p = p = Path(temp.name)
        self.web = web = p / "web"
        web.mkdir()
        layers = []
        for key, role, a, b, color in (("back", "hair", 0, 64, "blue"),
                                        ("front", "face", 22, 43, "red")):
            d = b - a
            layer = dict(id=key, role=role, atlas=len(layers), bbox=[a, a, d, d],
                         mesh=dict(verts=[a,a,b,a,b,b,a,b], uvs=[0,0,1,0,1,1,0,1], tris=[0,1,2,0,2,3]))
            layers.append(layer)
            Image.new("RGBA", (d, d), color).save(web / (key + ".png"))
        self.rig = dict(canvasSize=[64,64], atlases=["back.png", "front.png"], layers=layers)
        save(web / "rig.json", self.rig)
        camera = dict(id="main", label="main", anchor=dict(layerId="back", localUV=[.5,.5]), spanPx=64)
        self.profile = dict(schemaVersion=1, cameras=[camera], zones=[], joints=[])
        save(p / "qa_profile.json", self.profile)

    def test_schema_and_existing_coverage(self):
        p = self.p
        before = (p / "qa_profile.json").read_bytes()
        result = surface_plan(p)
        self.assertEqual(before, (p / "qa_profile.json").read_bytes())
        self.assertEqual(result["status"], "review-required")
        self.assertNotIn("passed", result)
        self.assertEqual(result["diagnostics"]["findings"], [])
        self.assertEqual(len(result["suggestions"]["zones"]), 1)
        self.assertEqual(result["suggestions"]["ownershipChecks"][0]["underLayers"], ["back"])
        self.profile.update(result["suggestions"])
        save(p / "qa_profile.json", self.profile)
        script = ("import {validateProfile} from './profile_validator.mjs';"
                  "import {readFileSync} from 'node:fs';validateProfile(JSON.parse(readFileSync(0)));")
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=SCRIPTS, check=True,
                       input=json.dumps(self.profile).encode())
        self.assertFalse(surface_plan(p)["candidates"])

    def test_hidden_and_indistinguishable_layers(self):
        Image.new("RGBA", (21, 21), "blue").save(self.web / "front.png")
        same = surface_plan(self.p)
        self.assertEqual(len(same["suggestions"]["zones"]), 1)
        self.assertEqual(same["suggestions"]["ownershipChecks"], [])
        self.assertEqual(same["uncovered"][0]["reason"], "insufficient-material")
        self.rig["layers"][-1]["defaultVisible"] = False
        save(self.web / "rig.json", self.rig)
        hidden = surface_plan(self.p)
        self.assertFalse(hidden["candidates"])
        self.assertIn("hidden-or-unsampled", {r["reason"] for r in hidden["uncovered"]})

    def test_detect_both_sides_and_maintain_native_bboxes(self):
        back = Image.new("RGBA", (64, 64), "blue")
        back.putpixel((32,32), (255,0,0,255))
        back.save(self.web / "back.png")
        front = Image.new("RGBA", (21, 21), "red")
        front.putpixel((9,9), (0,0,255,255))
        front.save(self.web / "front.png")
        result = surface_plan(self.p)
        why = {r["kind"]:r for r in result["diagnostics"]["findings"]}
        self.assertEqual(why["stolen"]["bbox"], [31,31,32,32])
        self.assertEqual(why["residue"]["bbox"], [32,32,33,33])
        self.assertEqual(why["residue"]["layerId"], "back")
        rig = Rig(self.web / "rig.json", master=self.web / "back.png")
        rule = result["suggestions"]["ownershipChecks"][0]
        rule.update(expectedUnderRef="master", shiftPx=[1,0],
                    stolenColorProfile={"rgb":[0,0,255]}, residueColorProfile={"rgb":[255,0,0]})
        measured = ownership(rig, {"ownershipChecks": [rule]})
        self.assertEqual(measured["checks"][0]["exposedPixels"], 0)
        self.assertEqual(measured["checks"][0]["residuePixels"], 1)

    def test_empty_camera_and_cli_no_clobber(self):
        self.profile["cameras"] = []
        save(self.p / "qa_profile.json", self.profile)
        out = self.p / "proposal.json"
        command = [sys.executable, "-B", SCRIPTS / "surface_plan.py", "surface-plan",
                   "--project", self.p, "--out", out, "--limit", "1"]
        subprocess.run(command, check=True, capture_output=True)
        result = json.loads(out.read_bytes())
        self.assertEqual(result["suggestions"]["zones"], [])
        self.assertEqual(result["uncovered"][0]["reason"], "no-rest-camera-overlap")
        self.assertEqual(subprocess.run(command, capture_output=True).returncode, 2)
        self.assertEqual(result, json.loads(out.read_bytes()))
        with self.assertRaises(ValueError):
            surface_plan(self.p, limit=0)


if __name__ == "__main__":
    unittest.main()
