"""Capture the Studio's expression tracks, check the frozen rest pose and build the Cook report."""
import argparse
from datetime import datetime
import json
import math
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, ImageChops, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
R17_NEUTRAL = ROOT / "qa/fixed-neutral.png"


def check_neutral(run_dir, reference_path, limit, face_limit=None):
    """Both images use the project's fixed S01 camera, canvas size and background."""
    actual_path = run_dir / "fixed-neutral.png"
    with Image.open(reference_path) as source, Image.open(actual_path) as capture:
        reference, actual = source.convert("RGB"), capture.convert("RGB")
    if actual.size != reference.size:
        raise ValueError(f"Neutral framing differs: reference {reference.size}, capture {actual.size}")
    difference = ImageChops.difference(reference, actual)
    delta = np.asarray(difference, dtype=np.float32).mean(axis=2)
    mae = float(delta.mean())
    # The frozen S01 camera fixes the eye and mouth locations on its 1024×1536 frame.
    face_regions = {}
    for label, authored_box in {"左侧眼区": (428, 421, 484, 467), "右侧眼区": (561, 412, 614, 457),
                                "鼻口": (485, 465, 586, 530)}.items():
        x, y, right, bottom = authored_box
        x, right = [round(v * actual.width / 1024) for v in (x, right)]
        y, bottom = [round(v * actual.height / 1536) for v in (y, bottom)]
        value = float(delta[y:bottom, x:right].mean())
        face_regions[label] = {"box": [x, y, right, bottom], "rgbMae": round(value, 5),
                               "withinLimit": face_limit is None or value <= face_limit}
    out = run_dir / "report"
    out.mkdir(exist_ok=True)
    data = {
        "reference": reference_path.name,
        "referencePath": reference_path.name,
        "capture": "../fixed-neutral.png",
        "canvas": actual.size,
        "rgbMae": round(mae, 5),
        "pctPixelsMeanDiffAbove10": round(float((delta > 10).mean() * 100), 4),
        "maxRgbMae": limit,
        "faceRegions": face_regions,
        "maxFaceRgbMae": face_limit,
        "withinLimit": mae <= limit and all(r["withinLimit"] for r in face_regions.values()),
    }
    (out / "neutral.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
    cell = (300, round(300 * actual.height / actual.width))
    board = Image.new("RGB", (cell[0] * 3, cell[1] + 28), "#21242c")
    draw = ImageDraw.Draw(board)
    views = (("Frozen reference", reference), ("Current neutral", actual), ("Absolute RGB difference x4", difference.point(lambda p: min(255, p * 4))))
    for index, (label, view) in enumerate(views):
        board.paste(view.resize(cell, Image.Resampling.LANCZOS), (cell[0] * index, 28))
        draw.text((cell[0] * index + 6, 7), label, fill="white")
    board.save(out / "neutral-check.jpg", quality=93)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="new capture directory")
    parser.add_argument("--baseline", type=Path, help="previous capture with matching tracks")
    parser.add_argument("--model-root", type=Path, help="Studio source and asset snapshot for both camera views")
    parser.add_argument("--presets", help="comma-separated Studio preset IDs; defaults to every button")
    parser.add_argument("--fps", type=int)
    parser.add_argument("--width", type=int)
    parser.add_argument("--height", type=int)
    parser.add_argument("--browser", type=Path, help="Chromium executable")
    parser.add_argument("--smoke", action="store_true", help="short installation check; skips the full motion sweep")
    parser.add_argument("--single-view", action="store_true", help="only capture the primary Studio framing")
    parser.add_argument("--with-details", action="store_true", help="also render all six native detail cameras on the same presets")
    parser.add_argument("--detail-baseline", type=Path, help="existing detail capture; defaults to the baseline's details subdirectory")
    parser.add_argument("--neutral-reference", type=Path, default=R17_NEUTRAL)
    parser.add_argument("--max-neutral-mae", type=float, default=1.0, help="frozen reference RGB levels out of 255")
    parser.add_argument("--max-neutral-face-mae", type=float, help="frozen eye and mouth region RGB levels out of 255")
    parser.add_argument("--max-mae", type=float, help="per-frame threshold for a matching --baseline")
    parser.add_argument("--max-patch-mae", type=float, help="threshold for 24×24 local changes against --baseline")
    args = parser.parse_args()
    for value in (args.max_mae, args.max_patch_mae):
        if value is not None and (args.baseline is None or not 0 <= value <= 255):
            parser.error("MAE thresholds require --baseline and a value in [0, 255]")
    if not math.isfinite(args.max_neutral_mae) or args.max_neutral_mae < 0:
        parser.error("--max-neutral-mae must be finite and nonnegative")
    if args.max_neutral_face_mae is not None and not 0 <= args.max_neutral_face_mae <= 255:
        parser.error("--max-neutral-face-mae must be in [0, 255]")
    reference = args.neutral_reference.resolve(strict=True)
    run_dir = (args.out or ROOT / "cook/expressions" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")).resolve()
    baseline = args.baseline.resolve(strict=True) if args.baseline else None
    if baseline and not (baseline / "manifest.json").is_file():
        parser.error("--baseline must contain a capture manifest.json")
    if args.detail_baseline and not args.with_details:
        parser.error("--detail-baseline requires --with-details")
    if args.with_details and args.smoke:
        parser.error("The detail cameras need the full motion sweep; omit --smoke")
    detail_baseline = args.detail_baseline or (baseline / "details" if baseline and args.with_details else None)
    if detail_baseline and not (detail_baseline / "manifest.json").is_file():
        parser.error("Supply --detail-baseline with a matching native detail capture")
    views = [(run_dir, baseline)]
    if not args.smoke and not args.single_view:
        prior = baseline / "overview" if baseline else None
        views.append((run_dir / "overview", prior if prior and (prior / "manifest.json").is_file() else None))
    for directory, _ in views:
        captured = capture_view(args, directory, overview=directory != run_dir)
        if captured:
            return captured
    if len(views) == 2:
        manifests = [json.loads((p / "manifest.json").read_text(encoding="utf-8")) for p, _ in views]
        if manifests[0]["sources"] != manifests[1]["sources"]:
            raise ValueError("Studio inputs changed between the two cameras. Re-run both views against the same revision.")
    status = 0
    for directory, prior in reversed(views):
        neutral = check_neutral(directory, reference, args.max_neutral_mae, args.max_neutral_face_mae)
        print(f"{directory.name}: frozen neutral RGB MAE {neutral['rgbMae']:.5f}", flush=True)
        report = [sys.executable, "scripts/expression_regression_report.py", str(directory)]
        if prior:
            report.extend(("--baseline", str(prior)))
            for key in ("max_mae", "max_patch_mae"):
                if getattr(args, key) is not None:
                    report.extend(("--" + key.replace("_", "-"), str(getattr(args, key))))
        result = subprocess.run(report, cwd=ROOT)
        status = status or result.returncode or (0 if neutral["withinLimit"] else 2)
    if args.with_details:
        detail = [sys.executable, "scripts/review_seam_details.py", "--out", str(run_dir / "details"),
                  "--presets", args.presets or "all"]
        if args.model_root:
            detail.extend(("--model-root", str(args.model_root.resolve(strict=True))))
        if args.fps is not None:
            detail.extend(("--fps", str(args.fps)))
        if args.browser:
            detail.extend(("--browser", str(args.browser)))
        if detail_baseline:
            detail.extend(("--baseline", str(detail_baseline.resolve(strict=True)),
                           "--extra-gap-pixels", "0", "--extra-outline-pixels", "0"))
        detail_result = subprocess.run(detail, cwd=ROOT)
        if detail_result.returncode == 0:
            validate_detail_view(run_dir, run_dir / "details")
            if detail_baseline:
                material = [sys.executable, "scripts/check_seam_materials.py", "--model-root",
                            str(args.model_root or ROOT), "--out", str(run_dir / "details/report/material-ownership.json")]
                material_status = subprocess.run(material, cwd=ROOT).returncode
                status = status or material_status
        status = status or detail_result.returncode
    return status


def validate_detail_view(main_dir, details_dir):
    main, details = [json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
                     for directory in (main_dir, details_dir)]
    if any(details["sources"].get(key) != sha for key, sha in main["sources"].items()):
        raise ValueError("The native detail cameras and the primary Studio view used different model inputs")
    def track_inputs(manifest):
        return [(p["id"], p["predecessor"], [(f["index"], f["time"], f["params"]) for f in p["frames"]])
                for p in manifest["presets"]]
    if main["fps"] != details["fps"] or track_inputs(main) != track_inputs(details):
        raise ValueError("The native detail cameras and the primary Studio view used different motion inputs")


def capture_view(args, run_dir, overview):
    capture = ["node", "scripts/expression_regression.mjs", "--out", str(run_dir)]
    if args.model_root:
        capture.extend(("--model-root", str(args.model_root.resolve(strict=True))))
    if overview:
        capture.append("--overview")
    for key in ("presets", "fps", "width", "height", "browser"):
        value = getattr(args, key)
        if value is not None and not (key == "presets" and value == "all"):
            capture.extend(("--" + key, str(value)))
    if args.smoke:
        capture.append("--smoke")
    print(f"Capturing to {run_dir}", flush=True)
    return subprocess.run(capture, cwd=ROOT).returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as error:
        sys.exit(str(error))
