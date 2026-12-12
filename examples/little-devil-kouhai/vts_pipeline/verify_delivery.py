"""Summarize a clean bake + four native renders. Never write to a live VTS install."""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import tempfile
import zipfile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "vts_pipeline/work"
NAME = "kouhai_v3"
RUNTIME = ROOT / "export/vts" / NAME
ZIP = RUNTIME.with_name(NAME + "_VTS_share.zip")
CORE = WORK / "purism_harness.exe"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(file):
    return json.loads(file.read_text(encoding="utf-8-sig"))


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def probe(layer, point):
    """Bind a point in illustration space to the source mesh, before deformation."""
    vertices = np.array(layer["mesh"]["verts"]).reshape(-1, 2)
    for tri in np.array(layer["mesh"]["tris"]).reshape(-1, 3):
        try:
            weights = np.linalg.solve(np.vstack((vertices[tri].T, np.ones(3))), [*point, 1.0])
        except np.linalg.LinAlgError:
            continue
        if min(weights) >= -1e-5:
            return lambda xy: np.dot(weights, xy[tri])
    raise ValueError(f"Point {point} outside {layer['id']}")


LANDMARKS = [
    ((1004, 1400), ["bang_outer_L", "bang_inner_L"]),
    ((1421, 1400), ["hime_lock_R_base", "bang_outer_R", "bang_inner_R"]),
]


def measure(root):
    moc = root / "export/vts" / NAME / (NAME + ".moc3")
    rig = read(root / "vts_pipeline/work/vts_prepared_rig.json")
    layers = {layer["id"]: layer for layer in rig["layers"]}
    markers = [{key: probe(layers[key], xy) for key in ids} for xy, ids in LANDMARKS]
    angles = [(0, z) for z in [-30, -15, 0, 15, 30]] + [(x, 0) for x in [-42, -21, 21, 42]]
    with tempfile.TemporaryDirectory(dir=WORK) as folder:
        directory = Path(folder)
        # Keep narrow-character C command line paths relative to the subprocess.
        shutil.copyfile(moc, directory / "model.moc3")
        (directory / "poses.txt").write_text("\n---\n".join(
            f"ParamAngleX={x}\nParamAngleZ={z}" for x, z in angles
        ), encoding="ascii")
        native = json.loads(subprocess.check_output([CORE, "info", "model.moc3"], cwd=folder))
        subprocess.check_output([CORE, "eval", "model.moc3", "poses.txt", "frame.bin"], cwd=folder)
        data = (directory / "frame.bin").read_bytes()
    meshes = native["drawables"]
    n = len(meshes)
    require(data[:4] == b"PEVL" and tuple(np.frombuffer(data, "<u4", 2, 4)) == (len(angles), n),
            "Invalid evaluation header")
    offset, poses = 12 + n * 4, []
    for x, z in angles:
        offset += n * 9  # opacity, order and dynamic flags
        positions = {}
        for mesh in meshes:
            xy = np.frombuffer(data, "<f4", mesh["verts"] * 2, offset).reshape(-1, 2)
            positions[mesh["id"]] = xy * [1728, -1728] + [1152, 1728]
            offset += mesh["verts"] * 8
        row = {"yaw": x, "roll": z}
        for side, bindings in zip(("leftPx", "rightPx"), markers):
            tip = np.array([pin(positions[key]) for key, pin in bindings.items()])
            row[side] = round(float(np.max(np.linalg.norm(tip - tip[0], axis=1))), 4)
        poses.append(row)
    require(offset == len(data), "Unexpected trailing pose data")
    return {"mocSha256": sha(moc), "poses": poses}


def summarize(rows):
    result = {"samples": len(rows)}
    for field in ("visible", "face", "sideLocks", "wrists"):
        peak = max(rows, key=lambda p: p["metrics"][field]["max"])
        result[field + "MaxPx"] = round(peak["metrics"][field]["max"], 5)
        if field == "visible":
            result["worstPose"] = peak["name"]
            result["worstMesh"] = peak["worstVisible"][0]["id"]
    result["maxOpacityDelta"] = round(max(p["maxOpacity"] for p in rows), 6)
    return result


