"""Pixel centres are (x+.5,y+.5). Rectangles use exclusive right/bottom edges."""
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json(path, obj):
    Path(path).write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def quad(x, y, w, h):
    return np.array([[x, y], [x+w, y], [x+w, y+h], [x, y+h]], dtype=float)


class Rig:
    def __init__(self, rig=None, layers_dir=None, master=None):
        if rig:
            path = Path(rig).resolve()
            self.data = read_json(path)
            self.paths = []
            for entry in self.data['atlases']:
                rel = entry if isinstance(entry, str) else entry['file']
                candidates = [path.parent / rel, path.parent.parent / rel]
                self.paths.append(next((p for p in candidates if p.is_file()), candidates[0]))
        else:
            paths = sorted(Path(layers_dir).glob('*.png'))
            self.paths = [p for p in paths if not master or p.resolve() != Path(master).resolve()]
            if not self.paths:
                raise ValueError("No aligned *.png layers found")
            layers = []
            for i, path in enumerate(self.paths):
                with Image.open(path) as im:
                    if i and im.size != size:
                        raise ValueError(f"Unaligned canvas: {path}")
                    size = im.size
                    bounds = im.convert('RGBA').getchannel('A').getbbox() or (0, 0, 1, 1)
                x,y,r,b = bounds
                pts = quad(x,y,r-x,b-y)
                layers.append(dict(id=path.stem, atlas=i, bbox=[x,y,r-x,b-y],
                                   mesh=dict(verts=pts.flatten().tolist(), uvs=(pts/size).flatten().tolist(),
                                             tris=[0,1,2,0,2,3])))
            self.data = dict(canvasSize=list(size), atlases=[p.name for p in self.paths], layers=layers)
        self.size = tuple(self.data['canvasSize'])
        self.layers = {l['id']: l for l in self.data['layers']}
        if len(self.layers) != len(self.data['layers']) or not 0 < len(self.layers) <= 65535:
            raise ValueError("Require 1..65535 distinct layer IDs")
        self.ids = {name:i+1 for i,name in enumerate(self.layers)}
        self.base, self.uv, self.tris = {}, {}, {}
        for name,l in self.layers.items():
            m = l['mesh']
            self.base[name] = np.asarray(m['verts'], float).reshape(-1,2)
            self.uv[name] = np.asarray(m['uvs'], float).reshape(-1,2)
            self.tris[name] = np.asarray(m['tris'], int).reshape(-1,3)
        self.master = master

    @lru_cache(maxsize=4)
    def texture(self, i):
        with Image.open(self.paths[i]) as image:
            return np.array(image.convert('RGBA'))


class Pose:
    def __init__(self, rig, frame=None):
        self.rig = rig
        self.pos = dict(rig.base)
        self.frame = frame or {}
        if set(self.frame) - {'layers','order','label','pose','mode','extraPasses'}:
            raise ValueError("Unknown trajectory frame field")
        self.order = self.frame.get('order', list(rig.layers))
        if len(self.order) != len(rig.layers) or set(self.order) != set(rig.layers):
            raise ValueError("Frame order must be a permutation of rig layers")
        for name,v in self.frame.get('layers', {}).items():
            if set(v) - {'verts','offset','opacity','visible','blend','tint','spec'}:
                raise ValueError(f"Unknown pose property on {name}")
            a = np.asarray(v.get('verts', rig.base[name]),float).reshape(-1,2)
            if a.shape != rig.base[name].shape:
                raise ValueError(f"Wrong vertex count: {name}")
            self.pos[name] = a + np.asarray(v.get('offset',[0,0]))

    def state(self,name):
        layer = self.rig.layers[name]
        f = self.frame.get('layers',{}).get(name,{})
        return (f.get('visible',layer.get('defaultVisible',True)),
                f.get('opacity',layer.get('opacity',1)))

    def anchor(self, name, point):
        tris = self.rig.tris[name]
        if isinstance(point,dict) and 'triIndex' in point:
            return np.asarray(point['bary']) @ self.pos[name][tris[point['triIndex']]]
        uv = point['localUV'] if isinstance(point,dict) else point
        inds,weights = bind_uv(self.rig,name,tuple(uv))
        return weights @ self.pos[name][inds]

    def polygon(self, zone):
        name = zone['anchorLayerId']
        points = zone['localPoly']
        # Subdivide edges at rest-mesh boundaries before moving their barycentric pins.
        pins = polygon_pins(self.rig,name,json.dumps(points))
        return np.array([weights @ self.pos[name][indices] for indices,weights in pins])


