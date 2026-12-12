"""Trace individual RGBA cutouts and bind their mesh vertices to adjacent bones."""
import math

import numpy as np
from PIL import Image


SEGMENTS = {"hair": 4, "tail": 8, "ribbon": 3, "arm": 2}


def _number(v, lo=0, hi=1):
    return type(v) in (float, int) and math.isfinite(v) and lo <= v <= hi


def _uv(pair):
    return isinstance(pair, list) and len(pair) == 2 and all(_number(x) for x in pair)


def _samples(path, count):
    lengths = np.linalg.norm(np.diff(path, axis=0), axis=1)
    distance = np.r_[0., np.cumsum(lengths)]
    t = np.linspace(0., distance[-1], count)
    return np.column_stack([np.interp(t, distance, axis) for axis in path.T])


def _trace(alpha, kind, root, reference, segments):
    """Geodesic diameter locates the ends. Prefer deep pixels for the path between them.

    Restrict the graph to a thumbnail of the alpha channel. The full resolution
    cutout and its RGB values are never resampled in the output.
    """
    try:
        from scipy import ndimage as nd
        from scipy.sparse import csr_matrix
        from scipy.sparse.csgraph import dijkstra
    except ImportError as exc:
        raise ValueError("Automatic skeletons need SciPy. Install the skill's requirements.txt.") from exc

    original = np.asarray(alpha.size)
    if min(original) < 2 or max(original) < 12:
        return None, "small plate"
    alpha.thumbnail((192, 192), Image.Resampling.BOX)
    coverage = np.asarray(alpha)
    mask = coverage >= max(8, coverage.max() * .25)
    labels, n = nd.label(mask, np.ones((3, 3)))
    sizes = np.bincount(labels.ravel())[1:]
    if not n or sizes.max() < 16:
        return None, "insufficient opaque area"
    if sizes.sum() - sizes.max() > .04 * sizes.max():
        return None, "disconnected cutouts"
    mask = labels == sizes.argmax() + 1
    depth = nd.distance_transform_edt(np.pad(mask, 1))[1:-1, 1:-1][mask]
    y, x = np.nonzero(mask)
    xy = np.column_stack((x, y)) + .5
    graph_index = np.full(mask.shape, -1, dtype=int)
    graph_index[mask] = np.arange(len(x))
    # Build each undirected edge just once. No diagonal wrapping at crop edges.
    edges = []
    for dx, dy in ((1, 0), (0, 1), (-1, 1), (1, 1)):
        ok = (x+dx >= 0) & (x+dx < mask.shape[1]) & (y+dy < mask.shape[0])
        i = np.flatnonzero(ok)
        j = graph_index[y[i]+dy, x[i]+dx]
        edges.append(np.column_stack([i[j >= 0], j[j >= 0]]))
    a, b = np.concatenate(edges).T
    lengths = np.linalg.norm(xy[a] - xy[b], axis=1)

    def graph(cost):
        return csr_matrix((cost, (a, b)), shape=(len(x), len(x)))

    plain = graph(lengths)

    def distances(i):
        return dijkstra(plain, directed=False, indices=int(i))

    def closest(p):
        return int(np.argmin(np.sum((xy-p)**2, axis=1)))

    def cap(distance):
        # Average the far cross-section so a flat end isn't pinned to one corner.
        selected = distance >= distance.max() - max(1., .10 * distance.max())
        center = np.average(xy[selected], axis=0, weights=depth[selected])
        return closest(center)

    scale = original / alpha.size
    if root is None and kind == "hair" and reference is not None:
        # A tuft entirely above the face grows upward. Its nearest attachment
        # can lie between both extremes of a curl, so use the lower alpha cap.
        first = cap(xy[:, 1])
        last = cap(distances(first))
    elif root is not None:
        first = closest(root / scale)
        last = cap(distances(first))
    else:
        first = cap(distances(depth.argmax()))
        last = cap(distances(first))
        if reference is None:
            reverse = xy[first, 1] > xy[last, 1]
        else:
            reverse = (np.linalg.norm(xy[first]*scale-reference) >
                       np.linalg.norm(xy[last]*scale-reference))
        if reverse:
            first, last = last, first

    # Maximize clearance from either outline while navigating curves and holes.
    centered = graph(lengths / (.5 + .5*(depth[a]+depth[b])))
    _, prev = dijkstra(centered, directed=False, indices=int(first), return_predecessors=True)
    path = [last]
    while path[-1] != first:
        node = prev[path[-1]]
        if node < 0:
            return None, "unreachable tip"
        path.append(node)
    path = path[::-1]
    length = np.linalg.norm(np.diff(xy[path], axis=0), axis=1).sum()
    # Short, plush tails can be thick where their base is concealed. Allow
    # more width only if the author supplied an attachment on that cutout.
    pinned_tail = kind == "tail" and root is not None
    area_limit, radius_limit = (.48, .23) if pinned_tail else (.36, .19)
    if length < max(4, segments) or depth.max() > .21 * length or len(x) > area_limit * length**2:
        return None, "broad or short plate"
    # Multi-pronged hair should be split into strands. Avoid moving a whole
    # fringe, headpiece or hair cap as though it were a single dangling lock.
    axis = np.zeros_like(mask)
    axis[y[path], x[path]] = True
    if np.mean(nd.distance_transform_edt(~axis)[mask] > radius_limit*length) > .06:
        return None, "branched plate"
    line = nd.gaussian_filter1d(xy[path], max(1, .02*length), axis=0, mode="nearest") * scale
    if root is not None:
        line[0] = root
    return _samples(line, segments+1), None


