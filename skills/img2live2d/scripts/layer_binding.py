"""Compile semantic controls and local meshes, keeping user-authored plates untouched."""
from pathlib import Path
import re

import numpy as np
from PIL import Image

# Explicit role / side wins. Fallback looks at a layer's own id and label,
# never the folder, which often contains unrelated objects.
PATTERNS = {
    'brow': r'eyebrow|brow|眉',
    'lid': r'closed.*eye|eye.*closed|closed_lid|闭眼|闭睑',
    'sclera': r'sclera|eye.*white|眼白',
    'iris': r'iris|pupil|eyeball|瞳|虹膜|眼珠',
    'lash': r'lash|eyeliner|eye_line|睫|眼线',
    'cavity': r'(mouth|lip).*?(inner|inside|cavity)|口腔|嘴内',
    'mouth': r'mouth|lip|猫嘴|嘴线|嘴巴|口型',
    'feature': r'nose|blush|freckle|cheek|鼻|腮红|脸红',
    'neck': r'\bneck\b|脖|颈部',
    'accessory': r'hair.*(pin|bow|ornament)|barrette|发卡|发夹|发饰',
    'hair': r'hair|sidelock|bangs|ahoge|头发|发髻|鬓发|刘海|呆毛|丸子头|后发|前发',
    'ear': r'\bears?\b|猫耳|兽耳|耳朵',
    'tail': r'\btail\b|尾巴|猫尾',
    'body': r'body|dress|collar|shirt|skirt|coat|torso|sleeve|legs|arms|身体|躯干|服装|衣服|领口|腿|鞋',
    'face': r'\bface\b|facial.skin|head.skin|脸部|脸底|脸皮|面部',
}
EYES = ('iris', 'sclera', 'lash', 'lid')
GRID = {
    'sclera': (14, 8), 'iris': (7, 6), 'lash': (15, 9), 'lid': (24, 2),
    'mouth': (16, 3), 'cavity': (16, 4), 'brow': (6, 2), 'feature': (4, 3),
    'face': (16, 15), 'body': (8, 8), 'neck': (5, 8), 'tail': (8, 6),
    'hair': (10, 9), 'ear': (7, 6), 'accessory': (6, 6),
}


def role_for(row):
    role = row.get('role')
    if role is not None:
        if role not in (*PATTERNS, 'custom'):
            raise ValueError(f"Unknown role on {row['id']}: {role}")
        return role
    text = re.sub(r'[_\-.]', ' ', row['id'] + ' ' + row.get('name', '')).casefold()
    for role, pattern in PATTERNS.items():
        if re.search(pattern, text):
            return role
    return 'custom'


def grid(layer, u, v, tw, th, width, height, semantic, *, chain=False, pins=()):
    """Atlas UVs are independent of the model-space size of procedural strips."""
    x,y,w,h = layer['bbox']
    role = layer['role']
    if not chain and not pins and (not semantic or role == 'custom'):
        return dict(verts=[x,y,x+w,y,x+w,y+h,x,y+h],
                    uvs=[u/width,v/height,(u+tw)/width,v/height,(u+tw)/width,(v+th)/height,u/width,(v+th)/height],
                    tris=[0,1,2,0,2,3])
    nx,ny = GRID.get(role,(8,8))
    if semantic and role == 'hair' and max(w,h) > 1.25*semantic[2]:
        nx,ny = 18,16
    if chain:
        # Keep enough cross sections along a curved strand, even without a face.
        nx=max(nx,8,round(20*w/max(w,h)))
        ny=max(ny,8,round(20*h/max(w,h)))
    if layer.get('repair'):
        nx,ny = 3,3
    def axis(origin, length, count, dim):
        # Replace nearby subdivisions to avoid slivers. Shared anchors must be
        # exact vertices on both meshes, including in the exported Cubism file.
        required = sorted({origin, origin+length, *(p[dim] for p in pins)})
        if any(b-a < .001 for a,b in zip(required,required[1:])):
            raise ValueError('Nearly coincident glue lines on '+layer['id'])
        regular = [origin+length*i/count for i in range(1,count)]
        return sorted(required+[p for p in regular if all(abs(p-q)>.2*length/count for q in required)])
    xs,ys=axis(x,w,nx,0),axis(y,h,ny,1)
    nx,ny=len(xs)-1,len(ys)-1
    verts,uvs,tris = [],[],[]
    for j,py in enumerate(ys):
        for i,px in enumerate(xs):
            verts.extend([px,py])
            uvs.extend([(u+tw*(px-x)/w)/width,(v+th*(py-y)/h)/height])
            if i and j:
                d=j*(nx+1)+i
                tris.extend([d-nx-2,d-nx-1,d,d-nx-2,d,d-1])
    return dict(grid=[nx,ny],verts=verts,uvs=uvs,tris=tris)


