"""Cross-check measured Studio diagnostics against the candidate, not the draft review."""
import json
from pathlib import Path

from matrix_gate import verify_matrix
from review_pack import require, read
from track_bridge import checksum, validate_sweep


def surface_groups(folder):
    main = read(folder / "frames.json")
    matrix = read(folder / "matrix.json")["cameras"]
    groups = {}
    for track, frames in (("motion", main), ("matrix", matrix)):
        for camera, rows in frames.items():
            for row in rows:
                require("projection" in row and isinstance(row.get("surface"), list),
                        f"Missing surface scan at {track} {camera} {row['index']}")
                for hit in row["surface"]:
                    key = json.dumps([hit['rule'],hit['id'],hit.get('side')], ensure_ascii=False)
                    g = groups.setdefault(key, dict(rule=hit["rule"], layer=hit["id"], samples={}))
                    segment = g["samples"].setdefault(f"{track}/{camera}", [])
                    n = row["index"]
                    if segment and n <= segment[-1]["end"] + 1:
                        segment[-1]["end"] = n
                    else:
                        segment.append(dict(first=n, end=n, point=hit["point"]))
    return groups


def verify_surfaces(groups, review):
    decisions = review.get("surfaceDecisions", {})
    require(set(decisions) == set(groups), "Missing or stale surface decisions")
    notes = set()
    for key, g in groups.items():
        record = decisions[key]
        require(record["decision"] == "intentional" and len(record["reason"].strip()) >= 8
                and record["reason"].strip() not in notes, f"Unresolved {g['rule']} on {g['layer']}")
        notes.add(record["reason"].strip())
        require(type(record["frame"]) is int and any(r["first"] <= record["frame"] <= r["end"]
                for r in g["samples"].get(record["track"], [])), "Cite a flagged frame on the matching track")


def verify_cases(project, qa, build):
    root = project / "qa/regressions"
    if not root.exists():
        return 0
    sources = {d.name: d / "case.json" for d in root.iterdir() if d.is_dir()}
    require(sources, "Empty qa/regressions directory")
    folder = qa / "retest"
    result = read(folder / "summary.json")
    require(result["buildSha256"] == build and result["passed"] is True, "Failed or stale targeted retest")
    cases = result["cases"]
    require(len(cases) == len(sources) and set(sources) == {c["name"] for c in cases}, "Missing retest case")
    for case in cases:
        name = case["name"]
        spec = read(sources[name])
        require(case["caseSha256"] == checksum(sources[name]) and case["passed"] is True,
                f"Changed or failing case {name}")
        require(len(case["checks"]) == len(spec["frames"]) > 0 and spec["points"] and
                any(f["index"]==spec["index"] for f in spec["frames"]) and
                type(spec.get("assertRadius",0)) is int and spec.get("assertRadius",0)>=0 and
                spec["rule"] in ("expect", "forbid") and spec["layers"], "Incomplete case")
        for i, (src, row) in enumerate(zip(spec["frames"], case["checks"])):
            require(Path(src["file"]).name == src["file"] and
                    checksum(sources[name].parent/"before"/src["file"]) == src["fileSha256"] and
                    checksum(folder/name/"after"/f"{i}.webp") == row["imageSha256"],
                    f"Changed frame in {name} at {i}")
            asserted = abs(src["index"]-spec["index"]) <= spec.get("assertRadius",0)
            require(src["index"] == row["index"] and not row["failed"] and row["asserted"] is asserted and
                    [h["point"] for h in row["hits"]] == spec["points"] and
                    (not asserted or all((h["owner"] in spec["layers"]) == (spec["rule"] == "expect")
                                         for h in row["hits"])),
                    f"Regression in {name} at {row['index']}")
    return len(cases)


def measure(project, qa, ids):
    folder = qa/"motion-audit"
    profile = read(project/"qa_profile.json")
    rig = read(project/"web/rig.json")
    matrix = verify_matrix(folder, rig, profile)
    trace = validate_sweep(project, qa, read(qa/"sweep-motion/summary.json"))
    cases = verify_cases(project, qa, ids["buildSha256"])
    groups = surface_groups(folder)
    issues = []
    if not any(zone["type"] == "z_order" for zone in profile["zones"]):
        issues.append("No moving layer order test. Review surface-plan and configure z_order in qa_profile.json.")
    if not profile.get("ownershipChecks"):
        issues.append("No hidden-material test. Review surface-plan and configure ownershipChecks in qa_profile.json.")
    else:
        from artmesh import Rig
        from inspect_layers import ownership
        model = Rig(project/"web/rig.json", master=project/"assets/master.png")
        static = ownership(model, profile)
        if not static["passed"]:
            issues.append(f"Static layer ownership failed: {static['findings'][:4]}")
    return dict(cases=cases, traceHash=trace, matrix=matrix['coverage'],
                lockedPairs=len(matrix['pairs']), surfaces=groups, issues=issues)
