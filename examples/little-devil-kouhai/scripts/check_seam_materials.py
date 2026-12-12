"""Check painted coverage at known seam defects on the packed, compiled art."""
import argparse
import json
from pathlib import Path
from functools import partial

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from check_neck_materials import check_neck_materials


ROOT = Path(__file__).resolve().parents[1]
# These points are inside known materials or true openings on the 2304×3456 master.
# The animated left-ear defects are clearest at smug #49 and #134. The right collar
# incorrectly claimed a window between locks at #97. The nearby collar must survive.
HAIR_INTERIOR = [(739, 1132), (750, 1168), (813, 1161), (765, 1190),
                 (805, 1179), (832, 1192), (845, 1205)]
COLLAR_OPENING = [(1660, 1080), (1663, 1080), (1657, 1088), (1660, 1096)]

# Interior patches on the original baked lace and garter outlines. The painted
# skin highlights vary slowly here; the narrow jagged ridges moved with the
# skirt / garter in the illustration and must not remain on the bare skin.
BAKED_THIGH_RIDGES = {
    "leg_L_thigh_skin": [(795, 2621), (845, 2604), (995, 2596),
                         (945, 2756), (945, 2806)],
    "leg_R_thigh_skin": [(1360, 2623), (1510, 2516), (1560, 2499), (1610, 2488),
                         (1605, 2734), (1635, 2720)],
}

def atlas_transform(layer, atlas):
    xy = np.asarray(layer["mesh"]["verts"]).reshape(-1, 2)
    positions = np.column_stack((xy, np.ones(len(xy))))
    uv_pixels = np.asarray(layer["mesh"]["uvs"]).reshape(-1, 2) * atlas.size
    # The packer maps each native art piece affinely into its atlas. Recompute its
    # placement so the checks remain valid when other parts move to another page.
    transform = np.linalg.lstsq(positions, uv_pixels, rcond=None)[0]
    if np.abs(positions @ transform - uv_pixels).max() > 0.1:
        raise ValueError(f"Unexpected atlas mapping for {layer['id']}")
    return transform


def packed_crop(root, rig, layer, box):
    left, top, right, bottom = box
    yy, xx = np.mgrid[top:bottom, left:right]
    page = rig["atlases"][layer["atlas"]]
    bx, by, bw, bh = layer["bbox"]
    with Image.open(root / (page if isinstance(page, str) else page["file"])) as atlas:
        # The renderer stretches the first and last texel centres across the
        # full mesh bbox. Invert those endpoints to recover the packed bitmap
        # itself. Sampling the shader's continuous UV at integer master x/y
        # instead can select a neighbour on small details such as the rivet.
        transform = atlas_transform(layer, atlas)
        start = np.array([bx, by, 1]) @ transform
        end = np.array([bx+bw, by+bh, 1]) @ transform
        first = np.rint(start - 0.5).astype(int)
        size = np.rint(end - start).astype(int) + 1
        u = first[0] + np.floor((xx-bx+0.5) * size[0] / bw).astype(int)
        v = first[1] + np.floor((yy-by+0.5) * size[1] / bh).astype(int)
        rgba = np.asarray(atlas)[v.clip(0, atlas.height-1), u.clip(0, atlas.width-1)]
    rgba[(xx < bx) | (xx >= bx+bw) | (yy < by) | (yy >= by+bh)] = 0
    return rgba


def shadow_depth(rgba):
    channels = rgba.astype(np.float32)
    return channels[:, :, 3] * (1 - np.min(channels[:, :, :3], axis=2) / 255)


