"""Wrap four reviewed runtime ZIPs for distribution without altering any model member.

Maintainers with fresh exports can run:
    python scripts/native_release.py EXPORT_DIR CORE_COMPARISON_JSON BRAID_PROBE_JSON
Then inspect the reports and run scripts/verify_example.py --write-manifest.
A checkout without the source ZIPs can validate the distributed files directly.
"""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = {
    "kouhai_v3_VTS_share.zip": "kouhai_v3_live_braid",
    "kouhai-vts-2k.zip": "kouhai_v3_live_braid_2k",
    "kouhai-vbridger.zip": "kouhai_v3_vb_braid",
    "kouhai-vbridger-2k.zip": "kouhai_v3_vb_braid_2k",
}
MOUSE = "备用配置_鼠标跟随/"
GUIDE = "导入与热键说明.txt"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def extras(model, face):
    # Override pointer axes only. Retain this profile's speech ranges, options and keys.
    profile = json.loads((ROOT / "vts_pipeline/mouse-profile.json").read_bytes())
    axes = {p["OutputLive2D"]: p for p in profile["ParameterSettings"]
            if p["Input"] in ("MousePositionX", "MousePositionY")}
    bindings = face["ParameterSettings"]
    require(len(axes) == 10 and axes.keys() <= {p["OutputLive2D"] for p in bindings}, "Missing pointer axes")
    pointer = {**face, "ModelPositionMovement": profile["ModelPositionMovement"],
               "ParameterSettings": [axes.get(p["OutputLive2D"], p) for p in bindings]}
    kind = "VBridger" if "_vb_" in model else "VTube Studio"
    quality = "2K" if model.endswith("_2k") else "4K"
    keys = "\n".join(f"{h['Triggers']['Trigger1'] or '—'}  {h['Name']}" for h in face["Hotkeys"])
    guide = f"""小恶魔学妹 · Little Devil Kouhai · {kind} {quality}
个人直播可变现。禁止转售模型。完整许可见 LICENSE-ARTWORK.md。
Personal livestream monetization is permitted. Resale is prohibited. See LICENSE-ARTWORK.md.

解压后，仅把整个 {model} 文件夹放入 VTube Studio 的 Live2DModels 目录，重新加载模型。
默认面捕。改用鼠标跟随时，先将原 .vtube.json 备份到模型目录外，再换成备用目录下的同名文件。
Extract the ZIP. Copy only {model} into Live2DModels and reload the model in VTube Studio.
Face tracking is the default. To use mouse tracking, back up the active .vtube.json outside
the model folder and replace it with the file from the alternate folder.

切换表情前先取消上一表情。两个饰品开关可与表情独立叠加。
Use one facial expression at a time. The accessory toggles can be combined with it.
小键盘 N0–N9 预绑定。标有 — 的项目可在 VTS 中自行绑定。
N0–N9 are numpad keys. Assign any entry marked — in VTube Studio.

{keys}
"""
    return {"LICENSE-ARTWORK.md": (ROOT / "LICENSE-ARTWORK.md").read_bytes(),
            GUIDE: guide.encode("utf-8-sig"), MOUSE + model + ".vtube.json": encode(pointer)}


def wrap(source, target, row, core):
    model = source.stem
    require(row["model"] == model and row["archiveSha256"] == sha(source.read_bytes()), f"{model} source digest")
    with ZipFile(source) as z:
        names = z.namelist()
        require(len(names) == len(set(names)) == 34 and all(n.startswith(model + "/") and
                ".." not in n and "\\" not in n and ":" not in n for n in names), f"{model} inventory")
        data = {name: z.read(name) for name in names}
    base = model + "/" + model
    face = json.loads(data[base + ".vtube.json"])
    require(sha(data[base + ".moc3"]) == core["moc"] and face["ModelID"] == row["profile"], model)
    data.update(extras(model, face))
    with ZipFile(target, "x") as z:
        for name, raw in sorted(data.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_STORED if name.endswith(".png") else ZIP_DEFLATED
            z.writestr(info, raw)
    with ZipFile(target) as z:
        require(z.namelist() == sorted(data) and all(z.read(name) == raw for name, raw in data.items()),
                f"{model} repack mismatch")
    fields = ("model", "profile", "bindings", "hotkeys", "textureSize", "entries")
    return {**{k: row[k] for k in fields}, "sourceSha256": row["archiveSha256"],
            "sha256": sha(target.read_bytes()), "bytes": target.stat().st_size, "files": len(data),
            "physicsSha256": sha(data[base + ".physics3.json"])}


def summarize(measurements):
    return {
        "rootP95Pixels": {s: measurements["side_braid_" + s]["root"]["p95"] for s in ("L", "R")},
        "triangleFlipSamples": sum(v.get("flipped", 0) for v in measurements.values()),
        "paintedFlipSamples": sum(v.get("paintedFlips", 0) for v in measurements.values()),
        "paintedTriangles": sum(len(v.get("paintedTriangles", [])) for v in measurements.values()),
    }


def build(exports, core, probe):
    require(core["passed"] and probe["afterMoc"] == core["moc"] and
            probe["beforeMoc"] == core["previousMoc"], "Inconsistent native checks")
    audit = {p["model"]: p for p in core["profileAudit"]}
    require(set(audit) == set(PACKAGES.values()), "Missing a native package")
    diagnostics = {
        "runtime": "Offline Cubism Core and PurismCore. No live capture or VTube Studio client test.",
        "modelSha256": core["moc"],
        "comparison": {k: core[k] for k in ("samples", "poses", "drawables", "parts", "params",
                       "maxVertexDifferenceCubismUnits", "maxOpacityDifference", "renderOrderSamples",
                       "renderOrderMismatches", "csmHasMocConsistency")},
        "braids": {
            "poses": probe["frames"],
            "sampling": "Both layers at alpha >= 96, original y 560 to 750, 6 by 5 pixel stride. "
                        "Tip delta uses y >= 1108. A painted flip contains a texel centre with alpha >= 48.",
            "baselineSha256": probe["beforeMoc"],
            "tipDeltaMaxPixels": {s: probe["after"]["side_braid_" + s]["tipDelta"]["peak"] for s in ("L", "R")},
            "baseline": summarize(probe["before"]),
            "release": summarize(probe["after"]),
        },
    }
    report = {
        "modelSha256": core["moc"], "textureSha256": core["textureSha256"],
        "expressionPresets": 23, "accessorySwitches": 2, "boundNumpadKeys": 10,
        "limitations": [
            "Offline pose comparisons cover the shared MOC. The client, camera and live physics were not tested.",
            "Lower hair meshes still show painted triangle inversions in the probe. Counts include repeated frames.",
            "Flips including transparent margins increased. This metric does not determine visible artifacts.",
        ],
    }
    dest = ROOT / "vts"
    with TemporaryDirectory(dir=dest) as tmp:
        out = Path(tmp)
        report["archives"] = {name: wrap(exports / (model + ".zip"), out / name, audit[model], core)
                              for name, model in PACKAGES.items()}
        (out / "tracking-diagnostics.json").write_bytes(encode(diagnostics))
        (out / "verification.json").write_bytes(encode(report))
        for f in out.iterdir():
            f.replace(dest / f.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exports", type=Path)
    parser.add_argument("comparison", type=Path)
    parser.add_argument("probe", type=Path)
    args = parser.parse_args()
    build(args.exports, json.loads(args.comparison.read_bytes()), json.loads(args.probe.read_bytes()))
