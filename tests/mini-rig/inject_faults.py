"""Compatibility entry point for the portable self-test."""
from pathlib import Path
import runpy
import sys

fixture = Path(__file__).resolve().parents[2] / 'skills/img2live2d/fixtures/mini-rig'
sys.path.insert(0, str(fixture))
if __name__ == '__main__':
    runpy.run_path(str(fixture / 'inject_faults.py'), run_name='__main__')
