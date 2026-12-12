class Spring1D {
  constructor(k = 140, d = 10, init = 0) { this.k = k; this.d = d; this.x = init; this.v = 0; }
  step(target, dt, impulse = 0) {
    const h = Math.min(dt, 0.033);
    const a = (target - this.x) * this.k - this.v * this.d + impulse;
    this.v += a * h;
    this.x += this.v * h;
    return this.x;
  }
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
// A contact must still clear the surface after ArtMesh converts it to Float32.
const clearanceAt = (x, y, radius) => Math.max(1, Math.abs(x), Math.abs(y), radius) * 2 ** -21;

export class CapsuleCollider2D {
  constructor({ id, ax, ay, bx, by, radius, stiffness = 1 }) {
    this.id = id;
    this.radius = Math.max(0, radius);
    this.stiffness = clamp(stiffness, 0, 1);
    this.updateEndpoints(ax, ay, bx, by);
  }

  updateEndpoints(ax, ay, bx, by) {
    Object.assign(this, { ax, ay, bx, by });
  }

  resolvePoint(x, y, margin = 0) {
    const dx = this.bx - this.ax, dy = this.by - this.ay;
    const length = Math.hypot(dx, dy);
    const t = length ? clamp(((x-this.ax)*dx + (y-this.ay)*dy) / (length*length), 0, 1) : 0;
    const cx = this.ax + t * dx, cy = this.ay + t * dy;
    const distance = Math.hypot(x-cx, y-cy);
    const shell = this.radius + Math.max(0, margin);
    const penetration = Math.max(0, shell-distance);
    if (penetration === 0) return { x, y, hit: false, penetration: 0 };
    // Deterministic perpendicular on the centerline, +X for a point capsule.
    const nx = distance ? (x-cx)/distance : length ? -dy/length : 1;
    const ny = distance ? (y-cy)/distance : length ? dx/length : 0;
    // The solid radius is hard. Stiffness controls compression of the optional
    // contact margin. A scale-aware clearance also survives floating-point rounding.
    const clearance = clearanceAt(cx, cy, shell);
    const resolved = Math.max(this.radius, distance + this.stiffness * penetration) + clearance;
    return { x: cx + nx*resolved, y: cy + ny*resolved, hit: true, penetration };
  }
}

// Opposing normals in intersecting capsules can make alternating projections
// cycle. In that case find the shortest of four axis exits from the overlap.
// Each step clears one capsule for good along that axis.
function exitOverlap(x, y, colliders) {
  const inside = (px, py) => colliders.find(c => c.resolvePoint(px, py).hit);
  const first = inside(x, y);
  if (!first) return [x, y];
  let best, shortest = Infinity;
  for (const [axis, sign] of [[0, -1], [0, 1], [1, -1], [1, 1]]) {
    const point = [x, y];
    for (let c = first; c; c = inside(...point)) {
      const a = axis === 0 ? c.ax : c.ay, b = axis === 0 ? c.bx : c.by;
      const end = sign > 0 ? Math.max(a, b) : Math.min(a, b);
      point[axis] = end + sign * (c.radius + clearanceAt(end, point[1-axis], c.radius));
    }
    const shift = Math.abs(point[axis] - (axis === 0 ? x : y));
    if (shift < shortest) { best = point; shortest = shift; }
  }
  return best;
}

export class DeclarativeChainPhysics {
  constructor({ chains = [], colliders = [] } = {}) {
    this.colliders = colliders.map(c => c instanceof CapsuleCollider2D ? c : new CapsuleCollider2D(c));
    this.chains = chains.map(({ id, links = 3, stiffness = 58, damping = 3.4,
      gravityScale = 1, windScale = 0.4, maxAngleRad = 0.95 }) => ({
      id, gravityScale, windScale, maxAngleRad: Math.max(0, maxAngleRad),
      springs: Array.from({ length: links }, () => new Spring1D(stiffness, damping)),
    }));
    this.resetNeutral();
  }

  resetNeutral() {
    this.time = 0;
    for (const { springs } of this.chains) for (const spring of springs) {
      spring.x = 0;
      spring.v = 0;
    }
  }

  getNeutralState() {
    return Object.fromEntries(this.chains.map(c => [c.id, c.springs.map(() => 0)]));
  }

  // Accelerations in rad/s², world tilt and optional wind phase in radians.
  // Supply wind (amplitude) for a running breeze, or drive windPhase externally.
  update(input = {}, dt = 0, strength = 1) {
    const elapsed = Number.isNaN(dt) ? 0 : clamp(dt, 0, 0.1);
    const steps = Math.ceil(elapsed * 120);
    const h = steps ? elapsed / steps : 0;
    const acceleration = (input.headAccel ?? 0) + (input.bodyAccel ?? 0);
    const gravity = -Math.sin(input.worldTiltRad ?? 0);
    for (let step = 0; step < steps; step++) {
      this.time += h;
      const wind = (input.wind ?? (input.windPhase == null ? 0 : 1)) *
        Math.sin(input.windPhase ?? this.time * 1.7);
      for (const chain of this.chains) {
        let parentAngle = 0;
        for (const [index, spring] of chain.springs.entries()) {
          const t = (index + 1) / chain.springs.length;
          const target = parentAngle * 0.65 + strength * (gravity * chain.gravityScale +
            0.12 * wind * chain.windScale * t);
          const angle = spring.step(target, h, -acceleration * strength * (0.5 + t));
          spring.x = clamp(angle, -chain.maxAngleRad, chain.maxAngleRad);
          if (angle !== spring.x) spring.v = 0;
          parentAngle = spring.x;
        }
      }
    }
    return Object.fromEntries(this.chains.map(c => [c.id, c.springs.map(s => s.x)]));
  }

  // Tuple polyline in canvas coordinates. Anchor is a fixed rest-space pivot
  // (defaults to basePts[0]). Positive rotation turns +X toward canvas +Y.
  skinPolyline(basePts, chainAngles, options = {}) {
    const { anchor = basePts[0], gravityRad = 0, gravityMix = 0, colliders = this.colliders,
      preserveArcLength = true, stiffnessCurve = 'quadratic' } = options;
    const mix = clamp(gravityMix, 0, 1);
    if (!basePts.length || (mix === 0 && chainAngles.every(a => a === 0))) {
      return basePts.map(p => [...p]);
    }
    let previous = anchor;
    const lengths = basePts.map(point => {
      const length = Math.hypot(point[0]-previous[0], point[1]-previous[1]);
      previous = point;
      return length;
    });
    const total = lengths.reduce((sum, d) => sum + d, 0);
    let arc = 0, tip = [...anchor];
    previous = anchor;
    return basePts.map((point, i) => {
      const length = lengths[i];
      const dx = point[0]-previous[0], dy = point[1]-previous[1];
      previous = point;
      if (length === 0) return [...tip];
      arc += length;
      const t = arc / total;
      const link = t * Math.max(0, chainAngles.length - 1), index = Math.floor(link);
      const low = chainAngles[index] ?? 0;
      const bend = low + (link-index) * ((chainAngles[index+1] ?? low)-low);
      const weight = stiffnessCurve === 'quadratic' ? t*t :
        typeof stiffnessCurve === 'function' ? clamp(stiffnessCurve(t), 0, 1) : t;
      const heading = Math.atan2(dy, dx);
      const relative = Math.PI/2 + gravityRad - heading - bend;
      const turn = bend + mix * Math.atan2(Math.sin(relative), Math.cos(relative));
      const angle = heading + turn * (preserveArcLength ? weight : 1);
      let vx = length * Math.cos(angle), vy = length * Math.sin(angle);
      if (!preserveArcLength) {
        vx = dx + weight * (vx-dx);
        vy = dy + weight * (vy-dy);
      }
      let x = tip[0]+vx, y = tip[1]+vy;
      // Feed the corrected tip to the next segment. Multiple contacting
      // capsules may require more than one pass around a shoulder joint.
      let pass = 0;
      for (; pass < 8 && colliders.length; pass++) {
        let contact = false;
        for (const collider of colliders) {
          const resolved = collider.resolvePoint(x, y);
          x = resolved.x;
          y = resolved.y;
          contact ||= resolved.hit;
        }
        if (!contact) break;
      }
      tip = pass === 8 ? exitOverlap(x, y, colliders) : [x, y];
      return tip;
    });
  }
}
