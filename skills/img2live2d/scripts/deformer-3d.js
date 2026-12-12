const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const DEG = Math.PI / 180;

function smooth(lo, hi, value) {
  const t = clamp((value - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

export class Cubism3DHeadDeformer {
  constructor(config = {}) {
    this.config = {
      faceCenter: [0, 0], perspectiveStrength: 0.28, ellipsoidDepth: 1,
      chinPitchTaper: 0.36, foreheadRollback: 0.28, cheekFullness: 1,
      focalLength: 2400, pivotZ: -160, enabled: true,
    };
    this.setConfig(config);
  }

  setConfig(partial) {
    const c = { ...this.config, ...partial };
    c.faceCenter = [...c.faceCenter];
    if ('faceBBox' in partial) this.autoBBox = partial.faceBBox == null;
    if (this.autoBBox || !c.faceBBox) {
      this.autoBBox = true;
      c.faceBBox = [c.faceCenter[0] - 350, c.faceCenter[1] - 450, 700, 900];
    } else {
      c.faceBBox = [...c.faceBBox];
    }
    if (!(c.faceBBox[2] > 0 && c.faceBBox[3] > 0 && c.focalLength > 0)) {
      throw new RangeError('Face dimensions and focal length must be positive');
    }
    for (const key of ['perspectiveStrength', 'chinPitchTaper', 'foreheadRollback']) {
      c[key] = clamp(c[key], 0, 1);
    }
    c.ellipsoidDepth = clamp(c.ellipsoidDepth, 0, 2);
    c.cheekFullness = clamp(c.cheekFullness, 0.5, 1.5);
    this.config = c;
  }

  getConfig() {
    const c = this.config;
    return { ...c, faceCenter: [...c.faceCenter], faceBBox: [...c.faceBBox] };
  }

  evalSurfaceZ(px, py, layerDepth = 1) {
    const c = this.config;
    const [, top, width, height] = c.faceBBox;
    const u = (px - c.faceCenter[0]) / (width * 0.5);
    const v = (py - top) / height;
    // Squared compact ellipsoidal cap: both height and slope vanish at the rim.
    const cap = Math.max(0, 1 - (u * u + (2 * v - 1) ** 2) / 0.80);
    const apple = center => Math.exp(-((u - center) ** 2 / (0.11 * c.cheekFullness)
      + (v - 0.58) ** 2 / 0.028));
    const ridge = Math.exp(-(u * u / 0.045 + (v - 0.54) ** 2 / 0.048));
    const jaw = 1 - 0.26 * smooth(0.62, 0.96, v);
    return width * cap * cap * jaw * (0.068 + 0.023 * (apple(-0.48) + apple(0.48))
      + 0.027 * ridge) * c.ellipsoidDepth * layerDepth;
  }

  projectDelta(px, py, yawRad, pitchRad, layerDepth = 1) {
    const c = this.config;
    const z0 = this.evalSurfaceZ(px, py, layerDepth);
    if (!c.enabled || (yawRad === 0 && pitchRad === 0)) {
      return { dx: 0, dy: 0, x: px, y: py, z: z0, scale: 1 };
    }
    const [cx, cy] = c.faceCenter;
    const [, top, width, height] = c.faceBBox;
    const x = px - cx, y = py - cy, z = z0 - c.pivotZ;
    const sinP = Math.sin(pitchRad), cosP = Math.cos(pitchRad);
    const sinY = Math.sin(yawRad), cosY = Math.cos(yawRad);
    const pitchedZ = sinP * y + cosP * z;
    let rx = cosY * x + sinY * pitchedZ;
    let ry = cosP * y - sinP * z;
    const zRot = c.pivotZ - sinY * x + cosY * pitchedZ;
    const focal = c.focalLength / Math.max(0.05, 0.35 + c.perspectiveStrength * 1.4);
    const scale = (focal - z0) / Math.max(200, focal - zRot);

    const pitch = clamp(pitchRad / (38 * DEG), -1, 1);
    const v = (py - top) / height, u = Math.abs(x) / (width * 0.5);
    const lower = smooth(0.60, 0.85, v);
    const down = Math.max(0, -pitch) * c.chinPitchTaper;
    const cheek = smooth(0.36, 0.46, v) * (1 - smooth(0.50, 0.62, v));
    rx += x * down * (0.05 * cheek - 0.26 * lower * smooth(0.10, 0.23, u));
    ry += height * down * lower * (0.016 + 0.012 * (1 - smooth(0, 0.23, u)));

    const up = Math.max(0, pitch);
    const forehead = up * c.foreheadRollback * (1 - smooth(0.16, 0.42, v));
    // Slide along the rotated vertical tangent so rollback follows a turned
    // forehead without shearing its narrow silhouette triangles sideways.
    const rollback = height * 0.32 * forehead;
    rx += sinY * sinP * rollback + x * (up * 0.025 * smooth(0.78, 0.85, v) - 0.045 * forehead);
    ry += cosP * rollback;
    const dx = rx * scale - x, dy = ry * scale - y;
    return { dx, dy, x: px + dx, y: py + dy, z: zRot, scale };
  }

  projectPoint(...args) {
    const { x, y } = this.projectDelta(...args);
    return [x, y];
  }

  sampleDepthGrid(cols = 16, rows = 20, yawRad = 0, pitchRad = 0) {
    const [left, top, width, height] = this.config.faceBBox;
    const points = [];
    let low = Infinity, high = -Infinity;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const bx = left + width * col / Math.max(1, cols - 1);
        const by = top + height * row / Math.max(1, rows - 1);
        const { x, y, z } = this.projectDelta(bx, by, yawRad, pitchRad);
        points.push({ bx, by, x, y, z, zNorm: 0 });
        low = Math.min(low, z);
        high = Math.max(high, z);
      }
    }
    if (high > low) for (const p of points) p.zNorm = (p.z - low) / (high - low);
    return { cols, rows, points };
  }
}

// cols and rows count control points, including the endpoints.
export class WarpDeformer2D {
  constructor({ id, bbox, cols = 4, rows = 4, parent = null }) {
    if (![cols, rows].every(n => Number.isInteger(n) && n >= 2) ||
        !(bbox[2] > 0 && bbox[3] > 0)) throw new RangeError('Invalid warp lattice');
    Object.assign(this, { id, bbox: [...bbox], cols, rows, parent });
    this.deltas = new Float64Array(cols * rows * 2);
  }

  reset() { this.deltas.fill(0); }

  restPoint(col, row) {
    const [x, y, w, h] = this.bbox;
    return [x + col * w / (this.cols - 1), y + row * h / (this.rows - 1)];
  }

  setControlPoint(col, row, x, y) {
    const [bx, by] = this.restPoint(col, row);
    this.setControlDelta(col, row, x - bx, y - by);
  }

  setControlDelta(col, row, dx, dy) {
    if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0 ||
        col >= this.cols || row >= this.rows) throw new RangeError('Invalid control point');
    this.deltas.set([dx, dy], 2 * (row * this.cols + col));
  }

  getControlPoints() {
    return Array.from({ length: this.cols * this.rows }, (_, i) => {
      const [x, y] = this.restPoint(i % this.cols, Math.floor(i / this.cols));
      return [x + this.deltas[2 * i], y + this.deltas[2 * i + 1]];
    });
  }

  evalPoint(bx, by) {
    const [x, y, w, h] = this.bbox;
    const u = clamp((bx - x) / w, 0, 1) * (this.cols - 1);
    const v = clamp((by - y) / h, 0, 1) * (this.rows - 1);
    const col = Math.min(Math.floor(u), this.cols - 2);
    const row = Math.min(Math.floor(v), this.rows - 2);
    const fx = u - col, fy = v - row;
    const i = 2 * (row * this.cols + col), stride = this.cols * 2, d = this.deltas;
    const offset = k => (1 - fy) * ((1 - fx) * d[k] + fx * d[k + 2]) +
      fy * ((1 - fx) * d[k + stride] + fx * d[k + stride + 2]);
    const point = [bx + offset(i), by + offset(i + 1)];
    return this.parent ? this.parent.evalPoint(...point) : point;
  }
}

