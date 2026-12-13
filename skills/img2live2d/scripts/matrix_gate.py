"""Deterministic Studio stress track and independent verification of its pixel evidence."""
from hashlib import sha256
from itertools import combinations, product
import json
import math
from pathlib import Path
import sys

CAMERAS = ("close-up", "full-body")
HEAD = ("angleX", "angleY", "angleZ")
BODY = ("bodyX", "bodyY", "bodyZ", "bodyLeanZ")
LOCK = dict.fromkeys((*HEAD, *BODY, "time", "breath", "lagX", "lagY", "gazeX", "gazeY"), 0)


def require(condition, message):
    if not condition:
        raise ValueError(f"pose matrix: {message}")


def plan(names, motion, fps):
    """Generate the same signed endpoints at capture and delivery, without using reported counts."""
    require(3 <= len(names) <= 256 and len(set(names)) == len(names) and "neutral" in names, "bad roster")
    require(type(fps) is int and 24 <= fps <= 120, "invalid sample rate")
    require(all(motion.get(k, 0) > 0 for k in ("yawDeg", "pitchDeg", "rollDeg")), "missing head ranges")
    rows = []

    def add(kind, phase, name, target, pose):
        rows.append(dict(index=len(rows), time=len(rows)/fps, kind=kind, phase=phase,
                         expression=name, target=target, pose=dict(LOCK, expression=name, **pose)))

    def turn(kind, name, target, speech=False):
        # Explicit lag survives manual scrubbing. Each turn starts at rest. The isolated
        # body probes have no lag or facial movement to confound the comparison.
        lag = [0., 0.]
        phases = [("enter", .5, {}), ("peak", 1, {}), ("hold", 1, {})]
        if speech:
            for phase, gaze, blink, mouth in (("speak", -.7, 0, .8), ("blink", 0, 1, 0),
                                              ("release", .7, 0, .25)):
                phases.append((phase, 1, dict(gazeX=gaze, blink=blink, blinkL=blink, blinkR=blink, mouth=mouth)))
        phases += [("return", .5, {}), ("stop", 0, {})]
        for phase, fraction, override in phases:
            pose = {k: v * fraction for k, v in target.items()}
            for i, axis in enumerate(("angleX", "angleY")):
                value = pose.get(axis, 0.)
                lag[i] += (value - lag[i]) * (1 - math.exp(-7/fps))
                pose[("lagX", "lagY")[i]] = value - lag[i]
            add(kind, phase, name, target, {**pose, **override})
        # Check an exact reset separately from the decaying lag at the abrupt stop.
        add(kind, "settled", name, target, {})

    for name in names:
        add("locked", "center", name, {}, {})
        for signs in product((-1, 1), repeat=3):
            turn("corner", name, dict(zip(HEAD, signs)), True)
        for sign in (-1, 1):
            turn("pitch", name, {"angleY": sign}, True)
    for index, axis in enumerate(BODY):
        if motion.get("bodyLeanZ" if index == 3 else "bodyDeg", 0) <= 0:
            continue
        for sign in (-1, 1):
            turn("body", "neutral", {axis: sign})
            turn("counter", "neutral", {axis: sign, HEAD[index if index < 3 else 1]: -sign})
    return rows


def regions(rig, profile):
    """Regions are in rest-model pixels, always re-derived from the current binding."""
    result = {}
    layers = {layer["id"]: layer for layer in rig["layers"]}
    binding = rig["binding"]
    for side in ("L", "R"):
        eye = binding["eyes"][side]
        x, y = eye["center"]
        w, h = eye["size"]
        result["eye"+side] = [x-w*.52, y-h*.55, w*1.04, h*1.1]
        if eye.get("brow") in layers:
            result["brow"+side] = layers[eye["brow"]]["bbox"]
    lips = binding["mouth"]
    x, y = lips["corners"][0]
    w, h = lips["size"]
    result["mouth"] = [x-.16*w, y-.25*w, 1.32*w, .93*w+h]
    for item in profile.get("expressionRegions", []):
        key = item["id"]
        require(key not in result and item["anchorLayerId"] in layers, f"invalid region {key}")
        x, y, w, h = layers[item["anchorLayerId"]]["bbox"]
        l, t, r, b = item["uv"]
        require(0 <= l < r <= 1 and 0 <= t < b <= 1, f"{key} invalid local box")
        result[key] = [x+l*w, y+t*h, (r-l)*w, (b-t)*h]
    return result