def _weights(vertices, points):
    """Smooth projections across neighboring segments, including transparent corners."""
    count = len(points)-1
    # Sample all links, including the shorter ones on hand-authored chains.
    # Soft projection avoids abrupt nearest-segment switches around bends.
    t = np.linspace(0., count, 12*count+1)
    samples = np.column_stack([np.interp(t, np.arange(count+1), axis) for axis in points.T])
    dist2 = ((vertices[:, None] - samples)**2).sum(axis=2)
    nearest = dist2.min(axis=1, keepdims=True)
    step = np.median(np.linalg.norm(np.diff(points, axis=0), axis=1))
    influence = np.exp((nearest-dist2) / ((.36*step)**2 + 1.45*nearest))
    f = np.clip((influence @ t) / influence.sum(axis=1) - .5, 0., count-1)
    left = np.minimum(np.floor(f).astype(int), count-2)
    return [[int(i), int(i+1), round(float(v-i), 6)] for i,v in zip(left, f)]


def build_skeleton(layers, source, config, warnings):
    """Return JSON-ready rest joints in canvas pixels and one blend per vertex."""
    skeleton = {"version": 1, "chains": []}
    settings = config.get("skeleton", {})
    if not isinstance(settings, dict) or type(settings.get("enabled", True)) is not bool:
        raise ValueError("Expected skeleton settings and a boolean enabled flag")
    if not settings.get("enabled", True):
        return skeleton
    overrides = settings.get("chains", {})
    if not isinstance(overrides, dict):
        raise ValueError("Expected skeleton.chains keyed by layer id")
    unknown = overrides.keys() - {l["id"] for l in layers if not l.get("generated")}
    if unknown:
        raise ValueError("Unknown skeleton layer: " + ", ".join(sorted(unknown)))
    face = next((l["bbox"] for l in layers if l.get("role") == "face"), None)
    body = max((l["bbox"] for l in layers if l.get("role") == "body"),
               key=lambda box: box[2]*box[3], default=None)
    for layer in layers:
        name, role = layer["id"], layer.get("role")
        explicit = name in overrides
        options = overrides.get(name, {})
        if options is False or (not explicit and (role not in ("hair", "tail") or layer.get("generated"))):
            continue
        if not isinstance(options, dict) or options.keys() - {"kind", "points", "root", "segments", "strength"}:
            raise ValueError(f"Invalid chain options on {name}")
        kind = options.get("kind", role)
        strength = options.get("strength", 1)
        if not isinstance(kind, str) or kind not in SEGMENTS or not _number(strength, 0, 2):
            raise ValueError(f"Invalid chain kind or strength on {name}")
        supplied = options.get("points")
        if "points" in options and (not isinstance(supplied, list) or not all(map(_uv, supplied))
                                    or "root" in options):
            raise ValueError(f"Use normalized chain points without a separate root on {name}")
        segments = options.get("segments", len(supplied)-1 if supplied is not None else SEGMENTS[kind])
        if (type(segments) is not int or not 2 <= segments <= 16 or (kind == "arm" and segments != 2)
                or (supplied is not None and len(supplied) != segments+1)):
            raise ValueError(f"Expected 2..16 segments matching points (exactly 2 for arm) on {name}")
        vertices = np.asarray(layer["mesh"]["verts"], float).reshape(-1, 2)
        if len(vertices) <= 4:
            if explicit:
                raise ValueError(f"Subdivide mesh before binding {name}")
            continue
        x, y, w, h = layer["bbox"]
        size = np.array([w, h])
        if supplied is not None:
            points = np.asarray(supplied) * size
        else:
            root = None
            if "root" in options:
                if not _uv(options["root"]):
                    raise ValueError(f"Expected normalized chain root on {name}")
                root = np.asarray(options["root"]) * size
            elif "pivot" in layer.get("drive", {}):
                pivot = np.asarray(layer["drive"]["pivot"]) - [x,y]
                if np.all((pivot >= 0) & (pivot <= size)):
                    root = pivot
            reference = None
            if kind == "hair" and face and y+h <= face[1]+.15*face[3]:
                reference = np.array([face[0]+face[2]*.5-x, face[1]-y])
            elif kind == "tail" and body:
                reference = np.array([body[0]+body[2]*.5-x, body[1]+body[3]*.65-y])
            points, reason = _trace(source(layer).getchannel("A"), kind, root, reference, segments)
            if points is None:
                message = f"Cannot infer chain on {name}: {reason}. Split the layer or supply points."
                if explicit:
                    raise ValueError(message)
                warnings.append(message)
                continue
        points = np.round(points + [x, y], 5)
        if np.any(np.linalg.norm(np.diff(points, axis=0), axis=1) < .01):
            raise ValueError(f"Coincident chain joints on {name}")
        skeleton["chains"].append(dict(layer=name, kind=kind, points=points.tolist(),
                                       weights=_weights(vertices, points), strength=strength))
    return skeleton
