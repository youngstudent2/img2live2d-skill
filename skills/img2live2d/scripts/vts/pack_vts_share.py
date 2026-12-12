"""Make a face icon and package the selected runtime and alternate VTS preset."""
import argparse
import json
import os
from pathlib import Path
import tempfile
import zipfile

from PIL import Image
from runtime_files import portable_name, runtime_files


def composite(rig, rig_path, project):
    canvas = Image.new("RGBA", tuple(rig["canvasSize"]))
    pages = []
    for source in rig["atlases"]:
        roots = [rig_path.parent] if "binding" in rig else (project, rig_path.parent, rig_path.parent.parent)
        candidates = [p / source for p in roots if p]
        with Image.open(next(p for p in candidates if p.is_file())) as im:
            pages.append(im.convert("RGBA"))
    for layer in rig["layers"]:
        if "binding" in rig and layer.get("generated") and layer.get("role") in ("lid","cavity"):
            continue
        if not layer.get("defaultVisible", True) or layer.get("opacity", 1) <= 0:
            continue
        page = pages[layer["atlas"]]
        uv = layer["mesh"]["uvs"]
        x, y, w, h = map(round, layer["bbox"])
        rect = (round(min(uv[::2])*page.width), round(min(uv[1::2])*page.height),
                round(max(uv[::2])*page.width), round(max(uv[1::2])*page.height))
        if w and h and rect[2] > rect[0] and rect[3] > rect[1]:
            sprite = page.crop(rect).resize((w, h), Image.Resampling.LANCZOS)
            strength = layer.get("opacity", 1)
            if strength < 1:
                sprite.putalpha(sprite.getchannel("A").point(lambda a: int(a*strength)))
            canvas.alpha_composite(sprite, (x, y))
    return canvas


def make_icon(folder, master, rig_path, project, manifest):
    target = folder / "icon.png"
    rig = json.loads(rig_path.read_bytes()) if rig_path else {}
    if master:
        with Image.open(master) as image:
            source = image.convert("RGBA")
    elif rig:
        source = composite(rig, rig_path, project)
    elif target.exists():
        with Image.open(target) as image:
            if image.size == (512, 512):
                return
            source = image.convert("RGBA")
    else:
        # Standalone packages may have only the final texture sheets. Composite
        # their occupied regions into a square thumbnail in that case.
        refs = json.loads((folder / (folder.name + ".model3.json")).read_bytes())["FileReferences"]
        tiles = []
        for texture in refs["Textures"]:
            with Image.open(folder / texture) as sheet:
                rgba = sheet.convert("RGBA")
                bounds = rgba.getchannel("A").getbbox()
                if bounds:
                    tiles.append(rgba.crop(bounds))
        source = Image.new("RGBA", (512, 512))
        cols = max(1, int(len(tiles) ** .5 + .9999))
        cell = 512 // cols
        for i, tile in enumerate(tiles):
            tile.thumbnail((cell, cell), Image.Resampling.LANCZOS)
            source.alpha_composite(tile, ((i % cols)*cell, (i // cols)*cell))
        if not manifest.get("vtsConfig", {}).get("iconCrop"):
            source.save(target)
            return
    width, height = rig.get("canvasSize", source.size)
    head = rig.get("binding", {}).get("head")
    center = [head[0]+head[2]*.5, head[1]+head[3]*.5] if head else [width*.5, height*.285]
    x, y = rig.get("anchors", {}).get("faceCenter", center)
    size = min(width, height*.44)
    crop = manifest.get("vtsConfig", {}).get("iconCrop")
    if crop:
        x, y, size = crop
    box = ((x-size/2)*source.width/width, (y-size/2)*source.height/height,
           (x+size/2)*source.width/width, (y+size/2)*source.height/height)
    source.crop(box).resize((512, 512), Image.Resampling.LANCZOS).save(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("export", "model"):
        parser.add_argument("--" + key, required=True)
    for key in ("manifest", "rig", "master", "project", "out-zip"):
        parser.add_argument("--" + key, type=Path)
    parser.add_argument("--default-mode", choices=("face", "mouse"))
    parser.add_argument("--icon-only", action="store_true")
    args = parser.parse_args()
    model = portable_name(args.model)
    export = Path(args.export)
    folder = export / model
    manifest = json.loads(args.manifest.read_bytes()) if args.manifest else {}
    mode = args.default_mode or manifest.get("defaultMode", "face")
    other = "mouse" if mode == "face" else "face"
    alt = "alt_mouse_9axis_preset" if other == "mouse" else "alt_face_tracking_preset"
    make_icon(folder, args.master, args.rig, args.project, manifest)
    presets = {}
    for tracking in ("face", "mouse"):
        src = export / "_presets" / f"{model}.{tracking}.vtube.json"
        doc = json.loads(src.read_bytes())
        doc["FileReferences"]["Icon"] = "icon.png"
        presets[tracking] = (json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        src.write_bytes(presets[tracking])
    (folder / (model + ".vtube.json")).write_bytes(presets[mode])
    names = runtime_files(folder, model)
    if args.icon_only:
        return
    hotkeys = json.loads(presets[mode])["Hotkeys"]
    bindings = "\n".join(f"{h['Name']} ({h['File']}) — {h['Triggers']['Trigger1'] or 'unassigned / 未绑定'}" for h in hotkeys)
    readme = f"""{model} — VTube Studio
PC: Open the model picker and its models folder. Copy the entire {model} folder into Live2DModels. Reload and select the model.
电脑：在模型选择界面打开模型目录，将整个 {model} 文件夹复制到 Live2DModels，刷新并选择模型。
iOS / Android: Transfer the same folder into VTube Studio's Live2DModels directory using Files, file sharing, or USB. Reopen the model picker.
手机：通过文件管理、文件共享或 USB 将模型文件夹放入 VTube Studio 的 Live2DModels，再打开模型列表。
Default / 默认模式: {mode}
To switch to {other}, copy {alt}/{model}.vtube.json over the same filename in {model} and reload.
切换模式时，将 {alt} 中的配置覆盖模型文件夹内的同名文件，再重新加载模型。
Expressions and hotkeys / 表情与快捷键
{bindings or 'None / 无'}
"""
    dest = args.out_zip or export / (model + "_VTS_share.zip")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as f:
        temp = Path(f.name)
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED) as z:
            for name in names:
                z.write(folder / name, f"{model}/{name}", compress_type=zipfile.ZIP_STORED if name.endswith(".png") else zipfile.ZIP_DEFLATED)
            z.writestr(f"{alt}/{model}.vtube.json", presets[other])
            z.writestr("README_VTS_IMPORT.txt", readme)
        with zipfile.ZipFile(temp) as z:
            entries = z.namelist()
            if z.testzip() or [s for s in entries if s.startswith(model+"/") and s.endswith(".vtube.json")] != [f"{model}/{model}.vtube.json"]:
                raise ValueError("Archive integrity or active preset check failed")
            if any("_qa" in Path(s).parts or Path(s).name.lower().endswith(".token") for s in entries):
                raise ValueError("Unexpected private file")
        os.replace(temp, dest)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
