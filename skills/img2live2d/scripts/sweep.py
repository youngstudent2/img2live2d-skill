"""Fixed-clock sweep. All component coordinates are in native camera pixels."""
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image

from artmesh import Pose, bind_uv, camera_view, compose, cross, poly_mask, read_json, write_json
from inspect_layers import components
from track_bridge import StudioSolver, checksum, digest, is_studio, profile_hash, renderer_hash, studio_inputs


def motion_hash(pose):
    """Hash effective draw order, solved geometry and opacity, not labels or unused controls."""
    h = hashlib.sha256()
    for name in pose.order:
        visible, opacity = pose.state(name)
        if type(visible) is not bool or type(opacity) not in (int,float) or not np.isfinite(opacity):
            raise ValueError(f"Invalid visibility or opacity on {name}")
        effective_alpha = round(255 * min(1, opacity))
        if not visible or effective_alpha <= 0 or not len(pose.rig.tris[name]):
            continue
        if not np.isfinite(pose.pos[name]).all():
            raise ValueError(f"Non-finite geometry on {name}")
        h.update(json.dumps([name, effective_alpha]).encode())
        # Quantize sub-pixel solver noise and canonicalize signed zero.
        vertices = np.rint(pose.pos[name] * 10000).astype('<i8')
        h.update(vertices.tobytes())
    return h.hexdigest()


def trajectory(rig,args,studio=None):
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
    if not isinstance(track, dict) or not isinstance(track.get('frames'), list):
        raise ValueError("Expected a frames array")
    frames = track['frames']
    fps = track.get('fps',30)
    if not frames or type(fps) not in (int,float) or not np.isfinite(fps) or fps<=0:
        raise ValueError("Empty or invalid fixed-clock trajectory")
    count = track.get('frameCount', len(frames))
    if type(count) is not int or count != len(frames):
        raise ValueError("Trajectory frameCount does not match the number of frames")
    inputs = track.get('inputs')
    if 'inputs' in track and (not isinstance(inputs,list) or len(inputs)!=count or
                              any(not isinstance(x,dict) or not x for x in inputs)):
        raise ValueError("Expected one non-empty input object per frame")
    if any(not isinstance(f,dict) for f in frames):
        raise ValueError("Missing or invalid trajectory frame")
    studio_track = is_studio(track)
    if studio_track:
        source = getattr(args,'source_trajectory',path)
        inputs, expected, meta = studio_inputs(track,source,args.rig)
        if studio is not None:
            studio.update(expected=expected,meta=meta)
    indexed = any('index' in f for f in frames)
    timed = any('time' in f for f in frames)
    actions = []
    # Strip optional capture metadata on copies; recording callers may reuse the source.
    frames = [dict(f) for f in frames]
    for i, frame in enumerate(frames):
        if indexed and (type(frame.get('index')) is not int or frame['index'] != i):
            raise ValueError(f"Missing or out-of-order trajectory frame at index {i}")
        if timed and (type(frame.get('time')) not in (int,float) or
                      not np.isclose(frame['time'],i/fps,rtol=0,atol=1e-6)):
            raise ValueError(f"Discontinuous fixed-clock timestamp at frame {i}")
        # The renderer only receives pose data. Clock metadata is validated above.
        frame.pop('index',None)
        frame.pop('time',None)
        if 'pose' in frame and (not isinstance(frame['pose'],dict) or not frame['pose'] or
                                'order' in frame or 'layers' in frame):
            raise ValueError(f"Expected either pose controls or solved layers at frame {i}")
        # A recorded controller input is independent of the model under test. For old
        # mesh-only trajectories the ordered mesh instructions themselves are the inputs.
        if studio_track:
            action = {'input': inputs[i]}
        elif inputs is not None:
            pose=frame.get('pose',{})
            if any(inputs[i][k]!=pose[k] for k in inputs[i].keys() & pose.keys()):
                raise ValueError(f"Recorded controls disagree with pose at frame {i}")
            inputs[i]={**inputs[i],**pose}
            action = {'input': inputs[i]}
        elif 'pose' in frame:
            action = {'input':frame['pose']}
        else:
            action = {k:frame[k] for k in ('layers','order') if k in frame}
        actions.append(digest(action))
    if args.mode=='transitions' and len(set(actions)) < 2:
        raise ValueError("Transitions require changing actions, not just frame labels")
    return frames,float(fps),inputs,actions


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