def cross(a,b):
    return a[...,0]*b[...,1]-a[...,1]*b[...,0]


@lru_cache(maxsize=16384)
def bind_uv(rig,name,uv):
    x,y,w,h = rig.layers[name]['bbox']
    p = np.array([x,y]) + np.array(uv)*[w,h]
    tris = rig.tris[name]
    a,b,c = rig.base[name][tris].transpose(1,0,2)
    denom = cross(b-a,c-a)
    valid = abs(denom)>1e-10
    denom = np.where(valid,denom,1)
    v,w = cross(p-a,c-a)/denom,cross(b-a,p-a)/denom
    weights = np.stack([1-v-w,v,w],axis=1)
    score = np.where(valid,weights.min(axis=1),-np.inf)
    i = score.argmax()
    if not valid[i]:
        raise ValueError(f"No nondegenerate triangle for {name}")
    return tris[i], weights[i]


@lru_cache(maxsize=4096)
def polygon_pins(rig,name,encoded):
    points = json.loads(encoded)
    pins = [(rig.tris[name][p['triIndex']],np.asarray(p['bary'])) if isinstance(p,dict)
            else bind_uv(rig,name,tuple(p)) for p in points]
    poly = np.array([w @ rig.base[name][t] for t,w in pins])
    triangles = rig.base[name][rig.tris[name]]
    e = triangles.reshape(-1,2)
    f = np.roll(triangles,-1,axis=1).reshape(-1,2)-e
    origin = np.array(rig.layers[name]['bbox'][:2])
    size = np.array(rig.layers[name]['bbox'][2:])
    out = []
    for i,(a,b) in enumerate(zip(poly,np.roll(poly,-1,axis=0))):
        out.append(pins[i])
        d = b-a
        denom = cross(d,f)
        good = abs(denom)>1e-9
        safe = np.where(good,denom,1)
        t,u = cross(e-a,f)/safe,cross(e-a,d)/safe
        for k in sorted(set(t[good & (t>1e-8) & (t<1-1e-8) & (u>=0) & (u<=1)].round(10))):
            out.append(bind_uv(rig,name,tuple((a+k*d-origin)/size)))
    return out


class View:
    def __init__(self, origin, size, scale=1):
        self.origin = np.asarray(origin,float)
        self.size = tuple(map(int,size))
        self.scale = scale

    def screen(self,p):
        return (p-self.origin)*self.scale


def camera_view(pose,camera):
    span = camera['spanPx']
    w = camera.get('width',max(1,round(span)))
    h = camera.get('height',w)
    a = camera['anchor']
    center = pose.anchor(a['layerId'],a)
    return View(center-np.array([w,h])*span/(2*w),[w,h],w/span)


