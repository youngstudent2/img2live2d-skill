"""Synthetic browser evidence tests. Real drawing and interaction are tested separately."""
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"
sys.path.insert(0, str(SCRIPTS))
from delivery_gate import ARTIFACTS, CAMERAS, CHECKS, digest, evidence, validate_review
sys.path.pop(0)


def write(path, obj):
    path.write_text(json.dumps(obj), encoding="utf-8")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


class DeliveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="Studio evidence ")
        cls.root = Path(cls.tmp.name)
        cls.web = web = cls.root / "web"
        cls.qa = qa = cls.root / "qa"
        cls.review = qa / "review.json"
        web.mkdir()
        for f in ("studio.js", "binding.js", "index.html"):
            (web / f).write_text("fixture", encoding="utf-8")
        names = ["neutral", "smile", "blink"]
        motion = {"yawDeg": 15, "pitchDeg": 12, "rollDeg": 12}
        write(cls.root / "rig_spec.json", {"motionRange": motion, "expressions": {"count": 3, "names": names}})
        write(web / "rig.json", {"motionRange": motion, "presets": {key: {} for key in names}})
        manifest = web / "studio-build.json"
        write(manifest, {"format": "img2live2d-web/1", "files": {f.name: digest(f) for f in web.iterdir()}})
        for command, checks in CHECKS.items():
            out = qa / command
            out.mkdir(parents=True)
            for key in ARTIFACTS[command]:
                (out / key).write_bytes(key.encode())
            summary = {"schemaVersion": 1, "browser": "unit-test", "command": command,
                       "passed": True, "issues": [], "checks": [{"id": k, "passed": True} for k in checks],
                       "buildSha256": digest(manifest), "rigSha256": digest(web / "rig.json")}
            if command == "motion-audit":
                write(cls.root / "qa_profile.json",
                      {"zones": [{"cameraId": c, "id": c, "type": "must_cover"} for c in CAMERAS]})
                summary.update(profileSha256=digest(cls.root / "qa_profile.json"),
                               specSha256=digest(cls.root / "rig_spec.json"),
                               probes={"zones": list(CAMERAS), "joints": []})
                frames = {}
                for cam in CAMERAS:
                    rows = frames[cam] = []
                    (out / cam).mkdir()
                    for i in range(360):
                        image = f"{cam}/{i:04d}.webp"
                        data = image.encode()
                        (out / image).write_bytes(data)
                        direction = (i % 3) - 1
                        expr = names[[0, 1, 0, 2, 1, 2, 0][i // 52]]
                        inputs = dict(expression=expr, angleX=direction*15, angleY=direction*12, angleZ=direction*12)
                        rows.append(dict(index=i, time=i/24, pointer=[50, 50], pixels=12, defects=[], input=inputs,
                                         file=image, fileSha256=sha256(data).hexdigest(),
                                         imageHash=str(i), motionHash=str(i)))
                write(out / "frames.json", frames)
                summary["coverage"] = {"passed": True, "fps": 24, "frames": 720,
                                       "cameras": {k: {"passed": True, "observedPairs": 6} for k in CAMERAS}}
            write(out / "summary.json", summary)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def gate(self, *opts, success=False):
        proc = subprocess.run(["node", SCRIPTS / "l2d.mjs", "delivery-gate", "--project", self.root,
                               "--qa", self.qa, *opts], capture_output=True, encoding="utf-8",
                              env={**os.environ, "L2D_PYTHON": sys.executable})
        self.assertEqual(proc.returncode, 0 if success else 1, proc.stdout + proc.stderr)
        return json.loads(proc.stdout)

    def test_missing_or_stale_report_and_invalid_build(self):
        file = self.qa / "rig-audit/summary.json"
        orig = read(file)
        try:
            for change in ({"checks": []}, {"buildSha256": "stale"}, {"rigSha256": "other"},
                           {"issues": ["mouth-anchor"]}, {"passed": False}):
                write(file, {**orig, **change})
                self.assertIn("rig-audit", self.gate()["issues"][0])
        finally:
            write(file, orig)
        studio = self.web / "studio.js"
        try:
            studio.write_text("local edit", encoding="utf-8")
            self.assertIn("studio.js", self.gate()["issues"][0])
        finally:
            studio.write_text("fixture", encoding="utf-8")

    def test_motion_files_and_real_input(self):
        summary = self.qa / "motion-audit/summary.json"
        source = read(summary)
        try:
            write(summary, {**source, "probes": {"zones": ["close-up"], "joints": []}})
            self.assertIn("full-body", self.gate()["issues"][0])
        finally:
            write(summary, source)
        file = self.qa / "motion-audit/frames.json"
        orig = read(file)
        try:
            rows = orig[CAMERAS[0]]
            for change in ({"fileSha256": "broken"}, {"pointer": None}, {"defects": ["one frame gap"]}):
                write(file, {**orig, CAMERAS[0]: [{**rows[0], **change}, *rows[1:]]})
                self.assertIn(CAMERAS[0], self.gate()["issues"][0])
            for row in rows:
                row["input"]["expression"] = "neutral"
            write(file, orig)
            self.assertIn("incomplete coverage", self.gate()["issues"][0])
        finally:
            # Reconstruct the original fixture sequence.
            for i, row in enumerate(rows):
                row["input"]["expression"] = ["neutral","smile","neutral","blink","smile","blink","neutral"][i//52]
            write(file, orig)

    def test_review_is_bound_to_evidence(self):
        # A legacy clip still supports frame verification. It lacks locked
        # poses, a solved sweep and receipts, so it cannot certify a delivery.
        ids, counts = evidence(self.root, self.qa)
        review = {**ids, "decision":"pending", "observations":{}}
        write(self.review, review)
        self.assertIn("pending", self.gate()["issues"][0])
        review.update(decision="pass", reviewer="simulator", reviewerType="agent")
        write(self.review, review)
        self.gate()
        for cam in CAMERAS:
            review["observations"][cam] = {"frame": 110, "1x": f"{cam} pose", "0.25x": f"{cam} reversal"}
        write(self.review, review)
        validate_review(review, ids, counts)
        self.assertIn("matrix.json", self.gate()["issues"][0])
        file = self.qa / "studio-parity/candidate-left.png"
        try:
            file.write_bytes(b"different")
            self.assertIn("another build or take", self.gate()["issues"][0])
        finally:
            file.write_bytes(file.name.encode())
