"""Render the same solved poses at six native macro cameras, then compare their RGBA frames."""
import argparse
import base64
import binascii
import html
import json
import os
from pathlib import Path
import subprocess
import sys
from datetime import datetime
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from expression_regression_report import read_run


ROOT = Path(__file__).resolve().parents[1]
TITLES = ['左耳后发束', '右耳后发束', '左腰接缝', '右腰接缝', '腰结与针织边', '尾杆与卷发']
# Each reference cut gets a shot on the existing Studio trajectory.
CUES = [('lean', 'yaw-right'), ('lean', 'yaw-left'), ('smug', 'roll-left'),
        ('smug', 'roll-right'), ('smug', 'yaw-left'), ('lean', 'lean-down')]
# Windows in the interior of the two shirt/belt junctions at the named poses.
# Pixel coordinates are local to the 640 × 544 detail cameras.
WAIST_WINDOWS = {2: (140, 100, 225, 250), 3: (220, 245, 370, 363)}
OCCLUSION_WINDOWS = {3: [('银扣下方', (432, 305, 458, 374))],
                     4: [('腰结下方', (132, 351, 217, 544)), ('腰结侧缘', (64, 112, 94, 216))]}
OUTLINE_WINDOW = (378, 40, 410, 150)  # Right and bottom are exclusive.


def manifest(run):
    m = read_run(run)
    expected = set(m.get('expectedPresets', []))
    if m.get('errors') or m.get('framing') != 'seams' or expected != {p['id'] for p in m['presets']}:
        raise ValueError(f'Invalid detail capture: {run}')
    return m


def tracks(m):
    return {p['id']: p['frames'] for p in m['presets']}


def validate_pair(a, b):
    def settings(m):
        spec = {'visibility': {'solo': [], 'hide': []}, **m['details']}
        scenario = dict(m['scenario'])
        # This source hash covers both the trajectory and passive mesh probes.
        # Compare the evaluated motion plan plus exact per-frame inputs below.
        if m.get('motionPlanSha256'):
            scenario.pop('motionSha256', None)
        return (m['fps'], spec, scenario, m['motionPlanSha256'])
    if settings(a) != settings(b):
        raise ValueError('Camera, timing or motion plan differs between the two captures')
    for t in a['presets']:
        prior = next((p for p in b['presets'] if p['id'] == t['id']), None)
        if prior is None or t['predecessor'] != prior['predecessor'] or len(t['frames']) != len(prior['frames']):
            raise ValueError('Baseline track or its predecessor differs: ' + t['id'])
        for x, y in zip(t['frames'], prior['frames']):
            if (x['index'], x['time'], x['params'], x.get('landmark')) != (y['index'], y['time'], y['params'], y.get('landmark')):
                raise ValueError(f"Inputs differ: {t['id']} #{x['index']}")
            if a.get('lockedCameraBaseline') and x['centers'] != y['centers']:
                raise ValueError(f"Camera centers differ: {t['id']} #{x['index']}")