def ink(image, fallback):
    data = np.asarray(image)
    pixels = data[data[:,:,3] > 180, :3]
    if not len(pixels):
        return np.array(fallback)
    return np.percentile(pixels, 22, axis=0)


def brush(color, cavity=False):
    # Texture coordinates run along the stroke and then across its thickness.
    # Use a narrow border, a shadow under the upper lip and a curved tongue.
    y,x = np.mgrid[:48,:64]
    v,u = (y+.5)/48, 2*(x+.5)/64-1
    rgba = np.zeros((48,64,4), np.uint8)
    if cavity:
        core = color*.57 + [14,1,7]
        ramp = core + v[:,:,None]*[36,12,18]
        t = np.clip((v-.59-.47*u*u)*20,0,1)[:,:,None]
        ramp = ramp*(1-t) + np.minimum(255,color*.6+[136,73,80])*t
        edge = np.clip((v-.78)*12,0,1)[:,:,None]
        rgb = ramp*(1-edge)+color*edge
    else:
        rgb = color*(1.13-.13*v[:,:,None])
    rgba[:,:,:3] = np.clip(rgb,0,255)
    rgba[:,:,3] = (np.clip(np.minimum(v,1-v)*14,0,1)*255).astype('uint8')
    return Image.fromarray(rgba)


def centre_line(plate):
    """Follow the painted stroke; a cat mouth can have two separate scallops."""
    alpha = np.asarray(plate)[:,:,3].astype(float)
    weights = alpha.sum(axis=0)
    good = weights > 32
    if not np.any(good):
        return [.5]*17
    rows = (np.arange(plate.height)+.5)/plate.height
    means = (rows@alpha[:,good])/weights[good]
    return np.interp(np.linspace(.5,plate.width-.5,17),np.where(good)[0]+.5,means).tolist()


def lid_plate(tone, side, width, height):
    """Fallback ink, including the outer lash tips, in eye-local coordinates."""
    w=max(96,min(640,2*width))
    h=max(64,min(320,2*height))
    y,x=np.mgrid[:h,:w]
    u=(x+.5)/w if side=='L' else 1-(x+.5)/w
    v=(y+.5)/h
    arc=.495+.112*4*u*(1-u)-.094*np.maximum(0,1-u/.28)**2
    half=.053*(1.38-.68*u)*np.sin(np.pi*u)**.62
    coverage=half-np.abs(v-arc)
    # Short tapering strokes grow out of the same band, mirrored per side.
    for tip,end,drop in ((.035,.19,.155),(.135,.27,.115)):
        t=np.clip((u-tip)/(end-tip),0,1)
        off=drop*(1-t)**1.55
        wing=.036*t-np.abs(v-arc+off)
        coverage=np.maximum(coverage,np.where((u>tip)&(u<end),wing,-1))
    rgba=np.zeros((h,w,4),np.uint8)
    rgba[:,:,:3]=np.clip(tone*(1+.15*np.exp(-((u-.34)/.22)**2))[:,:,None],0,255)
    rgba[:,:,3]=(255*np.clip(coverage*h+.5,0,1)).astype('uint8')
    return Image.fromarray(rgba)


def lid_profile(layer, plate):
    """Rest-pixel seam used to meet the painted line during the crossfade."""
    x,y,w,h=layer['bbox']
    return dict(x=x,width=w,y=[y+h*t for t in centre_line(plate)])