def canonical_sha(obj):
    encoded = json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def painted_within_filter(alpha, uv):
    # Include a conservative two-texel border around the triangle. This covers
    # the full bilinear texture footprint at the original 4096 atlas resolution.
    low = np.maximum(0, np.floor(uv.min(axis=0)).astype(int) - 3)
    high = np.ceil(uv.max(axis=0)).astype(int) + 3
    points = np.argwhere(alpha[low[1]:high[1], low[0]:high[0]] != 0)[:, ::-1] + low + 0.5
    if not len(points):
        return False
    delta = points[:, None, :] - uv
    edges = np.roll(uv, -1, axis=0) - uv
    cross = delta[:, :, 0]*edges[:, 1] - delta[:, :, 1]*edges[:, 0]
    if ((cross.min(axis=1) >= 0) | (cross.max(axis=1) <= 0)).any():
        return True
    projected = np.sum(delta*edges, axis=2) / np.maximum(1e-12, np.sum(edges*edges, axis=1))
    closest = delta - np.clip(projected, 0, 1)[:, :, None]*edges
    return bool(np.min(np.linalg.norm(closest, axis=2)) <= 2)


def garment_report(prepared, poses):
    """Test native attachment and signed area against the authored bow topology."""
    info = json.loads(subprocess.check_output([CORE, "info", NAME + ".moc3"], cwd=RUNTIME))
    meshes = info["drawables"]
    n = len(meshes)
    data = np.memmap(WORK / (NAME + ".parity_eval.bin"), mode="r", dtype=np.uint8)
    counts = np.frombuffer(data, "<u4", n, 12)
    require(len(poses) == int(np.frombuffer(data, "<u4", 1, 4)[0]), "Pose count changed")
    layers = {layer["id"]: layer["mesh"] for layer in prepared["layers"]}
    stride = int(n*9 + sum(map(int, counts))*8)
    offset = 12 + n*4 + n*9
    bows = {}
    inversions, painted = 0, 0
    for mesh, count in zip(meshes, counts):
        key = mesh["id"]
        if key.startswith("chest_bow_"):
            xy = np.ndarray((len(poses), int(count), 2), dtype="<f4", buffer=data,
                            offset=offset, strides=(stride, 8, 4)).astype(np.float64)
            xy = xy * [1728, -1728] + [1152, 1728]
            bows[key] = xy
            tri = np.asarray(layers[key]["tris"]).reshape(-1, 3)
            def area(points):
                a, b, c = (points[..., idx, :] for idx in tri.T)
                u, v = b-a, c-a
                return u[..., 0]*v[..., 1] - u[..., 1]*v[..., 0]
            reference = area(np.asarray(layers[key]["verts"]).reshape(-1, 2))
            # Match checkMeshJacobian in deformer-3d.js for subpixel rim triangles.
            flipped = (np.abs(reference) >= 1) & (area(xy)*reference <= 0)
            inversions += int(np.count_nonzero(flipped))
            if flipped.any():
                layer = next(row for row in prepared["layers"] if row["id"] == key)
                with Image.open(RUNTIME / prepared["atlases"][layer["atlas"]]) as atlas:
                    alpha = np.asarray(atlas.getchannel("A"))
                    uv = np.asarray(layers[key]["uvs"]).reshape(-1, 2)*atlas.size
                    for number in np.flatnonzero(flipped.any(axis=0)):
                        if painted_within_filter(alpha, uv[tri[number]]):
                            painted += int(flipped[:, number].sum())
        offset += int(count)*8
    require(len(bows) == 7, "Missing chest bow layer")
    drift = np.linalg.norm(bows["chest_bow_knot"] - bows["chest_bow_brooch_bat_heart"], axis=-1)
    require(np.isfinite(drift).all(), "Non-finite bow point")
    pitch = [row for row in poses if row["name"].startswith("Sweep BodyAngleY ")]
    require(len(pitch) == 6, "Missing garment pitch samples")
    require(painted == 0 and drift.max() < 0.5, "Painted bow inversion or detached brooch")
    return {"bowMeshes": len(bows), "samples": len(poses),
            "invertedTriangleSamples": inversions, "paintedInversionsIncluding2pxBorder": painted,
            "ignoreBaseTriangleAreaBelowPx2": 0.5,
            "maxBroochKnotSeparationPx": round(float(drift.max()), 5),
            "bodyPitchSweep": summarize(pitch)}


