/*
 * Deterministic pose targets and read-only probes on the Studio's solved meshes.
 * Positions and reported distances use the source rig canvas, not screen pixels.
 */
const AXES = ['angleX', 'angleY', 'angleZ', 'bodyAngleX', 'bodyAngleY', 'bodyAngleZ', 'bodyLeanZ'];
const targets = [
  [0.00, 'front', {}],
  [0.50, 'yaw-left', { angleX: -42, angleY: 0, angleZ: 0, bodyAngleX: -12 }],
  [0.98, 'up-left', { angleX: -40, angleY: 35, angleZ: -11, bodyAngleX: -16 }],
  [1.48, 'up-right', { angleX: 40, angleY: 35, angleZ: 12, bodyAngleX: 16 }],
  [1.96, 'yaw-right', { angleX: 42, angleY: 0, angleZ: 0, bodyAngleX: 12 }],
  [2.44, 'down-right', { angleX: 40, angleY: -36, angleZ: 14, bodyAngleX: 16 }],
  [2.94, 'down-left', { angleX: -40, angleY: -36, angleZ: -15, bodyAngleX: -16 }],
  [3.48, 'lean-down', { angleX: 0, angleY: -38, angleZ: 0, bodyLeanZ: 1, bodyAngleY: -16 }],
  [3.99, 'roll-right', { angleX: 10, angleY: -5, angleZ: 38, bodyAngleZ: -16 }],
  [4.53, 'roll-left', { angleX: -10, angleY: 5, angleZ: -38, bodyAngleZ: 16 }],
  [5.05, 'retreat-twist', { angleX: -15, angleY: 28, angleZ: 8, bodyLeanZ: -1, bodyAngleX: 27, bodyAngleY: 20, bodyAngleZ: -22 }],
  [5.60, 'return', {}],
];
const END_SECONDS = 5.75;
const HOLD_SECONDS = 0.11;

// Hold each extreme briefly to separate a bad held pose from a bad transition.
// Unspecified axes are restored to the selected expression's own native posture.
export function buildMotionFrames({ fps = 24 } = {}) {
  if (!Number.isFinite(fps) || fps < 4 || fps > 240) throw new RangeError('fps must be in [4,240]');
  const keys = targets.map(([t, name, pose]) => ({ frame: Math.round(t * fps), name, pose }));
  const last = Math.round(END_SECONDS * fps);
  const frames = [];
  let current = 0;
  for (let index = 0; index <= last; index++) {
    if (current + 1 < keys.length && index >= keys[current + 1].frame) current++;
    const a = keys[current], b = keys[current + 1] || a;
    const afterHold = Math.min(b.frame - 1, a.frame + Math.round(HOLD_SECONDS * fps));
    const raw = b === a || index <= afterHold ? 0 : (index - afterHold) / (b.frame - afterHold);
    const t = raw * raw * (3 - 2 * raw);
    const pose = {}, presetWeights = {};
    for (const key of AXES) {
      pose[key] = (a.pose[key] ?? 0) * (1 - t) + (b.pose[key] ?? 0) * t;
      presetWeights[key] = (key in a.pose ? 0 : 1 - t) + (key in b.pose ? 0 : t);
    }
    frames.push({
      index, time: index / fps,
      segment: t ? a.name + '-to-' + b.name : a.name,
      landmark: index === a.frame ? a.name : null, pose, presetWeights,
    });
  }
  return frames;
}

export function applyMotionPose(preset, frame) {
  const result = { ...preset };
  for (const key of AXES) result[key] = frame.pose[key] + (preset[key] ?? 0) * frame.presetWeights[key];
  return result;
}

function triangles(mesh) {
  const out = [];
  for (let n = 0; n < mesh.tris.length; n += 3) {
    const ids = [mesh.tris[n] * 2, mesh.tris[n + 1] * 2, mesh.tris[n + 2] * 2];
    const [a, b, c] = ids, p = mesh.basePos;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1];
    const det = ux * vy - uy * vx;
    if (Math.abs(det) >= 1) out.push({ ids, x: p[a], y: p[a + 1], ux, uy, vx, vy, det });
  }
  return out;
}

function station(tris, x, y, extrapolate = false) {
  let nearest = null, best = Infinity;
  for (const tri of tris) {
    const dx = x - tri.x, dy = y - tri.y;
    const b = (dx * tri.vy - dy * tri.vx) / tri.det;
    const c = (tri.ux * dy - tri.uy * dx) / tri.det, a = 1 - b - c;
    const outside = Math.max(0, -a, -b, -c);
    if (outside < 1e-5) return { ids: tri.ids, w: [a, b, c] };
    if (extrapolate && outside < best) {
      best = outside;
      nearest = { ids: tri.ids, w: [a, b, c] };
    }
  }
  return nearest;
}