def check_hem_outline(root, rig, layers):
    # Follow the left leg contour through the location where camera frame 90
    # moved copied leg ink ~47 master pixels inside the thigh. A real projected
    # hem can darken broadly; the narrow ridge on the leg edge must not travel.
    box = (610, 2705, 690, 2737)
    skin = packed_crop(root, rig, layers["leg_L_thigh_skin"], box)
    shadow = layers["leg_L_thigh_shadow_mul"]
    depth = shadow_depth(packed_crop(root, rig, shadow, box))
    ridges = []
    for alpha, row in zip(skin[:, :, 3], depth):
        inside = np.flatnonzero(alpha >= 128)
        if not len(inside) or not (10 <= inside[0] < len(row) - 10):
            continue
        x = inside[0]
        adjacent = (np.median(row[x-9:x-5]) + np.median(row[x+6:x+10])) / 2
        ridges.append(float(np.max(row[x-1:x+4]) - adjacent))
    ridge = float(np.percentile(ridges, 90)) if ridges else None
    checks = [dict(part="moving-cast-excludes-leg-outline", box=box, rows=len(ridges),
                   excessP90=round(ridge, 2) if ridge is not None else None, limit=15,
                   passed=len(ridges) == box[3]-box[1] and ridge <= 15)]
    # Back-mapping the visible stray stroke at frame 90 lands on this exact
    # strip; the true lace rim is higher and leaves the strip unshadowed.
    line = shadow_depth(packed_crop(root, rig, shadow, (644, 2729, 650, 2730)))
    peak = float(line.max())
    checks.append(dict(part="frame-90-stray-ink", startXY=[644, 2729], endXY=[649, 2729],
                       peakDepth=round(peak, 2), passed=peak <= 12))
    for x, y in [(795, 2621), (845, 2604), (995, 2596)]:
        patch = packed_crop(root, rig, shadow, (x-4, y-4, x+5, y+5))
        cast = float(np.percentile(shadow_depth(patch), 70))
        checks.append(dict(part="painted-lace-cast", masterXY=[x, y],
                           shadowDepthP70=round(cast, 2), passed=cast >= 24))
    return checks


def check_buckle_inset(root, rig, layers):
    inset_id = "leg_L_garter_buckle_inset"
    if inset_id not in layers:
        return [dict(part=inset_id, passed=False, reason="missing buckle aperture paint")]
    checks = []
    points = [(908, 2716), (915, 2715), (934, 2718), (959, 2706)]
    with Image.open(root / "assets/master_4k.png") as source:
        for x, y in points:
            box = (x-2, y-2, x+3, y+3)
            patch = packed_crop(root, rig, layers[inset_id], box)
            reference = np.asarray(source.crop(box).convert("RGB")).astype(float)
            inside = patch[:, :, 3] >= 224
            error = float(np.abs(patch[:, :, :3] - reference)[inside].mean()) if inside.any() else None
            checks.append(dict(part="worn-heart-aperture", masterXY=[x, y], paintedPixels=int(inside.sum()),
                               masterRGBError=round(error, 2) if error is not None else None,
                               passed=bool(inside[2, 2] and inside.sum() >= 5 and error <= 2)))
            if x in (908, 934):
                # The visible aperture contains the heart's cast grey and
                # reflected silver. With the hardware hidden expose plain belt.
                strap = packed_crop(root, rig, layers["leg_L_garter_strap"], box)
                middle = strap[2, 2]
                delta = float(np.abs(middle[:3] - reference[2, 2]).mean())
                checks.append(dict(part="bare-strap-under-heart", masterXY=[x, y], strapAlpha=int(middle[3]),
                                   masterRGBDifference=round(delta, 2), passed=bool(middle[3] >= 224 and delta >= 12)))
    return checks


def sample_alpha(layer, atlas, groups):
    transform = atlas_transform(layer, atlas)
    alpha = np.asarray(atlas.getchannel("A"))
    bx, by, bw, bh = layer["bbox"]
    checks = []
    for expected, points in groups:
        for x, y in points:
            u, v = np.floor(np.array([x, y, 1]) @ transform).astype(int)
            if not (bx <= x < bx + bw and by <= y < by + bh):
                value = 0
            elif not (1 <= u < atlas.width-1 and 1 <= v < atlas.height-1):
                raise ValueError(f"Outside atlas for {layer['id']} at {(x, y)}")
            else:
                value = int(np.median(alpha[v-1:v+2, u-1:u+2]))
            checks.append(dict(layer=layer["id"], masterXY=[x,y], expected=expected, alpha=value,
                               passed=value >= 224 if expected == "paint" else value < 32))
    return checks


def check_thigh_ridges(layer, atlas, points):
    transform = atlas_transform(layer, atlas)
    pixels = np.asarray(atlas)
    results = []
    for x, y in points:
        yy, xx = np.mgrid[y-5:y+6, x-4:x+5]
        coordinates = np.stack((xx, yy, np.ones_like(xx)), axis=-1)
        uv = np.floor(coordinates @ transform).astype(int)
        patch = pixels[uv[:, :, 1], uv[:, :, 0]]
        luma = patch[:, :, :3] @ [0.2126, 0.7152, 0.0722]
        gradient = float(np.percentile(np.abs(luma[2:] - luma[:-2]), 90))
        alpha = int(patch[:, :, 3].min())
        results.append(dict(layer=layer["id"], masterXY=[x, y], minAlpha=alpha,
                            lumaStepP90=round(gradient, 2), limit=15,
                            passed=alpha >= 224 and gradient <= 15))
    return results


