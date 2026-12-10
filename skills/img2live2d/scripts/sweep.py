"""Fixed-clock sweep. All component coordinates are in native camera pixels."""
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image

from artmesh import Pose, camera_view, compose, poly_mask, read_json, write_json
from inspect_layers import components


def trajectory(rig,args):
    path = Path(args.trajectory) if args.trajectory else Path(args.rig).with_name('trajectory.json')
    if args.trajectory or path.exists():
        track = read_json(path)
    else:
        track = rig.data.get('sweepPoses')
        if track is None:
            raise ValueError("Provide --trajectory, a sibling trajectory.json or rig.sweepPoses")
    if isinstance(track,dict) and 'modes' in track:
        track = track['modes'][args.mode]
    if isinstance(track,list):
        track = {'frames':track}
    frames = track['frames']
    fps = float(track.get('fps',30))
    if not frames or not np.isfinite(fps) or fps<=0:
        raise ValueError("Empty or invalid fixed-clock trajectory")
    return frames,fps


def changed_components(current,old):
    # One-to-one spatial assignment. Equal-area relocation is still a regression,
    # including movement within an overlapping bounding rectangle.
    unmatched = list(old)
    changed = []
    for c in current:
        def overlap(p):
            a,b = c['bbox'],p['bbox']
            inter = max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
            union = (a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter
            return inter/union if union else 0
        best = max(unmatched,key=overlap,default=None)
        if not best or not overlap(best):
            changed.append(c)
        else:
            unmatched.remove(best)
            rows = {}
            for y,x,r in best['runs']:
                rows.setdefault(y,[]).append((x,r))
            if any(not any(a<=x and r<=b for a,b in rows.get(y,[])) for y,x,r in c['runs']):
                changed.append(c)
    return changed


def bounds(mask):
    y,x = np.where(mask)
    return [int(x.min()),int(y.min()),int(x.max()+1),int(y.max()+1)] if len(x) else None


def zone_result(z,pose,view,rgba,ids,solos,previous):
    mask = poly_mask(view.screen(pose.polygon(z)),view.size)
    alpha = rgba[:,:,3]
    count = int(mask.sum())
    # Reject cropped polygons: missing evidence must not turn into a passing zone.
    poly = view.screen(pose.polygon(z))
    if not count or (poly < -1e-6).any() or (poly>np.array(view.size)+1e-6).any():
        raise ValueError(f"Empty or cropped zone {z['id']}; adjust camera")
    result = dict(id=z['id'],type=z['type'],label=z['label'],cameraId=z['cameraId'],
                  layerIds=[z['anchorLayerId']],zoneBBox=bounds(mask))
    if z['type']=='must_cover':
        gaps = mask & (alpha<z.get('alphaMin',224))
        parts = components(gaps,footprints=True)
        new = changed_components(parts,previous['components']) if previous is not None else []
        bad = [p for p in parts if p['areaPx']>z.get('maxGapAreaPx',0) or p['maxWidthPx']>z.get('maxGapWidthPx',0)]
        result.update(components=parts,newOrShifted=new,gapAreaPx=int(gaps.sum()),bbox=bounds(gaps),
                      passed=not (new or bad),severity=max([p['areaPx'] for p in new+bad],default=0))
    elif z['type']=='must_open':
        solid = mask & (alpha>=z.get('alphaMax',32))
        intrusion = int(solid.sum())
        ratio = 1-intrusion/count
        result.update(openRatio=ratio,intrusionPx=intrusion,bbox=bounds(solid),severity=intrusion,
                      passed=ratio>=z.get('minOpenRatio',0.5) and intrusion<=z.get('maxIntrusionPx',0))
    else:
        front,back = z['frontLayers'],z['backLayers']
        def covered(names):
            return np.logical_or.reduce([solos[n][:,:,3]>=26 for n in names])
        back_pixels = mask & covered(back)
        overlap = back_pixels & covered(front)
        # A hidden-back zone promises the named front covers *all* back pixels
        # in its polygon. Ordinary interlacing only constrains actual overlaps.
        required = overlap if z['rule']=='front_over_back' else back_pixels
        wrong = required & ~np.isin(ids,[pose.rig.ids[n] for n in front])
        pixels = int(overlap.sum())
        observed = np.unique(ids[wrong])
        result.update(rule=z['rule'],layerIds=list(dict.fromkeys([*front,*back])),
                      observedTopLayers=[n for n,i in pose.rig.ids.items() if i in observed],
                      overlapPx=pixels,wrongPx=int(wrong.sum()),bbox=bounds(wrong) or bounds(mask),
                      passed=pixels>=z.get('minOverlapPx',1) and not wrong.any(),
                      severity=max(int(wrong.sum()),z.get('minOverlapPx',1)-pixels))
    return result


def joint_result(j,pose,rest,view,alpha):
    def ends(p):
        return np.array([p.anchor(a['layerId'],a) for a in (j['sideA'],j['sideB'])])
    rest_d = np.linalg.norm(np.diff(ends(rest),axis=0))
    world = ends(pose)
    cur_d = np.linalg.norm(np.diff(world,axis=0))
    error = float(abs(cur_d-rest_d))
    a,b = view.screen(world)
    coords = np.unique(np.floor(np.linspace(a,b,max(2,int(np.ceil(np.linalg.norm(a-b)*2))+1))).astype(int),axis=0)
    if (coords<0).any() or (coords>=view.size).any():
        raise ValueError("Joint outside camera: "+j['id'])
    gaps = int((alpha[coords[:,1],coords[:,0]]<224).sum()) if j.get('checkGap') else 0
    return dict(id=j['id'],type='joint',label=j['label'],cameraId=j['cameraId'],
                layerIds=[j['sideA']['layerId'],j['sideB']['layerId']],world=world.tolist(),
                bbox=[*coords.min(0).tolist(),*(coords.max(0)+1).tolist()],restDistPx=float(rest_d),
                distancePx=float(cur_d),separationPx=error,gapPixels=gaps,severity=max(error,gaps),
                passed=error<=j['maxSeparationPx']+1e-8 and gaps==0)


def png(image):
    buf = io.BytesIO()
    Image.fromarray(image).save(buf,format='PNG')
    return base64.b64encode(buf.getvalue()).decode('ascii')


class Review:
    def __init__(self):
        self.images,self.frames = {},[]
    def add(self,arr):
        data = png(arr)
        key = hashlib.sha256(data.encode()).hexdigest()[:20]
        self.images[key] = data
        return key
    def camera(self,rgba,ids,solos):
        a = rgba[:,:,3:4].astype(float)/255
        i = ids.astype(np.uint32)
        colors = np.stack([(i*83)%256,(i*151+i//256)%256,(i*227+i//256)%256],axis=2).astype(np.uint8)
        packed = np.stack([i%256,i//256,np.zeros_like(i)],axis=2).astype(np.uint8)
        return dict(rgba=self.add(rgba),dark=self.add(np.rint(rgba[:,:,:3]*a+16*(1-a)).astype(np.uint8)),
                    light=self.add(np.rint(rgba[:,:,:3]*a+245*(1-a)).astype(np.uint8)),ids=self.add(colors),
                    indexMap=self.add(packed),
                    solos={n:self.add(img) for n,img in solos.items()})
    def write(self,path,summary):
        template = Path(__file__).with_name('report.html').read_text(encoding='utf-8')
        payload = json.dumps(dict(summary=summary,images=self.images,frames=self.frames),ensure_ascii=False).replace('<','\\u003c')
        path.parent.mkdir(exist_ok=True,parents=True)
        path.write_text(template.replace('/*PAYLOAD*/',payload),encoding='utf-8')


class Browser:
    def __init__(self,args,rig):
        self.proc = subprocess.Popen([args.node,str(Path(__file__).with_name('webgl_driver.mjs')),
                                      args.studio_url,args.rig],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                     text=True,encoding='utf-8')
        try:
            self.call(dict(op='init',rig=rig.data,atlases=[base64.b64encode(p.read_bytes()).decode() for p in rig.paths]))
        except BaseException:
            self.close()
            raise
    def call(self,msg):
        self.proc.stdin.write(json.dumps(msg)+'\n')
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise ValueError("WebGL adapter stopped; see stderr")
        ans = json.loads(line)
        if 'error' in ans:
            raise ValueError(ans['error'])
        return ans['result']
    def render(self,pose,view,wanted):
        images = self.call(dict(op='render',origin=view.origin.tolist(),size=view.size,scale=view.scale,
                                wanted=list(wanted)))
        def decode(data):
            with Image.open(io.BytesIO(base64.b64decode(data))) as im:
                return np.array(im.convert('RGBA'))
        codes = decode(images['ids']).astype(np.uint16)
        return decode(images['rgba']),codes[:,:,0]+256*codes[:,:,1],{n:decode(v) for n,v in images['solos'].items()}
    def close(self):
        self.proc.stdin.close()
        self.proc.wait()


def sweep(args,rig,profile):
    frames,fps = trajectory(rig,args)
    if not profile['zones'] and not profile['joints']:
        raise ValueError("Sweep requires at least one zone or joint")
    output = Path(args.out)
    if args.baseline and Path(args.baseline).resolve()==output.resolve():
        raise ValueError("Baseline and output directories must differ")
    fingerprint = hashlib.sha256(json.dumps([profile['cameras'],profile['zones'],profile['joints']],
                                            sort_keys=True).encode()).hexdigest()
    baseline = None
    if args.baseline:
        base = read_json(Path(args.baseline)/'summary.json')
        if (base['profileHash'],base['fps'],len(base['frames']),base['mode'])!=(fingerprint,fps,len(frames),args.mode):
            raise ValueError("Baseline cameras, rules or trajectory clock differ")
        baseline = [{r['id']:r for r in f['results']} for f in base['frames']]
    rules = profile['zones']+profile['joints']
    summary = dict(schemaVersion=1,renderer=args.renderer,mode=args.mode,fps=fps,profileHash=fingerprint,
                   layerIndex=rig.ids,frames=[],checks={},failingFrames=[],passed=True)
    review,rest = Review(),Pose(rig)
    browser = Browser(args,rig) if args.renderer=='webgl' else None
    try:
        for index,frame in enumerate(frames):
            if browser:
                frame = browser.call(dict(op='pose',frame=frame,time=index/fps,index=index))
            elif 'pose' in frame:
                raise ValueError("CPU trajectories require solved per-layer verts/offsets; Studio pose parameters require WebGL")
            pose = Pose(rig,frame)
            results,views,review_frame = [],{},{}
            for c in profile['cameras']:
                rules_here = [r for r in rules if r['cameraId']==c['id']]
                if not rules_here:
                    continue
                wanted = set()
                for r in rules_here:
                    if 'sideA' in r:
                        wanted.update([r['sideA']['layerId'],r['sideB']['layerId']])
                    else:
                        wanted.update([r['anchorLayerId'],*r.get('frontLayers',[]),*r.get('backLayers',[])])
                view = camera_view(pose,c)
                rgba,ids,solo = browser.render(pose,view,wanted) if browser else compose(pose,view,wanted)
                views[c['id']] = dict(origin=view.origin.tolist(),scale=view.scale,size=view.size)
                review_frame[c['id']] = review.camera(rgba,ids,solo)
                for r in rules_here:
                    result = (joint_result(r,pose,rest,view,rgba[:,:,3]) if 'sideA' in r else
                              zone_result(r,pose,view,rgba,ids,solo,baseline[index][r['id']] if baseline else None))
                    results.append(result)
                    check = summary['checks'].setdefault(r['id'],dict(type=result['type'],cameraId=c['id'],passed=True,
                                                                     failingFrames=[],worstFrame=index,worst=result))
                    if not result['passed']:
                        check['failingFrames'].append(index)
                        if check['passed'] or result['severity']>check['worst']['severity']:
                            check.update(worst=result,worstFrame=index)
                        check['passed'] = False
                    elif check['passed'] and result['severity']>check['worst']['severity']:
                        check.update(worst=result,worstFrame=index)
            if any(not r['passed'] for r in results):
                summary['failingFrames'].append(index)
            summary['frames'].append(dict(index=index,time=index/fps,label=frame.get('label',''),cameras=views,results=results))
            review.frames.append(review_frame)
    finally:
        if browser:
            browser.close()
    summary['passed'] = not summary['failingFrames']
    output.mkdir(exist_ok=True,parents=True)
    review.write(output/'report'/'index.html',summary)
    write_json(output/'summary.json',summary)
    return dict(passed=summary['passed'],frames=len(frames),failingFrames=summary['failingFrames'],out=str(output))