def project(box, transform):
    x, y, w, h = box
    ox, oy = transform["origin"]
    xx, xy = transform["dx"]
    yx, yy = transform["dy"]
    width, height = transform["size"]
    require(xx > 0 and yy > 0 and abs(xy)+abs(yx) < .00001, "fixed orthographic camera required")
    rect = [max(0, math.floor(ox+x*xx)), max(0, math.floor(oy+y*yy)),
            min(width, math.ceil(ox+(x+w)*xx)), min(height, math.ceil(oy+(y+h)*yy))]
    require(rect[2]-rect[0] >= 2 and rect[3]-rect[1] >= 2, f"offscreen/empty region {box}")
    return rect


def changed(a, b, rect):
    import numpy as np
    left, top, right, bottom = rect
    roi = (slice(top, bottom), slice(left, right))
    # Pillow's RGBa stores premultiplied pixels. Transparent atlas colors cannot count.
    delta = np.abs(a[roi] - b[roi]).max(axis=-1)
    count = int((delta >= 8).sum())
    return {"pixels": count, "changed": count >= max(3, math.ceil(delta.size * .0006))}


def measure_faces(rig, profile, locked, transform):
    boxes = {k: project(rect, transform) for k, rect in regions(rig, profile).items()}
    failures, pairs = [], []
    for a, b in combinations(locked, 2):
        diff = {k: changed(locked[a], locked[b], box) for k, box in boxes.items()}
        pairs.append(dict(pair=[a, b], changes=diff))
        if not any(change["changed"] for change in diff.values()):
            failures.append(dict(rule="duplicate-expression", pair=[a, b]))
        if "neutral" not in (a, b):
            continue
        name = a if b == "neutral" else b
        base, selected = rig["presets"]["neutral"], rig["presets"][name]
        # Large declarative eyelid or lip changes must reach the corresponding side.
        required = {r["id"] for r in profile.get("expressionRegions", []) if name in r.get("requiredFor", [])}
        for side in ("L", "R"):
            def lid(p):
                return p.get("blink"+side, p.get("blink", 0))
            if abs(lid(selected)-lid(base)) >= .3:
                required.add("eye"+side)
        if abs(selected.get("mouth", 0)-base.get("mouth", 0)) >= .2:
            required.add("mouth")
        for key in sorted(required):
            if not diff[key]["changed"]:
                failures.append(dict(rule="frozen-region", expression=name, region=key, box=boxes[key]))
    for item in profile.get("expressionRegions", []):
        require(set(item.get("requiredFor", [])) <= set(locked)-{"neutral"}, f"unknown preset in {item['id']}")
    return boxes, pairs, failures

def image_digest(directory, camera, row, load):
    from io import BytesIO
    from PIL import Image
    import numpy as np
    extension = "png" if row["kind"] == "locked" or row["kind"] == "body" and row["phase"] == "peak" else "webp"
    name = f"matrix/{camera}/{row['index']:04d}.{extension}"
    file = directory / name
    require(row["file"] == name and not file.is_symlink(), f"unexpected evidence {name}")
    data = file.read_bytes()
    require(data and sha256(data).hexdigest() == row["fileSha256"], f"{name} changed")
    if load:
        with Image.open(BytesIO(data)) as image:
            require(image.format == "PNG" and list(image.size) == row["projection"]["size"],
                    f"{name} expected lossless evidence at recorded resolution")
            return np.asarray(image.convert("RGBA").convert("RGBa"), dtype=np.int16)


def measure_body(rig, images, transform):
    if not images:
        return {}, []
    # Limit the probe to the upper torso, below the head and above the feet.
    # A cursor, drifting bangs or a moving background alone must not satisfy a body control.
    width, height = rig["canvasSize"]
    x, y, w, h = rig["binding"]["head"]
    start = y+h
    span = min(.36*h, .4*(height-start))
    left = max(0, x+.1*w)
    rect = project([left, start, min(.8*w, width-left), span], transform)
    responses, failures = {}, []
    for axis, pair in images.items():
        low, high = pair[-1], pair[1]
        stats = changed(low["image"], high["image"], rect)
        geom = low["bodyHash"] and high["bodyHash"] and low["bodyHash"] != high["bodyHash"]
        responses[axis] = {**stats, "rect": rect, "meshChanged": bool(geom)}
        if not geom or not stats["changed"]:
            failures.append(dict(rule="frozen-body", axis=axis, camera="full-body",
                                 indices=[low["index"], high["index"]]))
    return responses, failures