def recover_face_edges(layers,source,overrides):
    """Never move a rectangular crop of the portrait with the eyebrow.
    A flattened donor may also contain lashes, skin and intersecting bangs."""
    from scipy import ndimage
    for item in layers:
        x,y,w,h=item['bbox']
        if item['role']=='feature' and re.search(r'blush|腮红|脸红',item['id']+' '+item['label'],re.I):
            # Isolated foreign hair/line pixels in the feathered outer edge
            # should not travel with the cheek colour.
            rgba=np.array(source(item))
            alpha=rgba[:,:,3]
            solid=alpha>128
            if solid.sum()<16:
                continue
            centre=np.median(rgba[solid,:3],axis=0)
            dev=np.max(np.abs(rgba[:,:,:3]-centre),axis=2)
            outliers=(dev>65)&(alpha>10)
            if (outliers&solid).sum()<.08*solid.sum():
                alpha[outliers]=0
                distance=ndimage.distance_transform_edt(alpha>10)
                rgba[:,:,3]=alpha*np.clip(distance/max(2,.13*h),0,1)
                overrides[item['id']]=Image.fromarray(rgba)


def rest_composite(size, layers, source):
    """Compare to the open-eye, closed-mouth pose, including clipped irises."""
    from PIL import ImageChops
    composite = Image.new('RGBA', size)
    active = {l['id']: l for l in layers if l['visible'] and l['opacity'] > 0
              and l['role'] not in ('lid', 'cavity')}
    for item in active.values():
        x, y, w, h = item['bbox']
        part = source(item)
        alpha = part.getchannel('A')
        if item.get('clipBy'):
            base = active.get(item['clipBy'])
            if not base:
                continue
            dx, dy = x-base['bbox'][0], y-base['bbox'][1]
            mask = source(base).getchannel('A').crop((dx, dy, dx+w, dy+h))
            if base['opacity'] < 1:
                mask = mask.point(lambda a: a * base['opacity'])
            alpha = ImageChops.multiply(alpha, mask)
        if item['opacity'] < 1:
            alpha = alpha.point(lambda a: a * item['opacity'])
        part = part.copy()
        part.putalpha(alpha)
        composite.alpha_composite(part, (x,y))
    return composite


def restore(project, manifest, layers, source, binding, add, overrides):
    """Optional tiny omissions only. Trust opaque pixels of a matching matted donor."""
    path = manifest.get('coverageMaster', 'assets/master_rgba.png')
    if path is False:
        return
    if not isinstance(path,str):
        raise ValueError('coverageMaster must be false or a project-relative path')
    file = (project/path).resolve()
    if Path(path).anchor or ':' in path or '..' in Path(path).parts or not file.is_relative_to(project):
        raise ValueError('Expected a project-relative coverageMaster')
    if 'coverageMaster' not in manifest and not file.is_file():
        return
    size = (manifest['width'], manifest['height'])
    if size[0]*size[1] > 16*1024*1024:
        binding['warnings'].append('Skip automatic coverage restoration above 16 MP. Review at full size.')
        return
    with Image.open(file) as image:
        if image.format != 'PNG' or image.mode != 'RGBA' or image.size != size or image.is_animated:
            raise ValueError('Expected a canvas-aligned RGBA PNG coverageMaster')
        if image.getchannel('A').getextrema()[0] != 0:
            binding['warnings'].append('Coverage master has no transparent background.')
            return
        composite = rest_composite(size, layers, source)
        original = np.asarray(image)
        assembled = np.asarray(composite)
        missing = (original[:,:,3]>=224) & (assembled[:,:,3]<16)
        count = int(missing.sum())
        overlap = (original[:,:,3]>=224) & (assembled[:,:,3]>=224)
        # Reject stale or different art even if its dimensions happen to match.
        if count > .002*missing.size or overlap.sum() < max(1,count*100):
            binding['warnings'].append(f'Coverage discrepancy ({count} px). Inspect the plate and layers manually.')
            return
        error = np.mean(np.abs(original[overlap,:3].astype('float32')-assembled[overlap,:3]))
        if error > 3:
            binding['warnings'].append(f'Coverage master RGB mismatch (MAE {error:.2f}/255). Check rest layers.')
            return
        recover_face_edges(layers,source,overrides)
        if not count:
            return
        from scipy import ndimage
        labels,n = ndimage.label(missing,structure=np.ones((3,3)))
        if n > 48:
            binding['warnings'].append(f'{n} disconnected alpha gaps. Review the matte manually.')
            return
        for i,(ys,xs) in enumerate(ndimage.find_objects(labels),1):
            left,top,right,bottom=xs.start,ys.start,xs.stop,ys.stop
            region = labels[ys,xs] == i
            w,h = right-left,bottom-top
            area = int(region.sum())
            if area < 3 or max(w,h) > .05*max(size):
                continue
            # Preserve deliberate holes. Use only existing, verified donor pixels.
            region=ndimage.binary_dilation(np.pad(region,2),iterations=2)
            # Inherit a structural neighbour, never a free-floating detail.
            if min(left,top,size[0]-right,size[1]-bottom)<2:
                continue
            left,top,right,bottom=left-2,top-2,right+2,bottom+2
            tile = original[top:bottom,left:right].copy()
            tile[~region | (tile[:,:,3]<224)] = 0
            neighbours = []
            for layer in layers:
                if not layer['visible'] or layer['role'] not in ('hair','body','face','ear'):
                    continue
                x,y,a,b=layer['bbox']
                if x>right+1 or y>bottom+1 or x+a<left-1 or y+b<top-1:
                    continue
                crop=source(layer).crop((left-x,top-y,right-x,bottom-y))
                neighbours.append((int((np.asarray(crop)[:,:,3][region]>192).sum()),layer))
            support,owner=max(neighbours,key=lambda p:p[0],default=(0,None))
            if support < 3:
                continue
            layer=add(owner,owner['role'],[left,top,right-left,bottom-top],Image.fromarray(tile),repair=True)
            binding['repairs'].append(dict(layer=layer['id'],bbox=layer['bbox'],pixels=area,owner=owner['id']))


