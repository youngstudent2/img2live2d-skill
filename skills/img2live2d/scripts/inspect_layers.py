"""Material checks, 8-connected run labelling and rest-pose inspection."""
import numpy as np
from PIL import Image
from artmesh import Pose, View, compose, layer_image, poly_mask, raster


def components(mask, offset=(0,0), footprints=False):
    # Union adjacent scanline runs, including diagonal contacts. No SciPy dependency.
    parent, runs, prev = [], [], []
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for y,row in enumerate(mask):
        bounds = np.flatnonzero(np.diff(np.r_[False,row,False]))
        current = []
        j = 0
        for x,r in bounds.reshape(-1,2).tolist():
            i = len(parent)
            parent.append(i)
            runs.append((x,y,r))
            while j<len(prev) and prev[j][1]<x:
                j += 1
            k = j
            while k<len(prev) and prev[k][0]<=r:
                parent[root(prev[k][2])] = i
                k += 1
            current.append((x,r,i))
        prev = current
    groups = {}
    for i,run in enumerate(runs):
        groups.setdefault(root(i),[]).append(run)
    results = []
    dx,dy = map(int,offset)
    for i,group in enumerate(groups.values(),1):
        a = np.array(group)
        x,y,r = a.T
        lengths = r-x
        area = int(lengths.sum())
        results.append(dict(componentId=i,bbox=[int(x.min())+dx,int(y.min())+dy,int(r.max())+dx,int(y.max())+1+dy],
                            areaPx=area,maxWidthPx=int(lengths.max()),
                            centroid=[float((lengths*(x+r)/2).sum()/area+dx),
                                      float((lengths*(y+0.5)).sum()/area+dy)]))
        if footprints:
            # Native camera scanlines [y, left, right-exclusive] for exact spatial baselines.
            results[-1]['runs'] = [[y+dy,x+dx,r+dx] for x,y,r in group]
    return results


def pixel(rig,x,y):
    if not (0<=x<rig.size[0] and 0<=y<rig.size[1]):
        raise ValueError("Pixel outside canvas")
    view,pose = View([x,y],[1,1]),Pose(rig)
    stack = []
    for name in reversed(pose.order):
        p = layer_image(pose,name,view)[0,0]
        if p[3]:
            stack.append(dict(layerId=name,alpha=int(p[3]),rgb=p[:3].tolist()))
    return dict(pixel=[x,y],layerCount=len(rig.layers),stack=stack)


def outliers(rig,min_area,max_ratio):
    findings = []
    pose = Pose(rig)
    for name,l in rig.layers.items():
        x,y,w,h = map(int,l['bbox'])
        if w<=0 or h<=0 or not len(pose.pos[name]):
            continue
        mask = raster(pose,name,View([x,y],[w,h]))[:,:,3]>0
        parts = sorted(components(mask,(x,y)),key=lambda p:-p['areaPx'])
        for c in parts[1:]:
            ratio = c['areaPx']/parts[0]['areaPx']
            if c['areaPx']>=min_area and ratio<=max_ratio:
                findings.append(dict(layerId=name,ratio=ratio,**c))
    return dict(layerCount=len(rig.layers),findings=findings,passCount=len(rig.layers)-len({f['layerId'] for f in findings}))


