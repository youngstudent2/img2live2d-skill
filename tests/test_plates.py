"""Offline integration tests with synthetic alignment targets and a loopback API."""
import base64
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest

from PIL import Image, ImageChops, ImageDraw

SCRIPT = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts/plates.py"
KEY = "temporary-mock-only-do-not-log"


def image_bytes(im):
    buf = BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


class MockImageAPI(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.gets.append((self.path, self.headers.get("x-goog-api-key") == KEY,
                                 self.headers.get("Content-Length")))
        code, methods = self.server.metadata
        self.send_response(code)
        if code == 302:
            self.send_header("Location", "/redirected")
        self.end_headers()
        self.wfile.write(json.dumps({"name": "models/mock", "detail": KEY,
                                     "supportedGenerationMethods": methods}).encode())

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        parts = req["contents"][0]["parts"]
        image = base64.b64decode(parts[1]["inlineData"]["data"])
        self.server.calls.append((self.path, self.headers.get("x-goog-api-key") == KEY,
                                  parts[0]["text"], Image.open(BytesIO(image)).size))
        status = self.server.responses.pop(0)
        if status == "wait":
            self.server.started.set()
            self.server.release.wait(10)
            status = 200
        reply = {"error": {"message": KEY}}
        if status == 200:
            reply = {"candidates": [{"content": {"parts": [
                {"text": KEY}, {"inlineData": {"data": base64.b64encode(image).decode()}}]}}]}
        elif status == "blocked":
            reply = {"promptFeedback": {"blockReason": "SAFETY"}}
            status = 200
        elif status == "empty":
            reply = {"candidates": []}
            status = 200
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(reply).encode())