def check_waist_chain(root, rig, layers):
    # Only the chain/clasp region, at original scale. Reading beyond a layer's
    # packed rectangle may return the next asset on that atlas.
    x, y, w, h = 928, 2050, 246, 336
    masks = []
    links = ["waist_chain_links"] if "waist_chain_links" in layers else [
        f"waist_chain_seg_{i:02}" for i in range(1, 7)]
    for name in [*links, "waist_chain_bat_charm"]:
        if name not in layers:
            return [{"part": name, "passed": False, "reason": "missing packed layer"}]
        masks.append(packed_crop(root, rig, layers[name], (x, y, x+w, y+h))[:, :, 3])
    chain, bat = np.maximum.reduce(masks[:-1]), masks[-1]
    def patch(arr, px, py, radius=5):
        return arr[py-y-radius:py-y+radius+1, px-x-radius:px-x+radius+1]

    # Seed on actual silver ink, allowing one antialiasing pixel around links.
    path = Image.fromarray(np.uint8(chain >= 32) * 255).filter(ImageFilter.MaxFilter(3))
    iy, ix = np.unravel_index(np.argmax(patch(chain, 960, 2090)), (11, 11))
    if patch(chain, 960, 2090).max() >= 128:
        ImageDraw.floodfill(path, (960-x-5+int(ix), 2090-y-5+int(iy)), 128)
    reachable = np.asarray(path) == 128
    outputs = []
    for label, (px, py) in {"left": (960, 2090), "right": (1149, 2175), "clasp": (1030, 2299)}.items():
        hit = patch(reachable & (chain >= 128), px, py)
        outputs.append(dict(part="connected-chain-" + label, inkPixels=int(hit.sum()), passed=bool(hit.any())))
    overlap = (chain >= 192) & (bat >= 192)
    painted = int(patch(overlap, 1030, 2299, 8).sum())
    outputs.append(dict(part="clasp-overlap", inkPixels=painted, passed=painted >= 3))
    # These two areas on the sloping black strap were once in the silver mask.
    for px, py in [(1060, 2134), (1102, 2144)]:
        ink = int(patch(chain, px, py, 3).max())
        outputs.append(dict(part="leather-excluded", masterXY=[px, py], maxAlpha=ink, passed=ink < 32))
    return outputs