def crop(run, frame, index, spec):
    w, h, cols = spec['width'], spec['height'], spec['columns']
    x, y = (index % cols) * w, (index // cols) * h
    with Image.open(run / frame['file']) as im:
        if im.mode != 'RGBA' or im.size != (cols*w, ((len(spec['panels'])+cols-1)//cols)*h):
            raise ValueError('Capture must contain native RGBA panels')
        return im.crop((x, y, x+w, y+h))


def solid(im, color):
    out = Image.new('RGB', im.size, color)
    out.paste(im, mask=im.getchannel('A'))
    return out


def font(size):
    for candidate in ('msyh.ttc', 'NotoSansCJK-Regular.ttc', 'DejaVuSans.ttf'):
        try: return ImageFont.truetype(candidate, size)
        except OSError: continue
    return ImageFont.load_default()


def local_url(target, origin):
    try:
        return quote(Path(os.path.relpath(target, origin)).as_posix(), safe='/')
    except ValueError:  # A Windows file URL can span volumes.
        return target.resolve().as_uri()


def garment_outline_alpha(frame, panel, box):
    if 'garmentOutline' not in frame:
        return None, []
    sample = frame['garmentOutline']
    layers = sample.get('layers', [sample.get('layer')]) if isinstance(sample, dict) else []
    if (layers not in (['skirt_base_core'], ['skirt_base_core', 'cardigan_side_underlap_R']) or
            sample.get('alphaWindow') != list(box) or sample.get('panel') != panel or
            sample.get('center') != frame['centers'][panel]):
        raise ValueError(f"Invalid garment outline camera or layer at #{frame['index']}")
    l, t, r, b = box
    try:
        data = base64.b64decode(sample['alpha8'], validate=True)
        return np.frombuffer(data, dtype=np.uint8).reshape((b-t, r-l)), layers
    except (KeyError, TypeError, ValueError, binascii.Error) as exc:
        raise ValueError(f"Invalid garment outline alpha at #{frame['index']}") from exc


def measure_tracks(run, baseline, now, old, spec, require_outline, fps=24):
    windows = [
        (2, CUES[2][1], [(TITLES[2], WAIST_WINDOWS[2])]),
        (3, CUES[3][1], [(TITLES[3], WAIST_WINDOWS[3]), *OCCLUSION_WINDOWS[3]]),
        (3, 'up-left', [('右腰上缘', (570, 110, 590, 130))]),
        (4, CUES[4][1], OCCLUSION_WINDOWS[4]),
        (4, 'retreat-twist', [('腰结外轮廓', OUTLINE_WINDOW)]),
    ]
    matrix = {}
    for key, frames in now.items():
        landmarks = {f['landmark']: f for f in frames if f.get('landmark')}
        checks = []
        for panel, landmark, boxes in windows:
            outline = landmark == 'retreat-twist'
            frame = landmarks.get(landmark)
            if frame is None and landmark == 'up-left':
                frame = frames[min(round(37 * fps / 24), len(frames)-1)]
            if frame is None:
                if outline and not require_outline: continue
                raise ValueError(f'Missing seam pose: {key} / {landmark}')
            n = frame['index']
            previous = old[key][n]
            if outline and frame['centers'][panel] != previous['centers'][panel]:
                if require_outline: raise ValueError(f'The outline check requires aligned cameras at {key} #{n}')
                continue
            pair = [crop(source, f, panel, spec).getchannel('A') for source, f in [(baseline, previous), (run, frame)]]
            for label, box in boxes:
                before, after = [np.asarray(alpha.crop(box)) for alpha in pair]
                record = dict(label=label, panel=panel, preset=key, landmark=landmark, frame=n, alphaWindow=box)
                if outline:
                    background = before < 32
                    garment, layers = garment_outline_alpha(frame, panel, box)
                    full_count = int(np.count_nonzero(background & (after >= 224)))
                    garment_count = None if garment is None else int(np.count_nonzero(background & (garment >= 224)))
                    record.update(kind='outline', baselineTransparentPixels=int(background.sum()),
                                  newSolidPixels=full_count, garmentSolidPixels=garment_count,
                                  garmentLayers=layers, blockingSource='whole-character' if garment is None else '+'.join(layers),
                                  blockingSolidPixels=full_count if garment is None else garment_count)
                else:
                    record.update(kind='gap', transparentPixels=[int((alpha < 32).sum()) for alpha in (before, after)])
                checks.append(record)
        matrix[key] = checks
    return matrix


def report(run, baseline, extra_gap_pixels, extra_outline_pixels=None):
    actual, prior = manifest(run), manifest(baseline)
    validate_pair(actual, prior)
    spec, now, old = actual['details'], tracks(actual), tracks(prior)
    matrix = measure_tracks(run, baseline, now, old, spec, extra_outline_pixels is not None, actual['fps'])
    outlines = {key: check for key, checks in matrix.items() for check in checks if check['kind'] == 'outline'}
    upper_waist = {key: check for key, checks in matrix.items() for check in checks if check['label'] == '右腰上缘'}
    out = run / 'report'
    out.mkdir(exist_ok=True)
    links = []
    for source in (baseline, run):
        links.append(local_url(source, out))
    keys = list(now)
    marks = []
    board = Image.new('RGB', (1280, 3*318), '#21222a')
    title, small = font(17), font(15)
    video = out / 'seams-before-after.mp4'
    cmd = ['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24',
           '-video_size','960x454','-framerate',str(actual['fps']/2),'-i','-','-an','-c:v','libx264',
           '-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(video)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        try:
            for i, (preferred, mark) in enumerate(CUES):
                key = preferred if preferred in now else keys[0]
                frames = now[key]
                n = next(f['index'] for f in frames if f.get('landmark') == mark)
                note = {'label': TITLES[i], 'preset': key, 'frame': n}
                for check in matrix[key]:
                    if check['kind'] != 'gap' or check['panel'] != i or check['frame'] != n: continue
                    window = {k: check[k] for k in ('label', 'alphaWindow', 'transparentPixels')}
                    if window['label'] == note['label']: note.update(window)
                    else: note.setdefault('occlusionWindows', []).append(window)
                for j in range(max(0,n-9),min(len(frames),n+11)):
                    pair = [crop(baseline, old[key][j], i, spec), crop(run, frames[j], i, spec)]
                    page = Image.new('RGB',(960,454),'#21222a')
                    draw = ImageDraw.Draw(page)
                    draw.text((8,2), f'{TITLES[i]}    {key}  #{j}', fill='white',font=title)
                    for col,im in enumerate(pair):
                        sample = solid(im,'#7cdbac' if i <= 3 else '#f0f2f8')
                        page.paste(sample.resize((480,408), Image.Resampling.LANCZOS),(480*col,27))
                        draw.text((480*col+7,434),('修前','本轮')[col],fill='white',font=small)
                    encoder.stdin.write(page.tobytes())
                    if j == n: board.paste(page.resize((636,301), Image.Resampling.LANCZOS),((i%2)*640,(i//2)*318))
                marks.append(note)
        finally: encoder.stdin.close()
        if encoder.wait(): raise RuntimeError('Failed to encode the detail replay')
    board.save(out/'seams-before-after.jpg',quality=95)
    frames = {k:[f['file'] for f in v] for k,v in now.items()}
    data = dict(labels=TITLES, roots=links, refs=None,
                frames=frames, spec=spec, cues=marks, outlineChecks=outlines, upperWaistChecks=upper_waist, fps=actual['fps'])
    failures = []
    for checks in matrix.values():
        for check in checks:
            if check['kind'] == 'gap':
                before, after = check['transparentPixels']
                if extra_gap_pixels is not None and after - before > extra_gap_pixels: failures.append(check)
            elif extra_outline_pixels is not None and check['blockingSolidPixels'] > extra_outline_pixels:
                failures.append(check)
    regressions = list(dict.fromkeys(c['label'] for c in failures))
    measurements = dict(run=run.name, baseline=baseline.name, cues=marks, trackChecks=matrix,
                        allowedExtraGapPixels=extra_gap_pixels, allowedExtraOutlinePixels=extra_outline_pixels,
                        regressions=regressions, failedChecks=failures)
    (out/'measurements.json').write_text(json.dumps(measurements,ensure_ascii=False,indent=2),encoding='utf-8')
    template = (ROOT/'scripts/seam_detail_report.html').read_text(encoding='utf-8')
    sources = []
    for filename, label in [('buttons.jpg','真实纽扣与旧金属框'), ('waist-bow.jpg','针织前襟、内衬和红结拆件'),
                            ('wrist.jpg','转头时的掌根与袖口'), ('tail-alpha.png','尾杆透明边界'),
                            ('curl.jpg','右卷发底材'), ('ear-motion.mp4','耳后往复转头'),
                            ('wrist-ownership.jpg','掌根、袖口及两者合成'), ('earring-angle.jpg','侧转时耳坠经过脸颊'),
                            ('belt-chain.jpg','皮带与银链的材质归属'), ('ear-collar.png','耳后到领口的遮挡'),
                            ('curl-motion.jpg','卷发运动中的边缘'), ('chain-anchors.jpg','腰链与皮带的挂接'),
                            ('collar-to-belt.jpg','吊带上缘与开衫内面'), ('ribbon-crossing.jpg','连续三帧的前襟与长飘带'),
                            ('ribbon-parts.jpg','长飘带与短结耳的原画墨线'), ('ear-edges.jpg','侧转与回摆的耳后发束'),
                            ('tail-root.jpg','尾根露出时的遮盖'), ('repair-comparison.jpg','五处原尺寸局部对照')]:
        if (run/'inspection'/filename).is_file():
            sources.append(f'<a href="../inspection/{filename}">{label}</a>')
    if (run/'model-validation.json').is_file() and (run/'model/assets/kouhai_commercial_200layers_4k.psd').is_file():
        sources.extend(['<a href="../model/assets/kouhai_commercial_200layers_4k.psd">审定分层 PSD</a>',
                        '<a href="../model-validation.json">审定模型签名</a>'])
    evidence = '<p>独立图层和局部实拍 · ' + ' · '.join(sources) + '</p>' if sources else ''
    (out/'index.html').write_text(template.replace('{{DATA}}',json.dumps(data,ensure_ascii=False).replace('<','\\u003c'))
                                .replace('{{RUN}}',html.escape(run.name)).replace('{{EVIDENCE}}',evidence),encoding='utf-8')
    print(out/'index.html')
    if regressions: raise ValueError('局部像素回归超出容差：' + '、'.join(regressions))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--out',type=Path)
    p.add_argument('--baseline',type=Path)
    p.add_argument('--report-only',action='store_true')
    p.add_argument('--presets', default='smug,lean', help='Comma-separated Studio presets or all')
    p.add_argument('--fps', type=int, help='Fixed capture frame rate for the motion sweep')
    p.add_argument('--browser', type=Path, help='Chromium executable')
    p.add_argument('--model-root',type=Path,help='Optional snapshot of the Studio sources and assets')
    p.add_argument('--solo-layers',help='Render only these comma-separated layer IDs in all native detail cameras')
    p.add_argument('--hide-layers',help='Hide these comma-separated layer IDs in all native detail cameras')
    p.add_argument('--extra-gap-pixels',type=int,help='Fail when either matched waist window gains more than this many transparent pixels')
    p.add_argument('--extra-outline-pixels',type=int,help='Maximum old background pixels occupied by skirt or cardigan lining; legacy captures use the whole character')
    args = p.parse_args()
    run = (args.out or ROOT/'cook/details'/datetime.now().strftime('%Y%m%d-%H%M%S-%f')).resolve()
    if args.report_only and (not args.out or not args.baseline): p.error('--report-only requires --out and --baseline')
    if args.extra_gap_pixels is not None and (args.extra_gap_pixels < 0 or not args.baseline): p.error('--extra-gap-pixels requires a baseline and a nonnegative integer')
    if args.extra_outline_pixels is not None and (args.extra_outline_pixels < 0 or not args.baseline):
        p.error('--extra-outline-pixels requires a baseline and a nonnegative integer')
    if not args.report_only:
        cmd = ['node','scripts/expression_regression.mjs','--details','--out',str(run),'--width','512','--height','768']
        if args.presets != 'all': cmd.extend(('--presets', args.presets))
        if args.fps is not None: cmd.extend(('--fps', str(args.fps)))
        if args.browser: cmd.extend(('--browser', str(args.browser)))
        if args.model_root: cmd.extend(('--model-root',str(args.model_root.resolve())))
        if args.baseline: cmd.extend(('--camera-baseline',str(args.baseline.resolve())))
        if args.solo_layers: cmd.extend(('--solo-layers',args.solo_layers))
        if args.hide_layers: cmd.extend(('--hide-layers',args.hide_layers))
        subprocess.run(cmd,cwd=ROOT,check=True)
    if args.baseline: report(run,args.baseline.resolve(),args.extra_gap_pixels,args.extra_outline_pixels)
    else: print(f'Baseline captured: {run}')


if __name__ == '__main__':
    try: main()
    except (ValueError,OSError,RuntimeError,subprocess.CalledProcessError) as exc: sys.exit(str(exc))
