"""Audit matched material contacts from actual renderer traces. Python 3.10+."""
import argparse
import hashlib
import json
import math
from pathlib import Path

def finite(x):
    return type(x) in (int, float) and math.isfinite(x)

def require(condition, message):
    if not condition:
        raise ValueError(message)

def evaluate(track, profile):
    poses = track['poses']
    n = len(poses)
    require(n >= max(3, profile.get('minFrames', 3)), 'insufficient frames')
    require(all(isinstance(p, dict) and all(finite(x) for x in p.values()) for p in poses), 'invalid poses')
    require(len({json.dumps(p,sort_keys=True) for p in poses}) >= 3, 'frozen track')
    require(profile.get('checks'), 'no required checks')
    require(profile.get('coverage'), 'declare at least one required motion range')
    failures = []
    for axis, bounds in profile['coverage'].items():
        lo, hi = bounds
        require(finite(lo) and finite(hi) and hi > lo, 'invalid bounds for '+axis)
        values = [p[axis] for p in poses if axis in p]
        if not values or min(values)>lo or max(values)<hi:
            failures.append(axis+' coverage')
    results = {}
    for name, spec in profile['checks'].items():
        kind = spec['kind']
        require(kind in ['pin','slide','overlap','depth'],name+' unknown kind')
        require(finite(spec['limit']) and spec['limit']>=0,name+' invalid limit')
        for key in ('before','after'):
            rows = track[key].get(name, [])
            require(len(rows)==n and all(isinstance(r,list) and all(finite(v) for v in r) for r in rows),name+' missing frames')
            if kind in ('pin','slide'):
                require(all(len(r)==4 for r in rows),name+' needs two 2D coordinates')
                vals = [math.hypot(x-u, y-v) for x,y,u,v in rows]
                if kind=='slide':
                    # A soft joint can slide. Compare only beyond the allowed contact zone.
                    margin=spec['freeTravel']
                    require(finite(margin) and margin>=0,name+' invalid freeTravel')
                    vals = [max(0,v-margin) for v in vals]
            elif kind=='overlap':
                require(all(len(r)==1 for r in rows),name+' requires signed overlap')
                minimum=spec['minOverlap']
                require(finite(minimum) and minimum>0,name+' invalid minOverlap')
                vals = [max(0,minimum-r[0]) for r in rows]
            else:
                require(all(len(r)==2 for r in rows),name+' needs signed turn and relative travel')
                require(all(poses[i].get(spec['axis'],0)==r[0] for i,r in enumerate(rows)),name+' driver mismatch')
                require(spec.get('sign') in (-1,1) and finite(spec['minTurn']) and spec['minTurn']>0,name+' orientation')
                require(finite(spec['minTravel']) and spec['minTravel']>0,name+' expected visible depth')
                require(all(any(s*r[0]>=spec['minTurn'] for r in rows) for s in (-1,1)),name+' missing a turn direction')
                vals=[0 if abs(t)<spec['minTurn'] else max(0,spec['minTravel']-spec['sign']*math.copysign(1,t)*v) for t,v in rows]
            worst=max(range(n),key=vals.__getitem__)
            result=dict(peak=vals[worst],p95=sorted(vals)[math.ceil(.95*n)-1],
                        mean=sum(vals)/n,worstFrame=worst,pose=poses[worst])
            results.setdefault(name,{})[key]=result
            if key=='after' and result['peak']>spec['limit']:
                failures.append(name+' peak')
        if spec.get('reduceMean') and results[name]['after']['mean']>=results[name]['before']['mean']:
            failures.append(name+' no improvement')
    return dict(frames=n,checks=results,failures=failures,passed=not failures)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('trace','profile','out'):
        parser.add_argument('--'+key,required=True,type=Path)
    args=parser.parse_args()
    require(args.out.resolve() not in (args.trace.resolve(),args.profile.resolve()),'output would overwrite source')
    raw, spec = args.trace.read_bytes(),args.profile.read_bytes()
    try:
        result=evaluate(json.loads(raw),json.loads(spec))
    except (ValueError,KeyError,TypeError,IndexError,AttributeError) as exc:
        result={'passed':False,'failures':['invalid evidence '+str(exc)]}
    result.update(traceSha256=hashlib.sha256(raw).hexdigest(),profileSha256=hashlib.sha256(spec).hexdigest())
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(result,indent=2,allow_nan=False)+'\n',encoding='utf8')
    print('PASS' if result['passed'] else 'FAIL',args.out)
    return 0 if result['passed'] else 1

if __name__=='__main__':
    raise SystemExit(main())
