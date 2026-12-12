"""Rebuild the demo assets from archived inputs and compare them with the release."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def compare(out, layers):
    rig = json.loads((ASSETS / "rig_v3.json").read_bytes())
    files = [ASSETS / "rig_v3.json", ASSETS / "kouhai_commercial_200layers_4k.psd"]
    files.extend(ROOT / a for a in rig["atlases"])
    files.extend(sorted((ASSETS / "rois").glob("roi_*.png")))
    files.append(ASSETS / "rois/roi_map.json")
    files.extend(sorted((ASSETS / "baked_expressions").glob("*.png")))
    files.extend([ASSETS / "baked_expressions/baked_expressions_qa.jpg",
                  ASSETS / "baked_expressions/baked_manifest.json"])
    if len(files) != 30:
        raise ValueError(f"Incomplete or modified release inventory ({len(files)} files)")
    if layers:
        # Use the release Rig as the inventory. A missing crop must not shrink
        # the expected count, even if a generated index omits that layer too.
        names = {"index.json", "rig.json"} | {row["id"] + ".png" for row in rig["layers"]}
        if len(names) != 267:
            raise ValueError("Expected 265 unique layer IDs")
        files.extend(ROOT / "layers" / name for name in sorted(names))

    matched = []
    mismatches = []
    for src in files:
        rel = src.relative_to(ROOT)
        dest = out / rel
        same = src.is_file() and dest.is_file() and sha256(src) == sha256(dest)
        (matched if same else mismatches).append(rel.as_posix())
    if layers:
        extra = {p.name for p in (out / "layers").glob("*.png")} - names
        mismatches.extend("layers/" + name for name in sorted(extra))
    report = {"byteIdentical": matched, "differentOrMissing": mismatches}
    print(json.dumps(report, indent=2))
    if mismatches:
        raise SystemExit("Output differs from the archived build. Review before updating the demo.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="New build root, or an existing run with --check-only")
    parser.add_argument("--layers", action="store_true", help="Export one native RGBA crop per registered layer")
    parser.add_argument("--check-only", action="store_true", help="Recheck an earlier build without recompiling")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    out = args.out.resolve()
    if out == ROOT or out.is_relative_to(ASSETS) or out.is_relative_to(ROOT / "layers"):
        parser.error("Keep the output outside the original assets")
    if not args.check_only:
        if out.exists():
            parser.error("--out must name a new directory")
        if not shutil.which("node"):
            parser.error("Install Node.js for the hair and hand material passes. npm packages are not required.")
        for source in (ASSETS / "hand_cel_source.png", ROOT / "scripts/hand_cel.cjs",
                       ROOT / "scripts/character_materials.cjs"):
            if not source.is_file():
                parser.error(f"Missing material input: {source.relative_to(ROOT)}")
        cmd = [sys.executable, "-X", "utf8", "-B", ROOT / "scripts/compile_200_layers.py",
               "--out", out, "--from-plates"]
        if args.layers:
            cmd.append("--layers")
        subprocess.run(cmd, check=True)
    compare(out, args.layers)


if __name__ == "__main__":
    main()