// Cardinal samples are absolute keyforms (use zero neutral for displacement fields).
// Return the same flat/tuple layout and numeric array type as neutral.
export function synthesizeCorners({ neutral, xPos, xNeg, yPos, yNeg, nx, ny, diagShear = 0.12 }) {
  nx = clamp(nx, -1, 1);
  ny = clamp(ny, -1, 1);
  const radius = Math.max(1, Math.hypot(nx, ny));
  const ax = Math.abs(nx) / radius, ay = Math.abs(ny) / radius;
  const xForm = (nx >= 0 ? xPos : xNeg) ?? neutral;
  const yForm = (ny >= 0 ? yPos : yNeg) ?? neutral;
  const nested = Array.isArray(neutral[0]);
  const result = nested ? neutral.map(p => [...p]) : neutral.slice();
  if (nx === 0 && ny === 0) return result;
  for (let i = 0; i < (nested ? neutral.length : neutral.length / 2); i++) {
    const at = (form, axis) => nested ? form[i][axis] : form[2 * i + axis];
    const shear = diagShear * nx * ny / (radius * radius);
    const dx = ax * (at(xForm, 0) - at(neutral, 0)) + ay * (at(yForm, 0) - at(neutral, 0));
    const dy = ax * (at(xForm, 1) - at(neutral, 1)) + ay * (at(yForm, 1) - at(neutral, 1));
    const pair = [at(neutral, 0) + dx + shear * dy, at(neutral, 1) + dy];
    if (nested) result[i] = pair;
    else [result[2 * i], result[2 * i + 1]] = pair;
  }
  return result;
}

