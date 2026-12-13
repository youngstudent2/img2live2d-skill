"""Offline bundle regressions. The native build is exercised separately in native-studio.py."""
from argparse import Namespace
from pathlib import Path
import json
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"
sys.path.insert(0, str(SCRIPTS))
import delivery_bundle as bundle
import plates
import project
import psd


def save(path, doc):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc), encoding="utf8")


class BundleTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = root = Path(temp.name).resolve() / "character"
        root.mkdir()
        Image.new("RGBA", (32, 32), "blue").save(root / "master.png")
        Image.new("RGBA", (32, 32), "blue").save(root / "body.png")
        save(root / "layers.json", dict(width=32, height=32, layers=[
            dict(id="base", role="body", group="Art", file="body.png")], presets={"neutral": {}}))
        self.spec = dict(masterImage=dict(path="master.png", size=[32, 32]),
                         layerBudget=dict(min=1, max=1, folderRange=[1, 1]),
                         expressions=dict(count=1, names=["neutral"]), motionRange={},
                         generation=dict(plannedImages=[0, 0], callsMade=0),
                         deliverables=dict(mode="cubism_psd_only"))
        self.plan()

    def plan(self, mode=None):
        if mode:
            self.spec["deliverables"]["mode"] = mode
        save(self.project / "rig_spec.json", self.spec)

    def audit(self, issue=None, qa=None):
        result = bundle.audit_bundle(self.project, qa)
        if issue:
            self.assertFalse(result["passed"])
            self.assertIn(issue, " ".join(result["issues"]))
        else:
            self.assertTrue(result["passed"], result["issues"])
        return result["checks"]

    def test_psd_scope_source_and_budget(self):
        psd.export(self.project)
        self.assertEqual(self.audit()["psd"]["dpi"], 300)
        self.spec["layerBudget"].update(min=2, max=3, folderRange=[2, 3])
        self.plan()
        self.audit("Art layers")
        self.audit("Folders")
        Image.new("RGBA", (32, 32), "red").save(self.project / "body.png")
        self.audit("Source pixels differ")

    def test_receipts_check_budget_origin_and_assets(self):
        p = self.project
        self.spec["generation"]["plannedImages"] = [1, 2]
        self.plan()
        psd.export(p)
        self.audit("generation:")
        task = dict(id="collar", prompt="Test plate")
        cfg = dict(master="master.png", tasks=[task])
        save(p / "plates.json", cfg)
        access, _ = plates.connection(cfg)
        image = (p / "master.png").read_bytes()
        key = "a" * 64
        job, asset = "plate_jobs/collar/" + key, "assets/plate.png"
        row = dict(id="collar", fingerprint=key, status="accepted", job=job, asset=asset,
                   assetHash=plates.digest(image), roi=[0, 0, 32, 32], resultHash=plates.digest(image),
                   origin=dict(agent="test", calls=1, provider=plates.NATIVE, job=key, inputHash=plates.digest(image),
                               sourceHash=plates.digest(image), resultHash=plates.digest(image)))
        save(p / job / "state.json", row)
        save(p / job / "request.json", dict(task, roi=row["roi"], provider=plates.NATIVE,
                                             inputHash=row["origin"]["inputHash"]))
        for filename in (job + "/input.png", job + "/result.png", asset):
            plates.write(p / filename, image)
        status = dict(format=plates.VERSION, accepted={"collar": asset})
        save(p / "assets/manifest.json", status)
        save(p / "plate_jobs/status.json", dict(status, manifest="assets/manifest.json", access=access,
                                                recordedCalls=2, dryRun=False, tasks=[row]))
        calls = {"native:test:" + key: 1, "native:retry:" + key: 1}
        save(p / "plate_jobs/calls.json", calls)
        g = self.audit()["generation"]
        self.assertEqual((g["recordedCalls"], g["accepted"], g["planningCallsMade"]), (2, 1, 0))
        save(p / "plate_jobs/calls.json", {"native:other:" + key: 3})
        self.audit("exceed budget")
        self.audit("no matching submission")
        save(p / "plate_jobs/calls.json", calls)
        (p / asset).write_bytes(b"changed")
        self.audit("accepted image changed")

    def test_studio_sources_and_stale_take(self):
        root = self.project
        self.plan("webgl_studio_only")
        project.build_web(Namespace(project=root, atlas_size=256))
        info = self.audit()["studio"]
        qa = root / "qa/take"
        for key in ("studio-parity", "rig-audit", "motion-audit"):
            save(qa / key / "summary.json", dict(info, command=key, buildSha256="wrong"))
        self.audit("stale studio-parity", qa)
        Image.new("RGBA", (32, 32), "green").save(root / "body.png")
        self.audit("Studio sources changed")

    def test_downloadable_psd_must_match_export(self):
        p = self.project
        self.plan("psd_and_studio")
        project.build_web(Namespace(project=p, atlas_size=256))
        psd.export(p)
        self.audit("stale Studio PSD")
        project.build_web(Namespace(project=p, atlas_size=256))
        self.audit()

    def test_cli_reject_conflicting_mode_and_no_clobber(self):
        self.spec["deliverables"]["webglStudio"] = True
        self.plan()
        output = self.project / "audit.json"
        command = [sys.executable, "-B", SCRIPTS / "delivery_bundle.py", "delivery-bundle",
                   "--project", self.project, "--out", output]
        result = subprocess.run(command, capture_output=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        data = output.read_bytes()
        self.assertIn("disagrees with mode", json.loads(data)["issues"][0])
        self.assertEqual(subprocess.run(command, capture_output=True).returncode, 2)
        self.assertEqual(output.read_bytes(), data)

    def make_package(self):
        # Minimal synthetic files and a stub offline receipt isolate the archive verifier.
        p = self.project
        self.spec["deliverables"].update(vtsAtlasSize=2048, vtsTrackingMode="face")
        self.plan("vts_moc3_package")
        out = p / "export/vts"
        root = out / "demo"
        doc = dict(FileReferences=dict(Model="demo.model3.json", Icon="icon.png"),
                   Hotkeys=[dict(File="neutral.exp3.json")])
        save(root / "demo.vtube.json", doc)
        for mode in ("face", "mouse"):
            save(out / f"_presets/demo.{mode}.vtube.json", doc)
        save(root / "expressions/neutral.exp3.json", {})
        save(root / "demo.cdi3.json", {})
        save(p / "rig_v3.json", {})
        texture = "demo.2048/texture_00.png"
        (root / texture).parent.mkdir()
        Image.new("RGBA", (2048, 2048)).save(root / texture)
        Image.new("RGBA", (512, 512)).save(root / "icon.png")
        save(root / "demo.model3.json", dict(FileReferences=dict(
            Moc="demo.moc3", DisplayInfo="demo.cdi3.json", Textures=[texture],
            Expressions=[dict(Name="neutral", File="expressions/neutral.exp3.json")])))
        moc = root / "demo.moc3"
        moc.write_bytes(b"MOC3" + bytes(32))
        gates = {k: True for k in ("motion", "expressionInventory", "neutral", "singleAxis", "expressions",
                                   "mixed", "nativeJs", "straightAlpha", "nativeBinary")}
        inputs = {name: bundle.file_hash(p / name) for name in ("rig_spec.json", "rig_v3.json")}
        self.receipt = dict(model="demo", mode="face", gates=gates, atlasSize=2048, failed=[], inactive=[],
                            offlineEvaluation="native_moc3", verification=dict(valid=True), fullParityRequired=True,
                            parity=dict(poseCount=50), expressions=1, plan=dict(presetNames=["neutral"], toggles=[],
                            solver="adapter"), inputHashes=inputs, rigPath="rig_v3.json",
                            mocSHA256=bundle.file_hash(moc), mocBytes=moc.stat().st_size)
        self.out, self.root, self.path = out, root, out / "demo_VTS_share.zip"
        self.repack()
        return root / texture

    def repack(self):
        with ZipFile(self.path, "w") as z:
            for path in self.root.rglob("*"):
                if path.is_file():
                    z.write(path, path.relative_to(self.out).as_posix())
            z.write(self.out / "_presets/demo.mouse.vtube.json", "alt_mouse_9axis_preset/demo.vtube.json")
            z.writestr("README_VTS_IMPORT.txt", "Example")
        self.receipt["zip"] = dict(valid=True, bytes=self.path.stat().st_size, sha256=bundle.file_hash(self.path))
        save(self.out / "_vts_build_report.json", self.receipt)

    def test_png_header_and_zip_hash(self):
        png = self.make_package()
        self.assertEqual(self.audit()["vts"]["liveVTS"], "not_run")
        Image.new("RGBA", (64, 64)).save(png)
        self.repack()
        self.audit("planned 2048")
        with ZipFile(self.path, "a") as archive:
            archive.writestr("untracked.txt", "bad")
        self.audit("ZIP digest differs")
        self.audit("Unexpected")

    def test_vts_native_and_old_binary_rejected(self):
        self.make_package()
        self.receipt["offlineEvaluation"] = "baked_data_only"
        save(self.out / "_vts_build_report.json", self.receipt)
        self.audit("native .moc3 offline")
        (self.root / "demo.moc3").write_bytes(b"MOC3" + bytes([1])*32)
        self.audit("Native binary differs")
        self.audit("ZIP differs from export")

    def test_vts_references_and_stale_rig(self):
        self.make_package()
        save(self.project / "rig_v3.json", {"revision": 2})
        self.audit("Stale VTS input")
        path = self.root / "demo.model3.json"
        data = bundle.read(path)
        data["FileReferences"]["Expressions"][0]["File"] = "../wrong.exp3.json"
        save(path, data)
        self.repack()
        self.audit("Invalid expression reference")


if __name__ == "__main__":
    unittest.main()
