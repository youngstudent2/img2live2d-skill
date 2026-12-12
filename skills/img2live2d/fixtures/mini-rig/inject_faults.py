"""Exercise public CLI exits and machine-readable evidence in isolated temp directories."""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import numpy as np
    from PIL import Image
except ImportError as exc:
    print(f'QA dependency unavailable ({exc}). Run python -m pip install -r requirements.txt '
          'in the installed skill folder, then run doctor.',file=sys.stderr)
    sys.exit(2)
from build_mini_rig import build, dump, SPLITS

HERE = Path(__file__).resolve().parent
SCRIPTS = HERE.parents[1]/'scripts'
sys.path.insert(0,str(SCRIPTS))
from artmesh import Rig, Pose, View, compose, raster, read_json


def require(ok,message):
    if not ok:
        raise AssertionError(message)


def atlas_patch(folder,name,rect,source=None):
    rig = read_json(folder/'rig_v3.json')
    def box(layer):
        l = next(l for l in rig['layers'] if l['id']==layer)
        u,v = l['mesh']['uvs'][:2]
        x,y = l['bbox'][:2]
        return tuple(round(val+off) for val,off in zip(rect,[u*im.width-x,v*im.height-y]*2))
    with Image.open(folder/'atlas_0.png') as atlas:
        im = atlas.copy()
    tile = im.crop(box(source)) if source else (0,0,0,0)
    im.paste(tile,box(name))
    im.save(folder/'atlas_0.png')


def render(folder):
    rig = Rig(folder/'rig_v3.json')
    return compose(Pose(rig),View([0,0],rig.size))[0]