def raster(pose,name,view):
    """Rasterize indexed triangles at pixel centres, with GL_LINEAR atlas sampling."""
    rig = pose.rig
    verts = view.screen(pose.pos[name])
    width,height = view.size
    dst = np.zeros((height,width,4),np.uint8)
    if not len(verts) or (verts.max(0)<0).any() or (verts.min(0)>=[width,height]).any():
        return dst
    tex = rig.texture(rig.layers[name]['atlas'])
    th,tw = tex.shape[:2]
    for tri in rig.tris[name]:
        pts = verts[tri]
        lo = np.maximum(0,np.ceil(pts.min(0)-0.5).astype(int))
        hi = np.minimum([width,height],np.floor(pts.max(0)-0.5).astype(int)+1)
        if (hi<=lo).any():
            continue
        a,b,c = pts
        den = cross(b-a,c-a)
        if abs(den)<1e-10:
            continue
        # Half-open top-left rule, shared edges have a single owner.
        if den<0:
            tri = tri[[0,2,1]]
            b,c,den = c,b,-den
        x = np.arange(lo[0],hi[0])[None,:]+0.5
        y = np.arange(lo[1],hi[1])[:,None]+0.5
        edges = []
        inside = True
        for s,t in ((b,c),(c,a),(a,b)):
            dx,dy = t-s
            edge = dx*(y-s[1])-dy*(x-s[0])
            inside = inside & ((edge>0) | ((edge==0) & ((dy<0) or (dy==0 and dx>0))))
            edges.append(edge)
        iy,ix = np.nonzero(inside)
        if not len(ix):
            continue
        weights = np.stack([edge[iy,ix] for edge in edges],axis=1)/den
        st = weights @ rig.uv[name][tri]*[tw,th]-0.5
        st = np.clip(st,[0,0],[tw-1,th-1])
        p = np.floor(st).astype(int)
        f = st-p
        x0,y0 = p.T
        x1,y1 = np.minimum(p+1,[tw-1,th-1]).T
        fx,fy = f[:,0,None],f[:,1,None]
        rgba = (1-fy)*((1-fx)*tex[y0,x0]+fx*tex[y0,x1])+fy*((1-fx)*tex[y1,x0]+fx*tex[y1,x1])
        dst[iy+lo[1],ix+lo[0]] = np.rint(rgba).astype(np.uint8)
    return dst


def layer_image(pose,name,view):
    img = raster(pose,name,view)
    layer = pose.rig.layers[name]
    for key in ('clipBy','inverseClipBy'):
        if layer.get(key):
            keep = raster(pose,layer[key],view)[:,:,3]>=41
            img[:,:,3] *= keep if key=='clipBy' else ~keep
    visible,opacity = pose.state(name)
    img[:,:,3] = np.rint(img[:,:,3]*np.clip(opacity if visible else 0,0,1)).astype('uint8')
    return img


def compose(pose,view,wanted=(),only=None):
    w,h = view.size
    acc = np.zeros((h,w,4),np.float32)  # premultiplied
    ids = np.zeros((h,w),np.uint16)
    solos = {}
    for name in pose.order:
        if only is not None and name not in only:
            continue
        verts = view.screen(pose.pos[name])
        if not len(verts):
            if name in wanted:
                solos[name] = np.zeros((h,w,4),np.uint8)
            continue
        lo = np.maximum(0,np.floor(verts.min(0)).astype(int))
        hi = np.minimum(view.size,np.ceil(verts.max(0)).astype(int))
        if (lo>=hi).any() or not pose.state(name)[0]:
            if name in wanted:
                solos[name] = np.zeros((h,w,4),np.uint8)
            continue
        tile = View(view.origin+lo/view.scale,hi-lo,view.scale)
        img = layer_image(pose,name,tile)
        rows,cols = slice(lo[1],hi[1]),slice(lo[0],hi[0])
        if name in wanted:
            solos[name] = np.zeros((h,w,4),np.uint8)
            solos[name][rows,cols] = img
        a = img[:,:,3:4].astype(np.float32)/255
        if not a.any():
            continue
        ids[rows,cols][a[:,:,0]>=0.1] = pose.rig.ids[name]
        target = acc[rows,cols]
        rgb = img[:,:,:3].astype(np.float32)/255
        blend = pose.rig.layers[name].get('blend','normal')
        if blend=='multiply':
            target[:,:,:3] *= 1-a+rgb*a
        elif blend=='add':
            target[:,:,:3] = np.minimum(1,target[:,:,:3]+rgb*a)
        else:
            target *= 1-a
            target[:,:,:3] += rgb*a
            target[:,:,3:4] += a
    alpha = acc[:,:,3:4]
    acc[:,:,:3] = np.divide(acc[:,:,:3],alpha,out=np.zeros_like(acc[:,:,:3]),where=alpha>0)
    return np.clip(np.rint(acc*255),0,255).astype(np.uint8),ids,solos


def poly_mask(points,size):
    """Even/odd fill sampled at the same pixel centres as the mesh."""
    w,h = size
    x,y = np.arange(w)[None,:]+0.5,np.arange(h)[:,None]+0.5
    mask = np.zeros((h,w),bool)
    for a,b in zip(points,np.roll(points,-1,axis=0)):
        if a[1]!=b[1]:
            mask ^= ((a[1]>y)!=(b[1]>y)) & (x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])
    return mask
