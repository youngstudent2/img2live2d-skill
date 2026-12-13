"""Resolve a local production plan. No model calls, paid probes or artwork uploads."""
import argparse
import json
import os
from pathlib import Path
import struct
import sys

TIERS = json.loads((Path(__file__).resolve().parents[1] / 'presets/tiers.json').read_bytes())
# A tier number is meaningful only within its catalog. Resuming uses the
# saved rig_spec.json, including for projects predating this field.
TIER_CATALOG_VERSION = 2
DEFAULT_TIER = 'T3'  # Same scope and budget as the previous implicit T5.
MODES = {
    'psd': 'cubism_psd_only', 'web': 'webgl_studio_only', 'vts': 'vts_moc3_package',
    'psd+web': 'psd_and_studio', 'all': 'psd_studio_and_vts',
}


def detect_cook(project: Path, cook_dir: Path | None = None) -> bool:
    """An explicit directory limits the search, useful for clean installations."""
    if cook_dir is not None:
        return (Path(cook_dir).expanduser() / 'SKILL.md').is_file()
    roots = [Path(project), Path.cwd(), Path.home()]
    paths = [root / name / 'skills' for root in roots
             for name in ('.agents', '.claude', '.codex')]
    paths.append(Path.home() / '.gemini/config/skills')
    if os.getenv('CODEX_HOME'):
        paths.append(Path(os.environ['CODEX_HOME']) / 'skills')
    return any((p / 'cook/SKILL.md').is_file() for p in paths)


def dimensions(path):
    try:
        from PIL import Image
    except ImportError:
        # The PNG header is sufficient for offline planning before installing dependencies.
        with path.open('rb') as f:
            header = f.read(24)
        if len(header) == 24 and header[:16] == b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR':
            w, h = struct.unpack('>II', header[16:])
            if w and h:
                return w, h
        raise ValueError('Provide a PNG or install Pillow for other image formats.')
    with Image.open(path) as im:
        im.verify()
        return im.size


def expression_plan(args, tier):
    raw = args.expressions
    if args.expression_count is not None:
        raw = str(args.expression_count)
    if raw is None and not args.expression_names:
        return {'count': tier['expressions'], 'names': [], 'source': 'tier'}
    if args.expression_names:
        raw = ','.join(args.expression_names)
    elif raw.lstrip('-').isdecimal():
        if not raw.isdecimal() or not 1 <= int(raw) <= 256:
            raise ValueError('Expression count must be between 1 and 256.')
        return {'count': int(raw), 'names': [], 'source': 'count'}
    names = [name.strip() for name in raw.split(',')]
    if not all(names) or len(set(names)) != len(names) or len(names)>256:
        raise ValueError('Supply up to 256 non-empty, unique expression names.')
    return {'count': len(names), 'names': names, 'source': 'names'}


