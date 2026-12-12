"""Offline capability checks and exit codes for the static order audit."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image


SKILL = Path(__file__).resolve().parents[1] / "skills/img2live2d"
SCRIPTS = SKILL / "scripts"


class DoctorTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="doctor clean ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root / "empty project"
        self.project.mkdir()
        # Isolate local skill detection and avoid probing installed Steam libraries.
        self.env = dict(os.environ, HOME=str(self.root), USERPROFILE=str(self.root),
                        CODEX_HOME=str(self.root / ".codex"), L2D_PYTHON=sys.executable,
                        CUBISM_CORE_DLL=str(self.root / "missing.dll"), PURISM_HARNESS="",
                        PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", npm_config_offline="true")
        self.env.pop("PYTHONPATH", None)
        self.env.pop("NB3_API_KEY", None)
        self.env.pop("GEMINI_API_KEY", None)

    def doctor(self, *args, expected=0):
        result = subprocess.run(
            ["node", SCRIPTS / "l2d.mjs", "doctor", "--project", self.project, *args],
            env=self.env, cwd=self.root, capture_output=True, encoding="utf8", timeout=60)
        self.assertEqual(result.returncode, expected, result.stderr or result.stdout)
        if expected == 2:
            return result.stderr
        data = json.loads(result.stdout)
        self.assertEqual(data["passed"], expected == 0)
        self.assertFalse(data["imageEditing"]["verified"])
        return data

    def test_offline_qa_in_empty_project(self):
        # Leave every optional service undeclared. No project files are required or created.
        data = self.doctor()
        self.assertEqual(data["missingFixtureFiles"], [])
        self.assertEqual(data["missing"], [])
        self.assertTrue(data["ready"]["qa"])
        self.assertFalse(data["ready"]["cook"])
        self.assertFalse(data["ready"]["vts"])
        self.assertFalse(data["ready"]["generation"])
        self.assertEqual(data["imageEditing"]["route"], "none")
        self.assertEqual(data["imageEditing"]["model"], "Nano Banana 3")
        self.assertEqual(list(self.project.iterdir()), [])

    def test_explicit_requirements_and_declarations(self):
        data = self.doctor("--require", "generation, cook, vts", expected=1)
        self.assertEqual(data["missing"], ["cook", "generation", "vts"])
        cook = self.project / ".agents/skills/cook"
        cook.mkdir(parents=True)
        (cook / "SKILL.md").write_text("# cook\n", encoding="utf8")
        for route in ("antigravity", "api"):
            with self.subTest(route=route):
                data = self.doctor("--require", "assets,cook,generation,handoff",
                                   "--image-access", route, expected=1)
                self.assertEqual(data["missing"], ["generation", "handoff"])
                self.assertEqual(data["imageEditing"]["route"], route)
                self.assertTrue(data["ready"]["cook"])

    def test_local_handoff_is_not_generation_access(self):
        (self.project / "plates.json").write_text('{"route":"antigravity"}', encoding="utf8")
        self.env["NB3_API_KEY"] = "unrelated-test-value"
        data = self.doctor("--require", "handoff", "--image-access", "api")
        self.assertEqual(data["imageEditing"]["route"], "antigravity")
        self.assertTrue(data["ready"]["handoff"])
        self.assertFalse(data["ready"]["generation"])
        self.assertIn("image-generator", data["imageEditing"]["next"])
        self.assertEqual(self.doctor("--require", "generation", expected=1)["missing"], ["generation"])
        self.assertFalse((self.project / "plate_jobs").exists())

    def test_api_configuration_needs_its_key_and_remains_unverified(self):
        config = {"route": "api", "api": {
            "model": "gemini-nano-banana-3", "keyEnv": "NB3_API_KEY",
            "endpoint": "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"}}
        (self.project / "plates.json").write_text(json.dumps(config), encoding="utf8")
        self.env["GEMINI_API_KEY"] = "other-test-value"
        data = self.doctor("--require", "generation", "--image-access", "api", expected=1)
        self.assertFalse(data["ready"]["generation"])
        self.env["NB3_API_KEY"] = "non-secret-test-value"
        data = self.doctor("--require", "generation")
        self.assertTrue(data["ready"]["generation"])
        self.assertFalse(data["ready"]["handoff"])
        self.assertNotIn(self.env["NB3_API_KEY"], json.dumps(data))
        self.assertFalse((self.project / "plate_jobs").exists())

    def test_invalid_configuration_overrides_declaration(self):
        (self.project / "plates.json").write_text('{"route":"other"}', encoding="utf8")
        data = self.doctor("--require", "generation,handoff", "--image-access", "antigravity", expected=1)
        self.assertEqual(data["missing"], ["generation", "handoff"])
        self.assertEqual(data["imageEditing"]["route"], "unavailable")

    def test_configuration_errors(self):
        self.assertIn("Unknown capability", self.doctor("--require", "not_a_feature", expected=2))
        self.project = self.root / "missing"
        self.assertIn("Project directory not found", self.doctor(expected=2))


class ZOrderAuditTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="zorder strict ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        # Fully overlapping solid layers make the expected painter order unambiguous.
        layers = []
        for index, color in enumerate(("red", "blue")):
            Image.new("RGBA", (32, 32), color).save(self.root / f"{color}.png")
            layers.append({"id": color, "bbox": [0, 0, 32, 32], "atlas": index,
                           "mesh": {"uvs": [0, 0, 1, 1]}})
        rig = {"canvasSize": [32, 32], "atlases": ["red.png", "blue.png"], "layers": layers}
        (self.root / "rig.json").write_text(json.dumps(rig), encoding="utf8")

    def audit(self, master, expected, *, threshold=160, strict=True):
        command = [sys.executable, "-B", SCRIPTS / "asset_tools.py", "zorder-audit",
                   "--master", f"{master}.png", "--rig", "rig.json", "--out", "report.json",
                   "--scale", "0.5", "--min-overlap", str(threshold)]
        if strict:
            command.append("--strict")
        proc = subprocess.run(command, cwd=self.root, capture_output=True, encoding="utf8", timeout=30)
        self.assertEqual(proc.returncode, expected, proc.stderr or proc.stdout)
        return json.loads((self.root / "report.json").read_bytes())

    def test_correct_stack(self):
        report = self.audit("blue", 0)
        self.assertEqual(report["status"], "passed")
        self.assertEqual(report["evaluated_pairs"], 1)
        self.assertEqual(report["flagged_pairs"], 0)

    def test_no_eligible_pair(self):
        # At half scale only 16 x 16 = 256 pixels overlap. No pair can meet 257.
        report = self.audit("blue", 2, threshold=257)
        self.assertEqual(report["status"], "uncovered")
        self.assertEqual(report["evaluated_pairs"], 0)
        self.assertEqual(report["flagged_pairs"], 0)

    def test_inverted_pair_needs_review(self):
        report = self.audit("red", 1)
        self.assertEqual(report["status"], "review_required")
        self.assertEqual(report["evaluated_pairs"], 1)
        self.assertEqual(report["flagged_pairs"], 1)
        pair = report["findings"][0]
        self.assertEqual((pair["lower"], pair["upper"]), ("red", "blue"))
        self.assertEqual(pair["overlap_px"], 256)
        self.assertEqual(pair["mae_current"], 170)
        self.assertEqual(pair["mae_swapped"], 0)

    def test_advisory_mode_keeps_findings(self):
        self.assertEqual(self.audit("red", 0, strict=False)["status"], "review_required")


if __name__ == "__main__":
    unittest.main()
