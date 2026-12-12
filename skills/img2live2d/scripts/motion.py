"""Freeze solved frames with their artwork. Recheck them without the original Studio."""
import hashlib
import json
from pathlib import Path
import shutil
from types import SimpleNamespace

from artmesh import Rig, read_json, write_json
from motion_coverage import evaluate
from sweep import digest, sweep

FORMAT = 'l2d-recording/1'


def sha(path):
    with path.open('rb') as stream:
        h = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1 << 20), b''):
            h.update(chunk)
        return h.hexdigest()


def empty(path):
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise ValueError(f'Choose a new or empty output directory: {path}')
    path.mkdir(parents=True, exist_ok=True)


def snapshots(root, source, profile):
    # Rebase atlas paths. One folder can be moved to another machine for replay.
    paths = []
    for index, src in enumerate(source.paths):
        name = f'atlas_{index}.png'
        shutil.copyfile(src, root/name)
        paths.append(name)
    write_json(root/'rig.json', {**source.data, 'atlases': paths})
    write_json(root/'profile.json', profile)
    return ['rig.json','profile.json',*paths]


def identity(root):
    rig = read_json(root/'rig.json')
    return digest([rig, [sha(root/p) for p in rig['atlases']]])


def check_coverage(summary,spec,out):
    # Keep report, CLI status and summary in agreement. Several partial takes
    # may jointly cover the plan, but each must independently pass its QA rules.
    summary['rulesPassed']=summary['passed']
    coverage=evaluate([summary],spec)
    write_json(out/'coverage.json',coverage)
    summary['coveragePassed']=coverage['passed']
    summary['passed']=summary['passed'] and coverage['passed']


def capture_run(args, check):
    root = Path(args.out)
    profile = read_json(args.profile)
    source = Rig(args.rig)
    check(source, profile)
    original = read_json(args.trajectory)
    if isinstance(original, dict) and 'modes' in original:
        original = original['modes'][args.mode]
    if isinstance(original, list):
        original = dict(frames=original)
    if not isinstance(original, dict) or not original.get('frames'):
        raise ValueError('A nonempty trajectory is required')
    if args.baseline and Path(args.baseline).resolve()==root.resolve():
        raise ValueError('Cannot overwrite a baseline')
    empty(root)
    names = snapshots(root, source, profile)
    model = identity(root)
    # Measure dropped frames before normalizing any time stamps.
    write_json(root/'source.json',original)
    options = SimpleNamespace(**vars(args))
    options.studio_url = args.studio_url or 'about:blank'
    options.trajectory = root/'source.json'
    # Retain the original project as the Playwright lookup location.
    options.rig = args.rig
    frames, inputs = [], []

    def capture(index, frame, controls, fps):
        frames.append(dict(frame,index=index,time=index/fps))
        if controls is not None:
            inputs.append(controls)

    def finish(summary):
        if inputs and len(inputs)!=len(frames):
            raise ValueError('Mixing frames with and without recorded input is unsupported')
        if args.spec:
            shutil.copyfile(args.spec,root/'rig_spec.json')
            check_coverage(summary,read_json(root/'rig_spec.json'),root)

    result = sweep(options,Rig(root/'rig.json'),profile,capture=capture,model_hash=model,finish=finish)
    summary = read_json(root/'summary.json')
    frozen = dict(fps=summary['fps'],frameCount=len(frames),frames=frames)
    if inputs:
        frozen['inputs']=inputs
    write_json(root/'solved.json',frozen)
    names += ['source.json','solved.json','summary.json']
    result['recording'] = str(root/'recording.json')
    if args.spec:
        names += ['rig_spec.json','coverage.json']
        result.update(coveragePassed=summary['coveragePassed'],coverage=str(root/'coverage.json'))
    manifest = dict(format=FORMAT,renderer=args.renderer,mode=args.mode,frameCount=len(frames),
                    fps=summary['fps'],modelHash=model,trajectoryHash=summary['trajectoryHash'],
                    rendererHash=summary['rendererHash'],passed=result['passed'],
                    files={name:sha(root/name) for name in names})
    # The manifest is the commit marker. Never publish it for an interrupted recording.
    write_json(root/'recording.json',manifest)
    return result


