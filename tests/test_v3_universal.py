"""Verify the full-blooded V3 universal Live2D engine wired into build-web."""
import json
import os
from pathlib import Path
from subprocess import run
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image, ImageDraw

SKILL = Path(__file__).resolve().parents[1] / "skills/img2live2d"
CLI = SKILL / "scripts/l2d.mjs"


def rect_png(path: Path, size, box, color):
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(im).rectangle(box, fill=color)
    im.save(path)


class V3UniversalEngine(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(prefix="l2d v3 ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.proj = self.root / "char"
        self.proj.mkdir()
        (self.proj / "layers").mkdir()
        (self.proj / "assets").mkdir()
        self.size = (512, 1024)
        Image.new("RGBA", self.size, (205, 210, 218, 255)).save(self.proj / "assets/master.png")
        parts = [
            ("leg_L", "左腿鞋", "body", "L", "01_Legs", (180, 620, 248, 990), (248, 224, 214, 255), {}),
            ("torso_body", "上身外套", "body", None, "02_Body", (150, 320, 362, 650), (179, 213, 236, 255), {"depth": 0.6}),
            ("neck_base", "脖子", "neck", None, "02_Body", (226, 286, 286, 360), (252, 232, 224, 255), {}),
            ("ear_L", "左耳", "ear", "L", "03_Head", (142, 178, 178, 236), (252, 232, 224, 255), {}),
            ("ear_R", "右耳", "ear", "R", "03_Head", (334, 178, 370, 236), (252, 232, 224, 255), {}),
            ("face_base", "脸底", "face", None, "03_Head", (166, 110, 346, 300), (252, 232, 224, 255), {}),
            ("blush_mul", "脸红", "feature", None, "03_Head", (184, 218, 328, 252), (240, 140, 160, 180),
             {"blend": "multiply", "showIn": ["shy_blush"], "visible": False, "psdVisible": False}),
            ("eye_L_sclera", "左眼白", "sclera", "L", "04_Eyes", (196, 184, 238, 216), (255, 255, 255, 255), {}),
            ("eye_L_iris", "左虹膜", "iris", "L", "04_Eyes", (206, 188, 228, 212), (77, 140, 232, 255),
             {"clipBy": "eye_L_sclera"}),
            ("eye_L_hl", "左高光", "iris", "L", "04_Eyes", (210, 192, 218, 200), (255, 255, 255, 255),
             {"clipBy": "eye_L_sclera", "blend": "add", "jelly": True}),
            ("eye_L_lash", "左睫毛", "lash", "L", "04_Eyes", (194, 180, 240, 194), (92, 67, 67, 255), {}),
            ("eye_R_sclera", "右眼白", "sclera", "R", "04_Eyes", (274, 184, 316, 216), (255, 255, 255, 255), {}),
            ("eye_R_iris", "右虹膜", "iris", "R", "04_Eyes", (284, 188, 306, 212), (77, 140, 232, 255),
             {"clipBy": "eye_R_sclera"}),
            ("eye_R_lash", "右睫毛", "lash", "R", "04_Eyes", (272, 180, 318, 194), (92, 67, 67, 255), {}),
            ("brow_L", "左眉", "brow", "L", "04_Eyes", (196, 162, 238, 174), (160, 128, 120, 255), {}),
            ("brow_R", "右眉", "brow", "R", "04_Eyes", (274, 162, 316, 174), (160, 128, 120, 255), {}),
            ("mouth_line", "闭嘴", "mouth", None, "05_Mouth", (238, 250, 274, 260), (92, 67, 67, 255), {}),
            ("mouth_A", "A口型", "cavity", None, "05_Mouth", (240, 248, 272, 274), (200, 90, 110, 255),
             {"vowel": "A", "visible": False, "psdVisible": False}),
            ("bangs_front", "前刘海", "hair", None, "06_Hair", (170, 92, 342, 196), (227, 201, 192, 255), {}),
            ("beret_top", "贝雷帽", "accessory", None, "06_Hair", (146, 56, 366, 134), (179, 213, 236, 255),
             {"toggleGroup": "beret", "blend": "metallic", "specular": {"gain": 0.7, "tilt": 0.35, "warmth": 0.2}}),
        ]
        layers = []
        for ident, name, role, side, group, box, color, extra in parts:
            file_rel = f"layers/{ident}.png"
            rect_png(self.proj / file_rel, self.size, box, color)
            row = {"id": ident, "name": name, "role": role, "side": side, "group": group,
                   "file": file_rel, "x": 0, "y": 0, "opacity": 1, "visible": True, "blend": "normal"}
            row.update(extra)
            layers.append(row)
        manifest = {
            "name": "V3TestChar",
            "width": self.size[0],
            "height": self.size[1],
            "solver": "v3",
            "toggles": {"beret": {"label": "贝雷帽", "defaultVisible": True}},
            "seeThrough": {"enabled": True, "browAlpha": 0.30},
            "presets": {
                "neutral": {},
                "shy_blush": {"smile": 0.4, "blush": 0.9, "cheekPuff": 0.5, "eyeSmile": 0.5},
                "surprised": {"mouth": 0.85, "vowel": "A", "pupilScale": 0.72, "eyeScale": 1.15, "browY": 0.7},
            },
            "layers": layers,
        }
        (self.proj / "layers.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        spec = {
            "tier": "T3",
            "motionRange": {"yawDeg": 42, "pitchDeg": 28, "rollDeg": 24, "bodyDeg": 14, "bodyLeanZ": 0.6},
            "expressions": {"count": 3, "names": ["neutral", "shy_blush", "surprised"]},
        }
        (self.proj / "rig_spec.json").write_text(json.dumps(spec), encoding="utf-8")
        self.env = dict(os.environ, L2D_PYTHON=sys.executable, PYTHONUTF8="1")

    def test_v3_build_psd_and_solver_behavior(self):
        # 1. PSD accepts multiply / add / metallic blends cleanly
        psd_res = run(["node", CLI, "psd", "--project", self.proj], env=self.env, encoding="utf8", capture_output=True)
        self.assertEqual(psd_res.returncode, 0, psd_res.stderr)
        self.assertTrue(json.loads(psd_res.stdout)["source_verified"])

        # 2. build-web ships all character-agnostic V3 engine primitives alongside artmesh.js
        build_res = run(["node", CLI, "build-web", "--project", self.proj], env=self.env, encoding="utf8", capture_output=True)
        self.assertEqual(build_res.returncode, 0, build_res.stderr)
        web = self.proj / "web"
        for mod in ("artmesh.js", "deformer-3d.js", "garment-volume.js", "blendshape-order.js",
                    "mesh-glue.js", "physics-core.js", "chain-physics.js", "binding.js"):
            self.assertTrue((web / mod).is_file(), f"Missing runtime module {mod}")

        rig = json.loads((web / "rig.json").read_text(encoding="utf-8"))
        self.assertEqual(rig["solver"], "v3")
        by_id = {l["id"]: l for l in rig["layers"]}
        self.assertEqual(by_id["blush_mul"]["blend"], "multiply")
        self.assertEqual(by_id["eye_L_hl"]["blend"], "add")
        self.assertEqual(by_id["beret_top"]["blend"], "metallic")
        self.assertEqual(by_id["beret_top"]["toggleGroup"], "beret")

        # 3. Verify V3 solver math directly in Node
        check_js = r"""
        import fs from 'node:fs';
        import path from 'node:path';
        import { pathToFileURL } from 'node:url';
        const web = process.argv[1];
        await import(pathToFileURL(path.join(web, 'binding.js')).href);
        const rig = JSON.parse(fs.readFileSync(path.join(web, 'rig.json'), 'utf8'));
        const solver = globalThis.L2DBinding.create(rig);
        const defs = Object.fromEntries(rig.layers.map(l => [l.id, l]));
        const maxDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
        const yRange = vs => {
          let lo = Infinity, hi = -Infinity;
          for (let i = 1; i < vs.length; i += 2) { lo = Math.min(lo, vs[i]); hi = Math.max(hi, vs[i]); }
          return [lo, hi];
        };

        // A. Zero-drift neutral rest
        const rest = solver.solve({});
        let restErr = 0;
        for (const l of rig.layers) {
          restErr = Math.max(restErr, maxDiff(rest.layers[l.id].verts, l.mesh.verts));
        }
        if (restErr !== 0) throw new Error('Rest drift: ' + restErr);
        if (Object.keys(rest.meta).length !== 0) throw new Error('Expected zero rest specular');

        // B. Mouth stays INSIDE chin at extreme downward diagonal turn (angleX=1, angleY=-1, angleZ=1)
        const ext = solver.solve({ angleX: 1, angleY: -1, angleZ: 1, mouth: 1, smile: 1 });
        const chinMaxY = yRange(ext.layers.face_base.verts)[1];
        const mouthMaxY = yRange(ext.layers.mouth_line.verts)[1];
        if (mouthMaxY > chinMaxY) throw new Error(`Mouth escaped chin: ${mouthMaxY} > ${chinMaxY}`);

        // C. Feet stay firmly planted during bodyZ=+-1 and bodyLeanZ=1
        const bodyTilt = solver.solve({ bodyZ: 1, bodyLeanZ: 1 });
        const legDrift = maxDiff(bodyTilt.layers.leg_L.verts.slice(-16), defs.leg_L.mesh.verts.slice(-16));
        if (legDrift > 0.01) throw new Error('Foot lifted during body tilt: ' + legDrift);

        // D. Dynamic Z-order: far-side ear tucks behind face_base on high yaw
        const yawR = solver.solve({ angleX: 0.9 });
        if (yawR.order.indexOf('ear_R') >= yawR.order.indexOf('face_base'))
          throw new Error('Far ear R failed to tuck behind face on yaw +');
        const yawL = solver.solve({ angleX: -0.9 });
        if (yawL.order.indexOf('ear_L') >= yawL.order.indexOf('face_base'))
          throw new Error('Far ear L failed to tuck behind face on yaw -');

        // E. Expression layer switching + vowel + toggleGroup + seeThrough + metallic spec + jelly lag
        const shy = solver.solve({ expression: 'shy_blush', expressionWeight: 1, angleX: 0.5, jellyX: 0.8 });
        if (!shy.layers.blush_mul.visible || shy.layers.blush_mul.opacity < 0.9)
          throw new Error('shy_blush overlay failed to activate');
        const off = solver.solve({ disabledGroups: ['beret'] });
        if (off.layers.beret_top.visible) throw new Error('beret toggleGroup failed to hide');
        const vow = solver.solve({ vowel: 'A', mouth: 0.9 });
        if (!vow.layers.mouth_A.visible || vow.layers.mouth_A.opacity < 0.8)
          throw new Error('AIUEO vowel A layer failed to activate');
        if (!shy.extraPasses.some(p => p.id === 'brow_L'))
          throw new Error('See-through brow pass missing');
        if (!(shy.meta.beret_top?.spec?.[1] > 0.1))
          throw new Error('Metallic specular glint did not activate in motion');
        const noJelly = solver.solve({ jellyX: 0 });
        const withJelly = solver.solve({ jellyX: 0.9 });
        if (maxDiff(noJelly.layers.eye_L_hl.verts, withJelly.layers.eye_L_hl.verts) < 1.0)
          throw new Error('Jelly highlight failed to respond to jellyX');

        // F. Zero inverted triangles on face_base across extreme corners
        const area2 = (p, a, b, c) => (p[2*b]-p[2*a])*(p[2*c+1]-p[2*a+1])-(p[2*b+1]-p[2*a+1])*(p[2*c]-p[2*a]);
        for (const ax of [-1, 0, 1]) for (const ay of [-1, 0, 1]) for (const az of [-1, 0, 1]) {
          const f = solver.solve({ angleX: ax, angleY: ay, angleZ: az });
          const { tris, verts: bv } = defs.face_base.mesh;
          const cv = f.layers.face_base.verts;
          for (let t = 0; t < tris.length; t += 3) {
            const ref = area2(bv, tris[t], tris[t+1], tris[t+2]);
            if (Math.abs(ref) < 1) continue;
            if (area2(cv, tris[t], tris[t+1], tris[t+2]) / ref <= 0)
              throw new Error(`Inverted face triangle at (${ax},${ay},${az})`);
          }
        }
        console.log(JSON.stringify({ ok: true, restErr, chinGap: +(chinMaxY - mouthMaxY).toFixed(2), legDrift }));
        """
        node_res = run(["node", "--input-type=module", "-e", check_js, str(web)],
                       env=self.env, encoding="utf8", capture_output=True)
        self.assertEqual(node_res.returncode, 0, node_res.stderr + node_res.stdout)
        payload = json.loads(node_res.stdout.strip().splitlines()[-1])
        self.assertTrue(payload["ok"])
        self.assertGreater(payload["chinGap"], 0)


if __name__ == "__main__":
    unittest.main()
