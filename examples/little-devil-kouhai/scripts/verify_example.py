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
           "mesh-glue.js", "eyes-refit.mjs", "head-refit.mjs", "hem-refit.mjs", "strap-refit.mjs",
           "hair-join.mjs", "jewel-detail.mjs", "sleeve-detail.mjs"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(name):
    return json.loads((ROOT / name).read_bytes())


def digest(file):
    sha = hashlib.sha256()
    # Match the Git archive and the motion report on Windows checkouts.
    if file.relative_to(ROOT).parts[0] != "assets" and file.suffix in {".js", ".mjs", ".css", ".html", ".py"}:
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
    for category in ("audio", "vision"):
        for name, sha in read(f"assets/{category}/sha256.json").items():
            require(files.get(f"assets/{category}/{name}") == sha, "Changed inference resource: " + name)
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
    require(len(ids) == len(set(ids)) == 23, "Unexpected Studio catalog")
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
    require(len(binding["expressions"]) == 23 and set(ids) == set(binding["expressions"])
            and binding["fps"] == 60 and binding["primary"] == {"expression": "smug", "frames": 600}
            and len(set(binding["selected"])) == 14 and binding["neutralSamples"] == 3
            and stats["frames"] == 925 and stats["restMaxPx"] == stats["facialMaxPx"] == 0
            and stats["newInversions"] == stats["tailInversions"]["after"] == 0
            and 0 <= stats["armMeanAbsErrorPx"]["after"] < stats["armMeanAbsErrorPx"]["before"]
            and len(binding["pins"]) == 3 and {p["label"] for p in binding["pins"]} == {"fringe", "neck", "waist"}
            and all(0 <= p["afterPx"] < min(.01, p["beforePx"]) for p in binding["pins"]),
            "Incomplete or failing Web binding report")
    return ids


