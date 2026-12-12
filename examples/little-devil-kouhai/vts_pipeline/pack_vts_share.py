"""
Build a clean, drop-in VTube Studio shareable .zip package for kouhai_v3:
  - Generates a crisp 512x512 face/horns avatar thumbnail `icon.png`
  - Packages ONLY clean runtime files (excludes _qa/, tokens, duplicate .vtube.json)
  - Sets Face-Tracking (Webcam/iOS/Android + Auto-Blink + clean framing) as default kouhai_v3.vtube.json
  - Includes a sibling folder `备用配置_鼠标9轴跟手版/kouhai_v3.vtube.json` for mouse-only users
  - Includes a concise Chinese/English `导入与热键说明.txt`
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
EXPORT_DIR = ROOT / "export" / "vts" / "kouhai_v3"
OUT_ZIP = ROOT / "export" / "vts" / "kouhai_v3_VTS_share.zip"


def build_icon(out_png: Path) -> None:
    master = ROOT / "assets" / "master_4k.png"
    im = Image.open(master).convert("RGBA")
    w, h = im.size
    # Frame cleanly around head, horns, eyes, cheek heart & collar bow top (square crop)
    # On 2304x3456: face center ~(1152, 950), horns ~(750..1550, 340..500), chin ~1280
    sq = int(round(w * 0.62))
    cx = int(round(w * 0.50))
    cy = int(round(h * 0.285))
    x0 = max(0, min(w - sq, cx - sq // 2))
    y0 = max(0, min(h - sq, cy - sq // 2))
    crop = im.crop((x0, y0, x0 + sq, y0 + sq))
    bg = Image.new("RGBA", crop.size, (242, 242, 247, 255))
    comp = Image.alpha_composite(bg, crop).convert("RGB")
    icon = comp.resize((512, 512), Image.Resampling.LANCZOS)
    icon.save(out_png, format="PNG", optimize=True)


README_TXT = """小恶魔学妹 · VTube Studio
完整素材许可见 LICENSE-ARTWORK.md。允许个人直播变现，禁止转售模型。
Personal livestream monetization is permitted. Resale is prohibited. See LICENSE-ARTWORK.md.

解压后，仅把整个 kouhai_v3 文件夹放入 VTube Studio 的 Live2DModels 目录，重新加载模型。
默认使用面捕。切换鼠标模式前备份现有配置，再用备用目录下的同名 .vtube.json 替换它。
Extract the ZIP and copy only kouhai_v3 into Live2DModels. Reload the model in VTube Studio.
Face tracking is the default. For mouse tracking, back up the active .vtube.json, then replace
it with the file in the alternate folder. Keep only one .vtube.json inside the model folder.

小键盘快捷键 / Numpad
1 喜 Joy        2 怒 Angry       3 哀 Sad       4 惊 Shock       5 害羞 Shy
6 眨眼 Wink     7 鼓嘴 Puff      8 吐舌 Blep    9 贴近 Lean      0 得意 Smug

在 VTS 中另行绑定 / Optional bindings
闭眼 Blink、笑 / 元音 A Vowel A、元音 I Vowel I、元音 U/O Vowel U/O、呲牙 Grin、嘟嘴 Pout
隐藏头饰 Hide head accessories、隐藏身体饰品 Hide body accessories

切换表情前先取消上一表情。两个饰品开关可与表情独立叠加。
Use one facial expression at a time. The accessory toggles can be combined with it.
"""


def main() -> None:
    model = "kouhai_v3"
    build_icon(EXPORT_DIR / "icon.png")
    read = lambda path: json.loads(path.read_text(encoding="utf-8"))
    face = read(EXPORT_DIR / (model + ".vtube.json"))
    mouse_profile = read(Path(__file__).with_name("mouse-profile.json"))
    mouse = {**face, **{k: mouse_profile[k] for k in ("ModelPositionMovement", "ParameterSettings")}}
    refs = read(EXPORT_DIR / (model + ".model3.json"))["FileReferences"]
    allowed = {model + suffix for suffix in [".moc3", ".model3.json", ".cdi3.json", ".physics3.json", ".vtube.json"]}
    allowed.update({"icon.png", *("kouhai_v3.4096/texture_%02d.png" % i for i in range(3))})
    allowed.update("expressions/" + key["File"] for key in face["Hotkeys"])
    linked = {refs["Moc"], refs["Physics"], refs["DisplayInfo"], *refs["Textures"],
              *(row["File"] for row in refs["Expressions"]), face["FileReferences"]["Model"],
              face["FileReferences"]["Icon"], model + ".vtube.json"}
    if allowed != linked or len(face["Hotkeys"]) != 18 or len(allowed) != 27:
        raise ValueError("Unexpected model manifest or hotkey references")
    entries = {
        "LICENSE-ARTWORK.md": (ROOT / "LICENSE-ARTWORK.md").read_text(encoding="utf-8").encode("utf-8"),
        "导入与热键说明.txt": README_TXT.encode("utf-8-sig"),
        "备用配置_鼠标9轴跟手版/kouhai_v3.vtube.json":
            (json.dumps(mouse, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
    }
    for name in sorted(allowed):
        file = EXPORT_DIR / name
        if not file.resolve().is_relative_to(EXPORT_DIR.resolve()) or "\\" in name or ".." in name or ":" in name:
            raise ValueError("Invalid model asset path")
        entries[model + "/" + name] = file.read_bytes()
    candidate = OUT_ZIP.with_suffix(".partial")
    with zipfile.ZipFile(candidate, "w") as archive:
        for name, data in entries.items():
            zi = zipfile.ZipInfo(name)
            zi.create_system = 3
            zi.external_attr = 0o100644 << 16
            zi.compress_type = zipfile.ZIP_STORED if name.endswith(".png") else zipfile.ZIP_DEFLATED
            archive.writestr(zi, data)
    with zipfile.ZipFile(candidate) as archive:
        if archive.namelist() != list(entries) or archive.testzip() is not None:
            raise ValueError("Archive integrity check failed")
    candidate.replace(OUT_ZIP)
    print(f"[pack] {OUT_ZIP.name}: {len(entries)} files, {OUT_ZIP.stat().st_size} bytes")


if __name__ == "__main__":
    main()
