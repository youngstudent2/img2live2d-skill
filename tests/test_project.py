"""Project initialization, derived assets and restoration after invalid edits."""
import json
import os
from pathlib import Path
from subprocess import run
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

CLI = Path(__file__).resolve().parents[1]/"skills/img2live2d/scripts/l2d.mjs"


def read(path):
    return json.loads(path.read_bytes())


class Project(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory(prefix="l2d project ")
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.dest=self.root/"工作区"
        self.source=self.root/"art.png"
        self.layers=self.root/"layers"
        self.layers.mkdir()
        Image.new("RGBA",(240,160),(54,33,64,255)).save(self.source)
        self.env=dict(os.environ,L2D_PYTHON=sys.executable,PYTHONUTF8="1")
        self.env.pop("NB3_API_KEY",None)

    def cli(self,cmd,*args,code=0):
        p=run(["node",CLI,cmd,"--project",self.dest,*args],cwd=self.root,env=self.env,
              encoding="utf8",capture_output=True,timeout=90)
        self.assertEqual(p.returncode,code,p.stderr[-400:]+" "+p.stdout[:400])
        return json.loads(p.stdout) if code!=2 else p.stderr

    def test_catalog_starter_expressions(self):
        for i, n in enumerate([6, 10, 16, 16, 20, 24], 1):
            with self.subTest(tier=i):
                self.dest=self.root/f"new{i}"
                args=[] if i==3 else ["--tier", f"T{i}"]
                result=self.cli("init", "--image", self.source, *args)
                self.assertEqual(result["tier"], f"T{i}")
                spec=read(self.dest/"rig_spec.json")
                self.assertEqual(spec["expressions"]["count"], n)
                presets=read(self.dest/"layers.json")["presets"]
                self.assertEqual(list(presets)[:6], ["neutral","smile","blink","wink","surprised","shy"])
                self.assertEqual(len(presets), n)
                self.assertEqual(len({json.dumps(v, sort_keys=True) for v in presets.values()}), n)
                self.assertTrue(all(presets.values()))
                self.assertEqual(self.cli("build-web")["presets"], list(presets))
                self.assertFalse((self.dest/"plate_jobs").exists())

    def test_saved_legacy_spec_preserved_on_build(self):
        self.cli("init","--fixture")
        path=self.dest/"rig_spec.json"
        legacy=read(path)
        legacy.pop("tierCatalogVersion", None)
        legacy.update(tier="T1",preset="T1_low_cost",layerBudget={"min":18,"max":35},
                      generation={"plannedImages":[0,4]},motionRange={"yawDeg":15,"pitchDeg":12,"rollDeg":12})
        path.write_text(json.dumps(legacy),encoding="utf8")
        original=path.read_bytes()
        self.cli("build-web")
        self.assertEqual(read(self.dest/"web/rig.json")["motionRange"],legacy["motionRange"])
        self.assertEqual(path.read_bytes(), original)

    def test_reference_and_dry_run(self):
        out=self.cli("init","--image",self.source,"--tier","T3","--route","api")
        self.assertTrue(out["referenceOnly"])
        self.assertEqual(read(self.dest/"rig_spec.json")["masterImage"]["path"],"assets/master.png")
        self.assertEqual(self.cli("build-web")["drivenLayers"],0)
        self.assertEqual(self.cli("check-access",code=1)["sent"],0)
        self.assertFalse(self.cli("doctor","--require","generation",code=1)["ready"]["generation"])
        self.assertTrue(self.cli("generate")["dryRun"])
        self.assertFalse((self.dest/"plate_jobs").exists())
        self.assertIn("not empty",self.cli("init","--fixture",code=2))

    def test_order_png_trim_multiple_atlases_and_visibility(self):
        for name,color in [("02_前", "red"),("01_底","blue")]:
            image=Image.new("RGBA",(240,160))
            image.paste(color,(5,8,230,152))
            image.save(self.layers/(name+".png"))
        out=self.cli("init","--image",self.source,"--layers-dir",self.layers)
        self.assertEqual(out["layers"],2)
        src=read(self.dest/"layers.json")
        self.assertEqual([row["name"] for row in src["layers"]],["01_底","02_前"])
        src["layers"][1].update(visible=False,opacity=.25,drive={"blink":True,"angleX":[10,0]})
        (self.dest/"layers.json").write_text(json.dumps(src),encoding="utf8")
        self.assertTrue(self.cli("psd")["source_verified"])
        self.assertEqual(self.cli("build-web","--atlas-size","256")["atlases"],2)
        web=self.dest/"web"
        rig=read(web/"rig.json")
        self.assertEqual([l["bbox"] for l in rig["layers"]],[[5,8,225,144]]*2)
        self.assertFalse(rig["layers"][1]["defaultVisible"])
        self.assertEqual(rig["layers"][1]["opacity"],.25)
        for i, expected in enumerate([(0,0,255,255),(255,0,0,255)]):
            with Image.open(web/rig["atlases"][i]) as atlas:
                self.assertEqual(atlas.getpixel((0,0)),expected)
        self.assertEqual(self.cli("build-web")["atlases"],1)
        self.assertFalse((web/"atlas_1.png").exists())
        (web/"notes.txt").write_text("user edits",encoding="utf8")
        self.cli("build-web",code=2)
        self.assertEqual((web/"notes.txt").read_text(encoding="utf8"),"user edits")

    def test_invalid_layer_preserves_previous_build(self):
        self.cli("init","--fixture")
        self.cli("build-web")
        previous=(self.dest/"web/rig.json").read_bytes()
        src=read(self.dest/"layers.json")
        for field,value in [("file","../art.png"),("drive",{"angleX":[1]}),("opacity",2),
                            ("id",src["layers"][1]["id"])]:
            original=src["layers"][0]
            src["layers"][0]={**original,field:value}
            (self.dest/"layers.json").write_text(json.dumps(src),encoding="utf8")
            self.cli("build-web",code=2)
            self.assertEqual((self.dest/"web/rig.json").read_bytes(),previous)
            src["layers"][0]=original

    def test_bad_image_leaves_no_partial_project(self):
        Image.new("RGBA",(20,40),"yellow").save(self.layers/"wrong_size.png")
        self.cli("init","--image",self.source,"--layers-dir",self.layers,code=2)
        self.assertFalse(self.dest.exists())

    def test_rgb_background_and_custom_presets(self):
        Image.new("RGB",(240,160),"white").save(self.layers/"01_bg.png")
        Image.new("RGBA",(240,160),"purple").save(self.layers/"02_fg.png")
        self.cli("init","--image",self.source,"--layers-dir",self.layers,
                 "--expressions","neutral,wink,laugh")
        web=self.cli("build-web")
        self.assertEqual(web["presets"],["neutral","wink","laugh"])
        self.assertEqual(web["unboundPresets"],["wink","laugh"])
        self.assertEqual(web["drivenLayers"],0)
        self.assertEqual(self.cli("psd")["art_layers"],2)
        with Image.open(self.layers/"01_bg.png") as original:
            self.assertEqual(original.mode,"RGB")


if __name__=="__main__":
    unittest.main()
