"""Build a static Pages artifact from one checked-in model. No production web dependencies."""
from pathlib import Path
from base64 import b64encode
import json
import shutil
import subprocess
import zipfile

SITE = Path(__file__).resolve().parent
REPO = SITE.parent
MODEL = REPO / "examples/little-devil-kouhai"
OUT = REPO / "_site"
GITHUB = "https://github.com/youngstudent2/img2live2d-skill"
URL = "https://youngstudent2.github.io/img2live2d-skill/"
expressions = json.loads(subprocess.check_output([
    "node", "--input-type=module", "-e",
    "import {EXPRESSIONS as e} from './src/ui/studio.js';console.log(JSON.stringify(e))"
], cwd=MODEL))
if len(expressions) != 16:
    raise ValueError("Recheck the expression palette against Studio")

def copy(src, dst):
    if src.is_symlink() or not src.is_file():
        raise ValueError(src)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)

def build():
    OUT.mkdir(exist_ok=True)
    for file in ("main.css", "stage.js", "app.js", "mark.svg"):
        copy(SITE / file, OUT / file)
    copy(SITE / "art/kouhai.webp", OUT / "art/kouhai.webp")
    # Keep the face picker independent of individual thumbnail network requests.
    faces = {}
    for key in expressions:
        image = SITE / "art" / (key + ".webp")
        if image.exists():
            faces[key] = "data:image/webp;base64," + b64encode(image.read_bytes()).decode("ascii")
    if set(faces) != set(expressions):
        raise ValueError("Missing thumbnail, check the Studio preset names and run site/render-art.mjs")
    for page, base in [("index.html", "./"), ("demo/index.html", "../")]:
        src = (SITE / page).read_text(encoding="utf-8")
        for fragment in ("header", "backdrop", "symbols"):
            src = src.replace("{{" + fragment + "}}", (SITE / (fragment + ".html")).read_text(encoding="utf-8"))
        target = OUT / page
        target.parent.mkdir(exist_ok=True)
        src = src.replace("{{base}}", base).replace("{{repo}}", GITHUB).replace("{{url}}", URL)
        src = src.replace("{{home}}", 'aria-current="page"' if base == "./" else "")
        src = src.replace("{{demo}}", 'aria-current="page"' if base == "../" else "")
        src = src.replace("{{portraits}}", json.dumps(faces))
        target.write_text(src, encoding="utf-8")
    rig = json.loads((MODEL / "assets/rig_v3.json").read_bytes())
    for atlas in rig["atlases"]:
        assert Path(atlas).parent == Path("assets") and Path(atlas).suffix == ".png"
        copy(MODEL / atlas, OUT / atlas)
    copy(MODEL / "assets/rig_v3.json", OUT / "assets/rig_v3.json")
    for engine in ("blendshape-order","chain-physics","deformer-3d","garment-volume",
                   "mesh-glue","physics","rig-solver","webgl-artmesh"):
        copy(MODEL / f"src/engine/{engine}.js", OUT / f"engine/{engine}.js")
    (OUT / "presets.js").write_text("export default " + json.dumps(expressions) + ";\n", encoding="utf-8")
    copy(MODEL / "vts/kouhai_v3_VTS_share.zip", OUT / "kouhai-vts.zip")
    copy(REPO / "docs/media/showcase.mp4", OUT / "showcase.mp4")
    copy(MODEL / "LICENSE-ARTWORK.md", OUT / "artwork-license.txt")
    skill = REPO / "skills/img2live2d"
    with zipfile.ZipFile(OUT / "img2live2d.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:
        for source in sorted(skill.rglob("*")):
            if not source.is_file() or "__pycache__" in source.parts or source.suffix == ".pyc":
                continue
            if source.is_symlink() or source.name.startswith("."):
                raise ValueError(source)
            z.write(source, source.relative_to(skill.parent).as_posix())
        z.write(REPO / "LICENSE", "img2live2d/LICENSE")
    print("Built two pages and", len(rig["atlases"]), "atlases in", OUT)

if __name__ == "__main__":
    build()
