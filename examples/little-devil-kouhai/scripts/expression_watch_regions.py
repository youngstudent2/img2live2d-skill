"""Replay crops around visual defects found on this character's fixed motion track."""
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageOps


# Boxes are fractions of the regression camera, independent of capture resolution.
WATCHES = [
    ("smug", "lean-down", "前倾低头 · 左角银环与心坠", (.19, .015, .45, .18)),
    ("joy", "yaw-left", "转头 · 右侧蝴蝶结与角根", (.41, .01, .83, .27)),
    ("smug", "roll-right", "反向歪头 · 左大腿皮带与心扣", (.15, .68, .59, .91)),
    ("lean", "roll-left", "前倾侧转 · 下颌、颈部和颈圈", (.20, .14, .69, .50)),
    ("lean", "lean-down", "低头回摆 · 右腰马尾与尾巴", (.64, .53, .94, .77)),
    ("lean", "lean-down", "低头回摆 · 左袖、翅根与卷发", (.05, .39, .34, .65)),
    ("smug", "retreat-twist", "后撤扭身 · 右肘下发弧", (.65, .33, .92, .62)),
    ("smug", "retreat-twist", "后撤扭身 · 袜口和右腿红结", (.27, .74, .89, .94)),
    ("shy", "front", "害羞 · 半垂眼与脸颊红晕", (.29, .17, .68, .42)),
    ("puff", "front", "鼓腮 · 脸颊轮廓与抿唇", (.29, .17, .68, .42)),
    ("shock", "front", "惊讶 · 眼神与小圆口", (.29, .17, .68, .42)),
    ("vowelI", "front", "I 音 · 横向露齿", (.29, .17, .68, .42)),
    ("vowelUO", "front", "U/O 音 · 收唇", (.29, .17, .68, .42)),
    ("blep", "front", "吐舌 · 观察唇缘与舌尖", (.29, .17, .68, .42)),
    ("wink", "before-switch", "害羞切到 Wink · 观察头部起步", (.13, .01, .88, .49)),
]


def crop_frame(path, region, size):
    with Image.open(path) as source:
        w, h = source.size
        x0, y0, x1, y1 = region
        crop = source.crop((round(x0*w), round(y0*h), round(x1*w), round(y1*h))).convert("RGB")
        return ImageOps.contain(crop, size, method=Image.Resampling.LANCZOS)


def watch_reel(current, previous, output: Path, fps, font):
    shots = []
    for key, mark, title, region in WATCHES:
        if key not in current:
            continue
        frames = current[key]["frames"]
        index = next((f["index"] for f in frames if f.get("landmark") == mark), None)
        if index is not None:
            start = max(0, index - round(.4 * fps))
            end = min(len(frames), index + round(.5 * fps) + 1)
            shots.append((key, mark, title, region, index, start, end))
    if not shots:
        return []
    cell_w, cell_h = 400, 268
    width, height = cell_w * (2 if previous else 1), cell_h + 62
    rate = fps / 2
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", f"{width}x{height}", "-r", str(rate), "-i", "-", "-an", "-c:v", "libx264",
           "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "veryfast", "-movflags", "+faststart",
           str(output / "motion-details.mp4")]
    title_font, small_font = font(18), font(15)
    elapsed, cue_sheet = 0, []
    sheet = Image.new("RGB", (width * 2, height * ((len(shots) + 1) // 2)), "#161821")
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
        try:
            for cell, (key, mark, title, region, index, start, end) in enumerate(shots):
                cue_sheet.append({"preset": key, "landmark": mark, "label": title, "frame": index,
                                  "startFrame": start, "endFrame": end - 1, "videoTime": round(elapsed/rate, 3)})
                for n in range(start, end):
                    page = Image.new("RGB", (width, height), "#161821")
                    draw = ImageDraw.Draw(page)
                    draw.text((8, 3), title, fill="white", font=title_font)
                    columns = ([("基线", previous[key])] if previous else []) + [("本轮", current[key])]
                    for c, (caption, track) in enumerate(columns):
                        tile = crop_frame(track["frames"][n]["path"], region, (cell_w-4, cell_h))
                        page.paste(tile, (c*cell_w+(cell_w-tile.width)//2, 29+(cell_h-tile.height)//2))
                        draw.text((c*cell_w+8, height-26), f"{caption}   {key}   #{n}   {n/fps:.2f}s",
                                  fill="#d6dbe5", font=small_font)
                    process.stdin.write(page.tobytes())
                    if n == index:
                        sheet.paste(page, ((cell % 2) * width, (cell // 2) * height))
                    elapsed += 1
        finally:
            process.stdin.close()
        if process.wait():
            raise RuntimeError("FFmpeg could not encode the detail reel")
    sheet.save(output / "motion-details.jpg", quality=93)
    return cue_sheet