def check_garter_shadow_paint(root, rig, layers):
    casters = ["leg_L_garter_strap", "leg_L_garter_heart_buckle", "leg_L_garter_bat_charm",
               "leg_R_garter_strap", "leg_R_garter_tails", "leg_R_garter_bow_L",
               "leg_R_garter_bow_R", "leg_R_garter_bow_knot"]
    results = []
    for caster in casters:
        name = caster + "_shadow_mul"
        count = 0
        if name in layers:
            layer = layers[name]
            x, y, w, h = layer["bbox"]
            # Fully transparent and painted pure white both transmit all light.
            attenuation = shadow_depth(packed_crop(root, rig, layer, (x, y, x+w, y+h)))
            count = int(np.count_nonzero(attenuation > 4))
        results.append(dict(layer=name, paintedShadowPixels=count, passed=count >= 32))
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-root", type=Path, default=ROOT)
    parser.add_argument("--out", type=Path, help="Optional JSON measurements file")
    args = parser.parse_args()
    rig = json.loads((args.model_root / "assets/rig_v3.json").read_text(encoding="utf-8"))
    layers = {layer["id"]: layer for layer in rig["layers"]}
    # The two upper points lie on the folded collar cloth. Check the lace on
    # two separate scallops below the navy hem, where the master actually shows it.
    collar = [("clear", COLLAR_OPENING), ("paint", [(1640, 1100), (1634, 1105)])]
    lace = [("clear", COLLAR_OPENING), ("paint", [(1417, 1466), (1454, 1478)])]
    probes = {"back_hair_core_L": [("paint", HAIR_INTERIOR), ("clear", [(648, 1047)])],
              "sailor_collar_R": collar, "sailor_collar_lace_R": lace}
    # Both silver wings were formerly drawn with the stocking cuff. The chain
    # could be hidden from the UI while its silver pendant remained onscreen.
    bat_wings = [(955, 2789), (975, 2782)]
    probes["leg_L_garter_bat_charm"] = [("paint", bat_wings)]
    probes["leg_L_sock_lace_trim"] = [("clear", bat_wings)]
    checks = []
    for layer_id, groups in probes.items():
        layer = layers[layer_id]
        page = rig["atlases"][layer["atlas"]]
        with Image.open(args.model_root / (page if isinstance(page, str) else page["file"])) as atlas:
            checks.extend(sample_alpha(layer, atlas, groups))
    ridges = []
    for layer_id, points in BAKED_THIGH_RIDGES.items():
        layer = layers[layer_id]
        page = rig["atlases"][layer["atlas"]]
        with Image.open(args.model_root / (page if isinstance(page, str) else page["file"])) as atlas:
            ridges.extend(check_thigh_ridges(layer, atlas, points))
    failures = [c for c in checks if not c["passed"]]
    ridge_failures = [c for c in ridges if not c["passed"]]
    chain = check_waist_chain(args.model_root, rig, layers)
    chain_failures = [c for c in chain if not c["passed"]]
    # At this angle calf and thigh form one bare skin surface. A stencil ending
    # at the foreground plate's vertical split chops off the lace shadow.
    receiver_name = layers["leg_L_thigh_shadow_mul"]["clipBy"]
    receiver = layers[receiver_name]
    page = rig["atlases"][receiver["atlas"]]
    with Image.open(args.model_root / (page if isinstance(page, str) else page["file"])) as atlas:
        receiver_checks = sample_alpha(receiver, atlas, [
            ("paint", [(682, 2640), (686, 2645), (694, 2651), (721, 2652)]),
            ("clear", [(610, 2660), (580, 2652)]),
        ])
    receiver_failures = [c for c in receiver_checks if not c["passed"]]
    garters = check_garter_shadow_paint(args.model_root, rig, layers)
    garter_failures = [c for c in garters if not c["passed"]]
    outline = check_hem_outline(args.model_root, rig, layers)
    inset = check_buckle_inset(args.model_root, rig, layers)
    neck = check_neck_materials(layers, partial(packed_crop, args.model_root, rig))
    final_failures = [item for item in outline + inset + neck if not item["passed"]]
    all_failures = failures + ridge_failures + chain_failures + receiver_failures + garter_failures + final_failures
    if args.out:
        args.out.write_text(json.dumps(dict(checks=checks, thighRidges=ridges,
                                            waistChain=chain, thighReceiver=receiver_checks,
                                            garterShadows=garters, hemOutline=outline, buckleInset=inset, neck=neck, failures=all_failures),
                                       indent=2), encoding="utf-8")
    print(f"Material ownership: {len(checks)-len(failures)}/{len(checks)} matched")
    for item in failures:
        print(f"  {item['layer']} {item['masterXY']}: expected {item['expected']}, alpha {item['alpha']}")
    print(f"Bare thigh texture: {len(ridges)-len(ridge_failures)}/{len(ridges)} smooth, opaque patches")
    for item in ridge_failures:
        print(f"  {item['layer']} {item['masterXY']}: luma step {item['lumaStepP90']}/255, alpha {item['minAlpha']}")
    print(f"Silver chain and clasp: {len(chain)-len(chain_failures)}/{len(chain)} material checks passed")
    for item in chain_failures:
        print(f"  {item}")
    print(f"Left hem shadow stencil: {len(receiver_checks)-len(receiver_failures)}/{len(receiver_checks)} skin/opening checks passed")
    for item in receiver_failures:
        print(f"  {item['masterXY']}: expected {item['expected']}, alpha {item['alpha']}")
    print(f"Garter shadow paint: {len(garters)-len(garter_failures)}/{len(garters)} packed casts")
    for item in garter_failures:
        print(f"  {item['layer']}: {item['paintedShadowPixels']} visible shadow pixels")
    print(f"Moving lace vs skin contour: {sum(item['passed'] for item in outline)}/{len(outline)}")
    print(f"Heart aperture and bare leather: {sum(item['passed'] for item in inset)}/{len(inset)}")
    print(f"Collar cuts and double-heart choker: {sum(item['passed'] for item in neck)}/{len(neck)}")
    for item in final_failures:
        print(f"  {item}")
    return 1 if all_failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
