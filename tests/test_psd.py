"""Offline round trips, malformed inputs and a second PSD reader when installed."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"
sys.path.insert(0, str(SCRIPTS))
import psd


class TestPSD(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.dst = self.root / "export/model.psd"
        base = Image.new("RGBA", (131, 4), (32, 64, 96, 255))
        for i in range(131):
            base.putpixel((i, 0), (i, 60, 120, 255))
        base.save(self.root / "base.png")
        Image.new("RGBA", (3, 2), (224, 128, 0, 255)).save(self.root / "上.png")
        self.layers = [
            dict(id="back", name="头发🌸", group="发", file="base.png"),
            dict(id="tint", group="发", file="上.png", x=1, y=1, opacity=0.5),
            dict(id="hidden", group="眼", file="上.png", visible=False),
            dict(id="top", group="发", file="上.png", x=129, y=6),
            dict(id="accent", file="上.png", x=80, y=2),
        ]
        self.save()

    def save(self):
        data = dict(width=132, height=8, layers=self.layers)
        (self.root / "layers.json").write_text(json.dumps(data), encoding="utf-8")

    def cli(self, *args, success=True):
        run = subprocess.run([sys.executable, "-B", SCRIPTS / "psd.py", *args], capture_output=True)
        self.assertEqual(run.returncode, 0 if success else 1, run.stderr or run.stdout)
        result = json.loads(run.stdout)
        self.assertIs(result["valid"], success)
        return result

    def test_cli_and_source_pixels(self):
        result = self.cli("psd", "--project", self.root)
        self.assertEqual((result["art_layers"], result["folders"], result["dpi"]), (5, 3, 300))
        self.assertTrue(result["source_verified"])
        self.assertFalse(self.cli("validate-psd", "--file", self.dst)["source_verified"])
        self.assertTrue(self.cli("validate-psd", "--file", self.dst, "--project", self.root)["pixel_check"])
        Image.new("RGBA", (3, 2), "black").save(self.root / "上.png")
        failure = self.cli("validate-psd", "--file", self.dst, "--project", self.root, success=False)
        self.assertIn("pixels differ", failure["error"])
        self.cli("psd", "--project", self.root, "--out", self.dst)
        self.assertTrue(psd.validate(self.dst, self.root)["source_verified"])

    def test_expression_can_be_enabled_in_web_and_hidden_in_psd(self):
        self.layers[1].update(role="lid", visible=True, psdVisible=False)
        self.save()
        psd.export(self.root)
        self.assertTrue(psd.validate(self.dst, self.root)["source_verified"])
        with Image.open(self.dst) as image:
            self.assertEqual(image.getpixel((1, 1))[:3], (32, 64, 96))
        self.layers[1]["psdVisible"] = True
        self.save()
        self.cli("validate-psd", "--file", self.dst, "--project", self.root, success=False)
        self.layers[1]["psdVisible"] = 1
        self.save()
        self.cli("psd", "--project", self.root, success=False)

    def test_interoperability(self):
        psd.export(self.root)
        # Pillow reads the merged RGB independently of our decoder.
        with Image.open(self.dst) as image:
            self.assertEqual(image.getpixel((1, 1))[:3], (128, 96, 48))
            self.assertEqual(image.getpixel((1, 0))[:3], (1, 60, 120))
            self.assertEqual(image.getpixel((131, 7))[:3], (224, 128, 0))
        try:
            from psd_tools import PSDImage
        except ImportError:
            return
        doc = PSDImage.open(self.dst)
        self.assertEqual([x.name for x in doc], ["发", "眼", "发", "accent"])
        self.assertEqual(doc[0][0].name, "头发🌸")
        self.assertEqual(doc[0][1].opacity, 128)
        self.assertFalse(doc[1][0].visible)
        self.assertEqual(doc[2][0].bbox, (129, 6, 132, 8))
        self.assertEqual(doc.topil().getpixel((120, 6))[3], 0)

    def test_corruption(self):
        psd.export(self.root)
        data = self.dst.read_bytes()
        hidden = "hidden".encode("utf-16-be")
        self.assertIn(hidden, data)
        for broken in [data[:-1], data+b"x", data[:-1]+bytes([data[-1]^1]),
                       data.replace(hidden, "hiddEn".encode("utf-16-be")), data[:123],
                       data.replace(b"8BIMlsct", b"8BIMfail")]:
            self.dst.write_bytes(broken)
            with self.assertRaises(ValueError):
                psd.validate(self.dst)

    def test_rejected_inputs_preserve_output(self):
        psd.export(self.root)
        original = self.dst.read_bytes()
        Image.new("RGB", (2, 2)).save(self.root / "rgb.png")
        for change in [dict(x=131), dict(id="top"), dict(file="../outside.png"), dict(file="rgb.png"),
                       dict(visible="false"), dict(opacity=1.2), dict(clipBy="hidden"), dict(blend="unknown")]:
            with self.subTest(change=change):
                old = self.layers[-1]
                self.layers[-1] = dict(old, **change)
                self.save()
                with self.assertRaises(ValueError):
                    psd.export(self.root)
                self.layers[-1] = old
                self.assertEqual(self.dst.read_bytes(), original)
                self.assertEqual(list(self.dst.parent.iterdir()), [self.dst])
        self.save()
        with self.assertRaises(ValueError):
            psd.export(self.root, self.root / "base.png")

    def test_clipping(self):
        self.layers[1].update(clipBy="back", blend="multiply", opacity=1, x=129)
        self.save()
        psd.export(self.root)
        with Image.open(self.dst) as image:
            self.assertEqual(image.getpixel((129, 1))[:3], (28, 32, 0))
            self.assertEqual(image.getpixel((131, 1))[:3], (255, 255, 255))


if __name__ == "__main__":
    unittest.main()
