"""Ship Antigravity's complete Studio. Share the full-blooded V3 renderer and engine primitives with layered projects."""
import argparse
import re
import shutil
import sys
from pathlib import Path

from project import TEMPLATES, staged, read

ORIGINAL = TEMPLATES / "studio-v3"


def _extract_physics_core(src_path: Path) -> str:
    """Extract character-agnostic spring math (Spring1D/Spring2D/PendulumChain) from physics.js."""
    src = src_path.read_text(encoding="utf-8")
    marker = "export class CommercialLive2DPhysics"
    cut = src.index(marker) if marker in src else len(src)
    body = src[:cut].rstrip() + "\n"
    header = (
        "/**\n"
        " * Character-agnostic damped spring & pendulum math extracted from studio-v3 physics.js.\n"
        " */\n"
    )
    doc_end = body.find("*/")
    if body.lstrip().startswith("/**") and doc_end != -1:
        body = body[doc_end + 2:].lstrip()
    return header + body


def install_runtime(root, project=None):
    """Install the full-blooded branchless WebGL2 renderer and character-agnostic V3 engine primitives."""
    if project:
        bundled = []
        for rel in ("assets/master.png", "export/model.psd"):
            path = project / rel
            if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(project):
                shutil.copyfile(path, root / path.name)
                bundled.append(path.name)
        (root / "resources.js").write_text("window.studioFiles = " + repr(bundled) + ";", encoding="utf-8")
    shutil.copyfile(ORIGINAL / "styles.css", root / "styles.css")
    shutil.copyfile(ORIGINAL / "src/engine/pixel-inspector.js", root / "pixel-inspector.js")
    engine = (ORIGINAL / "src/engine/webgl-artmesh.js").read_text(encoding="utf-8")
    # This patch belongs to a particular old choker texture. Other characters
    # must never lose pixels because a layer happens to have the same ID.
    start = engine.index("        // Earlier compiles")
    end = engine.index("        done++;", start)
    engine = engine[:start] + engine[end:]
    engine = engine.replace("if (ml.def.bbox && ml.def.bbox[2] <= 4 && ml.def.bbox[3] <= 4) continue;", "")
    engine = engine.replace("explode * 1050", "explode * this.canvasH * 0.30")
    engine = engine.replace("preserveDrawingBuffer: location.search.includes('cook=1')", "preserveDrawingBuffer: true")
    # Expose 'screen' blending safely on the normal program with DST-preserving alpha blend when requested.
    engine = engine.replace(
        "} else if (blend === 'add') {\n        p = this.progs.add;\n        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);",
        "} else if (blend === 'add') {\n        p = this.progs.add;\n        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);\n      } else if (blend === 'screen') {\n        p = this.progs.normal;\n        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE);",
    )
    (root / "artmesh.js").write_text(engine, encoding="utf-8", newline="\n")
    # Ship character-agnostic V3 engine primitives alongside artmesh.js.
    for name in ("deformer-3d.js", "garment-volume.js", "blendshape-order.js", "mesh-glue.js"):
        shutil.copyfile(ORIGINAL / "src/engine" / name, root / name)
    (root / "physics-core.js").write_text(
        _extract_physics_core(ORIGINAL / "src/engine/physics.js"), encoding="utf-8", newline="\n"
    )
    chain_src = (ORIGINAL / "src/engine/chain-physics.js").read_text(encoding="utf-8")
    chain_src = chain_src.replace("from './physics.js'", "from './physics-core.js'")
    (root / "chain-physics.js").write_text(chain_src, encoding="utf-8", newline="\n")


def original(source, out):
    """Only read the known, distributable character files, never project scripts."""
    source = source.resolve(strict=True)
    rig = read(source / "assets/rig_v3.json")
    if not str(rig.get("name", "")).startswith("Little Devil Kouhai V3"):
        raise ValueError("This solver needs the Little Devil Kouhai V3 data. For another model use build-web.")
    files = ["assets/rig_v3.json", "assets/master_4k.png", "assets/kouhai_commercial_200layers_4k.psd",
             "vts/kouhai_v3_VTS_share.zip", "LICENSE-ARTWORK.md", "CREDITS.md"]
    for atlas in rig["atlases"]:
        if not re.fullmatch(r"(?:\./)?assets/atlas_\d+\.png", atlas):
            raise ValueError("Unexpected atlas path")
        files.append(atlas)
    if out.resolve().is_relative_to(source):
        raise ValueError("Choose a new directory outside the source")
    with staged(out) as root:
        shutil.copytree(ORIGINAL, root, dirs_exist_ok=True)
        for name in files:
            path = (source / name).resolve(strict=True)
            if not path.is_relative_to(source) or not path.is_file():
                raise ValueError("External source files are not supported")
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, root / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["studio-original"])
    parser.add_argument("--source", type=Path, required=True, help="Path to examples/little-devil-kouhai")
    parser.add_argument("--out", type=Path, required=True, help="Empty standalone output directory")
    args = parser.parse_args()
    try:
        original(args.source, args.out)
        print(args.out / "index.html")
    except (ValueError, KeyError, OSError, TypeError) as exc:
        sys.exit(str(exc))
