"""Shared CLI for checking or regenerating the example's two skinning tables."""
import argparse
from pathlib import Path
import sys

MODEL = Path(__file__).resolve().parents[1]


def output_for(filename):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill", type=Path, default=MODEL.parents[1]/"skills/img2live2d",
                        help="Path to a checkout or installation of img2live2d")
    parser.add_argument("--out", type=Path,
                        help="Write a new table here. By default check the bundled table in memory.")
    args = parser.parse_args()
    scripts = args.skill.resolve() / 'scripts'
    if not (scripts / "auto_rig.py").is_file():
        parser.error("Use --skill to specify the img2live2d directory containing scripts/auto_rig.py")
    sys.path.insert(0, str(scripts))

    def finish(text):
        if args.out:
            args.out.mkdir(exist_ok=True, parents=True)
            with (args.out / filename).open("x", encoding="utf-8", newline="\n") as output:
                output.write(text)
            print("Wrote", args.out / filename)
        else:
            table = MODEL / "src/engine" / filename
            if table.read_text(encoding="utf-8") != text:
                raise SystemExit(f"Generated weights differ from {filename}. Use --out to inspect the new file.")
            print(f"Verified {filename} against the rig and its atlases.")

    return finish