def replay(args,check):
    root,out=Path(args.recording),Path(args.out)
    manifest=read_json(root/'recording.json')
    if manifest['format']!=FORMAT or manifest['renderer'] not in ('cpu','webgl'):
        raise ValueError('Unsupported recording format or renderer')
    # The manifest is data, not an instruction to fetch arbitrary assets.
    raw=read_json(root/'rig.json')
    if raw['atlases']!=[f'atlas_{i}.png' for i in range(len(raw['atlases']))]:
        raise ValueError('Nonportable atlas path in recording')
    files={'source.json','solved.json','rig.json','profile.json','summary.json',*raw['atlases']}
    if 'rig_spec.json' in manifest['files']:
        files.update(['rig_spec.json','coverage.json'])
    if set(manifest['files'])!=files:
        raise ValueError('Recording manifest is incomplete')
    for name in files:
        target=root/name
        if target.is_symlink() or sha(target)!=manifest['files'][name]:
            raise ValueError('Recording file changed: '+name)
    expected=read_json(root/'summary.json')
    model=identity(root)
    if model!=manifest['modelHash'] or expected['modelHash']!=model:
        raise ValueError('Recording model identity mismatch')
    if any(manifest[key]!=expected[key] for key in ('fps','mode','renderer','rendererHash','trajectoryHash')):
        raise ValueError('Recording manifest does not match its summary')
    rig,profile=Rig(root/'rig.json'),read_json(root/'profile.json')
    check(rig,profile)
    empty(out)
    options=SimpleNamespace(node=args.node,out=out,rig=str(root/'rig.json'),mode=manifest['mode'],
                            renderer=manifest['renderer'],studio_url='about:blank',
                            trajectory=root/'solved.json',baseline=None)
    comparison={}

    def finish(actual):
        if len(actual['frames'])!=len(expected['frames']) or len(actual['frames'])!=manifest['frameCount']:
            raise ValueError('Replay clock mismatch')
        def evidence(frame):
            # Compare in the serialized domain (e.g. size tuples become arrays).
            return digest([frame.get(k) for k in ('index','time','input','motionHash','cameras','results')])
        differences=[i for i,(a,b) in enumerate(zip(expected['frames'],actual['frames']))
                     if evidence(a)!=evidence(b)]
        renderer_matches=actual['rendererHash']==manifest['rendererHash']
        inputs_match=actual['trajectoryHash']==manifest['trajectoryHash']
        same=renderer_matches and inputs_match and not differences
        actual['matchesRecording']=same
        comparison.update(matchesRecording=same,differentFrames=differences,rendererMatches=renderer_matches,
                          inputsMatch=inputs_match)
        if 'rig_spec.json' in files:
            check_coverage(actual,read_json(root/'rig_spec.json'),out)
            comparison.update(coveragePassed=actual['coveragePassed'])
        actual['passed']=actual['passed'] and same

    result=sweep(options,rig,profile,model_hash=model,finish=finish)
    result.update(comparison)
    write_json(out/'replay.json',result)
    return result


def execute(args,check):
    if args.command=='coverage':
        result=evaluate([read_json(Path(p)/'summary.json' if Path(p).is_dir() else p)
                         for p in args.summary],read_json(args.spec))
        if args.out:
            path=Path(args.out)
            path.parent.mkdir(parents=True,exist_ok=True)
            with path.open('x',encoding='utf8') as stream:
                json.dump(result,stream,ensure_ascii=False,allow_nan=False,indent=2)
        return result
    if args.command=='replay':
        return replay(args,check)
    return capture_run(args,check)
