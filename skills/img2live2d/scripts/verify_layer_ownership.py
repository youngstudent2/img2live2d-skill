"""Check registered owner and secondary RGBA renders against independent masks.
Requires Pillow and NumPy. Transparent canvas, no baked background.
"""
from pathlib import Path
from hashlib import sha256
import argparse
import json
import numpy as np
from PIL import Image


def require(test, message):
    if not test:
        raise ValueError(message)


def count(mask):
    y, x = np.nonzero(mask)
    if not len(x):
        return dict(pixels=0, box=None)
    return dict(pixels=int(len(x)), box=[int(x.min()), int(y.min()), int(x.max()+1), int(y.max()+1)])


def measure(owner, other, mask, settings):
    require(owner.ndim == 3 and owner.shape[2] == 4 and owner.shape == other.shape, 'need two registered RGBA images')
    require(mask.shape == owner.shape[:2] and np.all(np.isin(mask, [0, 1, 2, 3])), 'bad mask labels or size')
    lo = settings['minAlpha']
    hi = settings['traceAlpha']
    require(0 < hi < lo <= 255, 'invalid alpha thresholds')
    required = mask == 1
    clear = mask == 2
    exclusive = mask == 3
    a, b = owner[:, :, 3], other[:, :, 3]
    # Overlap only matters where two independent copies are forbidden.
    # Legitimate underpainting and intentional translucent trim are excluded.
    tests = {
        'missing': (required, required & (a < lo)),
        'stray': (clear, clear & (a >= hi)),
        'duplicate': (exclusive, exclusive & (a >= hi) & (b >= hi)),
    }
    limits = settings['limits']
    require(limits and set(limits).issubset(tests), 'declare pixel limits')
    require(all(k in limits for k,(region,_) in tests.items() if region.any()), 'unscored mask label')
    result = {}
    for name, maximum in limits.items():
        require(type(maximum) is int and maximum >= 0, 'invalid pixel budget')
        region, failed = tests[name]
        require(int(region.sum()) > maximum, name+' region absent or budget covers whole region')
        record = count(failed)
        record.update(checked=int(region.sum()), passed=record['pixels'] <= maximum)
        result[name] = record
    return result


def verify(manifest):
    data = json.loads(manifest.read_bytes())
    checks = data['checks']
    require(checks, 'no checks')
    failures, rows, seen = [], [], set()
    def read(file, mode):
        source = manifest.parent / file
        with Image.open(source) as img:
            require(img.mode == mode, file+' expected '+mode)
            return np.asarray(img)
    for check in checks:
        name = check['name']
        require(name and name not in seen, 'duplicate check name')
        seen.add(name)
        frames = check['frames']
        keys = [f['id'] for f in frames]
        expected = check['requiredFrames']
        require(expected and len(set(keys)) == len(keys) and set(keys)==set(expected), name+' unmatched frame ids')
        for f in frames:
            require(f['owner'] != f['other'], 'identical input paths')
            metrics = measure(read(f['owner'],'RGBA'),read(f['other'],'RGBA'),read(f['mask'],'L'),check)
            hashes = {k:sha256((manifest.parent / f[k]).read_bytes()).hexdigest() for k in ['owner','other','mask']}
            rows.append(dict(name=name, frame=f['id'], metrics=metrics, sha256=hashes))
            failures.extend([dict(name=name,frame=f['id'],issue=k,**v) for k,v in metrics.items() if not v['passed']])
    return dict(passed=not failures, frames=rows, failures=failures)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    require(args.manifest.resolve()!=args.out.resolve() and args.out.suffix=='.json','use a separate report JSON')
    try:
        result=verify(args.manifest)
    except (ValueError, TypeError, OSError, KeyError, IndexError, AttributeError) as e:
        result=dict(passed=False,failures=[{'invalid':str(e)}])
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result,indent=2,allow_nan=False)+'\n',encoding='utf8')
    print('PASS' if result['passed'] else 'FAIL',args.out)
    return int(not result['passed'])


if __name__ == '__main__':
    raise SystemExit(main())
