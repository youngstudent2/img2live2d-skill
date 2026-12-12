const unit = n => Math.max(0, Math.min(1, n));

// Rest-space closest point with barycentric coordinates. Vertex-only layers
// and zero-area triangles are also valid seams.
function closest(layer, x, y, band) {
  const { basePos: p, tris = [] } = layer;
  let best = band * band, match;
  function consider(a, b, c, u, v, d2) {
    if (d2 < best) {
      best = d2;
      match = { a, b, c, u, v, distance: Math.sqrt(d2) };
    }
  }
  for (let a = 0; a < p.length / 2; a++) {
    consider(a, a, a, 1, 0, (p[2*a] - x) ** 2 + (p[2*a+1] - y) ** 2);
  }
  for (let i = 0; i < tris.length && best > 0; i += 3) {
    const a = tris[i], b = tris[i+1], c = tris[i+2];
    const ax = p[2*a], ay = p[2*a+1], bx = p[2*b], by = p[2*b+1], cx = p[2*c], cy = p[2*c+1];
    if (x < Math.min(ax, bx, cx) - band || x > Math.max(ax, bx, cx) + band ||
        y < Math.min(ay, by, cy) - band || y > Math.max(ay, by, cy) + band) continue;
    const det = (bx-ax)*(cy-ay) - (by-ay)*(cx-ax);
    if (det !== 0) {
      const v = ((x-ax)*(cy-ay) - (y-ay)*(cx-ax)) / det;
      const w = ((bx-ax)*(y-ay) - (by-ay)*(x-ax)) / det;
      if (v >= 0 && w >= 0 && v+w <= 1) {
        consider(a, b, c, 1-v-w, v, 0);
        break;
      }
    }
    for (let j = 0; j < 3; j++) {
      const from = tris[i+j], to = tris[i+(j+1)%3];
      const sx = p[2*from], sy = p[2*from+1], dx = p[2*to]-sx, dy = p[2*to+1]-sy;
      const len2 = dx*dx + dy*dy;
      if (len2 === 0) continue;
      const t = unit(((x-sx)*dx + (y-sy)*dy) / len2);
      consider(from, to, to, 1-t, t, (sx+t*dx-x)**2 + (sy+t*dy-y)**2);
    }
  }
  return match;
}

function prepareBand(target, source, binding) {
  const indices = [], weights = [];
  const { seamBandPx = 44, weightCurve = 'smoothstep' } = binding;
  if (seamBandPx > 0) for (let i = 0; i < target.basePos.length / 2; i++) {
    const p = closest(source, target.basePos[2*i], target.basePos[2*i+1], seamBandPx);
    if (!p) continue;
    const t = 1 - p.distance / seamBandPx;
    let weight = t;
    if (weightCurve === 'smoothstep') weight = t*t*(3-2*t);
    if (typeof weightCurve === 'function') weight = unit(weightCurve(t));
    indices.push(i, p.a, p.b, p.c);
    weights.push(p.u, p.v, weight);
  }
  return { target, source, indices: Uint32Array.from(indices), weights: Float64Array.from(weights),
    corrections: new Float64Array(indices.length / 2) };
}

function measure(band, strength) {
  const { target, source, indices, weights, corrections } = band;
  const p = source.curPos, b = source.basePos;
  for (let k = 0; k < indices.length / 4; k++) {
    const i = 2*indices[4*k], a = 2*indices[4*k+1], j = 2*indices[4*k+2], c = 2*indices[4*k+3];
    const u = weights[3*k], v = weights[3*k+1], factor = strength * weights[3*k+2];
    for (let axis = 0; axis < 2; axis++) {
      const dc = p[c+axis] - b[c+axis];
      const sourceDisp = dc + u*(p[a+axis]-b[a+axis]-dc) + v*(p[j+axis]-b[j+axis]-dc);
      const targetDisp = target.curPos[i+axis] - target.basePos[i+axis];
      corrections[2*k+axis] = (sourceDisp-targetDisp) * factor;
    }
  }
}

export class MeshGlueSystem {
  constructor(layersMap, bindings = []) {
    this.layers = layersMap;
    this.bindings = bindings;
    this.prepared = [];
  }

  prepare() {
    this.prepared = [];
    for (const binding of this.bindings) {
      const get = id => this.layers instanceof Map ? this.layers.get(id) : this.layers[id];
      const a = get(binding.layerA), b = get(binding.layerB);
      if (!a || !b || a === b) continue;
      const { mode = 'bidirectional', strength = 1 } = binding;
      const intoA = prepareBand(a, b, binding), intoB = prepareBand(b, a, binding);
      const bands = [intoA, intoB];
      const moving = mode === 'A_to_B' ? [intoB] : mode === 'B_to_A' ? [intoA] : bands;
      this.prepared.push({ id: binding.id, bands, moving, strength: unit(strength) / moving.length });
    }
    return this;
  }

  apply() {
    for (const { moving, strength } of this.prepared) {
      // Jacobi step within a binding. Both sides see the same pre-glue pose.
      for (const band of moving) measure(band, strength);
      for (const { indices, corrections, target } of moving) {
        for (let k = 0; k < indices.length / 4; k++) {
          const vertex = 2 * indices[4*k];
          const dx = corrections[2*k], dy = corrections[2*k+1];
          if (dx !== 0) target.curPos[vertex] += dx;
          if (dy !== 0) target.curPos[vertex+1] += dy;
        }
      }
    }
  }

  getDebugBands() {
    const segments = [];
    for (const { id, bands } of this.prepared) for (const band of bands) {
      const { indices, weights, target, source } = band;
      for (let k = 0; k < indices.length / 4; k++) {
        const [i, a, b, c] = indices.subarray(4*k, 4*k+4);
        const [u, v, weight] = weights.subarray(3*k, 3*k+3);
        const p = source.curPos;
        const to = [0, 1].map(d => p[2*c+d] + u*(p[2*a+d]-p[2*c+d]) + v*(p[2*b+d]-p[2*c+d]));
        segments.push({ id, layer: target.id ?? target.def?.id, vertex: i, weight,
          from: [target.curPos[2*i], target.curPos[2*i+1]], to });
      }
    }
    return segments;
  }
}
