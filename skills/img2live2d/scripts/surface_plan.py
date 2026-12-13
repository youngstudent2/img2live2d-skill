"""Suggest local ownership and z-order probes from a generated Studio rig. Never approves them."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import distance_transform_cdt

from artmesh import Rig, Pose, View, camera_view, compose, layer_image, read_json
from inspect_layers import ownership, palette
from sweep import zone_result


def preview_tiles(pose, limit=640):
    """Preserve clipping, draw order and per-layer opacity at bounded discovery resolution."""
    rig = pose.rig
    scale = min(1., limit / max(rig.size))
    w, h = np.ceil(np.array(rig.size) * scale).astype(int)
    top = np.zeros((h, w), np.uint16)
    tiles, pairs = {}, []
    for name in reversed(pose.order):
        xy = pose.pos[name] * scale
        if not len(xy) or not pose.state(name)[0]:
            continue
        start = np.maximum(0, np.floor(xy.min(0)).astype(int))
        stop = np.minimum([w, h], np.ceil(xy.max(0)).astype(int))
        if (stop <= start).any():
            continue
        tile = layer_image(pose, name, View(start / scale, stop - start, scale))
        seen = tile[:, :, 3] >= 26
        if not seen.any():
            continue
        x, y = start
        right, bottom = stop
        above = top[y:bottom, x:right]
        # A front layer can cover several moving surfaces. Retain all such pairs,
        # including a deeper clean plate behind another occluded layer.
        ids, counts = np.unique(above[seen], return_counts=True)
        for key, count in zip(ids, counts):
            if key:
                pairs.append((pose.order[int(key) - 1], name, int(count)))
        above[seen & (above == 0)] = rig.ids[name]
        tiles[name] = (start, tile)
    return scale, top, tiles, pairs


def proposal(pose, scale, top, tiles, front, back):
    """Place a small square inside a real overlap, leaving material around it."""
    start, img = tiles[back]
    x, y = start
    h, w = img.shape[:2]
    mask = (top[y:y+h, x:x+w] == pose.rig.ids[front]) & (img[:, :, 3] >= 26)
    depth = distance_transform_cdt(np.pad(mask, 1), metric="chessboard")[1:-1, 1:-1]
    j, i = np.unravel_index(depth.argmax(), depth.shape)
    radius = min(int(depth[j, i]) - 1, max(1, round(.015 * max(top.shape))))
    if radius < 1:
        return None
    mid = start + [i, j]
    a, b = mid - radius, mid + radius + 1
    box = np.array(pose.rig.layers[front]["bbox"], float)
    points = np.array([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]])
    uv = np.clip((points / scale - box[:2]) / box[2:], 0, 1)
    # Avoid training on the test patch. If either plate provides no samples
    # or both surfaces are indistinguishable, only propose an ordering check.
    colors = []
    for name in (front, back):
        origin, tile = tiles[name]
        roi = np.zeros(tile.shape[:2], bool)
        l, t = np.maximum(a - origin, 0)
        r, d = b - origin
        roi[t:d, l:r] = True
        colors.append(palette(tile, roi))
    material = False
    if all(map(len, colors)):
        delta = abs(colors[0][:, None] - colors[1][None, :]).max(axis=2)
        material = all((delta.min(axis=ax) > 12).any() for ax in (0, 1))
    return dict(anchorLayerId=front, localPoly=uv.tolist()), material


def camera_probe(pose, cameras, zone):
    """Measure the proposed overlap at the actual camera scale and reject cropped probes."""
    polygon = pose.polygon(zone)
    for key, camera in cameras:
        points = camera.screen(polygon)
        lo = np.floor(points.min(0)).astype(int)
        hi = np.ceil(points.max(0)).astype(int)
        if (lo < 0).any() or (hi > camera.size).any() or ((hi-lo) < 1).any():
            continue
        view = View(camera.origin + lo / camera.scale, hi-lo, camera.scale)
        rgba, ids, solos = compose(pose, view, wanted=zone["frontLayers"] + zone["backLayers"])
        probe = dict(zone, cameraId=key)
        try:
            result = zone_result(probe, pose, view, rgba, ids, solos, None)
        except ValueError:
            continue
        if result["passed"]:
            return probe, result["overlapPx"]
    return None, 0


def surface_plan(project, limit=8):
    """Return a proposal. The original rig and profile remain untouched."""
    if type(limit) is not int or limit < 1:
        raise ValueError("Use a positive --limit")
    root = Path(project).resolve()
    path, profile_path = root / "web/rig.json", root / "qa_profile.json"
    if any(not f.resolve().is_relative_to(root) for f in (path, profile_path)):
        raise ValueError("Expected a local Studio project")
    rig, profile = Rig(path), read_json(profile_path)
    if any(not f.resolve().is_relative_to(root) for f in rig.paths):
        raise ValueError("Atlas outside the Studio project")
    pose = Pose(rig)
    cameras = sorted(((c["id"], camera_view(pose, c)) for c in profile["cameras"]),
                     key=lambda v: -v[1].scale)
    scale, top, tiles, pairs = preview_tiles(pose)
    chains = {c["layer"] for c in rig.data.get("binding", {}).get("skeleton", {}).get("chains", [])}
    joints = {frozenset((j["sideA"]["layerId"], j["sideB"]["layerId"])) for j in profile["joints"]}
    # Mere intersection can pair a mouth with the neck behind a solid face.
    # Give real shared edges priority, including moving faces of occluded joints.
    contacts = Counter()
    for u, v in ((top[1:], top[:-1]), (top[:, 1:], top[:, :-1])):
        touch = (u != v) & (u != 0) & (v != 0)
        for a, b in zip(u[touch], v[touch]):
            contacts[pose.order[max(a, b) - 1], pose.order[min(a, b) - 1]] += 1
    anchors = set().union(*joints)
    exposed = set(np.unique(top))
    for base in list(anchors):
        if rig.ids[base] not in exposed:
            cover = max(((n, a) for a, b, n in pairs if b == base), default=None)
            if cover:
                anchors.add(cover[1])
    planned = {(a, b) for z in profile["zones"] if z["type"] == "z_order"
               for a in z["frontLayers"] for b in z["backLayers"]}
    owned = set()
    for rule in profile.get("ownershipChecks", []):
        name = rule["frontLayer"]
        owned.update((name, b) for b in rule.get("underLayers", pose.order[:pose.order.index(name)]))
    existing = {r["id"] for key in ("zones", "joints", "ownershipChecks") for r in profile.get(key, [])}

    def roles(pair):
        return tuple(rig.layers[n].get("role", "custom") for n in pair[:2])

    def rank(pair):
        a, b, amount = pair
        ra, rb = roles(pair)
        bound = a in chains or b in chains
        joint, edge = frozenset((a, b)) in joints, contacts[a, b]
        near = int(a in anchors) + int(b in anchors)
        hidden = rig.ids[b] not in exposed
        return (joint, near == 2, bool(edge), near, a in anchors, ra != rb, bound, hidden, edge, amount)

    def moves(name):
        row = rig.layers[name]
        return (row.get("role", "custom") != "custom" or name in chains or
                any(k != "pivot" and (any(v) if isinstance(v, list) else v)
                    for k, v in row.get("drive", {}).items()))

    suggested = dict(ownershipChecks=[], zones=[])
    probes, uncovered, results, findings = [], [], [], []
    used = Counter()
    ranked = sorted(pairs, key=rank, reverse=True)

    def turn(pair):
        key = roles(pair)
        used[key] += 1
        return used[key]

    # Stable sort keeps priority within each diversity round.
    for front, back, pixels in sorted(ranked, key=turn):
        pair = (front, back)
        record = dict(frontLayer=front, underLayer=back, roles=list(roles(pair)), overlapSamples=pixels,
                      adjacentSamples=contacts[pair])
        need_owner, need_z = pair not in owned, pair not in planned
        if not need_owner and not need_z:
            continue
        if not (moves(front) or moves(back)):
            reason = "no-declared-motion"
        elif len(probes) >= limit:
            reason = "over-limit"
        elif pixels < 9:
            reason = "small-overlap"
        else:
            area = proposal(pose, scale, top, tiles, front, back)
            reason = None if area else "narrow-overlap"
        if reason:
            uncovered.append(dict(record, reason=reason))
            continue
        local, separable = area
        name = sha256(json.dumps(pair).encode()).hexdigest()[:16]
        label = f"{front} over {back}"
        candidate = dict(record, ownershipId=None, zoneId=None)
        if need_owner:
            oid = "ownership-" + name
            rule = dict(local, id=oid, label=label, frontLayer=front, underLayers=[back],
                        expectedUnderRef="under_clean")
            if not separable or oid in existing:
                uncovered.append(dict(record, reason="insufficient-material" if not separable else "existing-id"))
            else:
                try:
                    tested = ownership(rig, {"ownershipChecks": [rule]})
                except ValueError as exc:
                    uncovered.append(dict(record, reason=str(exc)))
                else:
                    results.extend(tested["checks"])
                    findings.extend(tested["findings"])
                    suggested["ownershipChecks"].append(rule)
                    candidate["ownershipId"] = oid
        if need_z:
            zid = "depth-" + name
            zone = dict(local, id=zid, label=label, type="z_order", frontLayers=[front],
                        backLayers=[back], rule="front_over_back", minOverlapPx=1)
            checked, overlap = camera_probe(pose, cameras, zone)
            if checked and zid not in existing:
                suggested["zones"].append(checked)
                candidate.update(zoneId=zid, cameraOverlapPx=overlap)
            else:
                uncovered.append(dict(record, reason="no-rest-camera-overlap" if not checked else "existing-id"))
        if candidate["ownershipId"] or candidate["zoneId"]:
            probes.append(candidate)
    touched = {n for a, b, _ in pairs for n in (a, b)}
    for name in pose.order:
        if name not in touched and moves(name):
            uncovered.append(dict(layer=name, reason="no-rest-overlap" if name in tiles else "hidden-or-unsampled"))
    return dict(schemaVersion=1, command="surface-plan", status="review-required",
                rigSha256=sha256(path.read_bytes()).hexdigest(), profileSha256=sha256(profile_path.read_bytes()).hexdigest(),
                atlasHashes={f.resolve().relative_to(root).as_posix(): sha256(f.read_bytes()).hexdigest()
                             for f in rig.paths},
                suggestions=suggested, candidates=probes, uncovered=uncovered,
                diagnostics=dict(discoveryScale=scale, restPairs=len(pairs), checks=results, findings=findings),
                next="Review layer order, joint motion, materials and sample locations. Append only confirmed "
                     "rules to ownershipChecks and zones in qa_profile.json, then test the complete motion range.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", nargs="?", choices=["surface-plan"])
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="New proposal file, never an existing profile")
    parser.add_argument("--limit", type=int, default=8, help="Maximum number of proposed layer pairs")
    args = parser.parse_args()
    try:
        result = surface_plan(args.project, args.limit)
        text = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with args.out.open("x", encoding="utf8") as f:
            f.write(text + "\n")
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
        parser.error(str(exc))
    print(json.dumps(dict(command="surface-plan", status=result["status"], out=str(args.out),
                          proposedPairs=len(result["candidates"]), uncovered=len(result["uncovered"]),
                          findings=len(result["diagnostics"]["findings"])), ensure_ascii=False))


if __name__ == "__main__":
    main()