def attach_iris_edges(eye, layers, source, remapped):
    """Transfer stray iris arcs cut into a lash plate to the moving iris.

    Limit this to sparse components tracing the existing iris boundary. Do
    not touch the broad eyelash stroke or the separate lower eyelid.
    """
    if 'lash' not in eye:
        return
    iris,lash=layers[eye['iris']],layers[eye['lash']]
    ix,iy,iw,ih=iris['bbox']
    lx,ly,lw,lh=lash['bbox']
    if min(iw,ih)<12 or iw/ih<.62 or iw/ih>1.5:
        return
    from scipy import ndimage
    pixels=np.array(source(lash))
    y,x=np.indices((lh,lw))
    u=(x+lx-ix+.5)*2/iw-1
    v=(y+ly-iy+.5)*2/ih-1
    radius=np.hypot(u,v)
    mask=(pixels[:,:,3]>12)&(v>-.76)&(radius>.78)&(radius<1.11)
    ids,n=ndimage.label(mask,np.ones((3,3)))
    transfer=np.zeros_like(mask)
    for k,box in enumerate(ndimage.find_objects(ids),1):
        region=ids[box]==k
        area=int(region.sum())
        if area<max(4,.002*iw*ih) or area>.03*iw*ih:
            continue
        low,mid,high=np.quantile(radius[box][region],[.1,.5,.9])
        if low<.88 or high>1.09 or mid>1.03:
            continue
        if mid<.985 or v[box][region].mean()>.3:
            transfer[box]|=region
    if not transfer.any():
        return
    patch=pixels.copy()
    patch[~transfer]=0
    out=source(iris).copy()
    out.alpha_composite(Image.fromarray(patch), (lx-ix,ly-iy))
    pixels[transfer]=0
    remapped[iris['id']]=out
    remapped[lash['id']]=Image.fromarray(pixels)
    eye['reassignedPixels']=int(transfer.sum())