function area2(pos, a, b, c) {
  const i = 2 * a, j = 2 * b, k = 2 * c;
  return (pos[j] - pos[i]) * (pos[k + 1] - pos[i + 1]) -
    (pos[j + 1] - pos[i + 1]) * (pos[k] - pos[i]);
}

function inspect(base, cur, tris, threshold, failed) {
  let invertedCount = 0, collapsedCount = 0, minRatio = Infinity, worstTri = -1;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const reference = area2(base, a, b, c);
    if (Math.abs(reference) < 1.0) continue; // Ignore zero- or sub-pixel collinear CDT rim slivers (< 0.5 px^2).
    const ratio = area2(cur, a, b, c) / reference;
    if (ratio <= 0) invertedCount++;
    if (ratio < threshold) collapsedCount++;
    if (ratio < minRatio) { minRatio = ratio; worstTri = t / 3; }
    if (ratio <= 0 || ratio < threshold) failed?.push(t);
  }
  return { invertedCount, collapsedCount, minRatio: worstTri < 0 ? 1 : minRatio, worstTri,
    passed: invertedCount === 0 && collapsedCount === 0 };
}

export function checkMeshJacobian(basePos, curPos, tris, minAreaRatio = 0.04) {
  return inspect(basePos, curPos, tris, minAreaRatio);
}

export function guardPositiveJacobian(base, cur, tris, options = {}) {
  const { minAreaRatio = 0.05, iterations = 4, damping = 0.5, pinnedVerts = [] } = options;
  let failed = [];
  const before = inspect(base, cur, tris, minAreaRatio, failed);
  if (before.passed) return { fixed: false, before, after: before };

  const pinned = new Set(pinnedVerts), edges = new Map();
  const neighbors = Array.from({ length: base.length / 2 }, () => new Set());
  for (let t = 0; t < tris.length; t += 3) {
    if (area2(base, tris[t], tris[t + 1], tris[t + 2]) === 0) continue;
    for (let j = 0; j < 3; j++) {
      const a = tris[t + j], b = tris[t + (j + 1) % 3];
      const key = Math.min(a, b) * neighbors.length + Math.max(a, b);
      neighbors[a].add(b);
      neighbors[b].add(a);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const boundary = new Set();
  for (const [key, count] of edges) if (count === 1) {
    boundary.add(Math.floor(key / neighbors.length));
    boundary.add(key % neighbors.length);
  }
  let after = before;
  for (let pass = 0; pass < iterations && failed.length; pass++) {
    const moving = new Set();
    for (const t of failed) {
      const free = [tris[t], tris[t + 1], tris[t + 2]].filter(i => !pinned.has(i));
      const interior = free.filter(i => !boundary.has(i));
      for (const i of interior.length ? interior : free) moving.add(i);
    }
    if (!moving.size) break;
    // Smooth displacement, preserving the rest offset from the one-ring centroid.
    // Pulling all three absolute points to their centroid cannot undo a reflection.
    const updates = [];
    for (const i of moving) {
      let dx = 0, dy = 0;
      for (const j of neighbors[i]) {
        dx += cur[2 * j] - base[2 * j];
        dy += cur[2 * j + 1] - base[2 * j + 1];
      }
      const k = clamp(damping, 0, 1);
      updates.push([i, cur[2*i] + k * (base[2*i] + dx / neighbors[i].size - cur[2*i]),
        cur[2*i+1] + k * (base[2*i+1] + dy / neighbors[i].size - cur[2*i+1])]);
    }
    for (const [i, x, y] of updates) { cur[2*i] = x; cur[2*i+1] = y; }
    failed = [];
    after = inspect(base, cur, tris, minAreaRatio, failed);
  }
  return { fixed: after.passed, before, after };
}