def check_native(files, ids):
    from native_release import PACKAGES, extras, sha

    report = read("vts/verification.json")
    tracking = read("vts/tracking-diagnostics.json")
    comparison = tracking["comparison"]
    require(tracking["modelSha256"] == report["modelSha256"] and comparison["csmHasMocConsistency"] == 1
            and comparison["poses"] == 278 and comparison["drawables"] == 266
            and comparison["renderOrderSamples"] == 278 * 266 and comparison["renderOrderMismatches"] == 0
            and tracking["braids"]["poses"] == 228, "Stale or incomplete offline model comparison")
    require(set(report["archives"]) == PACKAGES.keys() and ZIP == "vts/" + next(iter(PACKAGES))
            and {k for k in files if k.startswith("vts/") and k.endswith(".zip")} ==
            {"vts/" + k for k in PACKAGES}, "Native release inventory mismatch")
    require(len(ids) == report["expressionPresets"] == 23 and report["accessorySwitches"] == 2
            and report["boundNumpadKeys"] == 10, "Unexpected native feature count")
    expected = set(ids) | {"hide_body_acc", "hide_head_acc"}
    profiles = set()
    for name, key in PACKAGES.items():
        path = "vts/" + name
        archive = report["archives"][name]
        size = 2048 if key.endswith("_2k") else 4096
        require(archive["model"] == key and archive["textureSize"] == size and archive["sha256"] == files[path]
                and archive["bytes"] == (ROOT / path).stat().st_size, f"Stale archive report for {name}")
        prefix = key + "/"
        model, vt = key + ".model3.json", key + ".vtube.json"
        with ZipFile(ROOT / path) as z:
            names = z.namelist()
            require(len(names) == len(set(names)) == archive["files"] == 37, f"Duplicate or missing files in {name}")
            # Reading each member to EOF also checks CRCs. Never extract untrusted paths.
            raw = {n: z.read(n) for n in names}
            refs = json.loads(raw[prefix + model])["FileReferences"]
            face = json.loads(raw[prefix + vt])
            require(face["Name"] == key and face["ModelID"] == archive["profile"] and
                    face["FileReferences"]["Model"] == model and face["FileReferences"]["Icon"] == "icon.png",
                    f"Profile mismatch for {name}")
            profiles.add(face["ModelID"])
            added = extras(key, face)
            require(all(raw[n] == data for n, data in added.items()), f"Terms, instructions or mouse profile in {name}")
            expressions = refs["Expressions"]
            require(len(expressions) == len(expected) == 25 and {e["Name"] for e in expressions} == expected
                    and all(e["File"] == "expressions/" + e["Name"] + ".exp3.json" for e in expressions),
                    f"Preset mismatch for {name}")
            require(refs["Moc"] == key + ".moc3" and refs["Physics"] == key + ".physics3.json"
                    and refs["DisplayInfo"] == key + ".cdi3.json" and
                    refs["Textures"] == [f"{key}.{size}/texture_{i:02}.png" for i in range(3)],
                    f"Invalid runtime references in {name}")
            assets = {model, vt, "icon.png", refs["Moc"], refs["Physics"], refs["DisplayInfo"],
                      *refs["Textures"], *(e["File"] for e in expressions)}
            require(len(assets) == archive["entries"] == 34 and
                    set(names) == {prefix + f for f in assets} | added.keys(), f"Unexpected file in {name}")
            moc = raw[prefix + refs["Moc"]]
            require(moc[:5] == b"MOC3\x05" and sha(moc) == report["modelSha256"], f"MOC mismatch for {name}")
            textures = [raw[prefix + p] for p in refs["Textures"]]
            require([sha(t) for t in textures] == report["textureSha256"][str(size)] and
                    all(t.startswith(b"\x89PNG\r\n\x1a\n") and struct.unpack(">II", t[16:24]) == (size, size)
                        for t in textures), f"Texture mismatch for {name}")
            cdi = json.loads(raw[prefix + refs["DisplayInfo"]])
            params = {p["Id"] for p in cdi["Parameters"]}
            require(len(params) == comparison["params"] == 53 and len(cdi["Parts"]) == comparison["parts"] == 13
                    and all(p["Id"] in params for e in expressions
                            for p in json.loads(raw[prefix + e["File"]])["Parameters"]), f"Parameter mismatch for {name}")
            physics = raw[prefix + refs["Physics"]]
            config = json.loads(physics)
            chains = config["PhysicsSettings"]
            require(sha(physics) == archive["physicsSha256"] and config["Meta"]["Fps"] == 60 and len(chains) == 18
                    and all(i["Source"]["Id"] in params for c in chains for i in c["Input"])
                    and {o["Destination"]["Id"] for c in chains for o in c["Output"]} ==
                    {p for p in params if p.startswith("ParamPhys")}, f"Physics mismatch for {name}")
            keys = face["Hotkeys"]
            assigned = {h["Triggers"]["Trigger1"] for h in keys if h["Triggers"]["Trigger1"]}
            require(len(keys) == len({h["HotkeyID"] for h in keys}) == archive["hotkeys"] == 25 and
                    all(h["Action"] == "ToggleExpression" for h in keys) and
                    {h["File"] for h in keys} == {k + ".exp3.json" for k in expected} and
                    assigned == {f"N{i}" for i in range(10)} and sum(bool(h["Triggers"]["Trigger1"]) for h in keys) == 10,
                    f"Hotkey mismatch for {name}")
            settings = face["ParameterSettings"]
            vb = "_vb_" in key
            require(len(settings) == archive["bindings"] == (28 if vb else 27)
                    and all(s["OutputLive2D"] in params for s in settings)
                    and any(s["Input"] == "MouthShrug" for s in settings) == vb, f"Tracking mismatch for {name}")
    require(len(profiles) == 4, "Model IDs must be unique across tracking inputs and resolutions")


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
    print(f"Verified {len(files)} files, 43 plates and hand paint, 265 layers, 12 Web atlases, 23 presets and 2 VTS toggles across 4 native packages.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as err:
        sys.exit(f"Example verification failed: {err}")