def joint_side(j, side, pose, solo, xy, world, previous, index):
    """Probe this layer alone so the other half of a joint cannot fill in missing art."""
    anchor = j['side'+side]
    name = anchor['layerId']
    visible, opacity = pose.state(name)
    x,y = np.floor(xy).astype(int)
    radius = j.get('probeRadiusPx',2)
    patch = solo[max(0,y-radius):y+radius+1,max(0,x-radius):x+radius+1,3]
    pixels = int((patch>=j.get('minSideAlpha',26)).sum())
    peak = int(patch.max())
    # A rotating triangle keeps its area. Its square root measures linear scale
    # without mistaking a rotation for a sudden change in size.
    if 'triIndex' in anchor:
        tri = pose.rig.tris[name][anchor['triIndex']]
    else:
        tri,_ = bind_uv(pose.rig,name,tuple(anchor['localUV']))
    a,b,c = pose.pos[name][tri]
    scale = float(np.sqrt(abs(cross(b-a,c-a))*.5))
    missing = not visible or opacity<=0 or pixels<j.get('minSidePixels',1)
    reason = next((e['reason'] for e in j.get('allowHidden',())
                   if e['side']==side and index in e['frames']), None) if missing else None
    failures = []
    if missing and not reason:
        failures.append('hidden' if not visible else 'transparent' if not peak else 'insufficientPixels')
    state = dict(layerId=name,world=world.tolist(),visible=bool(visible),opacity=float(opacity),
                 pixels=pixels,peakAlpha=peak,scale=scale,missing=missing,exemption=reason,failures=failures)
    if previous and not missing and not previous['missing']:
        old = previous['scale']
        state['stepPx'] = float(np.linalg.norm(world-previous['world']))
        state['scaleChange'] = abs(scale-old)/max(scale,old) if scale or old else 0.
        state['alphaChange'] = abs(peak-previous['peakAlpha'])
        for metric,limit in [('stepPx','maxStepPx'),('scaleChange','maxScaleChange'),
                             ('alphaChange','maxAlphaChange')]:
            if limit in j and state[metric] > j[limit]+1e-8:
                failures.append(metric)
    return state


def joint_result(j,pose,rest,view,alpha,solos,index,previous):
    def ends(p):
        return np.array([p.anchor(a['layerId'],a) for a in (j['sideA'],j['sideB'])])
    rest_d = np.linalg.norm(np.diff(ends(rest),axis=0))
    world = ends(pose)
    cur_d = np.linalg.norm(np.diff(world,axis=0))
    error = float(abs(cur_d-rest_d))
    screen = view.screen(world)
    if not np.isfinite(screen).all() or (screen<0).any() or (screen>=view.size).any():
        raise ValueError("Joint outside camera: "+j['id'])
    a,b = screen
    coords = np.unique(np.floor(np.linspace(a,b,max(2,int(np.ceil(np.linalg.norm(a-b)*2))+1))).astype(int),axis=0)
    sides = {}
    for i,side in enumerate('AB'):
        solo = solos[j['side'+side]['layerId']]
        sides[side] = joint_side(j,side,pose,solo,screen[i],world[i],previous.get(side),index)
    failures = [side+'.'+cause for side,s in sides.items() for cause in s['failures']]
    # A pairwise test is meaningless while an endpoint is intentionally absent.
    # The other endpoint still has to satisfy every visibility and movement limit.
    exempt = any(s['exemption'] for s in sides.values())
    gaps = 0
    if not exempt:
        if error>j['maxSeparationPx']+1e-8:
            failures.append('separation')
        if j.get('checkGap'):
            y,x = coords[:,1],coords[:,0]
            support = np.maximum(solos[sides['A']['layerId']][y,x,3],solos[sides['B']['layerId']][y,x,3])
            gaps = int(((alpha[y,x]<224)|(support<j.get('minSideAlpha',26))).sum())
            if gaps:
                failures.append('gap')
    return dict(id=j['id'],type='joint',label=j['label'],cameraId=j['cameraId'],
                layerIds=[j['sideA']['layerId'],j['sideB']['layerId']],world=world.tolist(),
                bbox=[*coords.min(0).tolist(),*(coords.max(0)+1).tolist()],restDistPx=float(rest_d),
                distancePx=float(cur_d),separationPx=error,gapPixels=gaps,sides=sides,
                pairExempt=exempt,failures=failures,severity=max(0 if exempt else error,gaps,len(failures)),
                passed=not failures)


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


