"""MIT synthetic fixture. Coordinates and textures are generated, with no source artwork."""
import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 128
# Back-to-front draw order. Each plate occupies a separate 64px atlas tile.
PLATES = [
    ('shirt_hem','waist',(4,10,52,17),(224,210,170)),
    ('waist_belt','waist',(4,23,52,11),(52,65,76)),
    ('bow_short_loop','bow',(68,12,39,12),(165,35,57)),
    ('cardigan_flap','bow',(78,8,32,42),(71,55,119)),
    ('bow_long_tail','bow',(80,24,25,24),(181,36,62)),
    ('hair_back_fill','locks',(6,72,50,36),(61,34,64)),
    ('hair_lock_L','locks',(6,72,22,36),(71,38,70)),
    ('hair_lock_R','locks',(40,72,16,36),(55,32,60)),
    ('tail_base','tail',(67,82,26,12),(111,40,66)),
    ('tail_tip','tail',(89,82,27,12),(131,45,72)),
]
SPLITS = [14,15]


def dump(directory,name,data):
    (directory/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')


def build(directory):
    directory = Path(directory)
    directory.mkdir(parents=True,exist_ok=True)
    atlas = Image.new('RGBA',(256,192))
    master = Image.new('RGBA',(SIZE,SIZE))
    layers = []
    boxes = {}
    for i,(name,group,box,color) in enumerate(PLATES):
        x,y,w,h = box
        boxes[name] = box
        iy,ix = np.indices((h,w))
        pattern = ((ix//2+iy//3)%2)*9+(iy%3==0)*5
        image = np.empty((h,w,4),np.uint8)
        image[:,:,:3] = np.array(color)+pattern[:,:,None]
        image[:,:,3] = 255
        if name=='hair_back_fill':
            image[(ix>=28)&(ix<34)&(iy>=5)&(iy<29)] = 0
        if name=='bow_long_tail':
            image[ix>8+iy//5] = 0
        if name=='bow_short_loop':
            image[(ix>4)&(ix<22)&(iy>3)&(iy<8)] = 0
        plate = Image.fromarray(image)
        ax,ay = 64*(i%4)+2,64*(i//4)+2
        atlas.paste(plate,(ax,ay))
        master.alpha_composite(plate,(x,y))
        corners = [(0,0),(w,0),(w,h),(0,h)]
        layers.append(dict(id=name,label=name.replace('_',' '),group=group,bbox=box,atlas=0,
                           opacity=1,blend='normal',clipBy=None,mesh=dict(
                               verts=[c for u,v in corners for c in (x+u,y+v)],
                               uvs=[c for u,v in corners for c in ((ax+u)/atlas.width,(ay+v)/atlas.height)],
                               tris=[0,1,2,0,2,3])))
    atlas.save(directory/'atlas_0.png')
    master.save(directory/'master.png')
    dump(directory,'rig_v3.json',dict(canvasSize=[SIZE,SIZE],atlases=['atlas_0.png'],layers=layers))

    def uv(name,x,y):
        a,b,w,h = boxes[name]
        return [(x-a)/w,(y-b)/h]
    def anchor(name,x,y):
        return dict(layerId=name,localUV=uv(name,x,y))
    def polygon(name,x,y,r,b):
        return dict(anchorLayerId=name,localPoly=[uv(name,i,j) for i,j in ((x,y),(r,y),(r,b),(x,b))])
    def camera(id,name,x,y,span):
        return dict(id=id,label=id,anchor=anchor(name,x,y),spanPx=span,width=span,height=span)
    def zone(id,kind,camera,poly,**props):
        return dict(id=id,label=id,type=kind,cameraId=camera,**poly,**props)
    cameras = [camera('hem','shirt_hem',30,22,56),camera('bow','cardigan_flap',94,29,48),
               camera('locks','hair_back_fill',31,90,54),camera('tail','tail_base',91,88,52)]
    zones = [
        zone('hem-seam','must_cover','hem',polygon('shirt_hem',8,20,52,27)),
        zone('short-loop','z_order','bow',polygon('cardigan_flap',92,13,104,22),
             frontLayers=['cardigan_flap'],backLayers=['bow_short_loop'],rule='back_hidden_by_front'),
        zone('long-tail','z_order','bow',polygon('cardigan_flap',81,27,88,44),
             frontLayers=['bow_long_tail'],backLayers=['cardigan_flap'],rule='front_over_back'),
        zone('lock-seam','must_cover','locks',polygon('hair_back_fill',27,78,34,99)),
        zone('natural-slit','must_open','locks',polygon('hair_back_fill',34,78,40,99)),
    ]
    checks = [dict(id='ribbon-material',label='Ribbon over knit',frontLayer='bow_long_tail',
                   underLayers=['cardigan_flap'],shiftPx=[27,0],expectedUnderRef='under_clean',
                   **polygon('cardigan_flap',80,25,104,46))]
    joint = dict(id='tail-seam',label='Tail seam',cameraId='tail',sideA=anchor('tail_base',91,88),
                 sideB=anchor('tail_tip',91,88),maxSeparationPx=2,checkGap=True)
    dump(directory,'qa_profile.json',dict(schemaVersion=1,cameras=cameras,zones=zones,joints=[joint],ownershipChecks=checks))
    frames = []
    for i in range(28):
        t = i/27
        angle = 0.52*math.sin(3*math.pi*t)*(1-t)
        def rotate(pts,pivot,a):
            c,s = math.cos(a),math.sin(a)
            return (pts-pivot)@np.array([[c,s],[-s,c]])+pivot
        motion = {}
        for l in layers[-2:]:
            pts = np.array(l['mesh']['verts']).reshape(-1,2)
            if l['id']=='tail_tip':
                pts = rotate(pts,[91,88],0.24*math.sin(4*math.pi*t)*(1-t))
            pts = rotate(pts,[67,88],angle)
            motion[l['id']] = dict(verts=pts.round(9).flatten().tolist())
        frames.append(dict(label=f'Swing {i}',layers=motion))
    dump(directory,'trajectory.json',dict(fps=30,frames=frames))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,default=Path(__file__).resolve().parent)
    build(parser.parse_args().out)