class Plates(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix="plate jobs ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.art = Image.new("RGBA", (96, 80), (40, 65, 55))
        draw = ImageDraw.Draw(self.art)
        draw.rectangle((15, 18, 29, 54), fill=(180, 55, 120))
        draw.ellipse((33, 8, 65, 37), fill=(225, 192, 64))
        self.art.save(self.root / "master.png")
        self.config = {"master": "master.png", "tasks": [{"id": "neck", "prompt": "paint under neckband"}]}
        self.env = dict(os.environ, PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1",
                        NO_PROXY="127.0.0.1", NB3_API_KEY=KEY)

    def run_cli(self, *args, code=0):
        (self.root / "plates.json").write_text(json.dumps(self.config), encoding="utf8")
        proc = subprocess.run([sys.executable, "-B", SCRIPT, *args, "--project", self.root],
                              env=self.env, capture_output=True, encoding="utf8", timeout=20)
        self.assertNotIn(KEY, proc.stdout + proc.stderr)
        self.assertEqual(proc.returncode, code, proc.stderr or proc.stdout)
        return json.loads(proc.stdout) if code != 2 else proc.stderr

    def api(self, responses):
        server = HTTPServer(("127.0.0.1", 0), MockImageAPI)
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": .03}, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        server.responses = list(responses)
        server.calls = []
        server.gets = []
        server.started, server.release = Event(), Event()
        self.addCleanup(server.release.set)
        self.server = server
        endpoint = f"http://127.0.0.1:{server.server_port}/models/{{model}}:generateContent"
        self.config.update(route="api", api={"endpoint": endpoint, "model": "mock"})
        return server.calls

    def test_handoff_review_cache_and_cropped_input(self):
        self.config["tasks"][0]["roi"] = [0, 0, 80, 60]
        files = self.run_cli("generate")
        job = self.root / files["tasks"][0]["job"]
        with Image.open(job / "input.png") as crop:
            self.assertEqual(crop.size, (80, 60))
        self.assertEqual(files["tasks"][0]["status"], "awaiting_result")
        self.art.crop((0, 0, 80, 60)).save(job / "result.png")
        task = self.run_cli("resume")["tasks"][0]
        self.assertEqual(task["status"], "review_required")
        self.assertFalse(task["checks"]["styleVerified"])
        self.assertIn("no_visible_edit", task["checks"]["flags"])
        # Changing any bytes after review invalidates the decision.
        changed = self.art.crop((0, 0, 80, 60))
        changed.putpixel((40, 40), (255, 80, 80))
        changed.save(job / "result.png")
        self.run_cli("validate-plate", "--id", "neck", "--accept", code=1)
        accepted = self.run_cli("validate-plate", "--id", "neck", "--accept")
        cached = self.root / accepted["accepted"]["neck"]
        self.assertTrue(cached.is_file())
        self.assertEqual(self.run_cli("generate")["accepted"], accepted["accepted"])
        self.config["tasks"][0]["prompt"] += " in shadow"
        update = self.run_cli("resume")
        self.assertNotEqual(update["tasks"][0]["fingerprint"], task["fingerprint"])
        self.assertFalse(update["accepted"])
        self.config["tasks"][0]["prompt"] = "paint under neckband"
        self.art.putpixel((50, 44), (15, 50, 100))
        self.art.save(self.root / "master.png")
        self.assertFalse(self.run_cli("resume")["accepted"])
        self.assertEqual(json.loads((self.root / files["manifest"]).read_bytes())["accepted"], {})

    def test_screening_and_rejection(self):
        mask = Image.new("L", self.art.size)
        ImageDraw.Draw(mask).rectangle((70, 61, 80, 70), fill=255)
        mask.save(self.root / "mask.png")
        self.config["tasks"][0]["mask"] = "mask.png"
        job = self.root / self.run_cli("generate")["tasks"][0]["job"]
        for data, error in [(b"broken", "invalid_image"),
                            (image_bytes(self.art.resize((22, 20))), "wrong_dimensions"),
                            (image_bytes(Image.new("RGBA", self.art.size)), "empty_alpha")]:
            (job / "result.png").write_bytes(data)
            self.assertEqual(self.run_cli("resume", code=1)["tasks"][0]["error"], error)
            self.assertEqual(self.run_cli("retry")["tasks"][0]["status"], "awaiting_result")
        moved = ImageChops.offset(self.art, 5, 0)
        moved.save(job / "result.png")
        flags = self.run_cli("resume")["tasks"][0]["checks"]["flags"]
        self.assertIn("position_shift", flags)
        Image.new("RGBA", self.art.size, "white").save(job / "result.png")
        self.assertIn("tone_shift", self.run_cli("resume")["tasks"][0]["checks"]["flags"])
        rejected = self.run_cli("validate-plate", "--id", "neck", "--reject")
        self.assertEqual(rejected["tasks"][0]["error"], "review_rejected")
        self.assertFalse(rejected["accepted"])
        moved.save(job / "result.png")
        corrected = self.run_cli("validate-plate", "--id", "neck")
        self.assertEqual(corrected["tasks"][0]["status"], "review_required")
        self.assertEqual(corrected["tasks"][0]["attempts"], rejected["tasks"][0]["attempts"])

    def test_mock_paid_boundary_and_failure_only_retry(self):
        calls = self.api([200, 429, 200])
        self.config["tasks"].append({"id": "eye", "prompt": "eye", "roi": [1, 2, 65, 34]})
        self.assertFalse(self.run_cli("check-access")["access"]["verified"])
        self.assertTrue(self.run_cli("generate")["dryRun"])
        self.assertEqual(calls, [])
        response = self.run_cli("generate", "--execute", code=1)
        self.assertEqual(response["tasks"][1]["error"], "rate_or_quota")
        self.assertEqual(calls[1], ("/models/mock:generateContent", True, "eye", (64, 32)))
        self.run_cli("validate-plate", "--id", "neck", "--accept")
        self.run_cli("resume", "--execute", code=1)
        self.assertEqual(len(calls), 2)
        report = self.run_cli("retry", "--execute")
        self.assertEqual([row[2] for row in calls], ["paint under neckband", "eye", "eye"])
        self.assertEqual(report["tasks"][0]["status"], "accepted")
        self.assertEqual(report["tasks"][1]["status"], "review_required")
        self.run_cli("generate", "--execute")
        self.assertEqual(len(calls), 3)
        for f in self.root.rglob("*.json"):
            self.assertNotIn(KEY.encode(), f.read_bytes())

    def test_interrupted_send_is_not_repeated(self):
        calls = self.api([200, 200])
        item = self.run_cli("generate", "--execute")["tasks"][0]
        state = self.root / item["job"] / "state.json"
        pending = dict(item, status="running")
        state.write_text(json.dumps(pending), encoding="utf8")
        self.assertEqual(self.run_cli("resume", "--execute")["tasks"][0]["status"], "review_required")
        (state.parent / "result.png").unlink()
        state.write_text(json.dumps(pending), encoding="utf8")
        self.assertEqual(self.run_cli("resume", "--execute", code=1)["tasks"][0]["status"], "uncertain")
        self.run_cli("retry", "--execute", code=1)
        self.assertEqual(len(calls), 1)
        self.run_cli("retry", "--id", "neck", "--execute")
        self.assertEqual(len(calls), 2)

    def test_optional_probe_only_sends_get_and_does_not_follow_redirects(self):
        calls = self.api([])
        self.assertEqual(self.run_cli("check-access")["sent"], 0)
        self.assertFalse(self.server.gets)
        self.server.metadata = (200, ["generateContent"])
        info = self.run_cli("check-access", "--probe")
        self.assertTrue(info["modelVisible"] and info["supportsGenerateContent"])
        self.assertFalse(info["generationVerified"])
        self.server.metadata = (200, ["countTokens"])
        self.assertFalse(self.run_cli("check-access", "--probe", code=1)["supportsGenerateContent"])
        self.server.metadata = (302, [])
        self.assertEqual(self.run_cli("check-access", "--probe", code=1)["httpStatus"], 302)
        self.server.metadata = (401, [])
        self.assertEqual(self.run_cli("check-access", "--probe", code=1)["error"], "authentication")
        self.assertEqual(self.server.gets, [("/models/mock", True, None)] * 4)
        self.assertEqual(calls, [])
        self.assertFalse((self.root / "plate_jobs").exists())

    def test_parallel_run_refuses_duplicate_request(self):
        calls = self.api(["wait"])
        (self.root / "plates.json").write_text(json.dumps(self.config), encoding="utf8")
        with subprocess.Popen([sys.executable, "-B", SCRIPT, "generate", "--execute", "--project", self.root],
                              env=self.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as active:
            try:
                self.assertTrue(self.server.started.wait(5))
                problem = self.run_cli("resume", "--execute", code=2)
                self.assertIn("Another plate command", problem)
            finally:
                self.server.release.set()
                out, err = active.communicate(timeout=15)
        self.assertEqual(active.returncode, 0, err)
        self.assertEqual(json.loads(out)["tasks"][0]["status"], "review_required")
        self.assertEqual(len(calls), 1)

    def test_provider_errors_and_missing_key(self):
        calls = self.api([401, "blocked", "empty"])
        del self.env["NB3_API_KEY"]
        self.run_cli("check-access", code=1)
        self.run_cli("generate", "--execute", code=1)
        self.assertEqual(calls, [])
        self.env["NB3_API_KEY"] = KEY
        for command, failure in [("generate", "authentication"), ("retry", "blocked"), ("retry", "no_image")]:
            result = self.run_cli(command, "--execute", code=1)
            self.assertEqual(result["tasks"][0]["error"], failure)

    def test_invalid_late_task_prevents_all_requests(self):
        calls = self.api([])
        self.run_cli("generate", "--exec", code=2)
        self.assertEqual(calls, [])
        self.config["tasks"].append({"id": "bad", "roi": [0, 0, 101, 99], "prompt": "x"})
        self.run_cli("generate", "--execute", code=2)
        self.assertEqual(calls, [])
        self.config["tasks"].pop()
        (self.root / "assets").mkdir()
        for name in ("manifest", "plate_manifest"):
            (self.root / "assets" / (name + ".json")).write_text("{}", encoding="utf8")
        self.run_cli("generate", "--execute", code=2)
        self.assertEqual(calls, [])
        self.config["api"]["endpoint"] = "https://example.invalid/{model}:generateContent?key=hidden"
        self.run_cli("check-access", code=2)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
