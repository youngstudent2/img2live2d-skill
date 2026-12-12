"""Build an offline motion review from one expression-regression capture."""

import argparse
import csv
import html
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from expression_watch_regions import watch_reel


ROOT = Path(__file__).resolve().parents[1]
INTENTS = ("joy", "angry", "sad", "vowelA", "shock", "blep")
INTENTS_B = ("smug", "lean", "puff", "shy", "wink", "blink", "vowelI", "vowelUO")
DEFAULT_GUIDE = ROOT / "qa/guides/openai-expression-guide.png"
BG = (28, 29, 36)
INK = (238, 237, 243)


def font(size):
    for name in ("msyh.ttc", "NotoSansCJK-Regular.ttc", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def rgb(path):
    with Image.open(path) as image:
        return image.convert("RGB")


def touches_border(path):
    # The capture composites onto #f0f2f8. Require four adjacent contrasting
    # edge pixels so JPEG noise does not count as a cropped character.
    image = np.asarray(rgb(path))
    background = np.array([240, 242, 248], dtype=np.int16)
    for edge in (image[0], image[-1], image[:, 0], image[:, -1]):
        foreground = np.max(np.abs(edge - background), axis=1) > 25
        if (foreground[:-3] & foreground[1:-2] & foreground[2:-1] & foreground[3:]).any():
            return True
    return False


def stage(frame):
    return str(frame.get("segment") or frame.get("phase") or "")


def landmark(frame):
    point = frame.get("landmark") or frame.get("pose")
    return point if isinstance(point, str) else ""


def read_run(directory):
    directory = Path(directory).resolve()
    data = json.loads((directory / "manifest.json").read_text(encoding="utf-8-sig"))
    if not data.get("completed") or not data.get("presets") or not float(data["fps"]) > 0:
        raise ValueError(f"Capture incomplete or empty: {directory}")
    identifiers = set()
    for preset in data["presets"]:
        key = preset["id"]
        if not re.fullmatch(r"[A-Za-z0-9_-]+", key) or key in identifiers:
            raise ValueError(f"Invalid or duplicate preset ID {key}")
        identifiers.add(key)
        frames = preset["frames"]
        if not frames or [f["index"] for f in frames] != list(range(len(frames))):
            raise ValueError(f"{key}: incomplete or out-of-order frame sequence")
        if len(frames) != preset.get("expectedFrames", len(frames)):
            raise ValueError(f"{key}: capture stopped before its scheduled final frame")
        for frame in frames:
            path = (directory / frame["file"]).resolve()
            if not path.is_relative_to(directory) or not path.is_file():
                raise ValueError(f"Invalid or missing frame {frame['file']}")
            frame["path"] = path
    return data


def encode(frames, fps, dest):
    # Feed the recorded images in manifest order. A wildcard could include stale files.
    extension = frames[0]["path"].suffix.lower()
    codec = {".jpg": "mjpeg", ".jpeg": "mjpeg", ".png": "png"}[extension]
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe",
               "-framerate", str(fps), "-c:v", codec, "-i", "pipe:0", "-an", "-c:v", "libx264",
               "-preset", "veryfast", "-crf", "16", "-g", str(max(1, round(fps))),
               "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", str(dest)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as process:
        try:
            for frame in frames:
                process.stdin.write(frame["path"].read_bytes())
        finally:
            process.stdin.close()
        if process.wait():
            raise RuntimeError(f"ffmpeg could not encode {dest.name}")


def sheet(cells, columns, dest, width=220, height=224):
    columns = min(columns, len(cells))
    rows = math.ceil(len(cells) / columns)
    caption = 28
    canvas = Image.new("RGB", (columns * width, rows * (height + caption)), BG)
    draw = ImageDraw.Draw(canvas)
    label_font = font(13)
    for i, (label, content) in enumerate(cells):
        image = rgb(content) if isinstance(content, Path) else content
        tile = ImageOps.contain(image, (width - 4, height - 4))
        x, y = (i % columns) * width, (i // columns) * (height + caption)
        canvas.paste(tile, (x + (width - tile.width) // 2, y + (height - tile.height) // 2))
        draw.text((x + 5, y + height + 3), label, font=label_font, fill=INK)
    canvas.save(dest, quality=91)


def paired_video(previous, current_video, destination, fps):
    # Decode the captured baseline frames so a stale video export cannot enter the comparison.
    with tempfile.TemporaryDirectory(prefix="expression-compare-") as staging:
        left = Path(staging) / "before.mp4"
        encode(previous["frames"], fps, left)
        subprocess.run([
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(left), "-i", str(current_video), "-filter_complex", "[0:v][1:v]hstack=inputs=2",
            "-an", "-c:v", "libx264", "-crf", "17", "-preset", "veryfast",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(destination),
        ], check=True)


def sample_frames(frames):
    tagged = [f for f in frames if landmark(f)]
    unique = {}
    for frame in tagged:
        unique.setdefault(landmark(frame), frame)
    if unique:
        return list(unique.values())
    by_phase = {}
    for frame in frames:
        by_phase.setdefault(stage(frame), []).append(frame)
    if len(by_phase) > 1:
        return [group[len(group) // 2] for group in by_phase.values()]
    return [frames[i] for i in sorted(set(np.linspace(0, len(frames) - 1, 7, dtype=int)))]


def event_ranges(frames):
    ranges = []
    last = {}
    for frame in frames:
        for event in frame.get("issues", frame.get("events", [])):
            key = tuple(event.get(k) for k in ("severity", "kind", "layer", "relatedLayer"))
            index = frame["index"]
            span = last.get(key)
            if span is None or span["end"] < index - 1:
                span = {**event, "start": index, "end": index, "peak": index, "image": frame["file"],
                        "stage": stage(frame), "params": frame.get("params", {})}
                ranges.append(span)
                last[key] = span
            span["end"] = index
            if (event.get("value") or 0) > (span.get("value") or 0):
                span.update(event, peak=index, stage=stage(frame), image=frame["file"], params=frame.get("params", {}))
    return sorted(ranges, key=lambda s: (s["severity"] != "error", s["start"], str(s.get("layer"))))


def pose_label(frame):
    return landmark(frame) or stage(frame) or "frame"


def metric_peaks(frames):
    peaks = {}
    for frame in frames:
        sample = frame.get("metrics") or {}
        for metric, part in (("invalidVertices", None), ("pinGapPx", "pinGapPart"), ("jointDriftPx", "jointPart"),
                             ("relativeJumpPx", "jumpPart"), ("contactGapPx", "contactPart")):
            value = sample.get(metric)
            if isinstance(value, (float, int)) and (metric not in peaks or value > peaks[metric]["value"]):
                peaks[metric] = {"value": value, "part": sample.get(part), "frame": frame["index"]}
    return peaks


def local_difference(residual):
    # Highest mean difference over a sliding 24x24 window; report its top-left
    # capture coordinate so an isolated eye or accessory cannot vanish in a full-frame mean.
    h, w = residual.shape
    k = min(24, h, w)
    integrals = np.pad(residual.cumsum(0, dtype=np.int64).cumsum(1), ((1, 0), (1, 0)))
    windows = integrals[k:, k:] + integrals[:-k, :-k] - integrals[k:, :-k] - integrals[:-k, k:]
    y, x = np.unravel_index(windows.argmax(), windows.shape)
    return float(windows[y, x] / (k * k * 3)), int(x), int(y)


def compare_tracks(current, previous, output, max_mae, max_patch):
    frames, before = current["frames"], previous["frames"]
    pairs = list(zip(frames, before))
    if len(frames) != len(before) or any(
        (f["index"], stage(f), landmark(f), f.get("time")) !=
        (b["index"], stage(b), landmark(b), b.get("time")) for f, b in pairs
    ):
        raise ValueError(f"{current['id']}: baseline frame schedule differs")
    values, patches = [], []
    changed_inputs = 0
    with (output / f"{current['id']}-pixel-delta.csv").open("w", newline="", encoding="utf-8") as handle:
        table = csv.writer(handle)
        table.writerow(("frame", "pose", "rgb_mae_0_255", "max_patch_mae", "patch_x", "patch_y", "driver_params_changed"))
        for f, b in pairs:
            a, z = np.asarray(rgb(f["path"]), dtype=np.int16), np.asarray(rgb(b["path"]), dtype=np.int16)
            if a.shape != z.shape:
                raise ValueError(f"{current['id']} #{f['index']}: baseline resolution differs")
            residual = np.abs(a - z)
            value = float(residual.mean())
            patch = local_difference(residual.sum(axis=2, dtype=np.int16))
            patches.append(patch)
            changed = f.get("params") != b.get("params")
            changed_inputs += int(changed)
            values.append(value)
            table.writerow((f["index"], pose_label(f), round(value, 5), round(patch[0], 5), *patch[1:], int(changed)))
    # Select distinct parts of the motion even when a long hold dominates a diff.
    local_peak = max(range(len(patches)), key=lambda i: patches[i][0])
    global_peak = max(range(len(values)), key=values.__getitem__)
    selected = sorted({local_peak, global_peak})
    for i in sorted(range(len(values)), key=lambda j: -values[j]):
        if all(abs(i - j) >= max(1, len(frames) // 12) for j in selected):
            selected.append(i)
            if len(selected) >= 3:
                break
    cells = []
    for i in selected:
        a, b = rgb(frames[i]["path"]), rgb(before[i]["path"])
        residual = np.abs(np.asarray(a, dtype=np.int16) - np.asarray(b, dtype=np.int16))
        amplified = Image.fromarray(np.uint8(np.minimum(255, 4 * residual)))
        cells.extend(((f"Baseline  #{i}", b), (f"Current  #{i}", a),
                      (f"4x |RGB delta|   MAE {values[i]:.2f}", amplified)))
    sheet(cells, 3, output / f"{current['id']}-baseline.jpg", width=275, height=275)
    return {"meanFrameMAE": round(sum(values) / len(values), 5), "maxFrameMAE": round(max(values), 5),
            "peak": global_peak, "patchPeak": local_peak, "maxPatchMAE": round(patches[local_peak][0], 5),
            "patchXY": list(patches[local_peak][1:]), "driverChangedFrames": changed_inputs,
            "patchesOverThreshold": sum(v[0] > max_patch for v in patches) if max_patch is not None else None,
            "framesOverThreshold": sum(v > max_mae for v in values) if max_mae is not None else None}


def guide_cells(presets, board, intents, cells, anchors):
    w, h = board.size
    columns = len(intents) // 2
    for i, key in enumerate(intents):
        if key not in presets:
            continue
        frames = presets[key]["frames"]
        candidates = [f for f in frames if landmark(f) in ("front", "frontal", "center", "front-hold", "preset")]
        if not candidates:
            candidates = [f for f in frames if re.search(r"front|preset.hold|expression.hold|center.hold",
                                                         pose_label(f), re.I)]
        if not candidates:
            continue
        frame = candidates[len(candidates) // 2]
        col, row = i % columns, i // columns
        tile = board.crop((round(col * w / columns), round(row * h / 2),
                           round((col + 1) * w / columns), round((row + 1) * h / 2)))
        live = rgb(frame["path"])
        # Fixed normalized upper-body crop for this guide's high-angle 2:3 master.
        fw, fh = live.size
        crop = live.crop((round(.16 * fw), 0, round(.84 * fw), round(.49 * fh)))
        cells.extend(((f"{key} / OpenAI Image", tile), (f"{key} / Studio #{frame['index']}", crop)))
        anchors[key] = frame["index"]


def guide_sheet(presets, sources, out):
    cells = []
    anchors = {}
    for source, intents in sources:
        if source.is_file():
            guide_cells(presets, rgb(source), intents, cells, anchors)
    if cells:
        sheet(cells, 4, out / "expression-intent.jpg", width=285, height=265)
    return anchors


def escaped(value):
    return html.escape(str(value), quote=True)


def jump(key, index, title):
    return f'<button data-video="{escaped(key)}" data-frame="{index}">{escaped(title)}</button>'


def visual_review(summary, directory):
    path = directory / "visual-review.json"
    if not path.is_file():
        return "<p>本轮尚未登记视觉复核。</p>"
    review = json.loads(path.read_text(encoding="utf-8-sig"))
    lengths = {p["id"]: p["frameCount"] for p in summary["presets"]}
    items = []
    for note in review["findings"]:
        key, index = note["preset"], note["frame"]
        if key not in lengths or not isinstance(index, int) or not 0 <= index < lengths[key]:
            raise ValueError(f"Invalid visual-review frame {key} #{index}")
        ref = escaped(key)
        cue = f'<a href="#track-{ref}" data-video="{ref}" data-frame="{index}">{ref} #{index}</a>'
        items.append(f'<li>{cue} · {escaped(note["text"])}</li>')
    evidence = '<a href="../repair-samples.jpg">动态问题修前／修后同帧对照</a>' if (directory / "repair-samples.jpg").is_file() else ""
    return (f'<h2>视觉复核</h2><p>{escaped(review["verdict"])}</p>{evidence}<ul>{"".join(items)}</ul>')


def build_html(summary, dest):
    blocks = []
    overview = []
    wide = summary.get("framing") == "overview"
    if wide:
        framing = '<p>全身远景 · <a href="../../report/index.html">返回原机位</a>。观察甩发、角尖、四肢和尾巴的完整轮廓。</p>'
    elif (dest.parent.parent / "overview/report/index.html").is_file():
        framing = '<p>原机位 · <a href="../overview/report/index.html">打开全身远景，同一帧号</a>。两台机位使用相同的表情、时钟和输入文件。</p>'
    else:
        framing = ""
    if summary.get("baseline"):
        framing += f'<p>对照基线为 {escaped(summary["baseline"])}。同步影片包含两版模型、图集和表情参数之间的全部变化。</p>'
    if (dest.parent.parent / "psd-validation.json").is_file():
        framing += '<p><a href="../psd-validation.json">本轮分层 PSD 校验记录</a></p>'
    for track in summary["presets"]:
        key, label = escaped(track["id"]), escaped(track["label"])
        ranges = track["events"]
        marks = " ".join(jump(key, p["frame"], p["name"]) for p in track["poses"])
        notices = []
        for event in ranges[:40]:
            index = event["peak"]
            where = f"{event.get('layer') or ''} / {event.get('relatedLayer') or ''}".strip(" /")
            p = event.get("params") or {}
            xyz = ", ".join(f"{n} {p[n]:.1f}" for n in ("angleX", "angleY", "angleZ", "bodyLeanZ")
                            if isinstance(p.get(n), (float, int)))
            val = event.get("value")
            level = f"{val:.2f} {escaped(event.get('unit',''))}" if isinstance(val, (int, float)) else "—"
            button = jump(key, index, f"#{index} · {index/summary['fps']:.2f}s")
            raw = "../" + quote(str(event["image"]).replace(chr(92), "/"))
            notices.append(f'<li>{button} <a href="{escaped(raw)}">原帧</a> '
                           f'{escaped(event["severity"])} · {escaped(event["kind"])} · {escaped(where)} · {level} '
                           f'· {escaped(event["stage"])} {escaped(xyz)}</li>')
        baseline = track.get("baseline")
        baseline_html = ""
        if baseline:
            baseline_html = (f'<p><a href="{key}-compare.mp4">同步对比视频（左基线，右本轮）</a> · <a href="{key}-baseline.jpg">前后帧与 4× 差分</a> · '
                             f'<a href="{key}-pixel-delta.csv">逐帧 RGB MAE</a> · 峰值 {baseline["maxFrameMAE"]:.3f} '
                             f'{jump(key, baseline["peak"], "整帧峰值")} · 局部峰值 {baseline["maxPatchMAE"]:.2f} '
                             f'{jump(key, baseline["patchPeak"], "局部峰值")} · 位置 {escaped(baseline["patchXY"])} '
                             f'· 参数变化 {baseline["driverChangedFrames"]} 帧</p>')
        thumbnails = f'<a href="{key}-poses.jpg">姿态分镜</a>'
        if ranges:
            thumbnails += f' · <a href="{key}-event.jpg">首个疑点的相邻帧</a>'
        tally = f'{track["frameCount"]} 帧，{len(ranges)} 段待定位信号'
        if "borderHits" in track:
            hits = track["borderHits"]
            tally += f'，角色轮廓触边 {len(hits)} 帧'
            if hits:
                thumbnails += ' · ' + jump(key, hits[0], '首个触边帧')
        overview.append(f'<li><a href="#track-{key}">{label}</a> · {tally}</li>')
        signals = ("<ol>" + "".join(notices) + "</ol>") if notices else "<p>几何探针未触发。</p>"
        if len(ranges) > len(notices):
            signals += '<a href="summary.json">查看全部区间</a>'
        metric_rows = "".join(
            f'<li>{escaped(name)} · {p["value"]:.2f} · {escaped(p["part"] or "")} '
            f'{jump(key, p["frame"], "#"+str(p["frame"]))}</li>' for name, p in track["metricPeaks"].items())
        metrics = f'<details><summary>本轨迹各探针峰值</summary><ul>{metric_rows}</ul></details>' if metric_rows else ""
        blocks.append(f'<section id="track-{key}"><h2>{label} <small>{key}</small></h2>'
                      f'<video id="v-{key}" controls preload="none" data-count="{track["frameCount"]}" poster="{track["poster"]}" src="{key}.mp4"></video>'
                      f'<div><button data-video="{key}" data-step="-1">上一帧</button><button data-video="{key}" data-step="1">下一帧</button>'
                      f'<button data-video="{key}" data-rate="0.25">¼ 速</button><button data-video="{key}" data-rate="1">原速</button></div>'
                      f'<p>{tally} · {thumbnails} · <a href="{key}.mp4">MP4</a></p>'
                      f'<div class="marks">{marks}</div>{baseline_html}{signals}{metrics}</section>')
    guide = (f'<p><a href="expression-intent.jpg">{len(summary["intentFrames"])} 种表情意图与实际画面对照</a>。左侧为 OpenAI Image，右侧为本轮预设。像素差只在相同轨迹的两轮实际渲染间计算。</p>'
             if summary["intentFrames"] else "")
    neutral = summary.get("neutral")
    if neutral:
        status = "达标" if neutral.get("withinLimit") else "超出阈值"
        neutral_html = (f'<p>固定机位常态与冻结基准帧 · RGB MAE {escaped(neutral["rgbMae"])} / 阈值 '
                        f'{escaped(neutral["maxRgbMae"])} · {status} · <a href="neutral.json">测量记录</a>')
        if (dest.parent / "neutral-check.jpg").is_file():
            neutral_html += ' · <a href="neutral-check.jpg">基准帧、本轮与差分</a>'
        neutral_html += '</p>'
        if neutral.get("faceRegions"):
            face_values = " · ".join(f'{escaped(label)} {escaped(region["rgbMae"])}'
                                     for label, region in neutral["faceRegions"].items())
            face_limit = neutral.get("maxFaceRgbMae")
            limit_text = f'（每区阈值 {escaped(face_limit)}）' if face_limit is not None else ""
            neutral_html += f'<p>常态五官局部 RGB MAE · {face_values} {limit_text}</p>'
    else:
        neutral_html = '<p>本轮未测冻结常态的像素差。</p>'
    failure = "".join(f"<li>{escaped(reason)}</li>" for reason in summary["blocking"])
    notes = f"<h2>需要处理</h2><ul>{failure}</ul>" if failure else ""
    fps = summary["fps"]
    html_text = f"""<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>表情动态回归 · {escaped(summary['run'])}</title>
<style>body{{max-width:1000px;margin:2rem auto;padding:0 1rem;font:16px/1.6 system-ui,sans-serif;color:#20212a;background:#fafafa}}a,button{{color:#165889}}section{{border-top:1px solid #ccc;padding:1rem 0;display:flow-root}}video{{width:min(420px,100%);max-height:65vh;background:#222}}small{{color:#606470;font-size:.72em}}button{{background:white;border:1px solid #aaa;border-radius:4px;padding:.25rem .45rem;cursor:pointer;margin:.15rem}}ol{{overflow-wrap:anywhere}}.index{{columns:2}}@media(max-width:520px){{.index{{columns:1}}}}</style>
<main><h1>全表情动态回归</h1><p>{escaped(summary['run'])} · {len(summary['presets'])} 条轨迹 · {summary['frameCount']} 帧 · {fps:g} fps · {summary['durationSeconds']:.1f} 秒</p>
{framing}
<p>点姿态或异常帧可定位回放。逐帧按钮停在对应采样时刻。几何探针标出的位移需结合相邻帧判断；回弹、遮挡切换也会触发提示。<a href="summary.json">测量汇总</a> · <a href="../manifest.json">原始帧记录</a></p>
{neutral_html}{guide}<p>{'<a href="style-master.jpg">角色原画局部</a> · ' if (dest.parent/'style-master.jpg').is_file() else ''}画风看原画的线宽、眼神、肤色、光泽和小虎牙。看效果图时核对表情含义，重点复看角度变化时的唇缘、头肩和饰件挂接。</p>
{'<p><a href="motion-details.mp4">动态细节慢放</a> · <a href="motion-details.jpg">关键帧对照</a> · 逐帧半速回看角饰、蝴蝶结、腿带、脸颈和口型。</p>' if summary.get("watchReel") else ''}
{visual_review(summary, dest.parent.parent)}{notes}<ul class="index">{''.join(overview)}</ul>{''.join(blocks)}</main>
<script>
document.addEventListener('click',e=>{{
 const b=e.target.closest('[data-video]');if(!b)return;
 const v=document.getElementById('v-'+b.dataset.video);
 if(b.dataset.rate){{v.defaultPlaybackRate=v.playbackRate=Number(b.dataset.rate);return;}}
 const seek=()=>{{v.pause();const i=b.hasAttribute('data-frame')?Number(b.dataset.frame):Math.floor(v.currentTime*{fps}+0.001)+Number(b.dataset.step);
 v.currentTime=(Math.min(Number(v.dataset.count)-1,Math.max(0,i))+0.1)/{fps};}};
 if(v.readyState>=1)seek();else{{v.addEventListener('loadedmetadata',seek,{{once:true}});v.load();}}
}});
</script></html>"""
    dest.write_text(html_text, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path, help="Capture directory containing manifest.json")
    parser.add_argument("--refresh-review", action="store_true", help="Refresh the existing HTML with the run's visual-review.json and retain its measured results")
    parser.add_argument("--baseline", type=Path, help="Earlier completed capture with the same trajectory")
    parser.add_argument("--max-mae", type=float, help="Fail if any aligned frame's mean absolute RGB difference exceeds this 0–255 value")
    parser.add_argument("--max-patch-mae", type=float, help="Fail on a localized baseline change using the worst sliding 24px-square RGB MAE")
    parser.add_argument("--reference", type=Path, default=DEFAULT_GUIDE, help="Optional 3×2 expression-intent board in joy/angry/sad/vowelA/shock/blep order")
    parser.add_argument("--reference-b", type=Path, default=DEFAULT_GUIDE.with_name("openai-expression-guide-b.png"), help="Optional 4×2 board in smug/lean/puff/shy/wink/blink/vowelI/vowelUO order")
    args = parser.parse_args()
    for value in (args.max_mae, args.max_patch_mae):
        if value is not None and (not args.baseline or not 0 <= value <= 255):
            parser.error("MAE thresholds require --baseline and a value in [0, 255]")
    directory = args.run.resolve()
    if args.refresh_review:
        out = directory / "report"
        summary = json.loads((out / "summary.json").read_text(encoding="utf-8"))
        build_html(summary, out / "index.html")
        return 0
    data = read_run(directory)
    fps = float(data["fps"])
    base = read_run(args.baseline.resolve()) if args.baseline else {}
    previous = {p["id"]: p for p in base.get("presets", [])}
    current = {p["id"]: p for p in data["presets"]}
    if base:
        for field in ("fps", "width", "height"):
            if base.get(field) != data.get(field):
                raise ValueError(f"Cannot compare runs with different {field}")
        unrecorded = set(current) - set(previous)
        if unrecorded:
            raise ValueError("Baseline is missing presets: " + ", ".join(sorted(unrecorded)))
        if any(current[k].get("predecessor") != previous[k].get("predecessor") for k in current):
            raise ValueError("Baseline and current capture use different predecessor expressions")
        old_config = dict(base.get("scenario", {}))
        config = dict(data.get("scenario", {}))
        old_probe = old_config.pop("motionSha256", None)
        probe = config.pop("motionSha256", None)
        if config != old_config:
            raise ValueError("Cannot compare runs with different capture drivers, cameras, seeds or clock settings")
        if base.get("motionPlanSha256") and data.get("motionPlanSha256"):
            if base["motionPlanSha256"] != data["motionPlanSha256"]:
                raise ValueError("Baseline and current capture use different motion targets")
        elif old_probe != probe:
            # Early manifests hashed probes and trajectory together. Read the actual
            # head/body sweeps. Face inputs may change deliberately between rig revisions.
            axes = ("angleX", "angleY", "angleZ", "bodyAngleX", "bodyAngleY", "bodyAngleZ", "bodyLeanZ")
            def sampled_sweep(track):
                return [(f["index"], stage(f), f.get("time"), tuple(f["params"][axis] for axis in axes))
                        for f in track["frames"] if f.get("phase") == "sweep"]
            for key in current:
                actual, prior = sampled_sweep(current[key]), sampled_sweep(previous[key])
                if not actual or len(actual) != len(prior) or any(
                    a[:3] != b[:3] or not np.allclose(a[3], b[3], atol=0.00002, rtol=0)
                    for a, b in zip(actual, prior)
                ):
                    raise ValueError(f"{key}: original capture used a different sweep")
    if not shutil.which("ffmpeg"):
        raise RuntimeError("FFmpeg with libx264 must be installed on PATH")
    out = directory / "report"
    out.mkdir(exist_ok=True)
    blocking = [str(error) for error in data.get("errors", [])]
    summary = {"run": directory.name, "fps": fps, "frameCount": 0, "presets": [], "blocking": blocking,
               "baseline": args.baseline.name if args.baseline else None, "maxMAE": args.max_mae,
               "maxPatchMAE": args.max_patch_mae}
    summary["framing"] = data.get("framing", "studio")
    wide = summary["framing"] == "overview"
    coverage = data.get("probes", {})
    summary["geometryCoverage"] = coverage
    if coverage.get("missing"):
        blocking.append("未能定位连接探针：" + "、".join("/".join(pair) for pair in coverage["missing"]))
    if (out / "neutral.json").is_file():
        summary["neutral"] = json.loads((out / "neutral.json").read_text(encoding="utf-8-sig"))
        if not summary["neutral"]["withinLimit"]:
            blocking.append("冻结常态比较超出已设 RGB MAE 阈值")
    expected = data.get("expectedPresets", list(current))
    missing = sorted(set(expected) - set(current))
    if missing:
        blocking.append("缺少预设 " + ", ".join(missing))
    for key, preset in current.items():
        frames = preset["frames"]
        encode(frames, fps, out / f"{key}.mp4")
        marks = sample_frames(frames)
        sheet([(f"{pose_label(f)}  #{f['index']}", f["path"]) for f in marks], 4, out / f"{key}-poses.jpg")
        ranges = event_ranges(frames)
        if ranges:
            i = ranges[0]["peak"]
            around = frames[max(0, i - 3):i + 4]
            sheet([(f"#{f['index']}  {f['index']/fps:.2f}s", f["path"]) for f in around],
                  4, out / f"{key}-event.jpg")
        hard = sum(e["severity"] == "error" for e in ranges)
        if hard:
            blocking.append(f"{key}: {hard} 段几何错误")
        info = {"id": key, "label": preset.get("label") or key, "frameCount": len(frames),
                "poses": [{"name": pose_label(f), "frame": f["index"]} for f in marks], "events": ranges,
                "metricPeaks": metric_peaks(frames),
                "poster": "../" + quote(marks[0]["path"].relative_to(directory).as_posix())}
        if wide:
            info["borderHits"] = [f["index"] for f in frames if touches_border(f["path"])]
            if info["borderHits"]:
                blocking.append(f"{key}: 全身远景在 {len(info['borderHits'])} 帧里出现前景触边")
        if base:
            result = compare_tracks(preset, previous[key], out, args.max_mae, args.max_patch_mae)
            paired_video(previous[key], out / f"{key}.mp4", out / f"{key}-compare.mp4", fps)
            info["baseline"] = result
            if result["framesOverThreshold"]:
                blocking.append(f"{key}: {result['framesOverThreshold']} 帧超过 RGB MAE {args.max_mae:g}")
            if result["patchesOverThreshold"]:
                blocking.append(f"{key}: {result['patchesOverThreshold']} 帧局部超过 RGB MAE {args.max_patch_mae:g}")
        summary["frameCount"] += len(frames)
        summary["presets"].append(info)
    summary["durationSeconds"] = summary["frameCount"] / fps
    summary["watchReel"] = [] if wide else watch_reel(current, previous, out, fps, font)
    master = ROOT / "assets/rois/roi_head.png"
    if master.is_file():
        style = rgb(master)
        style.thumbnail((800, 800))
        style.save(out / "style-master.jpg", quality=95)
    summary["intentFrames"] = {} if wide else guide_sheet(current, [(args.reference, INTENTS), (args.reference_b, INTENTS_B)], out)
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    build_html(summary, out / "index.html")
    print(f"{out/'index.html'} | {len(current)} tracks, {summary['frameCount']} frames, {len(blocking)} blocking findings")
    return 2 if blocking else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
