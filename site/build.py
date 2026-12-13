"""Build the bilingual showcase with both characters on one stage."""
from pathlib import Path
from base64 import b64encode
import argparse
import json
import re
import shutil
import subprocess
import zipfile
from pages import DETAILS, render

SITE = Path(__file__).resolve().parent
REPO = SITE.parent
MODEL = REPO / "examples/little-devil-kouhai"
T1 = REPO / "examples/gemini-chibi"
OUT = REPO / "_site"
GITHUB = "https://github.com/youngstudent2/img2live2d-skill"
URL = "https://youngstudent2.github.io/img2live2d-skill/"
expressions, mouths = json.loads(subprocess.check_output([
    "node", "--input-type=module", "-e",
    "import {EXPRESSIONS, PRESET_MOUTH} from './src/ui/studio.js';"
    "console.log(JSON.stringify([EXPRESSIONS, PRESET_MOUTH]))"
], cwd=MODEL))
labels = {
    "smug": ("常态", "Default"), "joy": ("开心", "Joy"), "vowelA": ("大笑", "Laugh"),
    "wink": ("眨眼", "Wink"), "angry": ("生气", "Angry"), "sad": ("委屈", "Sad"),
    "shy": ("害羞", "Shy"), "shock": ("惊讶", "Surprise"), "puff": ("鼓嘴", "Puff"),
    "blep": ("吐舌", "Tongue"), "lean": ("贴近", "Lean in"), "blink": ("闭眼", "Closed"),
    "grin": ("呲牙", "Grin"), "pout": ("嘟嘴", "Pout"), "vowelI": ("发音 I", "Vowel I"),
    "vowelUO": ("发音 U", "Vowel U"), "smirk": ("坏笑", "Smirk"), "holdSmile": ("憋笑", "Stifled"),
    "deadpan": ("无语", "Deadpan"), "puzzled": ("疑惑", "Puzzled"), "disdain": ("嫌弃", "Disdain"),
    "giggle": ("偷笑", "Giggle"), "laughEyes": ("闭眼笑", "Delight"),
}
if not (len(expressions) == 23 and expressions.keys() == mouths.keys() == labels.keys()):
    raise ValueError("Check each Studio preset, mouth and bilingual label")

def copy(src, dst):
    if src.is_symlink() or not src.is_file():
        raise ValueError(src)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)


def gemini_assets():
    """Keep the editor and private project files out of the public stage."""
    runtime = T1 / "web"
    target = OUT / "assets/gemini"
    legacy = OUT / "t1"
    if any(p.is_symlink() for p in (T1, runtime, target, legacy, legacy / "index.html")):
        raise ValueError("Expected regular T1 source and output directories")
    rig = json.loads((runtime / "rig.json").read_bytes())
    atlases = rig["atlases"]
    if not atlases or any(not re.fullmatch(r"atlas_[0-9]+\.png", name) for name in atlases):
        raise ValueError("Unexpected T1 atlas reference")
    if set(rig["presets"]) != {"neutral", "smile", "blink", "wink", "surprised", "shy"}:
        raise ValueError("The Gemini face picker must match its six authored expressions")
    files = {"rig.json", "binding.js", "artmesh.js", *atlases}
    if any(p.is_symlink() or not p.is_file() or p.name not in files for p in target.glob("*")):
        raise ValueError("Unexpected files under _site/assets/gemini. Build into a clean output directory.")
    for name in sorted(files):
        copy(runtime / name, target / name)
    copy(SITE / "gemini-stage.js", OUT / "gemini-stage.js")
    copy(T1 / "preview.png", OUT / "art/gemini-chibi.png")
    # Preserve old bookmarks with no second UI and no extra history entry.
    legacy.mkdir(exist_ok=True)
    (legacy / "index.html").write_text(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>img2live2d</title>'
        '<link rel="canonical" href="' + URL + 'demo/?model=gemini">'
        '<script>location.replace("../demo/?model=gemini"+location.hash)</script>'
        '<noscript><meta http-equiv="refresh" content="0;url=../demo/?model=gemini"></noscript>'
        '<a href="../demo/?model=gemini">Q版 Gemini娘</a></html>', encoding="utf-8")
    return {key: "data:image/webp;base64," + b64encode(
        (SITE / "art/gemini-faces" / (key + ".webp")).read_bytes()).decode("ascii")
            for key in rig["presets"]}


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

def stage():
    OUT.mkdir(exist_ok=True)
    copy(SITE / "stage.js", OUT / "stage.js")
    rig = json.loads((MODEL / "assets/rig_v3.json").read_bytes())
    for atlas in rig["atlases"]:
        assert Path(atlas).parent == Path("assets") and Path(atlas).suffix == ".png"
        copy(MODEL / atlas, OUT / atlas)
    copy(MODEL / "assets/rig_v3.json", OUT / "assets/rig_v3.json")
    for engine in ("blendshape-order","chain-physics","deformer-3d","garment-volume",
                   "mesh-glue","physics","rig-solver","webgl-artmesh"):
        copy(MODEL / f"src/engine/{engine}.js", OUT / f"engine/{engine}.js")
    for engine in ("hair", "hair_data", "tail", "tail_weights", "seams", "head-refit", "hem-refit",
                   "strap-refit", "hair-join", "jewel-detail", "sleeve-detail", "eyes-refit"):
        copy(MODEL / f"src/engine/{engine}.mjs", OUT / f"engine/{engine}.mjs")
    (OUT / "presets.js").write_text(
        "export default " + json.dumps(expressions) + ";\n"
        "export const mouth = " + json.dumps(mouths) + ";\n"
        "export const labels = " + json.dumps(labels) + ";\n", encoding="utf-8")
    copy(MODEL / "LICENSE-ARTWORK.md", OUT / "artwork-license.txt")
    return rig


def build():
    rig = stage()
    gemini = gemini_assets()
    workshop()
    for file in ("main.css", "app.js", "mark.svg","nav.js","extras.css",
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
            page, src = render(slug, en, json.dumps(faces), URL, GITHUB, json.dumps(gemini))
            target = OUT / page
            target.parent.mkdir(exist_ok=True)
            target.write_text(src, encoding="utf-8")
    copy(MODEL / "vts/kouhai_v3_VTS_share.zip", OUT / "kouhai-vts.zip")
    copy(REPO / "docs/media/showcase.mp4", OUT / "showcase.mp4")
    skill = REPO / "skills/img2live2d"
    with zipfile.ZipFile(OUT / "img2live2d.zip", "w", compression=zipfile.ZIP_DEFLATED) as z:
        for source in sorted(skill.rglob("*")):
            if not source.is_file() or "__pycache__" in source.parts or source.suffix == ".pyc":
                continue
            if source.is_symlink() or source.name.startswith("."):
                raise ValueError(source)
            z.write(source, source.relative_to(skill.parent).as_posix())
        z.write(REPO / "LICENSE", "img2live2d/LICENSE")
    print("Built",2+len(DETAILS),"bilingual pages and a shared demo for Kouhai and Chibi Gemini in",OUT)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--render-inputs", action="store_true", help="Prepare only the stage for thumbnail generation")
    if parser.parse_args().render_inputs:
        stage()
    else:
        build()
