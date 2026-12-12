import json
import argparse
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description="Regenerate source crops from the archived illustration.")
parser.add_argument("--out", required=True, type=Path, help="New directory for the seven crops and map.")
args = parser.parse_args()
ROI_DIR = args.out
ROI_DIR.mkdir(parents=True, exist_ok=False)
MASTER_DST = ROOT / "assets" / "master_4k.png"
im = Image.open(MASTER_DST).convert("RGB")
W, H = im.size
print(f"Master size: {W}x{H}")

# Exact clean aspect ratios matching Nano Banana 3 native outputs:
# 2:3 -> 832x1248, 1:1 -> 1024x1024, 3:2 -> 1248x832, 4:3 -> 1152x896
rois = {
    "roi_full":       {"box": [0, 0, W, H],            "aspect": "2:3"},
    "roi_head":       {"box": [352, 20, 1952, 1620],   "aspect": "1:1"},   # 1600x1600
    "roi_eyes":       {"box": [732, 720, 1572, 1280],  "aspect": "3:2"},   # 840x560 (3:2)
    "roi_mouth":      {"box": [928, 980, 1376, 1428],  "aspect": "1:1"},   # 448x448 (1:1)
    "roi_torso":      {"box": [32, 720, 2272, 2960],   "aspect": "1:1"},   # 2240x2240 (1:1)
    "roi_chest_bow":  {"box": [520, 1080, 1800, 2360], "aspect": "1:1"},   # 1280x1280 (1:1)
    "roi_skirt_legs": {"box": [48, 1800, 2256, 3456],  "aspect": "4:3"},   # 2208x1656 (4:3)
}

overlay = im.copy()
draw = ImageDraw.Draw(overlay)
colors = [
    (220, 40, 80),
    (30, 140, 230),
    (30, 190, 90),
    (230, 140, 20),
    (160, 50, 220),
    (220, 90, 40),
    (20, 170, 160),
]

for idx, (name, info) in enumerate(rois.items()):
    x0, y0, x1, y1 = info["box"]
    crop = im.crop((x0, y0, x1, y1))
    out_p = ROI_DIR / f"{name}.png"
    crop.save(out_p)
    info["file"] = out_p.name
    info["size"] = [x1 - x0, y1 - y0]
    c = colors[idx % len(colors)]
    draw.rectangle([x0, y0, x1 - 1, y1 - 1], outline=c, width=8)
    draw.text((x0 + 16, y0 + 16), f"{name} ({x1-x0}x{y1-y0})", fill=c)
    print(f"  {name:16s}: box={info['box']} size={info['size']} ratio={(x1-x0)/(y1-y0):.3f}")

(ROI_DIR / "roi_map.json").write_text(json.dumps(rois, indent=2) + "\n", encoding="utf-8", newline="\n")

prev_path = ROI_DIR / "roi_overlay_check.png"
overlay.resize((640, 960), Image.Resampling.LANCZOS).save(prev_path)
print("Saved ROI check:", prev_path)