def prepare(project, src, layers, source):
    """Derive one common head frame and eye-local anchors before packing."""
    warnings=[]
    face = max((l for l in layers if l['role']=='face'), default=None,
               key=lambda l:l['bbox'][2]*l['bbox'][3])
    head = face['bbox'] if face else None
    binding=dict(version=1,head=head,eyes={},mouth={},warnings=warnings,repairs=[])
    names = {l['id']:l for l in layers}
    generated={}
    behind,after = {},{}
    def add(owner,role,box,plate,repair=False):
        id_='auto_'+role+'_'+owner['id']
        while id_ in names:
            id_+='_'
        item=dict(id=id_,label=owner['label']+' · '+('原画补边' if repair else '闭眼线' if role=='lid' else '口腔'),
                  group=owner['group'],drive={},bbox=box,generated=True,owner=owner['id'],
                  opacity=owner['opacity'],visible=owner['visible'],defaultVisible=repair and owner['visible'],
                  blend='normal',clipBy=None,role=role)
        if repair:
            item['repair']=True
        if owner.get('side'):
            item['side']=owner['side']
        names[id_]=item
        generated[id_]=plate
        where=after if role=='lid' else behind
        where.setdefault(owner['id'],[]).append(item)
        return item

    for l in layers:
        if l['clipBy'] is not None:
            mask=names.get(l['clipBy'])
            if not mask or mask is l or mask.get('clipBy') is not None:
                raise ValueError(f"Unknown, self-referencing or nested clipBy on {l['id']}")
    if head:
        x,y,w,h = head
        binding['face']=face['id']
        binding['pivot']=[x+w*.5, y+h*.92]
        # Keep old Studio recordings reproducible. Only newly compiled
        # heads use the wider falloff across the outer hair.
        binding['hairFalloff']=True
        restore(project,src,layers,source,binding,add,generated)
        for l in layers:
            if l['role'] in EYES or l['role']=='brow':
                if not l.get('side'):
                    bx,_,bw,_=l['bbox']
                    l['side']='L' if bx+bw*.5 < x+w*.5 else 'R'
                eye=binding['eyes'].setdefault(l['side'],{})
                if l['role'] in eye:
                    warnings.append(f"Ambiguous {l['role']} on {l['side']}. Check the selected primary layer.")
                eye.setdefault(l['role'],l['id'])
            if l['role'] in ('mouth','cavity'):
                key='line' if l['role']=='mouth' else 'cavity'
                binding['mouth'].setdefault(key,l['id'])
        for side in ['L','R']:
            eye=binding['eyes'].get(side,{})
            if 'sclera' not in eye or 'iris' not in eye:
                warnings.append(f'{side} needs independent sclera and iris layers.')
                continue
            sclera=names[eye['sclera']]
            ex,ey,ew,eh=sclera['bbox']
            eye['center']=[ex+ew*.5,ey+eh*.5]
            eye['size']=[ew,eh]
            for l in layers:
                if l['role']=='iris' and l['side']==side and l['clipBy'] is None:
                    if sclera.get('clipBy'):
                        raise ValueError("Cannot clip iris to an already clipped sclera")
                    l['clipBy']=sclera['id']
            if src.get('repairIrisEdges', True):
                attach_iris_edges(eye,names,source,generated)
            lash=names.get(eye.get('lash'),sclera)
            if 'lid' not in eye:
                tone=ink(source(lash),[61,24,48]) if lash is not sclera else np.array([61,24,48])
                wing=min(ex if side=='L' else src['width']-ex-ew,round(.13*ew))
                edge=round(.05*ew)
                box=[ex-wing if side=='L' else ex+edge,ey,ew+wing-edge,eh]
                lid=add(lash,'lid',box,lid_plate(tone,side,ew,eh))
                lid['drive']['lidSmile']=.275
                eye['lid']=lid['id']
            else:
                lid=names[eye['lid']]
                lid['defaultVisible']=False
            if 'lidSmile' in lid['drive']:
                plate=generated[lid['id']] if lid.get('generated') else source(lid)
                eye['seal']=dict(closed=lid_profile(lid,plate),smile=lid['drive']['lidSmile'])
                if 'lash' in eye:
                    eye['seal']['open']=lid_profile(lash,source(lash))
        mouth=binding['mouth']
        if 'line' not in mouth:
            warnings.append('Missing a separated mouth line.')
        else:
            line=names[mouth['line']]
            mx,my,mw,mh=line['bbox']
            mouth['corners']=[[mx,my],[mx+mw,my]]
            mouth['size']=[mw,mh]
            if 'cavity' not in mouth:
                plate=source(line)
                mouth['stroke']=centre_line(plate)
                texture=brush(ink(plate,[136,55,69]),True)
                cavity=add(line,'cavity',[mx,my,mw,max(mh,round(.65*mw))],texture)
                mouth['cavity']=cavity['id']
        unbound=[l['id'] for l in layers if l['role']=='custom' and not l['drive']]
        if unbound:
            warnings.append('No motion binding for: '+', '.join(unbound))
    else:
        warnings.append('No face base. Preview uses explicit drive bindings only.')
    order = [p for l in layers for p in [*behind.get(l['id'],[]),l,*after.get(l['id'],[])]]
    return binding,order,generated
