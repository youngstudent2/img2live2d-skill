"""Python worker. l2d.mjs validates the profile schema before dispatch."""
import argparse
import json
import sys
from pathlib import Path

from artmesh import Rig, read_json, write_json
from inspect_layers import ownership, outliers, pixel
from inspect_server import serve
from sweep import sweep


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
    run = sub.add_parser('sweep',epilog=(
        'A trajectory is {fps, frames:[{layers:{ID:{verts:[x,y,...],offset:[dx,dy],opacity,visible}},order:[IDs]}]}. '
        'Frame properties are optional; verts are absolute model pixels and offsets apply afterward. '
        'Use {modes:{seams:TRACK,boundary:TRACK,transitions:TRACK}} to select distinct tracks. '
        'Without --trajectory, load trajectory.json beside the rig or the rig.sweepPoses track. '
        'WebGL also accepts {pose:{...}} via window.l2dSolveFrame(params,time,index). '
        'Summary component bboxes and centroids use camera pixels; frame.cameras records each camera transform.'))
    run.add_argument('--rig',required=True)
    run.add_argument('--baseline')
    run.add_argument('--trajectory')
    run.add_argument('--mode',choices=['seams','boundary','transitions'],default='seams')
    run.add_argument('--renderer',choices=['cpu','webgl'],default='cpu')
    run.add_argument('--studio-url',help='Live page for the WebGL2 adapter')
    for p in (inspect,run):
        p.add_argument('--profile',required=p is run)
        p.add_argument('--out',required=p is run)
        p.add_argument('--node',default='node',help=argparse.SUPPRESS)
    args = parser.parse_args()
    rig = Rig(args.rig,getattr(args,'layers_dir',None),getattr(args,'master',None))
    profile = read_json(args.profile) if args.profile else None
    if profile:
        check_links(rig,profile)
    if args.command=='sweep':
        if args.renderer=='webgl' and not args.studio_url:
            parser.error('--renderer webgl needs --studio-url URL')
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
    except (ValueError,KeyError,IndexError,OSError) as exc:
        print(f'QA input/render error: {exc}',file=sys.stderr)
        sys.exit(2)
