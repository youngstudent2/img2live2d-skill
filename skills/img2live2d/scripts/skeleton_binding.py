"""Compile user-selected seams into common Web/Cubism vertex indices."""
from collections import defaultdict
import math

ATTACHABLE = {'face', 'hair', 'neck', 'body', 'tail', 'ear', 'accessory', 'custom'}


def number(n):
    return type(n) in (int, float) and math.isfinite(n)


class Attachments:
    def __init__(self, src, layers, source, head):
        spec = src.get('skeleton', {})
        if not isinstance(spec, dict) or spec.keys() - {'enabled', 'chains', 'glues'}:
            raise ValueError('Expected skeleton object with enabled, chains and glues')
        self.enabled = spec.get('enabled', True)
        self.chains = spec.get('chains', {})
        glues = spec.get('glues', [])
        if type(self.enabled) != bool or not isinstance(self.chains, dict) or not isinstance(glues, list):
            raise ValueError('Invalid skeleton.enabled, chains or glues')
        self.head = head
        self.pins = defaultdict(list)
        self.seams = []
        self.layers = {l['id']: l for l in layers if not l.get('generated') and l['role'] in ATTACHABLE}
        if not self.enabled:
            return
        for key, value in self.chains.items():
            if key not in self.layers or (value is not False and self.layers[key]['role'] == 'face'):
                raise ValueError('Missing or unsuitable skeleton layer '+key)
            if value is not False and not isinstance(value, dict):
                raise ValueError('Expected a chain object or false for '+key)
        used = set()
        for seam in glues:
            if not isinstance(seam, dict) or seam.keys() - {'a', 'b', 'points', 'weightB', 'radius'}:
                raise ValueError('Expected glue with a, b, points, weightB and radius')
            a, b = seam.get('a'), seam.get('b')
            weight, radius = seam.get('weightB', .5), seam.get('radius', .35)
            points = seam.get('points')
            if (a == b or a not in self.layers or b not in self.layers or not number(weight)
                    or not 0 <= weight <= 1 or not number(radius) or not 0 < radius <= 2
                    or not isinstance(points, list) or not 1 <= len(points) <= 32):
                raise ValueError(f'Invalid glue {a} / {b}')
            masks = {key: source(self.layers[key]).getchannel('A') for key in (a, b)}
            x, y, w, h = self.layers[a]['bbox']
            anchors = []
            for uv in points:
                if not isinstance(uv, list) or len(uv) != 2 or not all(number(t) and 0 <= t <= 1 for t in uv):
                    raise ValueError(f'Expected a local UV pair on {a}')
                p = (round(x + w * uv[0], 6), round(y + h * uv[1], 6))
                for key in (a, b):
                    if (key, p) in used:
                        raise ValueError(f'Duplicate glue vertex on {key}')
                    left, top, width, height = self.layers[key]['bbox']
                    dx, dy = p[0] - left, p[1] - top
                    if (not 0 <= dx <= width or not 0 <= dy <= height or
                            masks[key].getpixel((min(int(dx), width-1), min(int(dy), height-1))) < 32):
                        raise ValueError(f'Glue point {uv} needs overlapping painted pixels on {a} and {b}')
                    used.add((key, p))
                    self.pins[key].append(p)
                    if len(self.pins[key]) > 32:
                        raise ValueError('Too many glue vertices on '+key)
                anchors.append(p)
            self.seams.append((a, b, weight, radius, anchors))

    def wants_chain(self, layer):
        if not self.enabled:
            return False
        if layer['id'] in self.chains:
            return self.chains[layer['id']] is not False
        return bool(self.head) and layer['role'] in {'hair', 'tail'}

    def compile(self):
        indices = {}
        for key in self.pins:
            verts = self.layers[key]['mesh']['verts']
            indices[key] = {p: i for i, p in enumerate(zip(verts[::2], verts[1::2]))}
        return [dict(a=a, b=b, radius=radius, pairs=[
            [indices[a][p], indices[b][p], weight] for p in points])
            for a, b, weight, radius, points in self.seams]