function sample(points, s) {
  const [a, b, c] = s.ids, [wa, wb, wc] = s.w;
  return [points[a] * wa + points[b] * wb + points[c] * wc,
    points[a + 1] * wa + points[b + 1] * wb + points[c + 1] * wc];
}

function sharedStation(first, second, desired) {
  const bounds = [first, second].map(m => m.def.bbox);
  const [a, b] = bounds;
  const x0 = Math.max(a[0], b[0]), x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y0 = Math.max(a[1], b[1]), y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  if (x0 >= x1 || y0 >= y1) return null;
  const center = desired || [(x0 + x1) / 2, (y0 + y1) / 2];
  const candidates = [center];
  for (const mesh of [first, second]) {
    const p = mesh.basePos;
    for (let i = 0; i < p.length; i += 2) {
      if (p[i] >= x0 && p[i] <= x1 && p[i+1] >= y0 && p[i+1] <= y1) candidates.push([p[i], p[i+1]]);
    }
  }
  const distance = p => Math.hypot(p[0] - center[0], p[1] - center[1]);
  candidates.sort((l, r) => distance(l) - distance(r));
  const trisA = triangles(first), trisB = triangles(second);
  for (const [x, y] of candidates) {
    const anchor = station(trisA, x, y);
    if (!anchor) continue;
    const counterpart = station(trisB, x, y);
    if (counterpart) return [anchor, counterpart];
  }
  return null;
}

// Probe two surfaces at the same material point of their rest geometry. The
// limit is a screening tolerance in original-canvas units at a 2304px width.
// Facial features slide naturally over the face: inspect only temporal popping.
function seams(anchors, separateGarter) {
  const result = [
    ['hairpin_cross_bar_A', 'hairpin_cross_bar_B', 3],
    ['tail_seg_01_base', 'tail_seg_02_mid', 28],
    ['tail_seg_02_mid', 'tail_seg_03_upper', 28],
    ['tail_seg_03_upper', 'tail_spade_tip', 32],
    // The original split left the bat's wing in the stocking trim. In the
    // separated garter it hangs from the heart, and the heart sits on leather.
    separateGarter ? ['leg_L_garter_heart_buckle', 'leg_L_garter_strap', 8]
                   : ['leg_L_garter_bat_charm', 'leg_L_sock_lace_trim', 8],
    ['leg_L_garter_heart_buckle', 'leg_L_garter_bat_charm', 8],
    ['mouth_lip_upper_line', 'face_skin_base', null],
    ['mouth_lip_lower_line', 'face_skin_base', null],
  ];
  for (const side of ['L', 'R']) {
    const arm = 'arm_' + side + '_';
    result.push(
      ['hair_ribbon_' + side + '_bow', 'horn_' + side + '_base', 10],
      [arm + 'upper_sleeve', arm + 'forearm_sleeve', 14, anchors['elbow' + side]],
      [arm + 'shoulder_cap_bleed', arm + 'upper_sleeve', 14, anchors['shoulder' + side]],
      [arm + 'cuff_stripes', arm + 'forearm_sleeve', 14, anchors['wrist' + side]],
      ['eye_' + side + '_lash_upper_main', 'face_skin_base', null],
      ['brow_' + side + '_base', 'face_skin_base', null],
    );
  }
  return result;
}

// Find the nearest material point on the parent mesh. A pendant may rotate
// freely or slide across the parent without being marked as a detached joint.
function closestMaterial(mesh, points, x, y) {
  let best = Infinity, nearest = null;
  const tris = mesh.tris;
  for (let i = 0; i < tris.length; i += 3) {
    const ids = [tris[i] * 2, tris[i+1] * 2, tris[i+2] * 2];
    const [a,b,c] = ids;
    const ux = points[b] - points[a], uy = points[b+1] - points[a+1];
    const vx = points[c] - points[a], vy = points[c+1] - points[a+1];
    const dx = x - points[a], dy = y - points[a+1], det = ux * vy - uy * vx;
    if (Math.abs(det) > 1e-7) {
      const wb = (dx * vy - dy * vx) / det, wc = (ux * dy - uy * dx) / det;
      if (wb >= 0 && wc >= 0 && wb + wc <= 1) return { ids, w: [1-wb-wc,wb,wc], distance: 0 };
    }
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3, u = ids[j], v = ids[k];
      const ex = points[v]-points[u], ey = points[v+1]-points[u+1], len = ex*ex+ey*ey;
      const t = len ? Math.max(0, Math.min(1, ((x-points[u])*ex + (y-points[u+1])*ey)/len)) : 0;
      const rx = x-points[u]-t*ex, ry = y-points[u+1]-t*ey, dist = rx*rx+ry*ry;
      if (dist < best) {
        const w = [0,0,0]; w[j] = 1-t; w[k] = t;
        best = dist; nearest = { ids, w };
      }
    }
  }
  return nearest && { ...nearest, distance: Math.sqrt(best) };
}

