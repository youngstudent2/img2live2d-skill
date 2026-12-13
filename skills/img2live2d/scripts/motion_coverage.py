"""Measure actual per-camera motion; never infer directed switches from clip order."""
import itertools
import math
from track_bridge import digest

AXES={'angleX':'yawDeg','angleY':'pitchDeg','angleZ':'rollDeg'}


def evaluate(summaries,spec,*,timing_only=False):
    gate=spec['qaGate']
    declared=spec['expressions']
    named=declared.get('names',[])
    count=declared.get('count',len(named))
    paired=gate.get('directedPairTransitions',False)
    if (not isinstance(named,list) or not all(isinstance(n,str) and n.strip() for n in named)
            or len(named)!=len(set(named)) or type(count)!=int or not 0<=count<=256
            or (named and count!=len(named)) or (paired and count<2)):
        raise ValueError('Expected unique preset names and a consistent count')
    if not summaries or any(not s.get('frames') for s in summaries):
        raise ValueError('No frame evidence')
    if spec.get('deliverables',{}).get('mode')=='cubism_psd_only':
        raise ValueError('PSD-only plans do not request motion coverage')
    cams=gate.get('cameras') or list(summaries[0]['frames'][0]['cameras'])
    if not isinstance(cams,list) or not cams or len(set(cams))!=len(cams):
        raise ValueError('Specify distinct camera IDs')
    fps=gate.get('fps') or summaries[0]['fps']
    hold=gate.get('minHoldFrames',2)
    if type(hold)!=int or hold<1 or not math.isfinite(fps) or fps<=0:
        raise ValueError('Expected a positive frame rate and hold duration')
    target=spec.get('motionRange',{})
    need={key:float(target[axis]) for key,axis in AXES.items() if target.get(axis,0)>0}
    if any(not math.isfinite(v) for v in need.values()):
        raise ValueError('Invalid angle target')
    if len(summaries)>1:
        for key in ('modelHash','rendererHash','profileHash'):
            if not summaries[0].get(key) or len({s[key] for s in summaries})!=1:
                raise ValueError(f'Incompatible or missing {key}. Use recordings from the same build.')
    issues=[]
    for clip,s in enumerate(summaries):
        if s['fps']!=fps:
            issues.append(f'clip {clip}: expected {fps} fps, got {s["fps"]}')
        if not s.get('rulesPassed',s['passed']) or s.get('failingFrames'):
            issues.append(f'clip {clip}: failing QA frames')
        if s.get('matchesRecording') is False:
            issues.append(f'clip {clip}: replay differs from recording')
        for i,f in enumerate(s['frames']):
            if f['index']!=i or f['time']!=i/s['fps'] or not f.get('motionHash'):
                raise ValueError(f'Incomplete frame evidence in clip {clip} at index {i}')
            # A free-standing coverage claim needs the recorded controls bound
            # to the swept frame. Studio also verifies the locked image pairs.
            if not timing_only and paired and f.get('input') and f.get('frameHash') != digest({'input':f['input']}):
                issues.append(f'clip {clip}: missing or changed recorded controls at frame {i}')
                break
    results={}
    observed=set()
    for cam in cams:
        seen, pairs, images, meshes=set(),set(),set(),set()
        ranges={k:[] for k in need}
        missing=0
        for s in summaries:
            # Only count sustained runs within one take. No bridging a camera dropout.
            previous=None
            for name,group in itertools.groupby(s['frames'],key=lambda f:(f.get('input') or {}).get('expression')):
                frames=list(group)
                if name is not None and (not isinstance(name,str) or not name.strip()):
                    raise ValueError('input.expression must name the selected preset')
                shots=[]
                for f in frames:
                    image=f['cameras'].get(cam,{}).get('imageHash')
                    if not image:
                        missing+=1
                        continue
                    shots.append((image,f['motionHash']))
                    images.add(image)
                    meshes.add(f['motionHash'])
                    inp=f.get('input') or {}
                    for k in need:
                        x=inp.get(k)
                        if type(x) in (int,float) and math.isfinite(x) and abs(x)<=180:
                            ranges[k].append((x,image,f['motionHash']))
                if not name or len(shots)<hold or len(shots)!=len(frames):
                    previous=None
                    continue
                seen.add(name)
                if previous is not None:
                    origin,image,mesh=previous
                    if name!=origin and any(pic!=image and m!=mesh for pic,m in shots):
                        pairs.add((origin,name))
                previous=(name,*shots[-1])
        observed.update(seen)
        issues_here=[]
        if missing:
            issues_here.append(f'{missing} missing camera frames')
        if min(len(images),len(meshes))<2:
            issues_here.append('no visible motion')
        if count and len(seen)!=count:
            issues_here.append(f'expected {count} presets, measured {len(seen)}')
        if named and set(named)!=seen:
            issues_here.append('preset list differs from plan')
        required=set(itertools.permutations(named or sorted(seen),2)) if paired else set()
        missing_pairs=sorted(required-pairs)
        if missing_pairs or (paired and len(pairs)!=count*(count-1)):
            issues_here.append('incomplete directed transitions')
        angles={}
        for key,samples in ranges.items():
            samples.sort(key=lambda s:s[0])
            goal=need[key]
            # Permit convergence up to one degree shy of the requested stop.
            limit=max(.95*goal,goal-1)
            ok=bool(samples and samples[0][0]<=-limit and samples[-1][0]>=limit and
                    any(a[1]!=b[1] and a[2]!=b[2] for a in samples if a[0]<=-limit
                        for b in reversed(samples) if b[0]>=limit))
            angles[key]=dict(target=goal,observed=[samples[0][0],samples[-1][0]] if samples else [],passed=ok)
            if not ok:
                issues_here.append('missing opposite extremes or identical output: '+key)
        results[cam]=dict(passed=not issues_here,issues=issues_here,presets=sorted(seen),
                          missingPresets=sorted(set(named)-seen),missingFrames=missing,
                          distinctImages=len(images),observedPairs=len(pairs),missingPairs=missing_pairs,
                          pairs=sorted(pairs),angles=angles)
    if any(set(r['presets'])!=observed for r in results.values()):
        issues.append('camera preset sets differ')
    if paired and (gate.get('transitionsPerCamera',count*(count-1))!=count*(count-1)
                   or gate.get('totalTransitions',len(cams)*count*(count-1))!=len(cams)*count*(count-1)):
        raise ValueError('Plan transition counts disagree with cameras or presets')
    complete=all(c['passed'] for c in results.values()) and not issues
    return dict(schemaVersion=1,passed=complete,issues=issues,clips=len(summaries),fps=fps,
                scope='timing-only' if timing_only else 'recorded-controls',expressionPixelsVerified=False,
                frames=sum(len(s['frames']) for s in summaries),minHoldFrames=hold,
                expectedPresetCount=count,expectedPairsPerCamera=count*(count-1) if paired else 0,
                cameras=results,angleEvidence='recorded input plus distinct rendered frames')
