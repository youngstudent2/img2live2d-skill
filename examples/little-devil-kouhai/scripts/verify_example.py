"""Offline release checks. Uses the Python standard library only."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
INVENTORY = ROOT / "manifest.json"
ZIP = "vts/kouhai_v3_VTS_share.zip"
ENGINES = {"hair.mjs", "hair_data.mjs", "tail.mjs", "tail_weights.mjs", "seams.mjs", "rig-solver.js",
           "webgl-artmesh.js", "physics.js", "deformer-3d.js", "garment-volume.js", "blendshape-order.js",
           "mesh-glue.js"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(name):
    return json.loads((ROOT / name).read_bytes())


def digest(file):
    sha = hashlib.sha256()
    # Match the Git archive and the motion report on Windows checkouts.
    if file.suffix in {".js", ".mjs", ".css", ".html", ".py"}:
        return hashlib.sha256(file.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def inventory():
    files = {}
    for folder in ("assets", "layers", "qa", "vts", "src"):
        for file in (ROOT / folder).rglob("*"):
            if file.is_file() and file.suffix != ".md":
                files[file.relative_to(ROOT).as_posix()] = file
    for name in ("LICENSE-ARTWORK.md", "source-credits.json", "server.mjs", "index.html", "styles.css",
                 "scripts/check_binding.mjs", "scripts/binding_weights.py", "scripts/hair_weights.py",
                 "scripts/tail_build.py"):
        files[name] = ROOT / name
    result = {}
    for name, file in sorted(files.items()):
        require(file.resolve().is_relative_to(ROOT) and not file.is_symlink(), name)
        require(0 < file.stat().st_size < 100 * 1024 ** 2, "Unexpected size: " + name)
        result[name] = digest(file)
    return result


def check_web(files):
    sources = read("source-credits.json")
    plates = read("assets/nb3_v3_manifest.json")
    require(len(plates) == 43 and plates.keys() == sources["inputs"].keys(), "Input inventory mismatch")
    for key, path in plates.items():
        require(files.get("assets/" + path) == sources["inputs"][key]["sha256"], "Invalid plate: " + key)
    require(files["assets/master_4k.png"] == sources["master"]["sha256"], "Master image mismatch")
    paint = sources["handPaint"]
    require(files["assets/hand_cel_source.png"] == paint["sha256"], "Hand paint mismatch")
    rig = read("assets/rig_v3.json")
    require(rig["canvasSize"] == [2304, 3456] and len(rig["groups"]) == 10, "Unexpected model")
    atlases = [Path(name).as_posix() for name in rig["atlases"]]
    require(len(atlases) == len(set(atlases)) == 12 and set(atlases) <= files.keys(), "Missing atlas")
    with (ROOT / "assets/kouhai_commercial_200layers_4k.psd").open("rb") as psd:
        header = psd.read(26)
        require(header[:6] == b"8BPS\x00\x01" and struct.unpack(">II", header[14:22]) == (3456, 2304),
                "Invalid PSD signature or dimensions")
    crops, local = read("layers/index.json"), read("layers/rig.json")
    ids = {item["id"] for item in rig["layers"]}
    require(len(ids) == len(crops) == len(local["atlases"]) == 265, "Unexpected layer inventory")
    for i, (layer, crop, entry) in enumerate(zip(rig["layers"], crops, local["layers"], strict=True)):
        name = layer["id"] + ".png"
        require(crop["id"] == entry["id"] == layer["id"] and crop["bbox"] == entry["bbox"] == layer["bbox"],
                "Placement mismatch: " + name)
        require(local["atlases"][i] == name and entry["atlas"] == i and "layers/" + name in files, name)
        require(0 <= layer["atlas"] < 12, "Bad atlas index: " + name)
    # Two buttons are created on boot. check_studio.mjs also tests this catalog against the live DOM.
    recorder = (ROOT / "src/ui/demo-recorder.js").read_text(encoding="utf-8")
    catalog = recorder.split("export const EXPRESSION_CATALOG = [", 1)[-1].split("];", 1)[0]
    ids = re.findall(r"key:\s*'([A-Za-z0-9]+)'", catalog)
    require(len(ids) == len(set(ids)) == 16, "Unexpected Studio catalog")
    binding = read("qa/binding.json")
    roll = binding["roll"]
    require(roll["frames"] == 122 and roll["stepDeg"] == .01 and 0 < roll["maxStepPx"] < .5,
            "Check continuity at both roll tangencies")
    expected = {"assets/rig_v3.json", "src/ui/studio.js", "scripts/check_binding.mjs"} | {
        "src/engine/" + name for name in ENGINES}
    require(expected == binding["sha256"].keys() and
            all(files.get(k) == v for k, v in binding["sha256"].items()),
            "Web rig or QA changed. Rerun node scripts/check_binding.mjs --write-report")
    stats = binding["stats"]
    require(len(binding["expressions"]) == 16 and set(ids) == set(binding["expressions"])
            and binding["fps"] == 60 and binding["primary"] == {"expression": "smug", "frames": 600}
            and len(set(binding["selected"])) == 14 and binding["neutralSamples"] == 3
            and stats["frames"] == 827 and stats["restMaxPx"] == stats["facialMaxPx"] == 0
            and stats["newInversions"] == stats["tailInversions"]["after"] == 0
            and 0 <= stats["armMeanAbsErrorPx"]["after"] < stats["armMeanAbsErrorPx"]["before"]
            and len(binding["pins"]) == 3 and {p["label"] for p in binding["pins"]} == {"fringe", "neck", "waist"}
            and all(0 <= p["afterPx"] < min(.01, p["beforePx"]) for p in binding["pins"]),
            "Incomplete or failing Web binding report")
    return ids


def check_native(files, ids):
    report = read("vts/verification.json")
    archive = report["archive"]
    require(archive["sha256"] == files[ZIP] and archive["bytes"] == (ROOT / ZIP).stat().st_size,
            "Native report is stale")
    prefix = "kouhai_v3/"
    model, vt = "kouhai_v3.model3.json", "kouhai_v3.vtube.json"
    mouse = "备用配置_鼠标9轴跟手版/" + vt
    with ZipFile(ROOT / ZIP) as z:
        require(z.testzip() is None, "Bad ZIP CRC")
        names = z.namelist()
        require(len(names) == len(set(names)) == archive["files"] == 30, "Duplicate or missing entries in VTS package")
        require(z.read("LICENSE-ARTWORK.md") == (ROOT / "LICENSE-ARTWORK.md").read_bytes(),
                "VTS terms differ from artwork terms")
        refs = json.loads(z.read(prefix + model))["FileReferences"]
        files_in_model = {model, vt, "icon.png", refs["Moc"], refs["Physics"], refs["DisplayInfo"], *refs["Textures"]}
        moc = z.read(prefix + refs["Moc"])
        require(moc[:5] == b"MOC3\x05" and len(refs["Textures"]) == 3, "MOC or textures")
        model_sha = hashlib.sha256(moc).hexdigest()
        diagnostics = read("vts/tracking-diagnostics.json")
        require(model_sha == diagnostics["modelSha256"], "Tracking report is stale")
        if "hairMotion" in report:
            motion = report["hairMotion"]
            physics_sha = hashlib.sha256(z.read(prefix + refs["Physics"])).hexdigest()
            require(motion.get("modelSha256", model_sha) == model_sha and
                    motion.get("physicsSha256", physics_sha) == physics_sha, "Native hair motion report is stale")
        expected = set(ids) | {"hide_body_acc", "hide_head_acc"}
        expressions = refs["Expressions"]
        require(len(expressions) == 18 and {e["Name"] for e in expressions} == expected, "Preset mismatch")
        for item in expressions:
            require(item["File"] == "expressions/" + item["Name"] + ".exp3.json", "Invalid preset reference")
            files_in_model.add(item["File"])
        require(all(re.fullmatch(r"[A-Za-z0-9_./-]+", f) and ".." not in f.split("/") for f in files_in_model),
                "Invalid native path")
        require(set(names) == {prefix + f for f in files_in_model} | {mouse, "导入与热键说明.txt", "LICENSE-ARTWORK.md"},
                "Unexpected or missing files in VTS package")
        face, pointer = (json.loads(z.read(n)) for n in (prefix + vt, mouse))
        keys = face["Hotkeys"]
        require(face["FileReferences"]["Model"] == pointer["FileReferences"]["Model"] == model, "Profile model")
        require(keys == pointer["Hotkeys"] and len(keys) == 18 and
                {entry["File"] for entry in keys} == {k + ".exp3.json" for k in expected}, "Hotkey mapping")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-manifest", action="store_true", help="Refresh pins after a reviewed release change")
    args = parser.parse_args()
    files = inventory()
    ids = check_web(files)
    check_native(files, ids)
    report = {"name": "little-devil-kouhai", "version": read("package.json")["version"],
              "artworkLicense": "LICENSE-ARTWORK.md", "expressions": ids, "sha256": files}
    if args.write_manifest:
        INVENTORY.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    else:
        release = read("manifest.json")
        pinned = release["sha256"]
        changed = [p for p in files.keys() | pinned.keys() if files.get(p) != pinned.get(p)]
        require(not changed, "Changed, missing or unlisted files: " + ", ".join(sorted(changed)))
        require(report == release, "Release metadata mismatch")
    print(f"Verified {len(files)} files, 43 plates and hand paint, 265 layers, 12 Web atlases, 16 presets and 2 VTS toggles.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as err:
        sys.exit(f"Example verification failed: {err}")