def make_plan(args, project):
    tier = TIERS[args.tier]
    q, cook = tier['qa'], tier['cook']
    warnings = []
    image = args.image.expanduser().resolve(strict=True)
    width, height = dimensions(image)
    min_width, min_height = tier.get('minimumShortEdge', 0), tier['minimumLongEdge']
    if min(width, height) < min_width or max(width, height) < min_height:
        warnings.append('Below the recommended resolution. Inspect fine details before committing to this tier.')
    if tier['minimumLongEdge'] >= 3072 and min(width, height) < 1500:
        warnings.append('Short side below 1500 px. Inspect original linework or consider a lower tier.')
    try:
        source = image.relative_to(project).as_posix()
    except ValueError:
        source = 'assets/' + image.name
        warnings.append('Artwork outside the project. Copy it to masterImage.path before production.')
    mode = MODES.get(args.deliverable, args.deliverable) or tier['deliverable']
    psd = mode in ('psd_and_studio', 'psd_studio_and_vts', 'cubism_psd_only')
    web = mode in ('psd_and_studio', 'psd_studio_and_vts', 'webgl_studio_only')
    vts = mode in ('psd_studio_and_vts', 'vts_moc3_package')
    dynamic = web or vts
    video = dynamic and q['video']
    expressions = expression_plan(args, tier)
    n = expressions['count']
    if video and n < 2:
        warnings.append('Only one preset. There are no directed pairs to test.')
    cameras = ['close-up', 'full-body'] if video else []
    pairs = n * (n - 1) if video else 0
    # Real input and facial motion are part of every Studio build. The optional
    # high-tier video suite above remains independent of this browser gate.
    studio = None
    if web:
        studio = {
            'commands': ['studio-parity', 'rig-audit', 'motion-audit', 'delivery-gate'],
            'cameras': ['close-up', 'full-body'], 'minimumSecondsPerCamera': 15,
            'minimumFps': 24, 'transitionsPerCamera': n * (n - 1),
            'visualReviewSpeeds': [1, 0.25],
            'cornersPerCamera': 8 * n, 'purePitchPerCamera': 2 * n,
            'lockedExpressionPairs': n * (n - 1) // 2, 'recordedSweep': True,
            'playbackReceipt': True,
        }
    installed = detect_cook(project, args.cook_dir)
    requested = args.cook == 'on' or (args.cook == 'auto' and cook['auto'])
    enabled = dynamic and installed and requested
    if requested and dynamic and not installed:
        warnings.append('Cook was not found. Run the same tier checks without the Cook loop.')
    if args.cook == 'on' and not dynamic:
        warnings.append('PSD-only scope skips the Cook loop and motion checks.')
    views = tier['multiView'] if dynamic else 0
    references = tier['references'] if dynamic else []
    image_budget = [core + clean + views + len(references)
                    for core, clean in zip(tier['corePlates'], tier['cleanPlates'])]
    features = {feature: dynamic and feature in tier['features']
                for feature in sorted({f for row in TIERS.values() for f in row['features']})}
    features['synergyChains'] = tier['chains'] if dynamic else 0
    inspect = q['inspect'] or not dynamic
    order = dynamic and q['zorder']
    tasks = {
        1: ['inspect_artwork', 'map_moving_boundaries', 'crop_regions'],
        2: ['prepare_core_and_clean_plates', 'align_and_validate_plates'],
        3: ['separate_layers', 'check_composite_and_toggles'],
    }
    if inspect:
        tasks[3].append('inspect_aligned_layers')
    if psd:
        tasks[3].extend(['write_grouped_psd', 'validate_psd'])
    if dynamic:
        tasks[3].append('pack_static_rig_and_atlases')
        if order:
            tasks[3].append('zorder_audit')
        tasks[4] = ['webgl_studio' if web else 'internal_preview']
        tasks[5] = ['bind_meshes_and_parameters', 'expressions_and_physics']
        tasks[6] = ['rest_alignment']
        for flag, task in [(q['corners'], 'boundary_check'), (q['sweep'], 'sweep'),
                           (q['math'], 'math_checks'), (q['alphaHalo'], 'alpha_halo_check'),
                           (q['critics'], 'blind_review'), (video, 'dual_camera_presets_and_pairs')]:
            if flag:
                tasks[6].append(task)
        if studio:
            tasks[6].extend(['studio-parity', 'rig-audit', 'motion-audit',
                             'review_motion_at_both_speeds', 'delivery-gate'])
    if vts:
        tasks[7] = ['export_vts', 'check_native_motion_and_expressions']
    yaw, pitch, roll = tier['degrees']
    return {
        'tierCatalogVersion': TIER_CATALOG_VERSION,
        'tier': args.tier, 'preset': tier['preset'],
        'planningOnly': True,
        'masterImage': {'source': 'user_provided', 'path': source, 'size': [width, height],
                        'minResolution': [min_width, min_height], 'framing': 'inspect'},
        'layerBudget': {'min': tier['layers'][0], 'max': tier['layers'][1],
                        'folders': tier['folders'][1], 'folderRange': tier['folders']},
        'inpaintDepth': {
            'roiZones': tier['roiZones'][1], 'roiRange': tier['roiZones'],
            'tier1CorePlates': tier['corePlates'][0], 'coreRange': tier['corePlates'],
            'tier2DeepCleanPlates': tier['cleanPlates'][0], 'cleanRange': tier['cleanPlates'],
            'multiViewHeadAngles': views, 'referenceExpressions': references, 'toggleableParts': [],
        },
        'generation': {'model': 'Nano Banana 3', 'via': ['Antigravity', 'API'],
                       'access': 'unchecked', 'callsMade': 0, 'plannedImages': image_budget},
        'motionScope': tier['motion'] if dynamic else 'static',
        'motionRange': {'yawDeg': yaw if dynamic else 0, 'pitchDeg': pitch if dynamic else 0,
                        'rollDeg': roll if dynamic else 0, 'bodyDeg': tier['bodyDeg'] if dynamic else 0,
                        'bodyLeanZ': tier['lean'] if dynamic else 0,
                        'headOnlyBoundarySafe': dynamic and q['video']},
        'features': features, 'expressions': expressions,
        'deliverables': {
            'mode': mode, 'cubismPsd300Dpi': psd, 'webglStudio': web, 'vtsMoc3Package': vts,
            'vtsTrackingMode': 'face' if vts else None, 'vtsAtlasSize': tier['atlas'] if vts else None,
            'videoRegression': video,
        },
        'qaGate': {
            'studioChecks': studio,
            'preRigInspect': inspect, 'zOrderAudit': order, 'l2dSweep': dynamic and q['sweep'],
            'mathGates': q['math'] if dynamic else 0, 'alphaHaloCi': dynamic and q['alphaHalo'],
            'boundarySweep12': dynamic and q['corners'] == 12, 'boundaryCorners': q['corners'] if dynamic else 0,
            'cookPlates': q['plates'] if dynamic else 0, 'blindCritics': q['critics'] if dynamic else 0,
            'videoRegressionPresets': n if video else 0, 'directedPairTransitions': bool(pairs),
            'cameras': cameras, 'fps': 24 if video else 0, 'transitionsPerCamera': pairs,
            'totalTransitions': pairs * len(cameras),
        },
        'cookMode': {'requested': args.cook, 'detected': installed, 'enabled': enabled,
                     'profile': cook['profile'] if enabled else 'off',
                     'maxRounds': cook['maxRounds'] if enabled else 0,
                     'holdFinalExportForApproval': enabled},
        'stages': list(tasks), 'tasks': tasks, 'warnings': warnings,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', type=Path, required=True, help='Local illustration to measure.')
    parser.add_argument('--tier', type=str.upper, choices=TIERS, required=True)
    count = parser.add_mutually_exclusive_group()
    count.add_argument('--expressions', help='Preset count or comma-separated names, including a selectable default.')
    count.add_argument('--expression-count', type=int)
    count.add_argument('--expression-names', nargs='+', help='Space- or comma-separated names.')
    parser.add_argument('--deliverable', choices=[*MODES, *MODES.values()])
    parser.add_argument('--cook', choices=('auto', 'on', 'off'), default='auto')
    parser.add_argument('--cook-dir', type=Path, help='Only check this directory for cook/SKILL.md.')
    parser.add_argument('--out', type=Path, help='Write rig_spec.json in this directory, or use an explicit .json path.')
    parser.add_argument('--force', action='store_true', help='Replace an existing plan.')
    args = parser.parse_args(argv)
    out = args.out.expanduser() if args.out else None
    if out and (out.is_dir() or out.suffix.lower() != '.json'):
        out = out / 'rig_spec.json'
    try:
        project = out.parent.resolve() if out else Path.cwd()
        plan = make_plan(args, project)
        text = json.dumps(plan, ensure_ascii=False, indent=2) + '\n'
        if out:
            if out.is_symlink() or out.resolve() == args.image.expanduser().resolve():
                raise ValueError('Choose a regular output file separate from the artwork.')
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open('w' if args.force else 'x', encoding='utf8', newline='\n') as f:
                f.write(text)
        sys.stdout.write(text)
    except (OSError, ValueError, struct.error) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
