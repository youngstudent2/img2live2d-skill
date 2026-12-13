"""Check a layered Studio delivery against its actual build and playback evidence."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

from motion_coverage import evaluate
from review_pack import validate_critics

CAMERAS = ("close-up", "full-body")
CHECKS = {
    "studio-parity": {
        "studio-shell", "cursor-default", "candidate-hover", "candidate-eye-direction", "candidate-visible-motion",
        "first-movement-100ms", "settles-in-400ms", "eyes-lead", "manual-lock",
        "blink-and-breathe", "drag-pans", "drag-does-not-steer", "hud-does-not-steer",
        "wheel-zooms", "reset-view", "mobile-320", "mobile-390",
    },
    "rig-audit": {
        "face-binding", "local-mesh", "yaw-depth", "mouth-binding", "open-cavity",
        "mouth-anchor", "smile-shape", "clean-face-L", "clean-face-R", "clean-face-mouth",
        *(f"{kind}-{side}" for kind in ("eye-binding", "no-residual-eye", "eyelid-mask", "gaze",
                                       "eyelid-stroke", "lash-ghost")
          for side in ("L", "R")),
    },
    "motion-audit": {
        "head", "presets", "continuous-motion", "directed-pairs", "extremes", "coverage", "return-to-center", "seams",
    },
}
ARTIFACTS = {
    "studio-parity": ("candidate-left.png", "candidate-right.png", "mobile-320.png", "mobile-390.png"),
    "rig-audit": ("neutral.png", "left.png", "right.png", "half.png", "blink.png", "mouth.png", "smile.png",
                  "upper.png", "lower.png", "winkL.png", "winkR.png", "closing.png"),
    "motion-audit": ("review.html", "frames.json"),
}


def require(ok, why):
    if not ok:
        raise ValueError(why)


def digest(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size, f"Missing or empty {path}")
    h = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def read(path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def build(project):
    root = project / "web"
    manifest = root / "studio-build.json"
    data = read(manifest)
    require(data["format"] == "img2live2d-web/1", "Use the generated Studio build manifest")
    expected = data["files"]
    require({"index.html", "rig.json", "studio.js", "binding.js"} <= expected.keys(),
            "Incomplete Studio. Run build-web.")
    found = set()
    for item in root.rglob("*"):
        require(not item.is_symlink() and item.resolve().is_relative_to(root.resolve()),
                f"Unexpected link {item}")
        if item.is_file() and item != manifest:
            key = item.relative_to(root).as_posix()
            require(key in expected and digest(item) == expected[key], f"Untracked or changed web/{key}")
            found.add(key)
    require(found == expected.keys(), f"Missing build files {sorted(expected.keys() - found)}")
    return {"buildSha256": digest(manifest), "rigSha256": expected["rig.json"]}


def verify_motion(directory, cov, rig, spec):
    frames = read(directory / "frames.json")
    fps = cov["fps"]
    require(cov["passed"] is True and type(fps) is int and fps >= 24, "Failed motion coverage or frame rate")
    require(set(frames) == set(CAMERAS) == set(cov["cameras"]), "Need close-up and full-body")
    require(cov["frames"] == sum(map(len, frames.values())), "Motion frame count differs from report")
    names = list(rig["presets"])
    goals = spec["expressions"]
    require(len(names) >= 3 and len(names) == goals["count"] and
            (not goals.get("names") or set(goals["names"]) == set(names)),
            "Studio presets differ from plan or lack the three baseline expressions")
    require(rig["motionRange"] == spec["motionRange"], "Motion range changed since build")
    counts = {}
    for cam in CAMERAS:
        rows = frames[cam]
        counts[cam] = len(rows)
        moving = [f for f in rows if f.get("pointer")]
        require(len(moving) >= 15 * fps, f"{cam}: need 15 seconds of input")
        require(len({f["file"] for f in rows}) == len(rows) and
                len({f["fileSha256"] for f in moving}) > 1 and
                min(len({f[k] for f in moving}) for k in ("imageHash", "motionHash")) >= 4 * fps,
                f"{cam}: repeated frames or missing motion")
        clip = []
        for i, row in enumerate(rows):
            file = directory / row["file"]
            require(file.resolve().is_relative_to(directory.resolve()) and digest(file) == row["fileSha256"],
                    f"{cam} frame {i}: missing or changed image")
            require(row["defects"] == [] and row["pixels"] > 0, f"{cam} frame {i}: seam or empty frame")
            clip.append({k: row[k] for k in ("index", "time", "input", "motionHash")})
            clip[-1]["cameras"] = {cam: {"imageHash": row["imageHash"]}}
        # Derive directed transitions and signed extremes again from actual inputs.
        plan = {"expressions": {"names": names, "count": len(names)}, "motionRange": rig["motionRange"],
                "qaGate": {"cameras": [cam], "fps": fps, "directedPairTransitions": True, "minHoldFrames": 3}}
        camera = evaluate([{"frames": clip, "fps": fps, "passed": True}], plan, timing_only=True)["cameras"][cam]
        require(camera["passed"] and cov["cameras"][cam]["passed"] is True and
                camera["observedPairs"] == cov["cameras"][cam]["observedPairs"],
                f"{cam}: incomplete coverage {camera['issues']}")
    return counts


def verify_profile(project, report):
    path = project / "qa_profile.json"
    require(report.get("profileSha256") == digest(path) and
            report.get("specSha256") == digest(project / "rig_spec.json"),
            "Rerun motion-audit with this project's --spec and --profile")
    profile = read(path)
    zones = [r for r in profile["zones"] if r["type"] == "must_cover"]
    probes = report["probes"]
    active = [rule["cameraId"] for rule in zones if rule["id"] in probes["zones"]]
    active += [rule["cameraId"] for rule in profile.get("joints", []) if rule["id"] in probes["joints"]]
    for cam in CAMERAS:
        require(cam in active, f"{cam}: add and measure a must_cover region or joint in qa_profile.json")


def evidence(project, qa):
    ids = build(project)
    files = {}
    for cmd, required in CHECKS.items():
        folder = qa / cmd
        for name in ("summary.json", *ARTIFACTS[cmd]):
            files[f"{cmd}/{name}"] = digest(folder / name)
        result = read(folder / "summary.json")
        require(result["command"] == cmd and result["schemaVersion"] == 1 and result["browser"],
                f"{cmd}: incompatible or missing browser report")
        require(all(result[k] == expected for k, expected in ids.items()), f"{cmd}: stale or different build")
        require(result["passed"] is True and result["issues"] == [] and not result.get("error"),
                f"{cmd}: failed {result.get('issues')}")
        checks = result["checks"]
        missing = required - {c["id"] for c in checks if c["passed"] is True}
        require(not missing and all(c["passed"] is True for c in checks),
                f"{cmd}: incomplete or failed checks {sorted(missing)}")
        if cmd == "motion-audit":
            verify_profile(project, result)
            counts = verify_motion(folder, result["coverage"], read(project / "web/rig.json"),
                                   read(project / "rig_spec.json"))
    for rel in ("motion-audit/trajectory.json", "motion-audit/matrix.json", "sweep-motion/summary.json",
                "retest/summary.json"):
        if (qa / rel).is_file():
            files[rel] = digest(qa / rel)
    files["rig_spec.json"] = digest(project / "rig_spec.json")
    ids["evidenceSha256"] = sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
    return ids, counts


def validate_review(review, ids, counts):
    require(all(review.get(k) == value for k, value in ids.items()), "Review belongs to another build or take")
    require(review.get("decision") == "pass", "Visual review is pending or has findings")
    require(review.get("reviewerType") in ("human", "agent") and
            isinstance(review.get("reviewer"), str) and review["reviewer"].strip(), "Identify the actual reviewer")
    notes = set()
    for cam in CAMERAS:
        shot = review["observations"][cam]
        require(type(shot["frame"]) is int and 0 <= shot["frame"] < counts[cam],
                f"{cam}: cite an actual zero-based frame")
        for speed in ("1x", "0.25x"):
            note = shot[speed]
            require(isinstance(note, str) and len(note.strip()) >= 6 and note.strip() not in notes,
                    f"{cam} {speed}: record a specific observation for this speed")
            notes.add(note.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["delivery-gate"])
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--qa", type=Path, required=True, help="Parent of the three browser audit directories")
    parser.add_argument("--review", type=Path, help="Visual review file. Defaults to QA/review.json")
    parser.add_argument("--prepare-review", action="store_true", help="Create a pending review without overwriting")
    parser.add_argument("--critic", action="append", type=Path, default=[], help="Independent player receipt (repeatable)")
    parser.add_argument("--complete", action="store_true", help="Also require all declared deliverables")
    args = parser.parse_args()
    review = args.review or args.qa / "review.json"
    result = {"command": args.command, "passed": False, "status": "preview", "issues": [], "review": str(review)}
    try:
        ids, counts = evidence(args.project, args.qa)
        result.update(ids, frames=counts)
        if not args.prepare_review:
            record = read(review)
            validate_review(record, ids, counts)
        from acceptance import measure, verify_surfaces
        measured = measure(args.project, args.qa, ids)
        groups = measured.pop("surfaces")
        result.update(measured, surfaceCandidates=len(groups))
        if args.prepare_review:
            require(review.suffix.lower() == ".json" and not review.resolve().is_relative_to((args.project / "web").resolve()),
                    "Choose a JSON review outside web/")
            draft = {**ids, "reviewer": "", "reviewerType": "", "decision": "pending",
                     "surfaceCandidates": groups,
                     "surfaceDecisions": {k: {"decision": "pending", "track": "", "frame": None, "reason": ""}
                                          for k in groups},
                     "observations": {cam: {"frame": None, "1x": "", "0.25x": ""} for cam in CAMERAS}}
            with review.open("x", encoding="utf-8", newline="\n") as output:
                json.dump(draft, output, indent=2, ensure_ascii=False)
                output.write("\n")
            result["status"] = "review-pending"
        else:
            require(not result["issues"], "Resolve profile checks before sign-off")
            verify_surfaces(groups, record)
            spec = read(args.project / "rig_spec.json")
            required = max(1, spec["qaGate"]["blindCritics"])
            result["independentReviews"] = validate_critics(args.project, args.qa, args.critic,
                                                             record["reviewer"], required)
            if args.complete:
                from delivery_bundle import audit_bundle
                bundle = audit_bundle(args.project,args.qa)
                result["bundle"] = bundle
                require(bundle["passed"], "Declared delivery failed: " + str(bundle["issues"]))
            result.update(status="studio-reviewed", passed=True, reviewerType=record["reviewerType"],
                          reviewer=record["reviewer"])
            if args.complete:
                result["status"] = "delivery-reviewed"
    except (ValueError, OSError, KeyError, TypeError, AttributeError, IndexError) as exc:
        result["issues"].append(str(exc))
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
