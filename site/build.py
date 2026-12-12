"""Build a static Pages artifact from one checked-in model. No production web dependencies."""
from pathlib import Path
from base64 import b64encode
import json
import shutil
import subprocess
import zipfile
from pages import DETAILS, render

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

def workshop():
    """Build the tutorial from actual, aligned source layers."""
    copy(MODEL / "assets/rois/roi_eyes.png", OUT / "art/eyes.png")
    copy(REPO / "docs/media/mesh.webp", OUT / "art/mesh.webp")
    index = json.loads((MODEL / "layers/index.json").read_bytes())
    layers = {}
    for entry in index:
        key = entry["id"]
        if key.startswith(("neck_cylinder_", "neck_collarbone_", "choker_", "chest_bow_")):
            copy(MODEL / "layers" / (key+".png"), OUT / "pieces" / (key+".png"))
            layers[key] = entry["bbox"]
    assert len(layers)==13
    (OUT / "pieces.js").write_text("export default "+json.dumps(layers)+";\n", encoding="utf-8")

def build():
    OUT.mkdir(exist_ok=True)
    workshop()
    for file in ("main.css", "stage.js", "app.js", "mark.svg","nav.js","extras.css",
                 "expressions.css","expressions.js","explorer.css","explorer.js","guide.css","guide.js"):
        copy(SITE / file, OUT / file)
    copy(SITE / "art/kouhai.webp", OUT / "art/kouhai.webp")
    copy(MODEL / "assets/master_4k.png", OUT / "art/original.png")
    for clip in ("motion-details.mp4","seams-before-after.mp4","puff-poses.jpg","vowelA-poses.jpg",
                 "puff-to-vowelA.jpg","native-expressions.png"):
        copy(MODEL / "qa" / clip, OUT / "qa" / clip)
    copy(REPO / "docs/media/skinning.mp4", OUT / "qa/skinning.mp4")
    for key in expressions:
        copy(SITE / "loops" / (key + ".webp"), OUT / "loops" / (key + ".webp"))
    # Keep the face picker independent of individual thumbnail network requests.
    faces = {}
    for key in expressions:
        image = SITE / "art" / (key + ".webp")
        if image.exists():
            faces[key] = "data:image/webp;base64," + b64encode(image.read_bytes()).decode("ascii")
    if set(faces) != set(expressions):
        raise ValueError("Missing thumbnail, check the Studio preset names and run site/render-art.mjs")
    for slug in ("", "demo", *DETAILS):
        for en in (False, True):
            page, src = render(slug, en, json.dumps(faces), URL, GITHUB)
            target = OUT / page
            target.parent.mkdir(exist_ok=True)
            target.write_text(src, encoding="utf-8")
    rig = json.loads((MODEL / "assets/rig_v3.json").read_bytes())
    for atlas in rig["atlases"]:
        assert Path(atlas).parent == Path("assets") and Path(atlas).suffix == ".png"
        copy(MODEL / atlas, OUT / atlas)
    copy(MODEL / "assets/rig_v3.json", OUT / "assets/rig_v3.json")
    for engine in ("blendshape-order","chain-physics","deformer-3d","garment-volume",
                   "mesh-glue","physics","rig-solver","webgl-artmesh"):
        copy(MODEL / f"src/engine/{engine}.js", OUT / f"engine/{engine}.js")
    for engine in ("hair", "hair_data", "tail", "tail_weights", "seams"):
        copy(MODEL / f"src/engine/{engine}.mjs", OUT / f"engine/{engine}.mjs")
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
    print("Built",2+len(DETAILS),"bilingual pages and",len(rig["atlases"]),"atlases in",OUT)

if __name__ == "__main__":
    build()
