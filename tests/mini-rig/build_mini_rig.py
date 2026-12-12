"""Regenerate the repository samples with the same generator as the installed skill."""
import argparse
import runpy
from pathlib import Path

HERE = Path(__file__).resolve().parent
fixture = HERE.parents[1] / 'skills/img2live2d/fixtures/mini-rig'
generator = runpy.run_path(str(fixture / 'build_mini_rig.py'))
build, dump, SPLITS = (generator[name] for name in ('build', 'dump', 'SPLITS'))

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=HERE)
    build(parser.parse_args().out)