def check_zip():
    with zipfile.ZipFile(ZIP) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)) == 30 and not archive.testzip(), "Unexpected ZIP entries")
        require(archive.read("LICENSE-ARTWORK.md").decode("utf-8") == (ROOT / "LICENSE-ARTWORK.md").read_text(encoding="utf-8"),
                "Missing or stale artwork terms")
        for filename in names:
            if filename.startswith(NAME + "/"):
                require(archive.read(filename) == (RUNTIME.parent / filename).read_bytes(), "Runtime mismatch in " + filename)
        face, mouse = [json.loads(archive.read(folder + "/" + NAME + ".vtube.json"))
                       for folder in [NAME, "备用配置_鼠标9轴跟手版"]]
        require(len(face["Hotkeys"]) == 18 and face["Hotkeys"] == mouse["Hotkeys"], "Hotkey mismatch")
        require(len([k for k in names if k.startswith(NAME + "/") and k.endswith(".vtube.json")]) == 1,
                "Multiple active profiles")
        # Canonical digests of the published v2 controls, without user configuration or API access.
        require(canonical_sha([face["Hotkeys"], face["ParameterSettings"]]) ==
                "802b24982755fbf049c3a0df8af5d324dd38b51f290550f6bc4af1fe4042c549", "Face profile changed")
        require(canonical_sha([mouse["Hotkeys"], mouse["ParameterSettings"]]) ==
                "1e98505e992c8ddcd3dab5d435c68670849f1e2d7f350e5e00d0a5192110b0a2", "Mouse profile changed")
        return {"v2HotkeysAndMappingsPreserved": True, "sha256": sha(ZIP), "bytes": ZIP.stat().st_size, "files": len(names),
                "expressionPresets": 16, "accessorySwitches": 2,
                "boundNumpadKeys": sum(bool(h["Triggers"]["Trigger1"]) for h in face["Hotkeys"]),
                "profiles": ["face", "mouse"]}


