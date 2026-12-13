"""Reconcile Studio recordings with solved sweeps. Imported by the gate without PIL."""
from hashlib import sha256
import json
import math
from pathlib import Path
import subprocess

FORMAT = "img2live2d-studio-track/2"
UNITS = {"inputAngles": "degrees", "poseAngles": "normalized"}
ANGLE = {"angleX": "yawDeg", "angleY": "pitchDeg", "angleZ": "rollDeg"}
CAMERAS = ["close-up", "full-body"]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_bytes())


def checksum(path):
    h = sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def digest(obj):
    return sha256(json.dumps(obj, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def renderer_hash(renderer):
    # Exclude artwork so comparisons can detect changes to it.
    files = ['artmesh.py']
    if renderer == 'webgl':
        files += ['webgl_driver.mjs', 'sweep_browser.js']
    return digest([renderer, *[Path(__file__).with_name(f).read_text(encoding='utf-8') for f in files]])


def profile_hash(profile):
    rules = [profile['cameras'], profile['zones'], profile['joints']]
    return sha256(json.dumps(rules, sort_keys=True).encode()).hexdigest()


def is_studio(track):
    if 'format' in track and str(track['format']).startswith('img2live2d-studio-track/'):
        require(track['format'] == FORMAT, "Unsupported Studio trajectory format")
        return True
    # Old Studio captures have a normalized pose *and* a second array of degree
    # inputs. A generic solved/pose track must keep its existing units and API.
    frames = track.get('frames')
    if not frames or not track.get('inputs') or not isinstance(frames[0], dict):
        return False
    pose = frames[0].get('pose')
    return (isinstance(pose, dict) and 'expression' in pose and 'label' in frames[0]
            and ANGLE.keys() <= pose.keys() and 'lagX' in pose and 'lagY' in pose)


def fixed_clock(row, index, fps, source):
    require(isinstance(row,dict) and type(row.get('index')) is int and row['index'] == index,
            f"Missing or out-of-order {source} frame at index {index}")
    require(type(row.get('time')) in (float,int) and
            math.isclose(row['time'],index/fps,abs_tol=1e-6,rel_tol=0),
            f"Discontinuous fixed-clock timestamp at {source} frame {index}")


def _build_identity(file, rig):
    manifest = file.with_name('studio-build.json')
    doc = read(manifest)
    require(doc.get('format') == 'img2live2d-web/1', "Use the Studio build manifest")
    assets = ['rig.json','binding.js','studio.js',*[a if isinstance(a,str) else a['file'] for a in rig['atlases']]]
    require(file.name == 'rig.json', "Studio trajectory requires the generated web/rig.json")
    hashes = {}
    for name in assets:
        path = file.parent/name
        require(path.resolve().is_relative_to(file.parent.resolve()) and not path.is_symlink(),
                f"Invalid Studio asset {name}")
        hashes[name] = checksum(path)
        require(hashes[name] == doc['files'].get(name), f"Studio asset changed: {name}")
    return dict(buildSha256=checksum(manifest),rigSha256=hashes['rig.json'],bindingSha256=hashes['binding.js'])


def studio_inputs(track, source, rig_path):
    """Validate the capture before solving. Keep physical input and normalized pose separate."""
    file,source = Path(rig_path), Path(source)
    rig = read(file)
    strict = track.get('format') == FORMAT
    frames,inputs,fps = track['frames'],track['inputs'],track.get('fps')
    count = len(frames)
    require(count and type(fps) is int and 1 <= fps <= 120, 'Studio recording has invalid fps or no frames')
    require(isinstance(inputs,list) and len(inputs)==count, 'Expected one Studio input per frame')
    require('units' not in track or track['units']==UNITS, 'Unexpected Studio trajectory units')
    identity = _build_identity(file, rig)
    limits = dict(yawDeg=15,pitchDeg=12,rollDeg=12)  # defaults from generated Studio
    limits.update(rig.get('motionRange',{}))
    if strict:
        require(track.get('units') == UNITS and track.get('range') == limits,
                'Studio trajectory units or motion range mismatch')
        require(type(track.get('frameCount')) is int and track['frameCount']==count, 'Studio frameCount mismatch')
        require(track.get('cameras') == CAMERAS, 'Expected both Studio cameras')
        for k in ('rigSha256','buildSha256'):
            require(track.get(k) == identity[k], f"Studio trajectory {k} mismatch")
    sibling = source.with_name("frames.json")
    recording = read(sibling) if strict or sibling.exists() else None
    hashes = []
    if recording is not None:
        require(isinstance(recording,dict) and set(recording) == set(CAMERAS),
                "Missing Studio camera recording")
        for cam in CAMERAS:
            require(isinstance(recording[cam],list) and len(recording[cam]) == count,
                    f"Studio camera {cam} frameCount mismatch")
    adjacent = source.with_name("summary.json")
    if adjacent.is_file():
        audit = read(adjacent)
        if audit.get('command') == 'motion-audit':
            require(audit.get('scope',{}).get('fps') == fps, "Studio trajectory fps mismatch")
            for k in ('rigSha256','buildSha256'):
                require(audit.get(k)==identity[k],f"Studio recording {k} mismatch")
    controls = []
    for i,(frame,inp) in enumerate(zip(frames,inputs)):
        if strict or 'time' in frame or 'index' in frame:
            fixed_clock(frame,i,fps,'trajectory')
        pose = frame.get('pose')
        require(isinstance(pose,dict) and isinstance(inp,dict) and set(frame) <= {'pose','label','time','index'},
                f'Invalid Studio pose at frame {i}')
        require(isinstance(inp.get('expression'),str) and inp['expression'] and
                inp['expression']==pose.get('expression')==frame.get('label'),
                f'Studio expression differs at frame {i}')
        require('normalized' not in inp, f"Ambiguous Studio input at frame {i}")
        for angle,axis in ANGLE.items():
            x,y = pose.get(angle),inp.get(angle)
            require(all(type(v) in (int,float) and math.isfinite(v) for v in (x,y,limits[axis]))
                    and abs(x)<=1 and limits[axis]>0 and
                    math.isclose(x*limits[axis],y,abs_tol=1e-6,rel_tol=0),
                    f'Recorded {angle} degrees disagree with normalized pose at frame {i}')
        for k in (pose.keys() & inp.keys())-ANGLE.keys():
            require(inp[k]==pose[k],f'Recorded {k} disagrees with pose at frame {i}')
        value = dict(inp,normalized=pose)
        if recording is not None:
            for cam in CAMERAS:
                row = recording[cam][i]
                fixed_clock(row,i,fps,cam)
                require(row.get('input')==inp and row.get('normalized')==pose,
                        f'Studio trajectory disagrees with {cam} at frame {i}')
                require(row.get('motionHash') and row.get('imageHash') and row.get('fileSha256'),
                        f'Missing camera evidence at {cam} frame {i}')
                if cam==CAMERAS[0]:
                    hashes.append(row['motionHash'])
                    value['pointer']=row.get('pointer')
                else:
                    require(hashes[i]==row['motionHash'] and row.get('pointer')==value['pointer'],
                            f'Studio camera pose or pointer mismatch at frame {i}')
        controls.append(value)
    frame_sha = checksum(sibling) if recording is not None else None
    if strict:
        require(track.get('framesSha256')==frame_sha,'Studio frames.json digest mismatch')
    meta = dict(**identity, format=FORMAT if strict else 'legacy', units=UNITS, fps=fps, frameCount=count,
                complete=strict, framesSha256=frame_sha, sourceSha256=checksum(source),
                cameras=CAMERAS if recording is not None else [])
    if not strict:
        meta["warning"] = "Legacy Studio track: inferred units and no recorded capture identity. Diagnostic only."
    return controls,hashes,meta


class StudioSolver:
    """Stream one solved mesh at a time to bound memory on large takes."""
    def __init__(self,node,rig,identity,expected):
        self.expected = expected
        self.proc = subprocess.Popen([node,str(Path(__file__).with_name('track_solver.mjs')),
                                      str(rig),identity['rigSha256']],
                                     stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf-8')

    def solve(self,frame,index):
        self.proc.stdin.write(json.dumps(frame['pose'],allow_nan=False)+'\n')
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise ValueError(f"Studio solver stopped at frame {index}, check binding.js")
        response = json.loads(line)
        if self.expected:
            require(self.expected[index]==response['motion'], f"Studio mesh differs at frame {index}")
        return dict(response['frame'],label=frame['label']),response['motion']

    def close(self):
        self.proc.stdin.close()
        self.proc.stdout.close()
        self.proc.wait()


def validate_sweep(project, qa, summary):
    """Require a complete, same-build replay of both Studio cameras at delivery."""
    project,qa = Path(project),Path(qa)
    source = qa/'motion-audit'/'trajectory.json'
    track = read(source)
    require(isinstance(track,dict) and track.get('format')==FORMAT,
            "Missing Studio track v2. Legacy tracks are diagnostic only, rerun motion-audit")
    controls,expected,meta = studio_inputs(track,source,project/'web'/'rig.json')
    profile_path = project/'qa_profile.json'
    profile = read(profile_path)
    meta['profileSha256'] = checksum(profile_path)
    require(summary.get('studioTrack') == meta, "Stale or incomplete Studio sweep evidence")
    require(summary.get('passed') is True and summary.get('failingFrames') == [],
            "Studio sweep has failed frames")
    renderer = summary.get('renderer')
    require(renderer in ('webgl','cpu') and summary.get('rendererHash')==renderer_hash(renderer)
            and summary.get('profileHash')==profile_hash(profile),
            'Stale Studio sweep renderer or profile')
    require(summary.get('mode')=='transitions' and summary.get('fps')==meta['fps'] and
            len(summary.get('frames',[])) == meta['frameCount'], "Studio sweep clock or mode mismatch")
    camera_ids = {c['id'] for c in profile['cameras']}
    require(set(CAMERAS) <= camera_ids, "Sweep profile must include close-up and full-body")
    rules = {r['id']:(r['cameraId'],r.get('type','joint')) for r in
             [*profile.get('zones',[]),*profile.get('joints',[])]}
    require(set(CAMERAS) <= {camera for camera,_ in rules.values()},
            "Sweep rules must measure both Studio cameras")
    require(set(summary.get('checks',{})) == set(rules) and all(
        c.get('passed') is True for c in summary['checks'].values()), "Missing or failed sweep checks")
    signatures = []
    motions = set()
    seen_images = {cam:set() for cam in CAMERAS}
    for i,row in enumerate(summary['frames']):
        fixed_clock(row,i,meta['fps'],'sweep')
        action = digest({'input': controls[i]})
        require(row.get('input')==controls[i] and row.get('frameHash')==action,
                f'Studio sweep inputs differ at frame {i}')
        require(row.get('studioMotionHash')==expected[i] and row.get('motionHash'),
                f'Studio sweep solved pose differs at frame {i}')
        cameras = row.get('cameras',{})
        require(set(cameras)==camera_ids and all(c.get('imageHash') for c in cameras.values()),
                f'Studio sweep camera missing at frame {i}')
        for cam in CAMERAS:
            seen_images[cam].add(cameras[cam]['imageHash'])
        results = row.get('results',[])
        require(len(results)==len(rules) and
                {r['id']:(r['cameraId'],r['type']) for r in results if r.get('passed') is True}==rules,
                f'Missing or failed Studio sweep rule at frame {i}')
        signatures.append(action)
        motions.add(row['motionHash'])
    require(len(motions)>1 and summary.get('distinctMotionFrames')==len(motions)
            and all(len(values)>1 for values in seen_images.values()), "Studio sweep has no visible motion")
    trace = digest([float(meta['fps']), signatures])
    require(summary.get('traceHash') == trace and
            summary.get('trajectoryHash')==digest([float(meta['fps']),summary['mode'],signatures]),
            'Studio sweep trajectory digest mismatch')
    return trace