def palette(img,roi):
    samples = img[(~roi) & (img[:,:,3]>=128),:3]
    if not len(samples):
        return []
    bins,counts = np.unique(samples[::max(1,len(samples)//8192)]//16,axis=0,return_counts=True)
    return bins[np.argsort(-counts)[:48]].astype(float)*16+7.5


def distance(rgb,colors):
    result = np.full(rgb.shape[:2],np.inf)
    for color in colors:
        result = np.minimum(result,np.max(np.abs(rgb-color),axis=-1))
    return result


def material(rgb,explicit,expected,other):
    if explicit:
        return distance(rgb,[np.array(explicit['rgb'],float)])<=explicit.get('tolerance',20)
    if not len(expected) or not len(other):
        raise ValueError("Insufficient material samples outside ownership ROI; specify color profiles")
    own = distance(rgb,expected)
    return (own<=36) & (own+12<distance(rgb,other))


def ownership(rig,profile):
    checks,findings = [],[]
    pose = Pose(rig)
    for rule in profile.get('ownershipChecks',[]):
        name = rule['frontLayer']
        below = pose.order[:pose.order.index(name)]
        under = rule.get('underLayers',below)
        if not under or not set(under)<=set(below):
            raise ValueError(f"{rule['id']}: expected underlying layers below {name}")
        # Work in the union of the selected plates, preserving model-pixel coordinates.
        verts = np.concatenate([pose.pos[n] for n in [name,*under,rule['anchorLayerId']]])
        origin = np.floor(verts.min(0)).astype(int)
        size = np.ceil(verts.max(0)).astype(int)-origin
        view = View(origin,size)
        roi = poly_mask(view.screen(pose.polygon(rule)),size)
        if not roi.any():
            raise ValueError("Empty ownership polygon")
        front = layer_image(pose,name,view)
        revealed,ids,_ = compose(pose,view,only=under)
        # Learn both materials from the surrounding plates, but compare only
        # the selected pixels. A small joint may sit on a full-canvas atlas.
        y_roi,x_roi = np.where(roi)
        visible_front = front[y_roi,x_roi,3]>=26
        # Compare the front plate at its destination with the back plates exposed at source.
        dx,dy = rule.get('shiftPx',[int(size[0]),0])
        shifted = Pose(rig,{'layers':{name:{'offset':[dx,dy]}}})
        moved = layer_image(shifted,name,View(origin+[dx,dy],size))[y_roi,x_roi]
        exposed = layer_image(shifted,name,view)[y_roi,x_roi,3]<26
        front_palette,under_palette = palette(front,roi),palette(revealed,roi)
        revealed = revealed[y_roi,x_roi]
        ids = ids[y_roi,x_roi]
        def matches(pixels,profile,expected,other):
            return material(pixels[:,None,:3].astype(float),profile,expected,other)[:,0]
        stolen = (moved[:,3]>=26) & matches(moved,rule.get('stolenColorProfile'),under_palette,front_palette)
        # Inspect the hidden pass as well when the requested shift still overlaps the ROI.
        residue = (exposed | visible_front) & (revealed[:,3]>=26) & matches(revealed,
                    rule.get('residueColorProfile'),front_palette,under_palette)
        if rule.get('expectedUnderRef')=='master':
            if not rig.master:
                raise ValueError("expectedUnderRef=master requires an aligned --master")
            with Image.open(rig.master) as im:
                if im.size!=rig.size:
                    raise ValueError("Reference canvas size mismatch")
                ref = np.array(im.convert('RGBA').crop((*origin,*(origin+size))))[y_roi,x_roi].astype(float)
            # A missing matching plate is independent evidence of carried-away reference pixels.
            diff = np.max(abs(revealed-ref),axis=1)>20
            matches_under = matches(ref,rule.get('stolenColorProfile'),under_palette,front_palette)
            stolen |= visible_front & matches_under & (ref[:,3]>=26) & diff & (np.max(abs(moved-ref),axis=1)<=20)
        def record(kind,layer,mask):
            y,x = y_roi[mask],x_roi[mask]
            if len(x):
                bbox = [int(x.min()+origin[0]),int(y.min()+origin[1]),
                        int(x.max()+1+origin[0]),int(y.max()+1+origin[1])]
                findings.append(dict(checkId=rule['id'],kind=kind,layerId=layer,pixelCount=len(x),bbox=bbox))
        ns,nr = int(stolen.sum()),int(residue.sum())
        fail_s = ns>rule.get('maxStolenPixels',0)
        fail_r = nr>rule.get('maxResiduePixels',0)
        if fail_s:
            record('stolen',name,stolen)
        if fail_r:
            before_r = len(findings)
            for layer in under:
                record('residue',layer,residue & (ids==rig.ids[layer]))
            if len(findings)==before_r:
                record('residue',under[-1],residue)
        checks.append(dict(id=rule['id'],passed=not(fail_s or fail_r),stolenPixels=ns,residuePixels=nr,
                           shiftPx=[dx,dy],exposedPixels=int(exposed.sum())))
    return dict(passed=all(c['passed'] for c in checks),checks=checks,findings=findings)