def main():
    report = read(WORK / (NAME + ".parity_report.json"))
    rows = report["poses"]
    require(not report["failures"] and len(rows) == 470, "Incomplete parity check")
    renders = {mode: read(WORK / "render" / mode / "qa_report.json")
               for mode in ["overview", "expressions", "locks", "wrists"]}
    require(all(r["mocSha256"] == report["modelSha256"] and not r["crossErrors"] and r["layer1"]["valid"]
                for r in renders.values()), "Cross-reference errors or stale render outputs")
    diagnostics = read(WORK / "tracking-diagnostics.json")
    require(diagnostics["modelSha256"] == report["modelSha256"] and not diagnostics["failed"]
            and diagnostics["samples"] == 321, "Stale or failed body-yaw diagnostics")
    for gain in ("0.25", "0.5", "0.75"):
        group = diagnostics["groups"]["Paired " + gain]
        require(group["samples"] == 32 and group["maxVertexErrorPx"]["armTorso"] < 12,
                "Sleeve error in paired tracking " + gain)
    hair = read(WORK / "hair-motion.json")
    physics = RUNTIME / (NAME + ".physics3.json")
    require(hair["modelSha256"] == report["modelSha256"] and hair["physicsSha256"] == sha(physics),
            "Stale hair replay")
    require(canonical_sha(read(physics)) == "cf30287d371b188d07df8b9b5ee209d9b85efbe4f4852363ee1a61c3d9dbb472",
            "Hair physics changed from the archived export")
    overview = renders["overview"]
    counts = renders["wrists"]["handPixelCounts"]
    require(len(counts) == 12 and min(min(r["L"], r["R"]) for r in counts) > 0,
            "A hand was fully hidden in at least one tested crop")
    require(len(renders["expressions"]["poseLabels"]) == 16, "Incomplete expression sheet")
    current = measure(ROOT)
    require(current["mocSha256"] == report["modelSha256"], "Stale gate evidence")
    require(max(max(p["leftPx"], p["rightPx"]) for p in current["poses"]) < 1, "Sidelock separation exceeds 1 px")
    rig = read(ROOT / "assets/rig_v3.json")
    prep = read(WORK / "vts_prepared_rig.json")
    used = {key for layer in prep["layers"] for key in layer.get("sourceLayerIds", [layer["sourceLayerId"]])}
    skipped = [layer["id"] for layer in rig["layers"] if layer["id"] not in used]
    placeholders = [layer["id"] for layer in rig["layers"] if layer["bbox"][2:] == [4, 4]]
    require(skipped == placeholders and len(skipped) == 6, "Unexpected source omissions")
    counts_by_scope = {scope: sum(row["limit"] is not None and row["scope"] == scope for row in rows)
                       for scope in ["visible", "core", "all"]}
    result = {
        "runtime": "PurismCore 1.1.0 ABI v5, offline MOC evaluation + Chromium WebGL2",
        "limitations": [
            "No VTube Studio app, webcam or live physics integrator was run.",
            "The lock sequence explicitly drives spring outputs. It does not test elapsed-time playback.",
            "Mixed tracking can diverge from the Web solver. Diagnostic sample maxima are reported separately.",
            "Pixel differences from the artwork include deliberate rig and composition changes.",
        ],
        "archive": check_zip(),
        "garment": garment_report(prep, rows),
        "hairMotion": hair,
        "rig": {"webLayers": len(rig["layers"]), "sourceAtlases": len(rig["atlases"]),
                "skippedPlaceholders4x4": skipped,
                "jawDrawables": sum("jawRole" in l for l in prep["layers"]),
                "extraMetalHighlights": sum(l["id"].startswith("metal_sheen_") for l in prep["layers"]),
                "mergedShadows": [l["sourceLayerIds"] for l in prep["layers"] if "sourceLayerIds" in l],
                "nativeAtlases": len(prep["atlases"])},
        "core": overview["layer1"],
        "parity": {"samples": len(rows), "failures": report["failures"],
                   "samplesWithVertexLimits": counts_by_scope,
                   "withoutGeneralVertexLimit": sum(p["limit"] is None for p in rows),
                   "unit": "Canvas pixels, each native vertex vs Web solver at matched inputs",
                   "groups": {key: summarize([p for p in rows if p["name"].startswith(key)]) for key in
                              ["Neutral", "Studio", "Roll sequence", "Yaw sequence", "Lock sequence", "Cursor", "Tracking"]}},
        "landmarks": {"definition": "Maximum distance from the first named ArtMesh at a shared rest-space point",
                      "pins": LANDMARKS, "current": current},
        "render": {"crossReferenceErrors": [], "expressions": renders["expressions"]["poseLabels"],
                   "neutralRgbMae255": round(overview["neutralNativeMae"], 6),
                   "wristTest": "Pixels changing by >= 12/255 in any RGB channel with only the named hand mesh muted",
                   "cropSize": [renders["wrists"]["tileWidth"], renders["wrists"]["tileHeight"]],
                   "handPixelCounts": counts},
    }
    output = WORK / "verification.json"
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print("Verified", len(rows), "poses and", len(counts), "paired hand renders.")
    print(output)


if __name__ == "__main__":
    main()