def measure(directory, rig, profile, matrix):
    """Recompute results from actual pose samples and saved renders, independent of claimed PASS."""
    names, fps = matrix["names"], matrix["fps"]
    require(matrix["schemaVersion"] == 1 and set(names) == set(rig["presets"]), "wrong presets or schema")
    motion = rig["motionRange"]
    require(motion == matrix["range"], "different motion range")
    expected = plan(names, motion, fps)
    cameras = matrix["cameras"]
    require(set(cameras) == set(CAMERAS), "missing camera")
    failures, locked, body, counts = [], {}, {}, {}
    for camera, rows in cameras.items():
        require((directory/"matrix"/camera).resolve().is_relative_to(directory.resolve()), "unsafe evidence folder")
        require(len(rows) == len(expected), f"{camera} incomplete matrix")
        projection = rows[0]["projection"]
        corners, pitch = 0, 0
        peaks = {}
        for row, spec in zip(rows, expected):
            index = spec["index"]
            where = f"{camera} frame {index}"
            for key in ("index", "time", "kind", "phase", "target", "expression"):
                require(row[key] == spec[key], f"{where} changed {key}")
            require(row["projection"] == projection, f"{where} moving camera")
            name, kind, phase = spec["expression"], spec["kind"], spec["phase"]
            load_face = camera == "close-up" and kind == "locked"
            load_body = camera == "full-body" and kind == "body" and phase == "peak"
            image = image_digest(directory, camera, row, load_face or load_body)
            if load_face:
                locked[name] = image
            if load_body:
                axis, sign = next(iter(spec["target"].items()))
                body.setdefault(axis, {})[sign] = dict(index=index, image=image, bodyHash=row["bodyHash"])
            actual = row["normalized"]
            controls = {**rig["presets"][name], **spec["pose"]}
            for axis in (*LOCK, "blink", "blinkL", "blinkR", "mouth", "smile"):
                target = controls.get(axis, None if axis in ("blinkL", "blinkR") else 0)
                if target is None and axis not in actual:
                    continue
                value = actual.get(axis)
                if type(value) not in (int, float) or target is None or not math.isclose(value, target, abs_tol=1e-6):
                    failures.append(dict(rule="wrong-control", camera=camera, index=index, expression=name,
                                         axis=axis, expected=target, actual=value))
            if actual["expression"] != name or row["input"]["expression"] != name:
                failures.append(dict(rule="wrong-preset", camera=camera, index=index, expected=name))
            for axis, limit in zip(HEAD, ("yawDeg", "pitchDeg", "rollDeg")):
                require(math.isclose(row["input"][axis], actual[axis]*motion[limit], abs_tol=1e-6),
                        f"{where} {axis} input disagrees with normalized pose")
            if not row["motionHash"] or not row["imageHash"] or row["pixels"] <= 0 or row["defects"]:
                failures.append(dict(rule="render-or-seam", camera=camera, index=index, defects=row["defects"]))
            if phase == "peak":
                corners += kind == "corner"
                pitch += kind == "pitch"
                if kind in ("corner", "pitch"):
                    for field in ("fileSha256", "imageHash"):
                        key = (name, field, row[field])
                        if key in peaks:
                            failures.append(dict(rule="identical-extremes", camera=camera, expression=name,
                                                 indices=[peaks[key], index]))
                            break
                        peaks[key] = index
        counts[camera] = {"frames": len(rows), "corners": corners, "pitch": pitch}
    close = cameras["close-up"][0]["projection"]
    full = cameras["full-body"][0]["projection"]
    require(close != full, "cameras must differ")
    require(any(a["fileSha256"] != b["fileSha256"] for a, b in zip(*(cameras[k] for k in CAMERAS))),
            "cameras contain identical frames")
    responses, body_failures = measure_body(rig, body, full)
    failures.extend(body_failures)
    boxes, comparisons, facial = measure_faces(rig, profile, locked, close)
    centers = {row["expression"]: row["index"] for row in cameras["close-up"] if row["kind"] == "locked"}
    for item in facial:
        pair = item["pair"] if "pair" in item else ["neutral", item["expression"]]
        item.update(camera="close-up", indices=[centers[name] for name in pair])
    return dict(passed=not failures and not facial, coverage=counts, regions=boxes, pairs=comparisons,
                body=responses, failures=failures, expressionFailures=facial)


def verify_matrix(directory, rig, profile):
    directory = Path(directory)
    matrix = json.loads((directory/"matrix.json").read_bytes())
    summary = json.loads((directory/"summary.json").read_bytes())
    require(all(summary.get(key) and summary[key] == matrix[key] for key in ("buildSha256", "rigSha256"))
            and summary["coverage"]["fps"] == matrix["fps"], "stale build or clock")
    result = measure(directory, rig, profile, matrix)
    require(result["passed"], f"failed {(result['failures'] + result['expressionFailures'])[:3]}")
    require(all(matrix[key] == value for key, value in result.items()), "changed measurements")
    return result


if __name__ == "__main__":
    args = json.load(sys.stdin)
    if sys.argv[1] == "plan":
        result = plan(args["names"], args["range"], args["fps"])
    else:
        root = Path(args["directory"])
        result = measure(root, args["rig"], args.get("profile") or {}, json.loads((root/"matrix.json").read_bytes()))
    print(json.dumps(result, separators=(",", ":")))
