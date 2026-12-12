"""Exercise generated Web chains, normalized presets, and native Glue end to end."""
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image


SCRIPTS = Path(__file__).resolve().parents[1] / "skills/img2live2d/scripts"


def read(path):
    return json.loads(path.read_bytes())


def exercise(root):
    layers = []

    def add(key, role, x, y, w, h, color, **props):
        file = key + ".png"
        Image.new("RGBA", (w, h), color).save(root / file)
        layers.append(dict(id=key, role=role, x=x, y=y, file=file, **props))

    # IDs deliberately don't use any of the archived character's naming rules.
    add("skin", "face", 25, 25, 190, 192, "bisque")
    add("collar", "neck", 88, 178, 64, 66, "wheat")
    add("panel", "body", 30, 186, 165, 84, "brown")
    for side, x in [("L", 56), ("R", 144)]:
        add("white"+side, "sclera", x, 95, 40, 36, "white", side=side)
        add("disc"+side, "iris", x+6, 97, 28, 32, "navy", side=side)
        add("edge"+side, "lash", x, 92, 40, 4, "black", side=side)
    add("stroke", "mouth", 110, 156, 20, 5, "maroon")
    add("strand", "hair", 8, 15, 28, 220, "brown")
    add("swish", "tail", 198, 171, 23, 96, "red")
    spec = dict(tier="T3", motionRange=dict(yawDeg=30, pitchDeg=23, rollDeg=30, bodyDeg=18, bodyLeanZ=1))
    seams = [dict(a="collar", b="panel", points=[[.25,.2],[.75,.2]], weightB=.3)]
    presets = dict(neutral={}, smile=dict(smile=1, blink=.12, blinkL=.2, mouth=.43, angleX=.2), blink=dict(blink=1))
    source = dict(width=240, height=280, layers=layers, skeleton=dict(glues=seams), presets=presets)
    (root / "layers.json").write_text(json.dumps(source), encoding="utf-8")
    (root / "rig_spec.json").write_text(json.dumps(spec), encoding="utf-8")
    subprocess.run([sys.executable, "-B", SCRIPTS / "project.py", "build-web", "--project", root], check=True)
    skeleton = read(root / "web/rig.json")["binding"]["skeleton"]
    assert {chain["layer"] for chain in skeleton["chains"]} == {"strand","swish"}
    subprocess.run(["node", SCRIPTS / "vts/build_vts.mjs", "--project", root, "--model", "sample",
                    "--work", root / "work", "--atlas-size", "2048", "--parity-check", "--pack-zip"],
                   check=True, env=dict(os.environ, PYTHON=sys.executable))
    out = root / "export/vts"
    report = read(out / "_vts_build_report.json")
    parity = report["parity"]
    assert report["plan"]["solver"] == "web_studio"
    assert "web/binding.js" in report["inputHashes"]
    assert report["glueGroups"] == 1 and report["gluePairs"] == 2
    assert report["gates"]["glue"] and parity["glueGapPx"] < .01
    assert report["gates"]["physics"] and parity["lagPoseCount"] == 6
    assert parity["axisResponse"]["ParamPhysBangsX"]["px"] > 3
    assert parity["axisResponse"]["ParamBodyAngleZ"]["px"] > 10
    assert not report["failed"] and report["zip"]["valid"]
    if report["backend"] != "none":
        assert report["gates"]["nativeBinary"] and parity["nativeJsMaxPx"] < .01
    data = (out / "sample/sample.moc3").read_bytes()
    base = struct.unpack_from("<I", data, 64)[0]
    assert struct.unpack_from("<I", data, base + 20 * 4)[0] == 1
    expression = read(out / "sample/expressions/smile.exp3.json")
    values = {p["Id"]:p["Value"] for p in expression["Parameters"]}
    assert values["ParamAngleX"] == 6 and values["ParamMouthForm"] == 1
    assert abs(values["ParamEyeLOpen"] + .2) < 1e-6 and abs(values["ParamEyeROpen"] + .12) < 1e-6


if __name__ == "__main__":
    with TemporaryDirectory(prefix="native studio ") as work:
        exercise(Path(work))
