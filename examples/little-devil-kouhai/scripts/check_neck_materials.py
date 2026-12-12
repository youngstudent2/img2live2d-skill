"""Check double-heart material ownership and collar cut edges on packed textures."""
import argparse
import json
from functools import partial
from pathlib import Path

import numpy as np


def check_neck_materials(layers, crop):
    box = (1208, 1275, 1287, 1370)
    ids = ["choker_band", "choker_heart_ring", "choker_heart_charm"]
    images = {name: crop(layers[name], box) for name in ids}
    checks = []

    def check(name, layer, point, condition):
        x, y = point
        pixel = images[layer][y - box[1], x - box[0]].tolist()
        checks.append(dict(name=name, layer=layer, xy=point, rgba=pixel, passed=bool(condition(pixel))))

    def silver(p):
        # The muted lilac silver is brighter and cooler than either skin or leather.
        return p[3] >= 180 and min(p[:3]) >= 100 and p[2] >= p[0] - 8

    def leather(p):
        return p[3] >= 180 and max(p[:3]) <= 100

    def clear(p):
        return p[3] <= 32

    band, ring, charm = ids
    # Upper right and crown were cropped off the old upper-heart sprite. The
    # lower right was present only on the strap while the left was duplicated.
    for name, point in [("upper-left", (1223, 1298)), ("upper-crown", (1257, 1286)),
                        ("upper-right", (1271, 1292))]:
        check(name, ring, point, silver)
    for name, point in [("lower-left", (1226, 1336)), ("lower-right", (1278, 1331)),
                        ("lower-tip", (1261, 1357))]:
        check(name, charm, point, silver)
        check(f"{name}-clear-on-upper", ring, point, clear)
        check(f"{name}-clear-on-band", band, point, clear)
    # These positions lie well inside the painted leather band. Turning off
    # the metal in Studio must reveal solid dark leather, including both rims.
    for name, point in [("under-left-rim", (1223, 1298)), ("under-right-rim", (1271, 1292)),
                        ("inside-upper-heart", (1244, 1306))]:
        check(name, band, point, leather)
    check("open-centre-of-upper-heart", ring, (1244, 1306), clear)
    check("open-centre-of-lower-heart", charm, (1250, 1337), clear)
    # Both rectangles become visible when the dark front hair moves. Search
    # their complete former area, so shifting an unpainted crop cannot pass.
    for layer, area, orientation in [
        ("back_collar_inner", (850, 1340, 1500, 1410), "horizontal"),
        ("shirt_torso_base", (1100, 1210, 1370, 1500), "vertical"),
        ("shirt_torso_base", (1100, 1210, 1370, 1500), "horizontal"),
    ]:
        opaque = crop(layers[layer], area)[:, :, 3] >= 128
        rows = opaque if orientation == "horizontal" else opaque.T
        longest = 0
        for line in rows[:-1] != rows[1:]:
            edges = np.flatnonzero(np.diff(np.pad(line.astype(np.int8), (1, 1))))
            lengths = edges[1::2] - edges[::2]
            longest = max(longest, int(lengths.max(initial=0)))
        checks.append(dict(name=f"{layer}-{orientation}-cut-edge", layer=layer, box=area,
                           straightEdgePx=longest, limit=72, passed=longest <= 72))
    # These strips cross the two edges of the neutral receiver silhouette
    # formerly baked into the moving chin cast. Inside the cast, adjacent
    # texels should change gradually while the cast under the jaw stays visible.
    shadow = layers["neck_shadow_chin_mul"]
    for side, area in [("left", (1037, 1160, 1072, 1200)), ("right", (1333, 1160, 1364, 1200))]:
        alpha = crop(shadow, area)[:, :, 3].astype(int)
        worst_step = np.max(np.abs(np.diff(alpha, axis=1)), axis=1)
        p90 = round(float(np.percentile(worst_step, 90)), 2)
        checks.append(dict(name=f"{side}-chin-shadow-gradient", layer=shadow["id"], box=area,
                           rowStepP90=p90, limit=8, passed=p90 <= 8))
    core = float(np.median(crop(shadow, (1170, 1188, 1236, 1206))[:, :, 3]))
    fade = float(np.median(crop(shadow, (1170, 1290, 1236, 1310))[:, :, 3]))
    checks.append(dict(name="chin-shadow-retains-depth-and-falloff", layer=shadow["id"],
                       coreAlpha=core, fadeAlpha=fade, clipBy=shadow.get("clipBy"),
                       passed=core >= 64 and 1 <= fade <= core - 24 and shadow.get("clipBy") == "neck_cylinder_bleed"))
    # These two exposed nape patches are above the original folded collar tips.
    # Measure the material owners, without imposing a colour or texture palette.
    for side, area in [("L", (1038, 1107, 1062, 1123)), ("R", (1337, 1105, 1355, 1121))]:
        hair_id = "back_hair_core_" + side
        hair = crop(layers[hair_id], area)
        lining = crop(layers["back_collar_inner"], area)
        min_hair = int(hair[:, :, 3].min())
        max_lining = int(lining[:, :, 3].max())
        checks.append(dict(name=f"above-{side}-collar-tip", layer=hair_id, box=area,
                           minHairAlpha=min_hair, maxLiningAlpha=max_lining,
                           hairRGBRange=np.ptp(hair[:, :, :3], axis=(0, 1)).tolist(),
                           passed=min_hair >= 224 and max_lining <= 32))
    # Smug frames 17 and 30 exposed red hair through two folds of the right
    # collar. Both windows are fully opaque on the original cloth plate and
    # exclude its true top silhouette and the scalloped lace below the hem.
    for name, area in [("upper", (1502, 1130, 1541, 1223)), ("lower", (1482, 1230, 1520, 1267))]:
        alpha = crop(layers["sailor_collar_R"], area)[:, :, 3]
        checks.append(dict(name=f"right-collar-{name}-fold", layer="sailor_collar_R", box=area,
                           underHalfAlpha=int((alpha < 128).sum()), minAlpha=int(alpha.min()),
                           passed=bool(alpha.min() >= 224)))
    # The narrow strip outside the left scallop belongs to the blouse. A
    # translucent copy of it on the lace produces a grey streak when turning.
    blouse_area = (771, 1366, 776, 1371)
    blouse_alpha = int(crop(layers["shirt_torso_base"], blouse_area)[:, :, 3].min())
    overlaps = [int(crop(layers[name], blouse_area)[:, :, 3].max())
                for name in ("sailor_collar_L", "sailor_collar_lace_L")]
    scallop = int(crop(layers["sailor_collar_lace_L"], (806, 1395, 807, 1396))[0, 0, 3])
    checks.append(dict(name="left-scallop-and-blouse", layer="sailor_collar_lace_L", box=blouse_area,
                       blouseAlpha=blouse_alpha, otherAlphas=overlaps, trueScallopAlpha=scallop,
                       passed=blouse_alpha >= 224 and max(overlaps) <= 32 and scallop >= 224))
    return checks


def main():
    from check_seam_materials import ROOT, packed_crop

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-root", type=Path, default=ROOT)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    rig = json.loads((args.model_root / "assets/rig_v3.json").read_text(encoding="utf-8"))
    layers = {layer["id"]: layer for layer in rig["layers"]}
    checks = check_neck_materials(layers, partial(packed_crop, args.model_root, rig))
    document = {"checks": checks, "passed": all(c["passed"] for c in checks)}
    if args.out:
        args.out.write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    for c in checks:
        if not c["passed"]:
            print(f"{c['name']}: {c}")
    print(f"Neck material checks passed {sum(c['passed'] for c in checks)}/{len(checks)}")
    raise SystemExit(0 if document["passed"] else 1)


if __name__ == "__main__":
    main()
