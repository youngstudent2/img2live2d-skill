"""Run from a checkout with `python -B tests/test_plan.py`. No model service required."""
import json
from pathlib import Path
import os
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

SKILL = Path(__file__).resolve().parents[1] / "skills/img2live2d"
PLAN = SKILL / "scripts/plan.py"


class PlanTests(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.project = Path(root.name)
        self.image = self.project / "new character.png"
        Image.new("RGBA", (128, 192)).save(self.image)
        self.cook = self.project / ".agents/skills/cook"
        self.cook.mkdir(parents=True)
        (self.cook / "SKILL.md").write_text("# cook\n", encoding="utf-8")

    def plan(self, tier, *args, fail=False, stdlib=False):
        cmd = [sys.executable, "-B"]
        if stdlib:
            cmd.append("-S")
        cmd += [str(PLAN), "--image", self.image.name, "--tier", tier, *args]
        result = subprocess.run(cmd, cwd=self.project, encoding="utf8", capture_output=True,
                                env={**os.environ, "PYTHONUTF8": "1"})
        if fail:
            self.assertNotEqual(result.returncode, 0)
            return result.stderr
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_tier_qa_independent_of_cook(self):
        for index, (reviewers, plates, regions, layers) in enumerate([
            (1, 6, [5, 7], 140), (1, 8, [7, 7], 210), (2, 10, [7, 7], 350),
            (2, 10, [7, 7], 500), (2, 12, [7, 7], 650), (3, 14, [7, 7], 800)
        ], 1):
            tier = f"T{index}"
            with self.subTest(tier=tier):
                plan = self.plan(tier)
                absent = self.plan(tier, "--cook-dir", "empty")
                self.assertTrue(plan["cookMode"]["detected"])
                self.assertEqual(plan["cookMode"]["enabled"], index >= 2)
                self.assertFalse(absent["cookMode"]["detected"])
                self.assertFalse(absent["cookMode"]["enabled"])
                self.assertEqual(plan["qaGate"], absent["qaGate"])
                self.assertEqual(plan["layerBudget"]["max"], layers)
                self.assertEqual(plan["inpaintDepth"]["roiRange"], regions)
                self.assertEqual(plan["qaGate"]["blindCritics"], reviewers)
                self.assertEqual(plan["qaGate"]["cookPlates"], plates)
                self.assertTrue(plan["deliverables"]["vtsMoc3Package"])
                self.assertEqual(plan["tierCatalogVersion"], 2)
                self.assertEqual(plan["tier"], tier)
                self.assertTrue(plan["preset"].startswith(tier + "_"))
                self.assertEqual(plan["deliverables"]["videoRegression"], index >= 3)
                self.assertEqual(plan["deliverables"]["vtsAtlasSize"], 2048 if index == 1 else 4096)
                self.assertEqual(plan["features"]["synergyChains"], [3,5,5,5,6,7][index-1])
                self.assertEqual(plan["inpaintDepth"]["multiViewHeadAngles"], [0,0,0,4,6,8][index-1])
                self.assertEqual(len(plan["inpaintDepth"]["referenceExpressions"]), [0,0,4,5,6,8][index-1])
                self.assertEqual(plan["layerBudget"]["min"], [90,150,220,350,500,650][index-1])
                self.assertEqual(plan["expressions"]["count"], [6,10,16,16,20,24][index-1])
                axes = [plan["motionRange"][key] for key in ("yawDeg","pitchDeg","rollDeg")]
                self.assertEqual(axes, [[30,25,25],[35,30,30],[42,38,34],[45,40,38]][min(index,4)-1])
                switches = [30,90,240,240,380,552][index-1]
                self.assertEqual(plan["qaGate"]["studioChecks"]["transitionsPerCamera"], switches)
                self.assertEqual(plan["qaGate"]["totalTransitions"], 2*switches if index >= 3 else 0)
                self.assertEqual(plan["generation"]["callsMade"], 0)
                budget = [[14, 18], [22, 28], [34, 37], [39, 42], [46, 49], [54, 57]]
                self.assertEqual(plan["generation"]["plannedImages"], budget[index-1])
                if index >= 2:
                    steps = plan["tasks"]["3"]
                    self.assertLess(steps.index("pack_static_rig_and_atlases"), steps.index("zorder_audit"))
        self.assertFalse((self.project / "rig_spec.json").exists())

    def test_psd_only_excludes_runtime(self):
        for i in range(1, 7):
            plan = self.plan(f"T{i}", "--deliverable", "psd", "--cook", "on")
            self.assertEqual(plan["stages"], [1, 2, 3])
            self.assertEqual(plan["generation"]["plannedImages"],
                             [[14,18],[22,28],[30,33],[30,33],[34,37],[38,41]][i-1])
            self.assertIn("validate_psd", plan["tasks"]["3"])
            self.assertNotIn("pack_static_rig_and_atlases", plan["tasks"]["3"])
            self.assertFalse(plan["cookMode"]["enabled"])
            self.assertFalse(plan["deliverables"]["vtsMoc3Package"])
            self.assertFalse(plan["deliverables"]["webglStudio"])
            self.assertFalse(plan["qaGate"]["l2dSweep"])
            self.assertEqual(plan["qaGate"]["cameras"], [])
            self.assertEqual(plan["qaGate"]["totalTransitions"], 0)
            self.assertEqual(plan["qaGate"]["blindCritics"], 0)

    def test_pair_count_tracks_actual_selection(self):
        for tier in ("T3", "T4", "T5", "T6"):
            plan = self.plan(tier, "--expressions", "16", "--cook", "off")
            gate = plan["qaGate"]
            self.assertEqual(plan["expressions"]["count"], 16)
            self.assertEqual(gate["cameras"], ["close-up", "full-body"])
            self.assertTrue(gate["directedPairTransitions"])
            self.assertEqual(gate["transitionsPerCamera"], 240)
            self.assertEqual(gate["totalTransitions"], 480)
            self.assertFalse(plan["cookMode"]["enabled"])
        plan = self.plan("T5", "--expressions", "常态, 大笑,鼓嘴")
        self.assertEqual(plan["expressions"]["names"], ["常态", "大笑", "鼓嘴"])
        self.assertEqual(plan["qaGate"]["videoRegressionPresets"], 3)
        self.assertEqual(plan["qaGate"]["transitionsPerCamera"], 6)
        self.assertEqual(plan["qaGate"]["totalTransitions"], 12)
        for value in ("0", "-1", "a,a", "a,,b"):
            self.plan("T5", "--expressions", value, fail=True)
        single = self.plan("T5", "--expression-names", "123")
        self.assertEqual(single["expressions"]["names"], ["123"])
        self.assertEqual(single["qaGate"]["totalTransitions"], 0)
        self.assertFalse(single["qaGate"]["directedPairTransitions"])

    def test_outputs_and_overrides(self):
        plan = self.plan("T3", "--cook", "on", "--deliverable", "webgl_studio_only",
                         "--expression-names", "happy", "sad", "--out", ".", stdlib=True)
        self.assertTrue(plan["cookMode"]["enabled"])
        self.assertFalse(plan["deliverables"]["cubismPsd300Dpi"])
        self.assertNotIn("write_grouped_psd", plan["tasks"]["3"])
        self.assertEqual(plan["masterImage"]["path"], self.image.name)
        self.assertEqual(plan["masterImage"]["size"], [128, 192])
        self.assertTrue(plan["warnings"])
        file = self.project / "rig_spec.json"
        self.assertEqual(json.loads(file.read_bytes()), plan)
        self.plan("T4", "--out", file.name, fail=True)
        self.assertEqual(json.loads(file.read_bytes()), plan)
        vts = self.plan("T4", "--expression-count", "6", "--out", file.name, "--force",
                        "--deliverable", "vts", "--cook", "on", "--cook-dir", "absent")
        self.assertEqual(vts["expressions"]["count"], 6)
        self.assertFalse(vts["cookMode"]["enabled"])
        self.assertTrue(vts["deliverables"]["vtsMoc3Package"])
        self.assertFalse(vts["deliverables"]["webglStudio"])
        self.assertIn(7, vts["stages"])
        self.assertEqual(json.loads(file.read_bytes()), vts)


if __name__ == "__main__":
    unittest.main()