def sweep(args,rig,profile,*,capture=None,model_hash=None,finish=None):
    studio = {}
    frames,fps,inputs,actions = trajectory(rig,args,studio)
    compact = getattr(args,'compact',False)
    if not profile['zones'] and not profile['joints']:
        raise ValueError("Sweep requires at least one zone or joint")
    for joint in profile['joints']:
        for spec in joint.get('allowHidden',()):
            if max(spec['frames']) >= len(frames):
                raise ValueError(f"Hidden-frame exemption outside trajectory: {joint['id']}")
    output = Path(args.out)
    if args.baseline and Path(args.baseline).resolve()==output.resolve():
        raise ValueError("Baseline and output directories must differ")
    fingerprint = profile_hash(profile)
    trajectory_id = digest([fps,args.mode,actions])
    renderer_id = renderer_hash(args.renderer)
    baseline = None
    require_motion = args.mode=='transitions'
    if args.baseline:
        base = read_json(Path(args.baseline)/'summary.json')
        if (base['profileHash'],base['fps'],len(base['frames']),base['mode'])!=(fingerprint,fps,len(frames),args.mode):
            raise ValueError("Baseline cameras, rules or trajectory clock differ")
        if base.get('renderer')!=args.renderer or base.get('rendererHash')!=renderer_id:
            raise ValueError("Baseline renderer differs or lacks identity; regenerate the baseline")
        if base.get('trajectoryHash')!=trajectory_id:
            raise ValueError("Baseline actions differ or lack a trajectory fingerprint")
        for i,f in enumerate(base['frames']):
            if (f.get('index')!=i or f.get('time')!=i/fps or f.get('frameHash')!=actions[i]
                    or not f.get('motionHash')):
                raise ValueError(f"Missing or incompatible baseline evidence at frame {i}")
        require_motion |= len({f['motionHash'] for f in base['frames']})>1
        baseline = [{r['id']:r for r in f['results']} for f in base['frames']]
    rules = profile['zones']+profile['joints']
    summary = dict(schemaVersion=1,renderer=args.renderer,mode=args.mode,fps=fps,profileHash=fingerprint,
                   rendererHash=renderer_id,trajectoryHash=trajectory_id,
                   traceHash=digest([fps,actions]),compact=compact,
                   layerIndex=rig.ids,frames=[],checks={},failingFrames=[],passed=True)
    if studio:
        summary['studioTrack'] = dict(studio['meta'],profileSha256=checksum(Path(args.profile)))
    if model_hash:
        summary['modelHash'] = model_hash
    review,rest = Review(),Pose(rig)
    previous_sides = {}
    browser = Browser(args,rig) if args.renderer=='webgl' else None
    solver = None
    try:
        if studio:
            solver = StudioSolver(args.node,args.rig,studio['meta'],studio['expected'])
        for index,frame in enumerate(frames):
            controls = inputs[index] if inputs is not None else frame.get('pose')
            if solver:
                frame, studio_motion = solver.solve(frame,index)
            if browser and compact and 'layers' in frame:
                browser.call(dict(op='upload-solved',frame=frame))
            elif browser:
                frame = browser.call(dict(op='pose',frame=frame,time=index/fps,index=index))
            elif 'pose' in frame:
                raise ValueError("CPU trajectories require solved per-layer verts/offsets; Studio pose parameters require WebGL")
            pose = Pose(rig,frame)
            if capture is not None:
                capture(index, frame, controls, fps)
            motion = motion_hash(pose)
            results,views,review_frame = [],{},{}
            for c in profile['cameras']:
                rules_here = [r for r in rules if r['cameraId']==c['id']]
                if not rules_here and not model_hash and not studio:
                    continue
                wanted = set()
                for r in rules_here:
                    if 'sideA' in r:
                        wanted.update([r['sideA']['layerId'],r['sideB']['layerId']])
                    else:
                        if not compact:
                            wanted.add(r['anchorLayerId'])
                        wanted.update([*r.get('frontLayers',[]),*r.get('backLayers',[])])
                view = camera_view(pose,c)
                rgba,ids,solo = browser.render(pose,view,wanted) if browser else compose(pose,view,wanted)
                views[c['id']] = dict(origin=view.origin.tolist(),scale=view.scale,size=view.size,
                                      imageHash=hashlib.sha256(rgba.tobytes()).hexdigest())
                if not compact:
                    review_frame[c['id']] = review.camera(rgba,ids,solo)
                for r in rules_here:
                    if 'sideA' in r:
                        result = joint_result(r,pose,rest,view,rgba[:,:,3],solo,index,previous_sides.get(r['id'],{}))
                        previous_sides[r['id']] = result['sides']
                    else:
                        result = zone_result(r,pose,view,rgba,ids,solo,baseline[index][r['id']] if baseline else None)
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
            evidence = dict(index=index,time=index/fps,label=frame.get('label',''),cameras=views,
                            results=results,frameHash=actions[index],motionHash=motion)
            if controls is not None:
                evidence['input'] = controls
            if solver:
                evidence['studioMotionHash'] = studio_motion
            summary['frames'].append(evidence)
            if not compact:
                review.frames.append(review_frame)
    finally:
        if solver:
            solver.close()
        if browser:
            browser.close()
    summary['distinctMotionFrames'] = len({f['motionHash'] for f in summary['frames']})
    if require_motion and summary['distinctMotionFrames']<2:
        raise ValueError("Expected motion but all solved frames are static")
    summary['passed'] = not summary['failingFrames']
    output.mkdir(exist_ok=True,parents=True)
    if finish:
        finish(summary)
    if not compact:
        review.write(output/'report'/'index.html',summary)
    write_json(output/'summary.json',summary)
    result = dict(passed=summary['passed'],frames=len(frames),failingFrames=summary['failingFrames'],
                  out=str(output), traceHash=summary['traceHash'])
    if studio:
        result['studioTrack'] = summary['studioTrack']
    return result