function slidingAttachments() {
  const items = [
    ['choker_heart_ring','choker_band',0.5,0.05,10],
    ['choker_heart_charm','choker_heart_ring',0.5,0.05,10],
    ['face_skin_base','neck_cylinder_bleed',0.5,0.95,20],
    ['bang_center_main','hair_crown_cap',0.5,0.07,20],
  ];
  for (const side of ['L','R']) {
    items.push(
      ['earring_'+side+'_spade_heart','ear_'+side+'_base',0.5,0.08,13],
      ['horn_'+side+'_heart_charm','horn_'+side+'_silver_ring',0.5,0.12,12],
      ['arm_'+side+'_hand_behind','arm_'+side+'_cuff_stripes',0.5,0.55,18],
    );
  }
  return items;
}

const rigidPins = [
  'hairpin_bat', 'hairpin_cross_bar_A', 'hairpin_cross_bar_B', 'chest_bow_brooch_bat_heart',
  'cardigan_btn_L_01', 'cardigan_btn_L_02', 'cardigan_btn_L_03', 'cardigan_pin_cat',
  'cardigan_pin_bat', 'cardigan_crest_heart_wings',
];

export function createGeometryMonitor(renderer, rig) {
  const widthScale = rig.canvasSize[0] / 2304;
  const probes = [], missing = [];
  const separateGarter = renderer.layers.has('leg_L_garter_bat_charm_shadow_mul');
  for (const [layer, relatedLayer, limit, target] of seams(rig.anchors || {}, separateGarter)) {
    const a = renderer.layers.get(layer);
    let peer = relatedLayer, b = renderer.layers.get(peer);
    let pair = a && b && sharedStation(a, b, target);
    // Seamless-sleeve rigs store the forearm as a narrow fold overlay. In this
    // layout the cuff actually touches the full upper-sleeve mesh underneath.
    if (!pair && layer.endsWith('_cuff_stripes') && relatedLayer.endsWith('_forearm_sleeve')) {
      peer = relatedLayer.replace('_forearm_sleeve', '_upper_sleeve');
      b = renderer.layers.get(peer);
      pair = a && b && sharedStation(a, b, target);
    }
    if (!pair) { missing.push([layer, relatedLayer]); continue; }
    probes.push({ layer, relatedLayer: peer, kind: 'joint-drift', limit, measure() {
      const p = sample(a.curPos, pair[0]), q = sample(b.curPos, pair[1]);
      return [p[0] - q[0], p[1] - q[1]];
    } });
  }
  for (const [layer, relatedLayer, u, v, limit] of slidingAttachments()) {
    const child = renderer.layers.get(layer), parent = renderer.layers.get(relatedLayer);
    if (!child || !parent) { missing.push([layer,relatedLayer]); continue; }
    const [x,y,w,h] = child.def.bbox;
    const desired = [x+u*w, y+v*h];
    const pair = sharedStation(child, parent, desired);
    const root = pair?.[0] || closestMaterial(child, child.basePos, ...desired);
    if (!root) { missing.push([layer,relatedLayer]); continue; }
    const rest = sample(child.basePos, root);
    const restContact = closestMaterial(parent, parent.basePos, ...rest);
    if (!restContact) { missing.push([layer,relatedLayer]); continue; }
    const parentRest = sample(parent.basePos, restContact);
    probes.push({ layer, relatedLayer, kind: 'contact-gap', limit, measure() {
      const pos = sample(child.curPos, root);
      const parentPos = sample(parent.curPos, restContact);
      const closest = closestMaterial(parent, parent.curPos, ...pos);
      return [pos[0]-parentPos[0]-rest[0]+parentRest[0], pos[1]-parentPos[1]-rest[1]+parentRest[1],
        Math.max(0, (closest?.distance ?? Infinity) - restContact.distance)];
    } });
  }
  for (const layer of rigidPins) {
    const mesh = renderer.layers.get(layer), pin = mesh?.def.surfacePin;
    const parent = pin && renderer.layers.get(pin.parentId);
    if (!parent) { missing.push([layer, pin?.parentId || 'surfacePin']); continue; }
    const [x, y, w, h] = mesh.def.bbox;
    const parentBase = parent.evalBasePin(pin);
    const isCross = layer.startsWith('hairpin_cross');
    const pivot = isCross ? parentBase : [x + w * 0.5, y + h * 0.5];
    // A rigid accessory has an affine transform even when its rotation center
    // is in transparent space, outside the triangles of the actual texture.
    const probe = station(triangles(mesh), ...pivot, true);
    if (!probe) { missing.push([layer,pin.parentId]); continue; }
    probes.push({ layer, relatedLayer: pin.parentId, kind: 'pin-gap', limit: 5, measure() {
      const child = sample(mesh.curPos, probe), target = parent.evalPin(pin);
      return [child[0] - pivot[0] - target[0] + parentBase[0], child[1] - pivot[1] - target[1] + parentBase[1]];
    } });
  }

  const history = new Map();
  return {
    coverage: { checked: probes.map(p => [p.kind, p.layer, p.relatedLayer]), missing },
    inspect(drawList, frame) {
      const events = [];
      const metrics = { invalidVertices: 0, pinGapPx: 0, pinGapPart: null, jointDriftPx: 0,
        jointPart: null, contactGapPx: 0, contactPart: null, relativeJumpPx: 0, jumpPart: null, activeProbes: 0 };
      const visible = new Set();
      function record(kind, layer, relatedLayer, value, limit, unit, severity = 'review') {
        events.push({ kind, layer, relatedLayer, value: +value.toFixed(4), limit: +limit.toFixed(4), unit, severity });
      }
      for (const entry of drawList) {
        const mesh = renderer.layers.get(entry.id);
        if (entry.visible && entry.opacity > 0.2) visible.add(entry.id);
        let invalid = 0;
        for (let i = 0; i < mesh.curPos.length; i += 2) {
          if (!Number.isFinite(mesh.curPos[i]) || !Number.isFinite(mesh.curPos[i + 1])) invalid++;
        }
        if (invalid) {
          metrics.invalidVertices += invalid;
          record('invalid-vertex', entry.id, null, invalid, 0, 'vertices', 'error');
        }
      }
      for (const p of probes) {
        if (!visible.has(p.layer) || !visible.has(p.relatedLayer)) { history.delete(p); continue; }
        const [dx, dy, clearance] = p.measure();
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) { history.delete(p); continue; }
        metrics.activeProbes++;
        const value = clearance ?? Math.hypot(dx, dy), part = p.layer + '/' + p.relatedLayer;
        if (p.limit !== null) {
          const [field, label] = {
            'pin-gap': ['pinGapPx', 'pinGapPart'], 'joint-drift': ['jointDriftPx', 'jointPart'],
            'contact-gap': ['contactGapPx', 'contactPart'],
          }[p.kind];
          if (value > metrics[field]) { metrics[field] = value; metrics[label] = part; }
          if (value > p.limit * widthScale) record(p.kind, p.layer, p.relatedLayer, value, p.limit * widthScale, 'px');
        }
        // Second difference in relative coordinates removes a global translation
        // and constant-velocity motion. Reset the history across cuts/visibility.
        const prev = history.get(p);
        const time = frame.time;
        let vx = null, vy = null;
        if (prev && prev.index + 1 === frame.index && time > prev.time) {
          const dt = time - prev.time;
          vx = (dx - prev.dx) / dt; vy = (dy - prev.dy) / dt;
          if (prev.vx !== null) {
            const jump = Math.hypot(vx - prev.vx, vy - prev.vy) / ((dt + prev.dt) / 2 * 30 * 30);
            if (jump > metrics.relativeJumpPx) { metrics.relativeJumpPx = jump; metrics.jumpPart = part; }
            if (jump > 14 * widthScale) record('relative-jump', p.layer, p.relatedLayer, jump, 14 * widthScale, 'px/30fps-step²');
          }
        }
        history.set(p, { index: frame.index, time, dx, dy, vx, vy, dt: prev ? time - prev.time : 0 });
      }
      for (const field of ['pinGapPx','jointDriftPx','contactGapPx','relativeJumpPx']) metrics[field] = +metrics[field].toFixed(4);
      return { metrics, events };
    },
  };
}
