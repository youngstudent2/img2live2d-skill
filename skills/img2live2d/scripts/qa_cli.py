"""Python worker. l2d.mjs validates the profile schema before dispatch."""
import argparse
import json
import os
import sys
from pathlib import Path

try:
    from artmesh import Rig, read_json, write_json
    from inspect_layers import ownership, outliers, pixel
    from inspect_server import serve
    from sweep import sweep
except ImportError as exc:
    print(f'QA dependency unavailable ({exc}). Run python -m pip install -r requirements.txt '
          'in the installed skill folder, then run doctor.',file=sys.stderr)
    sys.exit(2)


def check_links(rig,profile):
    def anchor(a):
        name = a['layerId']
        if name not in rig.layers or ('triIndex' in a and a['triIndex']>=len(rig.tris[name])):
            raise ValueError(f"Unknown layer or triangle: {a}")
    for c in profile['cameras']:
        anchor(c['anchor'])
    for r in [*profile['zones'],*profile.get('ownershipChecks',[])]:
        for p in r['localPoly']:
            anchor(dict(layerId=r['anchorLayerId'],**(p if isinstance(p,dict) else {})))
        for n in [*r.get('frontLayers',[]),*r.get('backLayers',[]),*r.get('underLayers',[])]:
            anchor(dict(layerId=n))
        if 'frontLayer' in r:
            anchor(dict(layerId=r['frontLayer']))
    for j in profile['joints']:
        anchor(j['sideA'])
        anchor(j['sideB'])


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command',required=True)
    inspect = sub.add_parser('inspect',epilog=(
        'Loose PNGs share one canvas. Filenames sort back-to-front and their stems become layer IDs. '
        'Pixel coordinates use the master canvas origin at top left. Rectangles are [left,top,right,bottom), '
        'alpha is 0..255. Outliers use 8-connectivity and a size ratio to the largest island. '
        'Use exit 0 for pass, 1 for findings, 2 for invalid inputs.'))
    source = inspect.add_mutually_exclusive_group(required=True)
    source.add_argument('--rig')
    source.add_argument('--layers-dir')
    inspect.add_argument('--master')
    mode = inspect.add_mutually_exclusive_group(required=True)
    mode.add_argument('--pixel',metavar='X,Y')
    for name in ('serve','outliers','ownership'):
        mode.add_argument('--'+name,action='store_true')
    inspect.add_argument('--min-area',type=int,default=20)
    inspect.add_argument('--max-ratio',type=float,default=.05)
    inspect.add_argument('--port',type=int,default=0)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument('--rig',required=True)
    common.add_argument('--profile',required=True)
    common.add_argument('--out',required=True)
    common.add_argument('--mode',choices=['seams','boundary','transitions'],default='seams')
    common.add_argument('--renderer',choices=['cpu','webgl'],default='cpu')
    common.add_argument('--studio-url',help='Studio page for pose inputs. Solved WebGL tracks also run offline.')
    run = sub.add_parser('sweep',parents=[common],epilog=(
        'A trajectory is {fps, frames:[{layers:{ID:{verts:[x,y,...],offset:[dx,dy],opacity,visible}},order:[IDs]}]}. '
        'Frame properties are optional; verts are absolute model pixels and offsets apply afterward. '
        'Use {modes:{seams:TRACK,boundary:TRACK,transitions:TRACK}} to select distinct tracks. '
        'Without --trajectory, load trajectory.json beside the rig or the rig.sweepPoses track. '
        'WebGL also accepts {pose:{...}} via window.l2dSolveFrame(params,time,index). '
        'Summary component bboxes and centroids use camera pixels; frame.cameras records each camera transform.'))
    run.add_argument('--baseline')
    run.add_argument('--trajectory')
    run.add_argument('--compact', action='store_true',
                     help='Keep every measured frame in summary.json, omit the large embedded PNG report.')
    inspect.add_argument('--profile')
    inspect.add_argument('--out')
    for command in ('record','motion-audit'):
        record = sub.add_parser(command,parents=[common],
            description='Save solved frames, rig, atlases, checks and a report into a new directory.')
        record.add_argument('--trajectory',required=True,help='Fixed-clock JSON or a motion_capture.js recording')
        record.add_argument('--spec',required=command=='motion-audit',help='Check each declared camera against rig_spec.json')
        record.add_argument('--baseline',help='Prior sweep or recording directory')
    replay = sub.add_parser('replay',description='Re-render a frozen recording offline and compare every frame.')
    replay.add_argument('--recording',required=True)
    replay.add_argument('--out',required=True)
    coverage = sub.add_parser('coverage',description='Audit pose, directed pair, angle and camera evidence across one or more runs.')
    coverage.add_argument('--summary',action='append',required=True,help='Path to summary.json, repeat for additional clips')
    coverage.add_argument('--spec',required=True)
    coverage.add_argument('--out',help='New JSON report file')
    args = parser.parse_args()
    args.node = os.environ.get('L2D_NODE','node')
    if args.command in ('record','replay','motion-audit','coverage'):
        from motion import execute
        if args.command in ('record','motion-audit'):
            args.source_trajectory = args.trajectory
        result = execute(args,check_links)
        print(json.dumps(result,ensure_ascii=False,allow_nan=False))
        return 0 if result['passed'] else 1
    rig = Rig(args.rig,getattr(args,'layers_dir',None),getattr(args,'master',None))
    profile = read_json(args.profile) if args.profile else None
    if profile:
        check_links(rig,profile)
    if args.command=='sweep':
        args.studio_url = args.studio_url or 'about:blank'
        result = sweep(args,rig,profile)
    elif args.serve:
        serve(args,rig,profile)
        return 0
    elif args.pixel:
        x,y = map(int,args.pixel.split(','))
        result = pixel(rig,x,y)
    elif args.outliers:
        result = outliers(rig,args.min_area,args.max_ratio)
        result['passed'] = not result['findings']
    else:
        if not profile or not profile.get('ownershipChecks'):
            parser.error('--ownership needs --profile with ownershipChecks')
        result = ownership(rig,profile)
    if args.command=='inspect' and args.out:
        path = Path(args.out)
        path.parent.mkdir(parents=True,exist_ok=True)
        write_json(path,result)
    print(json.dumps(result,ensure_ascii=False,allow_nan=False))
    return 0 if result.get('passed',True) else 1


if __name__=='__main__':
    try:
        sys.exit(main())
    except (ValueError,KeyError,IndexError,OSError,TypeError,AttributeError) as exc:
        print(f'QA input/render error: {exc}',file=sys.stderr)
        sys.exit(2)