def run_all(work,node):
    clean = work/'control'
    build(clean)
    # Check the shipped fixture, not only this run's generator.
    for filename in ('rig_v3.json','qa_profile.json','trajectory.json'):
        require(read_json(clean/filename)==read_json(HERE/filename),'Stale bundled '+filename)
    for filename in ('atlas_0.png','master.png'):
        require(np.array_equal(np.array(Image.open(clean/filename)),np.array(Image.open(HERE/filename))),'Stale bundled '+filename)
    def copy(name):
        return Path(shutil.copytree(clean,work/name))
    def cli(folder,cmd,options,expected):
        args = [node,str(SCRIPTS/'l2d.mjs'),cmd,'--rig',str(folder/'rig_v3.json'),
                '--profile',str(folder/'qa_profile.json'),*map(str,options)]
        p = subprocess.run(args,capture_output=True,text=True,encoding='utf-8')
        require(p.returncode==expected,f'{folder.name}: expected exit {expected}, got {p.returncode}: {p.stderr} {p.stdout[:700]}')
        return json.loads(p.stdout)
    def check(folder,expected=0,base=None):
        out = work/(folder.name+'-report')
        cli(folder,'sweep',['--out',out]+(['--baseline',base] if base else []),expected)
        r = read_json(out/'summary.json')
        require((out/'report'/'index.html').stat().st_size>1000,'Review report missing')
        return r
    def inspect(folder,expected=0):
        return cli(folder,'inspect',['--ownership'],expected)
    def control():
        require(inspect(clean)['passed'],'Ownership control')
        require(not cli(clean,'inspect',['--outliers'],0)['findings'],'Detached islands on control')
        s = check(clean)
        require(len(s['frames'])==28 and s['passed'],'Incomplete clean sweep')
        require(np.array_equal(render(clean),np.array(Image.open(clean/'master.png'))),'Independent master mismatch')
        rig = Rig(clean/'rig_v3.json')
        pose = Pose(rig,{'layers':{'waist_belt':{'offset':[3,-2]}}})
        bary = {'triIndex':0,'bary':[.25,.5,.25]}
        pinned = pose.anchor('waist_belt',bary)
        require(np.allclose(pinned,pose.anchor('waist_belt',[.75,.25])),'Barycentric and local-UV anchors disagree')
        # Remove one triangle: interpolating across the whole bbox would incorrectly retain it.
        rig.tris['waist_belt'] = rig.tris['waist_belt'][:1]
        image = raster(pose,'waist_belt',View([7,21],[52,11]))
        require(image[1,45,3]==255 and image[9,3,3]==0,'Missing CDT triangle filled')
        loose = work/'aligned plates'
        loose.mkdir()
        image = Image.new('RGBA',(64,64))
        image.paste((23,45,67,255),(2,2,40,40))
        image.paste((70,80,90,255),(51,53,56,58))
        image.save(loose/'布料.png')
        for options,expected in ((['--pixel','52,54'],0),(['--outliers'],1)):
            p = subprocess.run([node,str(SCRIPTS/'l2d.mjs'),'inspect','--layers-dir',str(loose),*options],
                               capture_output=True,text=True,encoding='utf-8')
            require(p.returncode==expected,p.stderr)
            res = json.loads(p.stdout)
            if expected:
                f, = res['findings']
                require((f['areaPx'],f['bbox'])==(25,[51,53,56,58]),'Loose island coordinates')
            else:
                require(res['stack'][0]['layerId']=='布料','Unicode layer ID')
        return 'ownership + outliers + sweep pass; 28/28 frames'
    def stolen():
        folder = copy('stolen')
        rect = (97,30,101,34)
        atlas_patch(folder,'bow_long_tail',rect,'cardigan_flap')
        atlas_patch(folder,'cardigan_flap',rect)
        before,after = render(clean),render(folder)
        mae = np.abs(before.astype(int)-after).mean()
        require(mae==0 and np.array_equal(before[:,:,3],after[:,:,3]),'Resting RGBA changed')
        hits = inspect(folder,1)['findings']
        require([(x['kind'],x['layerId'],x['pixelCount'],x['bbox']) for x in hits]==[
            ('stolen','bow_long_tail',16,list(rect))],str(hits))
        # Separate negative control for the other direction of ownership.
        residue = copy('residue')
        atlas_patch(residue,'cardigan_flap',(81,30,85,34),'bow_long_tail')
        hits = inspect(residue,1)['findings']
        require([(x['kind'],x['layerId'],x['pixelCount'],x['bbox']) for x in hits]==[
            ('residue','cardigan_flap',16,[81,30,85,34])],str(hits))
        return 'RGBA MAE 0.0; alpha identical; 16 stolen bow_long_tail, 16 residue cardigan_flap'
    def rebound():
        folder = copy('rebound')
        t = read_json(folder/'trajectory.json')
        for i,dx in zip(SPLITS,[9,12]):
            t['frames'][i]['layers']['tail_tip']['offset'] = [dx,0]
        dump(folder,'trajectory.json',t)
        s = check(folder,1)
        j = s['checks']['tail-seam']
        require(s['failingFrames']==j['failingFrames']==SPLITS and j['worstFrame']==15,str(j))
        for i in (0,-1):
            joint = next(r for r in s['frames'][i]['results'] if r['type']=='joint')
            require(joint['separationPx']==0,'Endpoint drift')
        return f'only frames {SPLITS}; endpoints 0.0px; worst #{j["worstFrame"]} {j["worst"]["separationPx"]:.1f}px'
    def holes():
        left,right = copy('left'),copy('right')
        for folder,x in ((left,12),(right,42)):
            for n in ('shirt_hem','waist_belt'):
                atlas_patch(folder,n,(x,23,x+4,27))
            profile = read_json(folder/'qa_profile.json')
            profile['zones'][0].update(maxGapAreaPx=16,maxGapWidthPx=4)
            dump(folder,'qa_profile.json',profile)
        old = check(left)['checks']['hem-seam']['worst']
        require(check(right)['passed'],'Absolute budget should admit candidate')
        s = check(right,1,work/'left-report')
        new = s['checks']['hem-seam']['worst']
        require(old['gapAreaPx']==new['gapAreaPx']==16,'Area mismatch')
        c = new['newOrShifted'][0]
        require(c['bbox']==[40,29,44,33] and c['centroid']==[42,31],str(c))
        return f'16px -> 16px; new camera bbox {c["bbox"]}, centroid {c["centroid"]}'
    def hair():
        folder = copy('hair')
        atlas_patch(folder,'hair_back_fill',(29,83,33,87))
        r = check(folder,1)['checks']
        require({k for k,v in r.items() if not v['passed']}=={'lock-seam'},'4a incorrect rules')
        shutil.copyfile(clean/'atlas_0.png',folder/'atlas_0.png')
        require(check(folder)['passed'],'4b repair')
        with Image.open(folder/'atlas_0.png') as atlas:
            im = atlas.copy()
        # Reuse generated back-lock pixels exactly adjacent to the slit.
        i = 5
        ax,ay = 64*(i%4)+2,64*(i//4)+2
        im.paste(im.crop((ax+20,ay+5,ax+26,ay+29)),(ax+28,ay+5))
        im.save(folder/'atlas_0.png')
        r = check(folder,1)['checks']
        require({k for k,v in r.items() if not v['passed']}=={'natural-slit'},'4c incorrect rules')
        return f'4a cover fails (16px), slit passes; 4b passes; 4c slit fails ({r["natural-slit"]["worst"]["intrusionPx"]}px)'
    def stacking():
        folder = copy('order')
        rig = read_json(folder/'rig_v3.json')
        layers = rig['layers']
        short = next(l for l in layers if l['id']=='bow_short_loop')
        layers.remove(short)
        layers.insert(next(i for i,l in enumerate(layers) if l['id']=='bow_long_tail'),short)
        dump(folder,'rig_v3.json',rig)
        r = check(folder,1)['checks']
        require({k for k,v in r.items() if not v['passed']}=={'short-loop'},'Interlaced order not distinguished')
        return f'short-loop fails ({r["short-loop"]["worst"]["wrongPx"]}px), long-tail passes'
    failed = 0
    for i,test in enumerate((control,stolen,rebound,holes,hair,stacking)):
        try:
            print(f'{i}  PASS  {test()}',flush=True)
        except Exception as exc:
            failed += 1
            print(f'{i}  FAIL  {exc}',flush=True)
    print(f'{6-failed}/6 scenarios passed')
    return int(bool(failed))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node',default=os.environ.get('L2D_NODE','node'))
    parser.add_argument('--keep-temp',action='store_true')
    args = parser.parse_args()
    work = Path(tempfile.mkdtemp(prefix='l2d-qa-'))
    try:
        sys.exit(run_all(work,args.node))
    finally:
        if args.keep_temp:
            print('Retained:',work)
        else:
            shutil.rmtree(work)
