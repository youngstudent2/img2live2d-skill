/* img2live2d V3 Universal Solver — Full-Blooded Character-Agnostic Live2D Engine.
   Shared deterministically by WebGL2 Studio, replay, rig-audit, and skeleton-audit.
   - Default solver ('v3'):
       1. Cubism 3D Ellipsoidal Head Projection (cheek apples, nasal ridge, chin pitch taper,
          forehead rollback) with unified head/face/mouth/cavity surface coupling (zero mouth-exit,
          zero accordion chin fold).
       2. Waist/Pelvis-Anchored GarmentVolume Body Twist & Roll (legs/shoes stay planted!).
       3. 2x2 Spherical Eyelid Closure + Iris Jelly Highlight Lag + Pupil/Eye Scale + Brow Rig.
       4. Real Expression Layer Switching (showIn/hideIn/expressionLayers) + AIUEO Vowels.
       5. Dynamic Z-Order Head Occlusion (far ears/braids tuck behind face on high yaw).
       6. Anime See-Through Hair Passes (透眉/透眼) + Metallic Glint Specular (0.000 at rest).
       7. Multi-Segment Chain Skinning + 2-Link Arm IK + Barycentric Mesh Glue + Positive Jacobian Guard.
   - Opt-in legacy solver (rig.solver === 'legacy'): preserves exact v1 math for old recordings.
   Zero-drift guarantee: at neutral rest (all inputs 0), every delta, spec, and order shift is 0.000. */
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const limit = (value, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, Number(value) || 0));
  const unit = value => limit(value, 0, 1);
  const ease = (a, b, x) => {
    const t = unit((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  function lineY(line, x) {
    const t = unit((x - line.x) / line.width) * (line.y.length - 1);
    const i = Math.min(Math.floor(t), line.y.length - 2);
    return line.y[i] + (t - i) * (line.y[i + 1] - line.y[i]);
  }

  // ---- Character-agnostic 3D Ellipsoidal Head Deformer (from studio-v3 deformer-3d.js) ----
  function makeHeadDeformer(faceBBox, canvasW, canvasH) {
    const [left, top, width, height] = faceBBox;
    const cx = left + width * 0.5;
    const cy = top + height * 0.52;
    const focalLength = Math.max(width, height) * 3.4;
    const pivotZ = -Math.max(width, height) * 0.24;
    const perspectiveStrength = 0.28;
    const chinPitchTaper = 0.34;
    const foreheadRollback = 0.24;

    function evalSurfaceZ(px, py, layerDepth = 1) {
      const u = (px - cx) / (width * 0.5);
      const v = (py - top) / height;
      const cap = Math.max(0, 1 - (u * u + (2 * v - 1) ** 2) / 0.85);
      const apple = center => Math.exp(-((u - center) ** 2 / 0.11 + (v - 0.58) ** 2 / 0.028));
      const ridge = Math.exp(-(u * u / 0.045 + (v - 0.54) ** 2 / 0.048));
      const jaw = 1 - 0.26 * ease(0.62, 0.96, v);
      return width * cap * cap * jaw * (0.068 + 0.023 * (apple(-0.48) + apple(0.48))
        + 0.027 * ridge) * layerDepth;
    }

    function projectDelta(px, py, yawRad, pitchRad, layerDepth = 1) {
      const z0 = evalSurfaceZ(px, py, layerDepth);
      if (yawRad === 0 && pitchRad === 0) {
        return { dx: 0, dy: 0, z: z0, scale: 1 };
      }
      const x = px - cx, y = py - cy, z = z0 - pivotZ;
      const sinP = Math.sin(pitchRad), cosP = Math.cos(pitchRad);
      const sinY = Math.sin(yawRad), cosY = Math.cos(yawRad);
      const pitchedZ = sinP * y + cosP * z;
      let rx = cosY * x + sinY * pitchedZ;
      let ry = cosP * y - sinP * z;
      const zRot = pivotZ - sinY * x + cosY * pitchedZ;
      const focal = focalLength / Math.max(0.05, 0.35 + perspectiveStrength * 1.4);
      const scale = (focal - z0) / Math.max(200, focal - zRot);

      const pitch = limit(pitchRad / (38 * rad), -1, 1);
      const v = (py - top) / height, u = Math.abs(x) / (width * 0.5);
      const lower = ease(0.60, 0.85, v);
      const down = Math.max(0, -pitch) * chinPitchTaper;
      const cheek = ease(0.36, 0.46, v) * (1 - ease(0.50, 0.62, v));
      rx += x * down * (0.05 * cheek - 0.22 * lower * ease(0.10, 0.23, u));
      ry += height * down * lower * (0.015 + 0.011 * (1 - ease(0, 0.23, u)));

      const up = Math.max(0, pitch);
      const forehead = up * foreheadRollback * (1 - ease(0.16, 0.42, v));
      const rollback = height * 0.28 * forehead;
      rx += sinY * sinP * rollback + x * (up * 0.022 * ease(0.78, 0.85, v) - 0.04 * forehead);
      ry += cosP * rollback;
      return { dx: rx * scale - x, dy: ry * scale - y, z: zRot, scale };
    }

    return { cx, cy, left, top, width, height, evalSurfaceZ, projectDelta };
  }

  // ---- Character-agnostic 3D Garment Volume (from studio-v3 garment-volume.js) ----
  function makeGarmentVolume(headPivot, waistPivot, shoulderSpan, canvasW, canvasH) {
    const r = Math.max(40, shoulderSpan * 0.5);
    const h = Math.max(60, waistPivot[1] - headPivot[1]);
    const centerX = waistPivot[0];
    const centerY = headPivot[1] + 0.45 * h;
    const focalLength = 4.4 * r;
    const perspectiveStrength = 0.47;

    function evalZ(x, y, depth) {
      const t = (y - headPivot[1]) / h;
      const rib = Math.exp(-(((t - 0.43) / 0.42) ** 2));
      const u = (x - centerX) / (r * (0.86 + 0.14 * rib));
      const surface = (0.56 + 0.25 * rib) * Math.exp(-1.10 * u * u) - 0.29;
      return r * (surface + 0.20 * (depth - 0.36));
    }

    function projectCloth(px, py, depth, bodyX, bodyY) {
      if (!bodyX && !bodyY) return { dx: 0, dy: 0, weight: 0 };
      const t = unit((py - headPivot[1]) / h);
      const twist = 1 - 0.35 * t * t * (3 - 2 * t);
      const yawRad = bodyX * 26 * rad * twist;
      const pitchRad = bodyY * 13 * rad * twist;
      const z0 = evalZ(px, py, depth);
      const x = px - centerX, y = py - centerY, z = z0;
      const sinP = Math.sin(pitchRad), cosP = Math.cos(pitchRad);
      const sinY = Math.sin(yawRad), cosY = Math.cos(yawRad);
      const pitchedZ = sinP * y + cosP * z;
      const rx = cosY * x + sinY * pitchedZ;
      const ry = cosP * y - sinP * z;
      const zRot = -sinY * x + cosY * pitchedZ;
      const focal = focalLength / Math.max(0.05, 0.35 + perspectiveStrength * 1.4);
      const scale = (focal - z0) / Math.max(200, focal - zRot);
      const lateral = (px - headPivot[0]) / (r * 0.58);
      const release = unit(t / 0.5);
      const core = 1 - (1 - release * release * (3 - 2 * release)) * Math.exp(-lateral * lateral);
      const shoulder = unit((Math.abs(lateral) - 0.7) / 1.5);
      const weight = core * (1 - 0.58 * shoulder * shoulder * (3 - 2 * shoulder));
      return { dx: rx * scale - x, dy: ry * scale - y, weight };
    }

    return { projectCloth };
  }

  // ---- Positive-Jacobian Mesh Safeguard (from studio-v3 deformer-3d.js) ----
  function area2(pos, a, b, c) {
    const i = 2 * a, j = 2 * b, k = 2 * c;
    return (pos[j] - pos[i]) * (pos[k + 1] - pos[i + 1]) -
      (pos[j + 1] - pos[i + 1]) * (pos[k] - pos[i]);
  }

  function guardMeshPositiveJacobian(base, cur, tris, pinnedSet, minAreaRatio = 0.04, iterations = 4) {
    if (!tris || tris.length < 6) return;
    let failed = [];
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      const ref = area2(base, a, b, c);
      if (Math.abs(ref) < 1.0) continue;
      if (area2(cur, a, b, c) / ref < minAreaRatio) failed.push(t);
    }
    if (!failed.length) return;
    const nVerts = base.length / 2;
    const neighbors = Array.from({ length: nVerts }, () => new Set());
    for (let t = 0; t < tris.length; t += 3) {
      if (area2(base, tris[t], tris[t + 1], tris[t + 2]) === 0) continue;
      for (let j = 0; j < 3; j++) {
        const a = tris[t + j], b = tris[t + (j + 1) % 3];
        neighbors[a].add(b); neighbors[b].add(a);
      }
    }
    for (let pass = 0; pass < iterations && failed.length; pass++) {
      const moving = new Set();
      for (const t of failed) {
        for (let j = 0; j < 3; j++) {
          const idx = tris[t + j];
          if (!pinnedSet || !pinnedSet.has(idx)) moving.add(idx);
        }
      }
      if (!moving.size) break;
      const updates = [];
      for (const i of moving) {
        const nb = neighbors[i];
        if (!nb.size) continue;
        let dx = 0, dy = 0;
        for (const j of nb) { dx += cur[2 * j] - base[2 * j]; dy += cur[2 * j + 1] - base[2 * j + 1]; }
        updates.push([i, cur[2 * i] + 0.5 * (base[2 * i] + dx / nb.size - cur[2 * i]),
          cur[2 * i + 1] + 0.5 * (base[2 * i + 1] + dy / nb.size - cur[2 * i + 1])]);
      }
      for (const [i, x, y] of updates) { cur[2 * i] = x; cur[2 * i + 1] = y; }
      failed = [];
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t], b = tris[t + 1], c = tris[t + 2];
        const ref = area2(base, a, b, c);
        if (Math.abs(ref) < 1.0) continue;
        if (area2(cur, a, b, c) / ref < minAreaRatio) failed.push(t);
      }
    }
  }

  // ---- Multi-segment chain skinning & 2-link arm IK (shared by v3 and legacy) ----
  function linkFrames(chain, pose, lagX, lagY, breath) {
    const { points: p, kind, strength = 1 } = chain, n = p.length - 1;
    const [rootX, rootY] = p[0];
    const frames = [];
    let x = rootX, y = rootY, elbow, wrist;
    if (kind === 'arm') {
      const ax = p[1][0] - x, ay = p[1][1] - y;
      const bx = p[2][0] - p[1][0], by = p[2][1] - p[1][1];
      const a = Math.hypot(ax, ay), b = Math.hypot(bx, by);
      const u = ax + bx + (a + b) * strength * 0.08 * pose.x;
      const v = ay + by - (a + b) * strength * 0.07 * pose.y;
      const d = limit(Math.hypot(u, v), Math.max(1e-7, Math.abs(a - b)), a + b);
      const dir = Math.atan2(v, u);
      const sign = ax * by - ay * bx < 0 ? 1 : -1;
      const turn = dir + sign * Math.acos(limit((a * a + d * d - b * b) / (2 * a * d)));
      elbow = [x + a * Math.cos(turn), y + a * Math.sin(turn)];
      wrist = [x + d * Math.cos(dir), y + d * Math.sin(dir)];
    }
    for (let j = 0; j < n; j++) {
      const [ox, oy] = p[j], dx = p[j + 1][0] - ox, dy = p[j + 1][1] - oy;
      let turn;
      if (kind === 'arm') {
        const [ex, ey] = j ? wrist : elbow;
        turn = Math.atan2(ey - y, ex - x) - Math.atan2(dy, dx);
      } else {
        const t = j / (n - 1), heading = Math.atan2(dy, dx);
        const gain = kind === 'tail' ? 1.35 : kind === 'ribbon' ? 1.18 : 1;
        const swing = lagX * 7 * Math.sin(heading) - lagY * 4 * Math.cos(heading);
        const drape = kind === 'tail' ? pose.x * 5 + breath * 1.5 : -pose.z * 2.7 + breath * 0.6;
        turn = strength * gain * rad * t * (drape + swing * (0.55 + 0.45 * t));
      }
      const c = Math.cos(turn), s = Math.sin(turn);
      frames.push({ ox, oy, tx: x - ox, ty: y - oy, c: c - 1, s });
      x += c * dx - s * dy;
      y += s * dx + c * dy;
    }
    return frames;
  }

  function skin(mesh, chain, pose, lagX, lagY, breath) {
    const { verts: src, tris } = mesh;
    if (!chain || chain.strength === 0 ||
        !(pose.x || pose.y || pose.z || lagX || lagY || breath)) return src;
    const frames = linkFrames(chain, pose, lagX, lagY, breath);
    const dst = new Array(src.length);
    for (let i = 0; i < src.length; i += 2) {
      const x = src[i], y = src[i + 1], [l, r, t] = chain.weights[i / 2];
      const a = frames[l], b = frames[r];
      const ax = x - a.ox, ay = y - a.oy, bx = x - b.ox, by = y - b.oy;
      dst[i] = x + (1 - t) * (a.tx + a.c * ax - a.s * ay) + t * (b.tx + b.c * bx - b.s * by);
      dst[i + 1] = y + (1 - t) * (a.ty + a.s * ax + a.c * ay) + t * (b.ty + b.s * bx + b.c * by);
    }
    let amount = 1;
    for (let j = 0; j < tris.length; j += 3) {
      const i = 2 * tris[j], a = 2 * tris[j + 1], b = 2 * tris[j + 2];
      const x = src[a] - src[i], y = src[a + 1] - src[i + 1], u = src[b] - src[i], v = src[b + 1] - src[i + 1];
      const dx = dst[a] - dst[i] - x, dy = dst[a + 1] - dst[i + 1] - y;
      const du = dst[b] - dst[i] - u, dv = dst[b + 1] - dst[i + 1] - v;
      const A = dx * dv - dy * du, B = x * dv + dx * v - y * du - dy * u, C = 0.82 * (x * v - y * u);
      const disc = B * B - 4 * A * C;
      if (disc <= 0 || (B >= 0 && A >= 0)) continue;
      const t = 2 * C / (Math.sqrt(disc) - B);
      if (t > 0 && t < amount) amount = t;
    }
    if (amount < 1) for (let i = 0; i < src.length; i++) dst[i] = src[i] + (dst[i] - src[i]) * amount;
    return dst;
  }

  function prepareGlue(glues, byId) {
    const pins = [], members = new Map(), fields = [], pinnedVerts = new Map();
    for (const { a, b, pairs, radius } of glues) {
      for (const [ia, ib, w] of pairs) {
        const index = pins.push({ a, b, i: ia * 2, j: ib * 2, w }) - 1;
        for (const [id, k] of [[a, ia], [b, ib]]) {
          if (!members.has(id)) members.set(id, []);
          members.get(id).push({ index, k: k * 2, r: radius * Math.max(...byId.get(id).bbox.slice(2)) });
          if (!pinnedVerts.has(id)) pinnedVerts.set(id, new Set());
          pinnedVerts.get(id).add(k);
        }
      }
    }
    for (const [id, list] of members) {
      const src = byId.get(id).mesh.verts;
      for (let i = 0; i < src.length; i += 2) {
        const weights = [];
        let total = 0, falloff = 0;
        for (const { index, k, r } of list) {
          if (i === k) { weights.length = 0; weights.push([index, 1]); total = falloff = 1; break; }
          const d = Math.hypot(src[i] - src[k], src[i + 1] - src[k + 1]) / r;
          if (d >= 1) continue;
          const factor = 1 - ease(0, 1, d), weight = factor / (d * d);
          weights.push([index, weight]);
          total += weight;
          falloff = Math.max(falloff, factor);
        }
        if (total) fields.push({ id, i, weights: weights.map(([p, w]) => [p, w / total * falloff]) });
      }
    }
    const apply = layers => {
      const shifts = pins.map(({ a, b, i, j, w }) => {
        const u = layers[a].verts, v = layers[b].verts;
        return { a, w, x: v[j] - u[i], y: v[j + 1] - u[i + 1] };
      });
      for (const { id, i, weights } of fields) {
        const verts = layers[id].verts;
        for (const [p, f] of weights) {
          const { a, w, x, y } = shifts[p], m = f * (id === a ? w : w - 1);
          verts[i] += x * m; verts[i + 1] += y * m;
        }
      }
    };
    apply.pinnedVerts = pinnedVerts;
    return apply;
  }

  function custom(layer, pose, src) {
    const { drive = {}, bbox: [x, y, w, h] } = layer;
    const [cx, cy] = drive.pivot || [x + w / 2, y + h / 2];
    const [xx, xy] = drive.angleX || [0, 0], [yx, yy] = drive.angleY || [0, 0];
    const dx = cx + xx * pose.x + yx * pose.y, dy = cy + xy * pose.x + yy * pose.y;
    const roll = (drive.angleZ || 0) * pose.z * rad;
    const c = Math.cos(roll), s = Math.sin(roll), verts = new Array(src.length);
    for (let i = 0; i < src.length; i += 2) {
      const u = src[i] - cx, v = src[i + 1] - cy;
      verts[i] = dx + c * u - s * v;
      verts[i + 1] = dy + s * u + c * v;
    }
    return { verts, opacity: layer.opacity, visible: layer.visible };
  }

  const DEFAULT_DEPTH = {
    ear: 0.28, face: 0.72, sclera: 0.86, lash: 0.88, lid: 0.88, iris: 0.80,
    brow: 1.02, feature: 0.92, mouth: 1.06, cavity: 0.84, hair: 1.08, accessory: 1.18,
    neck: 0.42, body: 0.55, tail: 0.25,
  };
  const isHighlightLayer = l => l.jelly > 0 || /highlight|catchlight|sparkle|star|glint|高光|星/i.test(l.id + ' ' + (l.label || ''));
  const isNoseLayer = l => /nose|鼻/i.test(l.id + ' ' + (l.label || ''));
  const isLegOrFootLayer = (l, waistY) => {
    if (/leg|thigh|calf|shin|knee|ankle|sock|shoe|boot|foot|feet|garter|腿|袜|鞋|脚/i.test(l.id + ' ' + (l.label || ''))) return true;
    return l.role === 'body' && l.bbox[1] > waistY;
  };
  const isSkirtLayer = l => /skirt|裙/i.test(l.id + ' ' + (l.label || ''));
  const isFrontHairLayer = l => l.role === 'hair' && !/back|rear|后发|内层/i.test(l.id + ' ' + (l.label || ''));

  function defaultWaistAndShoulders(rig, head) {
    const [width, height] = rig.canvasSize;
    const [hx, hy, hw, hh] = head || [width * 0.25, height * 0.12, width * 0.5, height * 0.36];
    const anchors = rig.anchors || {};
    const headPivot = anchors.headPivot || [hx + hw * 0.5, hy + hh * 0.92];
    let waistY = anchors.waistPivot?.[1];
    let waistX = anchors.waistPivot?.[0] ?? (hx + hw * 0.5);
    if (waistY == null) {
      const skirt = rig.layers.find(l => isSkirtLayer(l));
      if (skirt) {
        waistY = skirt.bbox[1] + skirt.bbox[3] * 0.12;
      } else {
        const bodies = rig.layers.filter(l => l.role === 'body');
        if (bodies.length) {
          const maxBodyY = Math.max(...bodies.map(l => l.bbox[1] + l.bbox[3]));
          const isFullBody = maxBodyY > hy + hh * 3.2;
          waistY = isFullBody ? hy + hh * 2.25 : Math.min(height * 0.88, maxBodyY * 0.95);
        } else {
          waistY = Math.min(height * 0.82, hy + hh * 2.25);
        }
      }
    }
    const torsoLayers = rig.layers.filter(l => l.role === 'body' && l.bbox[1] < waistY && !/arm|sleeve|hand|袖|手/i.test(l.id));
    let shoulderSpan = hw * 1.45;
    if (anchors.shoulderL && anchors.shoulderR) {
      shoulderSpan = Math.max(hw * 0.9, Math.abs(anchors.shoulderR[0] - anchors.shoulderL[0]));
    } else if (torsoLayers.length) {
      const minX = Math.min(...torsoLayers.map(l => l.bbox[0]));
      const maxX = Math.max(...torsoLayers.map(l => l.bbox[0] + l.bbox[2]));
      shoulderSpan = Math.max(hw * 1.1, Math.min(hw * 2.6, (maxX - minX) * 0.85));
    }
    return { headPivot, waistPivot: [waistX, waistY], shoulderSpan };
  }

  function createLegacy(rig) {
    const { binding = {}, motionRange: range = {}, canvasSize: [width, height] } = rig;
    const { head, eyes = {}, mouth = {} } = binding;
    const [hx, hy, hw, hh] = head || [0, 0, width, height];
    const [cx, cy] = binding.pivot || [hx + hw / 2, hy + hh * 0.92];
    const by = hy + hh, sy = hy + hh * 0.56;
    const byId = new Map(rig.layers.map(l => [l.id, l]));
    const chains = new Map((binding.skeleton?.chains || []).map(c => [c.layer, c]));
    const glue = prepareGlue(binding.skeleton?.glues || [], byId);
    const isEye = new Set(['iris', 'sclera', 'lash', 'lid']);
    function solve(input = {}) {
      const pose = { x: limit(input.angleX), y: limit(input.angleY), z: limit(input.angleZ) };
      const yaw = pose.x * (range.yawDeg ?? 15) * rad;
      const pitch = pose.y * (range.pitchDeg ?? 12) * rad;
      const roll = pose.z * (range.rollDeg ?? 12) * rad;
      const sinR = Math.sin(roll), cosR = Math.cos(roll);
      const sinX = Math.sin(yaw), sinY = Math.sin(pitch), shrinkX = 1 - Math.cos(yaw);
      const gazeX = limit(input.gazeX), gazeY = limit(input.gazeY);
      const blink = unit(input.blink), open = unit(input.mouth), smile = unit(input.smile);
      const breath = limit(input.breath), lagX = limit(input.lagX), lagY = limit(input.lagY);
      const bx = limit(input.bodyX) * Math.sin((range.bodyDeg ?? 0) * rad);
      const lift = (limit(input.bodyY) * Math.sin((range.bodyDeg ?? 0) * rad) * 0.08 + breath * 0.009) * hh;
      const layers = Object.create(null);
      for (const layer of rig.layers) {
        const { role, side, bbox: [left, top, w, h], mesh } = layer;
        const chain = chains.get(layer.id);
        const rest = skin(mesh, chain, pose, lagX, lagY, breath);
        if (!head || !role || role === 'custom') {
          layers[layer.id] = custom(layer, pose, rest);
          continue;
        }
        const eye = eyes[side], ocular = isEye.has(role) && eye?.center;
        const [ex, ey] = eye?.center || [0, 0];
        const [ew, eh] = eye?.size || [0, 0];
        const shut = unit(input['blink' + side] ?? blink);
        const bend = 0.137 - 0.282 * smile;
        const lidAlpha = eye?.seal ? ease(0.54, 0.68, shut) : ease(0.66, 0.90, shut);
        const [tx, ty] = layer.drive?.pivot || [left + w * 0.5, top + h * 0.15];
        const tailAngle = rad * (pose.x * 5 + lagX * 7 + breath * 1.8);
        const tc = Math.cos(tailAngle), ts = Math.sin(tailAngle);
        const verts = new Array(mesh.verts.length);
        let opacity = layer.opacity;
        if (ocular) {
          if (role === 'lid') opacity *= lidAlpha;
          else if (role === 'lash') opacity *= 1 - (eye.seal ? ease(0.59, 0.72, shut) : lidAlpha);
          else opacity *= 1 - (eye.seal ? ease(0.58, 0.78, shut) : ease(0.93, 0.998, shut));
        } else if (role === 'cavity') {
          opacity *= ease(0.02, 0.14, open);
        }
        for (let i = 0; i < mesh.verts.length; i += 2) {
          let x = rest[i], y = rest[i + 1];
          const u = (x - left) / w, v = (y - top) / h;
          if (ocular) {
            if (role === 'iris') {
              // The upper rim is already tucked under the lash. Blend the
              // displacement out there so the clipped edge never flashes.
              x += gazeX * ew * 0.10 * ease(0, 0.35, v);
              y -= gazeY * eh * 0.075 * ease(0, 0.32, v);
            } else if (eye.seal && (role === 'lid' || role === 'sclera' || role === 'lash')) {
              const { closed, open: openLine, smile: liftSeal } = eye.seal;
              const t = unit((x - closed.x) / closed.width);
              const arc = 4 * t * (1 - t);
              const baseline = lineY(closed, x);
              const seam = baseline - liftSeal * eh * smile * arc;
              if (role === 'lid') {
                const start = openLine ? lineY(openLine, x) : ey - 0.37 * eh * arc;
                y += (seam - baseline) + (start - seam) * (1 - shut);
              } else {
                const lower = ease(0.22, 0.95, (y - ey) / eh + 0.5);
                const rise = 4 * shut * (1 - shut);
                const weight = role === 'lash' && openLine?.y?.length ? 0.34 * (y - lineY(openLine, x)) : 0;
                y += (seam + weight - y) * shut * 0.998;
                if (role === 'sclera') y += eh * rise * lower * (0.142 * arc - 0.096);
              }
            } else if (role === 'lid' && layer.generated) {
              const outer = side === 'L' ? 1 - u : u;
              const wing = ease(0.74, 1, outer);
              const taper = Math.pow(Math.max(0.0005, Math.sin(Math.PI * u)), 0.55);
              x += (side === 'L' ? -1 : 1) * wing * ew * 0.117;
              const closed = 0.008 + bend * 4 * u * (1 - u) - 0.074 * wing * ease(0.78, 1, shut);
              const upper = -0.085 - 0.42 * Math.sin(Math.PI * u);
              y = ey + eh * (closed * shut + upper * (1 - shut) + (v - 0.5) * (0.079 + 0.044 * outer) * taper);
            } else if (role === 'sclera' || role === 'lash') {
              const q = unit((x - ex) / ew + 0.5);
              const seam = ey + eh * (0.008 + bend * 4 * q * (1 - q));
              const t = role === 'sclera' ? shut * 0.998 : shut * 0.979;
              const rise = 4 * shut * (1 - shut);
              const lower = ease(0.22, 0.95, (y - ey) / eh + 0.5);
              const curve = 4 * q * (1 - q);
              y += (seam - y) * t + eh * rise * lower * (0.142 * curve - 0.096);
            }
          } else if (role === 'brow') {
            const outward = side === 'L' ? 1 - u : u;
            const mask = layer.joinedBrow ? Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * 0.55 : 1;
            y += hh * ((0.009 - 0.032 * outward) * smile + 0.008 * shut) * mask;
          } else if ((role === 'mouth' || role === 'cavity') && mouth.corners) {
            const [mx, my] = mouth.corners[0], [mw, mh] = mouth.size;
            const q = (x - mx) / mw, rel = 2 * q - 1;
            if (role === 'cavity') {
              if (layer.generated) {
                const index = (i / 2) % (mesh.grid[0] + 1);
                const line = mouth.stroke[index];
                const taper = Math.pow(Math.max(0.001, 4 * u * (1 - u)), 0.70);
                const upper = my + line * mh;
                const lower = my + mh * 0.60 + mw * 0.50 * taper;
                y = upper + v * Math.max(0.05, (lower - upper) * open);
              } else {
                y = my + (y - my) * open;
              }
            }
            x += smile * mw * 0.066 * rel;
            y -= smile * mw * 0.078 * rel * rel;
          } else if (role === 'tail' && !chain) {
            const dx = x - tx, dy = y - ty;
            const free = ease(0.58, 1.04, Math.hypot(dx, dy) / Math.max(w, h));
            x += free * (dx * (tc - 1) - dy * ts);
            y += free * (dx * ts + dy * (tc - 1));
          }
          const bodyWeight = 1 - ease(by, Math.max(by + 1, height), y);
          const baseX = x + bodyWeight * (hw * 0.29 * bx + 0.003 * (x - cx) * breath);
          const baseY = y - bodyWeight * lift;
          if (role === 'body' || role === 'tail') {
            verts[i] = baseX; verts[i + 1] = baseY;
            continue;
          }
          const depthX = (x - cx) / (0.56 * hw), depthY = (y - sy) / (0.74 * hh);
          const depth = 1 / (1 + 0.8 * depthX * depthX + 0.44 * depthY * depthY);
          const vx = (x - cx) * (1 - shrinkX * (0.25 + 0.75 * depth)) + hw * sinX * (0.06 + 0.32 * depth);
          const vy = (y - cy) - hh * sinY * (0.046 + 0.25 * depth);
          let headX = baseX + vx * cosR - vy * sinR - (x - cx);
          let headY = baseY + vx * sinR + vy * cosR - (y - cy);
          const span = binding.hairFalloff && role === 'hair'
            ? Math.max(0, Math.abs(mesh.verts[i] - cx) - hw * 0.30) : 0;
          const anchor = ocular || role === 'feature' || role === 'mouth' || role === 'cavity'
            ? 0.17 : ease(hy + 0.52 * hh - span * 0.25, by - 0.04 * hh + span * 0.65, mesh.verts[i + 1]);
          headX += (baseX - headX) * anchor;
          headY += (baseY - headY) * anchor;
          if (role === 'hair' && !chain) {
            const loose = ease(by + 0.14 * hh, by + 0.95 * hh, y) * ease(0.42, 0.85, Math.abs(x - cx) / hw);
            headX -= loose * hw * (0.043 * lagX + 0.016 * pose.z);
            headY += loose * hh * (0.022 * lagY + 0.006 * breath);
          }
          verts[i] = headX; verts[i + 1] = headY;
        }
        const visible = layer.visible && (!layer.generated || byId.get(layer.owner)?.visible) && opacity > 0.0001;
        layers[layer.id] = { verts, opacity: visible ? opacity : 0, visible };
      }
      glue(layers);
      const theta = limit(input.bodyZ) * (range.bodyDeg || 0) * rad;
      const scale = 1 + 0.045 * limit(input.bodyLeanZ) * (range.bodyLeanZ || 0);
      if (theta || scale !== 1) {
        const ox = width * 0.5, oy = height * 0.77, c = scale * Math.cos(theta), s = scale * Math.sin(theta);
        for (const { verts } of Object.values(layers)) {
          for (let i = 0; i < verts.length; i += 2) {
            const dx = verts[i] - ox, dy = verts[i + 1] - oy;
            verts[i] = ox + dx * c - dy * s;
            verts[i + 1] = oy + dx * s + dy * c;
          }
        }
      }
      return { layers };
    }
    return { solve };
  }

  function createV3(rig, { deformHiddenAtRest = false } = {}) {
    const { binding = {}, motionRange: range = {}, canvasSize: [width, height] } = rig;
    const { head, eyes = {}, mouth = {} } = binding;
    const [hx, hy, hw, hh] = head || [0, 0, width, height];
    const byId = new Map(rig.layers.map(l => [l.id, l]));
    const chains = new Map((binding.skeleton?.chains || []).map(c => [c.layer, c]));
    const glue = prepareGlue(binding.skeleton?.glues || [], byId);
    const isEye = new Set(['iris', 'sclera', 'lash', 'lid']);

    const headDeformer = head ? makeHeadDeformer(head, width, height) : null;
    const { headPivot, waistPivot, shoulderSpan } = defaultWaistAndShoulders(rig, head);
    const garment = head ? makeGarmentVolume(headPivot, waistPivot, shoulderSpan, width, height) : null;
    const torsoH = Math.max(80, waistPivot[1] - headPivot[1]);
    const faceId = binding.face || rig.layers.find(l => l.role === 'face')?.id || null;
    const baseOrder = new Map(rig.layers.map((l, i) => [l.id, 1000 * i / Math.max(1, rig.layers.length - 1)]));

    // Precompute dynamic head-occlusion Z-order sets (far ear & far braids tuck behind face!)
    const occCfg = rig.headOcclusion || {};
    const occSets = { L: new Set(occCfg.ears?.L || []), R: new Set(occCfg.ears?.R || []) };
    const braidSets = { L: new Set(occCfg.braids?.L || []), R: new Set(occCfg.braids?.R || []) };
    for (const l of rig.layers) {
      if (l.role === 'ear' && (l.side === 'L' || l.side === 'R')) occSets[l.side].add(l.id);
      if (l.role === 'hair' && (l.side === 'L' || l.side === 'R') && /braid|side_braid|辫/i.test(l.id + ' ' + (l.label || ''))) {
        braidSets[l.side].add(l.id);
      }
    }
    const exprLayersCfg = rig.expressionLayers || {};
    const lastFrontHairIdx = rig.layers.reduce((acc, l, i) => isFrontHairLayer(l) ? i : acc, -1);

    // Precompute waist-anchored body roll falloff weight per vertex.
    const waistY = waistPivot[1];
    const bodyWeightAt = (px, py, layer) => {
      if (isLegOrFootLayer(layer, waistY)) {
        // Legs/socks/shoes stay pinned to the ground plane; only upper thigh near hip softens gently.
        return 1 - ease(waistY - torsoH * 0.05, waistY + torsoH * 0.25, py);
      }
      if (isSkirtLayer(layer)) {
        return 1 - ease(waistY, waistY + torsoH * 0.55, py) * 0.65;
      }
      return 1 - ease(waistY + torsoH * 0.05, waistY + torsoH * 0.72, py);
    };

    const layerDepth = layer => {
      if (Number.isFinite(layer.depth)) return layer.depth;
      if (isNoseLayer(layer)) return 1.24;
      if (layer.role === 'hair' && /back|rear|后发|内层/i.test(layer.id + ' ' + (layer.label || ''))) return 0.30;
      if (layer.role === 'body' && /bow|ribbon|badge|id|crest|领结|胸针|学生证/i.test(layer.id + ' ' + (layer.label || ''))) return 1.15;
      return DEFAULT_DEPTH[layer.role] ?? 0.75;
    };

    const hasMotion = input => Boolean(
      input.angleX || input.angleY || input.angleZ ||
      input.gazeX || input.gazeY ||
      input.bodyX || input.bodyY || input.bodyZ || input.bodyLeanZ ||
      input.blink || input.blinkL || input.blinkR ||
      input.mouth || input.smile || input.eyeSmile || input.eyeSmileL || input.eyeSmileR ||
      input.browY || input.browAngle || input.cheekPuff || input.mouthForm ||
      (input.eyeScale != null && input.eyeScale !== 1) ||
      (input.pupilScale != null && input.pupilScale !== 1) ||
      (input.mouthWidth != null && input.mouthWidth !== 1) ||
      input.breath || input.lagX || input.lagY || input.jellyX || input.jellyY ||
      input.blush || input.starry || input.tears || input.gloom ||
      (input.vowel && input.vowel !== 'closed') ||
      (input.expression && input.expression !== 'neutral')
    );

    function solve(input = {}) {
      const pose = { x: limit(input.angleX), y: limit(input.angleY), z: limit(input.angleZ) };
      const yawDeg = range.yawDeg ?? 35;
      const pitchDeg = range.pitchDeg ?? 28;
      const rollDeg = range.rollDeg ?? 24;
      const bodyDeg = range.bodyDeg ?? 14;
      const yaw = pose.x * yawDeg * rad;
      const pitch = pose.y * pitchDeg * rad;
      const roll = pose.z * rollDeg * rad;
      const sinR = Math.sin(roll), cosR = Math.cos(roll);
      const shrinkX = 1 - Math.cos(yaw);
      const gazeX = limit(input.gazeX), gazeY = limit(input.gazeY);
      const blink = unit(input.blink), open = unit(input.mouth), smile = unit(input.smile);
      const eyeSmileGlobal = input.eyeSmile != null ? unit(input.eyeSmile) : smile;
      const eyeScale = limit(input.eyeScale ?? 1, 0.3, 2.0);
      const pupilScale = limit(input.pupilScale ?? 1, 0.3, 2.0);
      const browY = limit(input.browY || 0);
      const browAngle = limit(input.browAngle || 0);
      const cheekPuff = unit(input.cheekPuff || 0);
      const mouthForm = limit(input.mouthForm || 0);
      const mouthWidth = limit(input.mouthWidth ?? 1, 0.4, 1.8);
      const breath = limit(input.breath), lagX = limit(input.lagX), lagY = limit(input.lagY);
      const jellyX = limit(input.jellyX || 0), jellyY = limit(input.jellyY || 0);
      const bodyX = limit(input.bodyX), bodyY = limit(input.bodyY), bodyZ = limit(input.bodyZ);
      const bodyLeanZ = limit(input.bodyLeanZ) * (range.bodyLeanZ ?? 1);
      const bx = bodyX * Math.sin(bodyDeg * rad);
      const lift = (bodyY * Math.sin(bodyDeg * rad) * 0.14 + breath * 0.012) * hh;
      const thetaBody = bodyZ * bodyDeg * rad;
      const cosB = Math.cos(thetaBody), sinB = Math.sin(thetaBody);
      const leanScale = 1 + 0.04 * bodyLeanZ;

      const exprName = input.expression || 'neutral';
      const exprW = exprName === 'neutral' ? 0 : unit(input.expressionWeight ?? 1);
      const exprRule = exprLayersCfg[exprName] || null;
      const exprShow = new Set(exprRule?.show || []);
      const exprHide = new Set(exprRule?.hide || []);
      const activeVowel = input.vowel && input.vowel !== 'closed' ? input.vowel : '';
      const hasActiveVowelLayer = Boolean(activeVowel && rig.layers.some(l => l.vowel === activeVowel));
      const seeThroughCfg = rig.seeThrough === false ? null : (rig.seeThrough || {});
      const seeThroughAmt = input.seeThrough != null
        ? unit(input.seeThrough)
        : (seeThroughCfg?.enabled ? unit(seeThroughCfg.browAlpha ?? 0.28) : 0);
      const seeThroughEyeAmt = seeThroughCfg?.enabled ? unit(seeThroughCfg.eyeAlpha ?? 0) : 0;

      const motionEnergy = Math.min(1, Math.hypot(pose.x, pose.y, pose.z * 0.7, bodyX * 0.5, lagX * 0.6));
      const anyMoving = hasMotion(input);
      const layers = Object.create(null);
      const drawOrder = new Map();
      const extraMeta = Object.create(null);
      const extraPasses = [];

      const disabledGroups = new Set(input.disabledGroups || []);

      for (const layer of rig.layers) {
        const { id, role, side, bbox: [left, top, w, h], mesh } = layer;
        const depth = layerDepth(layer);
        const chain = chains.get(id);
        const rest = skin(mesh, chain, pose, lagX, lagY, breath);

        // Visibility / Expression Layer / Vowel / ToggleGroup evaluation
        let opacity = layer.opacity;
        let isExprVisible = layer.visible !== false;
        if (layer.toggleGroup && disabledGroups.has(layer.toggleGroup)) {
          isExprVisible = false;
        }
        let exprShownOnce = false;
        if (layer.showIn && layer.showIn.length) {
          const hit = layer.showIn.includes(exprName);
          if (hit && exprW > 0.001) { isExprVisible = true; opacity *= exprW; exprShownOnce = true; }
          else if (!layer.defaultVisible) { isExprVisible = false; }
        }
        if (layer.hideIn && layer.hideIn.length && layer.hideIn.includes(exprName) && exprW > 0.001) {
          opacity *= 1 - exprW;
        }
        if (exprShow.has(id) && exprW > 0.001) {
          isExprVisible = true;
          if (!exprShownOnce) { opacity *= exprW; exprShownOnce = true; }
        }
        if (exprHide.has(id) && exprW > 0.001) { opacity *= 1 - exprW; }
        if (layer.vowel) {
          if (activeVowel === layer.vowel) {
            isExprVisible = true;
            opacity = layer.opacity * (exprW > 0.001 ? exprW : 1);
          } else if (!exprShownOnce) {
            isExprVisible = false;
          }
        } else if (hasActiveVowelLayer && (role === 'cavity' || (role === 'mouth' && layer.defaultVisible !== false))) {
          opacity = 0;
          isExprVisible = false;
        }

        // Studio preserves the source mesh at rest. Baking also needs the posed
        // geometry of invisible layers so their first movement is continuous.
        const visibleAtRest = isExprVisible && role !== 'cavity' && !(role === 'lid' && layer.generated);
        if (!anyMoving && (!head || !role || role === 'custom' || (!deformHiddenAtRest && !visibleAtRest))) {
          layers[id] = { verts: mesh.verts.slice(), opacity: visibleAtRest ? opacity : 0, visible: visibleAtRest };
          drawOrder.set(id, baseOrder.get(id));
          continue;
        }
        if (!head || !role || role === 'custom') {
          const c = custom(layer, pose, rest);
          layers[id] = { verts: c.verts, opacity: isExprVisible ? opacity : 0, visible: isExprVisible };
          drawOrder.set(id, baseOrder.get(id));
          continue;
        }

        const eye = eyes[side], ocular = isEye.has(role) && eye?.center;
        const [ex, ey] = eye?.center || [0, 0];
        const [ew, eh] = eye?.size || [0, 0];
        const shut = unit(input['blink' + side] ?? blink);
        const esSide = unit(input['eyeSmile' + side] ?? eyeSmileGlobal);
        const bend = 0.137 - 0.282 * esSide;
        const lidAlpha = eye?.seal ? ease(0.54, 0.68, shut) : ease(0.66, 0.90, shut);
        const isJelly = isHighlightLayer(layer) && ocular;
        const jellyGain = layer.jelly != null ? layer.jelly : (isJelly ? 1 : 0);
        const [tx, ty] = layer.drive?.pivot || [left + w * 0.5, top + h * 0.15];
        const tailAngle = rad * (pose.x * 5 + lagX * 7 + breath * 1.8);
        const tc = Math.cos(tailAngle), ts = Math.sin(tailAngle);
        const isBackHair = role === 'hair' && /back|rear|后发|内层/i.test(id + ' ' + (layer.label || ''));
        const isHair = role === 'hair';
        const isBody = role === 'body' || role === 'tail';
        const isNeck = role === 'neck';

        if (ocular) {
          if (role === 'lid') opacity *= lidAlpha;
          else if (role === 'lash') opacity *= 1 - (eye.seal ? ease(0.59, 0.72, shut) : lidAlpha);
          else opacity *= 1 - (eye.seal ? ease(0.58, 0.78, shut) : ease(0.93, 0.998, shut));
        } else if (role === 'cavity') {
          opacity *= activeVowel ? Math.max(ease(0.02, 0.14, open), exprW) : ease(0.02, 0.14, open);
        }

        // Dynamic expression accents by semantic tags if present
        if (input.blush != null && /blush|腮红|脸红/i.test(id + ' ' + (layer.label || ''))) {
          opacity *= layer.defaultVisible ? Math.min(1, 0.5 + input.blush * 0.8) : unit(input.blush);
          if (input.blush > 0.01) isExprVisible = true;
        }
        if (input.starry != null && /star|sparkle|星/i.test(id + ' ' + (layer.label || ''))) {
          opacity *= unit(input.starry);
          if (input.starry > 0.01) isExprVisible = true;
        }
        if (input.tears != null && /tear|泪/i.test(id + ' ' + (layer.label || ''))) {
          opacity *= unit(input.tears);
          if (input.tears > 0.01) isExprVisible = true;
        }
        if (input.gloom != null && /gloom|dark|黑线|阴影/i.test(id + ' ' + (layer.label || ''))) {
          opacity *= unit(input.gloom);
          if (input.gloom > 0.01) isExprVisible = true;
        }

        const verts = new Array(mesh.verts.length);
        for (let i = 0; i < mesh.verts.length; i += 2) {
          let x = rest[i], y = rest[i + 1];
          const u = (x - left) / Math.max(1, w), v = (y - top) / Math.max(1, h);

          // 1) Local facial feature animation (2x2 spherical blink, jelly eyes, brows, mouth, puff)
          if (ocular) {
            if (role === 'iris') {
              // Pupil/iris scale + gaze (upper-rim blended to avoid lash flash) + jelly highlight spring physics
              const sIris = pupilScale * (1 - 0.14 * shrinkX);
              const gxBlend = ease(0, 0.30, v);
              const gyBlend = ease(0, 0.28, v);
              x = ex + (x - ex) * (isJelly ? 1 : sIris) + ew * 0.16 * gazeX * gxBlend * (1 - 0.16 * shrinkX);
              y = ey + (y - ey) * (isJelly ? 1 : sIris) - eh * 0.14 * gazeY * gyBlend;
              if (jellyGain > 0) {
                x += ew * 0.14 * jellyX * jellyGain;
                y += eh * 0.14 * jellyY * jellyGain;
              }
            } else if (eye.seal && (role === 'lid' || role === 'sclera' || role === 'lash')) {
              if ((role === 'sclera' || role === 'lash') && eyeScale !== 1) {
                y = ey + (y - ey) * eyeScale;
              }
              const { closed, open: openLine, smile: liftSeal } = eye.seal;
              const t = unit((x - closed.x) / closed.width);
              const arc = 4 * t * (1 - t);
              const baseline = lineY(closed, x);
              const seam = baseline - liftSeal * eh * esSide * arc;
              if (role === 'lid') {
                const start = openLine ? lineY(openLine, x) : ey - 0.37 * eh * arc;
                y += (seam - baseline) + (start - seam) * (1 - shut);
              } else {
                const lower = ease(0.22, 0.95, (y - ey) / eh + 0.5);
                const rise = 4 * shut * (1 - shut);
                const weight = role === 'lash' && openLine?.y?.length ? 0.34 * (y - lineY(openLine, x)) : 0;
                y += (seam + weight - y) * shut * 0.998;
                if (role === 'sclera') y += eh * rise * lower * (0.142 * arc - 0.096);
              }
            } else if (role === 'lid' && layer.generated) {
              const outer = side === 'L' ? 1 - u : u;
              const wing = ease(0.74, 1, outer);
              const taper = Math.pow(Math.max(0.0005, Math.sin(Math.PI * u)), 0.55);
              x += (side === 'L' ? -1 : 1) * wing * ew * 0.117;
              const closed = 0.008 + bend * 4 * u * (1 - u) - 0.074 * wing * ease(0.78, 1, shut);
              const upper = -0.085 - 0.42 * Math.sin(Math.PI * u);
              y = ey + eh * (closed * shut + upper * (1 - shut) + (v - 0.5) * (0.079 + 0.044 * outer) * taper);
            } else if (role === 'sclera' || role === 'lash') {
              // Vertical eye-scale (surprised wide eyes!) + 2x2 spherical closure
              if (eyeScale !== 1) {
                y = ey + (y - ey) * eyeScale;
              }
              const q = unit((x - ex) / ew + 0.5);
              const seam = ey + eh * (0.008 + bend * 4 * q * (1 - q));
              const t = role === 'sclera' ? shut * 0.998 : shut * 0.979;
              const rise = 4 * shut * (1 - shut);
              const lower = ease(0.22, 0.95, (y - ey) / eh + 0.5);
              const curve = 4 * q * (1 - q);
              y += (seam - y) * t + eh * rise * lower * (0.142 * curve - 0.096);
            }
          } else if (role === 'brow') {
            const outward = side === 'L' ? 1 - u : u;
            const mask = layer.joinedBrow ? Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * 0.55 : 1;
            const angleShift = (outward - 0.5) * 0.055 * browAngle;
            y += hh * ((0.009 - 0.032 * outward) * smile - 0.045 * browY + angleShift + 0.008 * shut) * mask;
          } else if ((role === 'mouth' || role === 'cavity') && mouth.corners) {
            const [mx, my] = mouth.corners[0], [mw, mh] = mouth.size;
            const mcx = mx + mw * 0.5;
            const q = (x - mx) / Math.max(1, mw), rel = 2 * q - 1;
            if (mouthWidth !== 1) x = mcx + (x - mcx) * mouthWidth;
            if (role === 'cavity') {
              if (layer.generated) {
                const index = (i / 2) % (mesh.grid[0] + 1);
                const line = mouth.stroke[index];
                const taper = Math.pow(Math.max(0.001, 4 * u * (1 - u)), 0.70);
                const upper = my + line * mh;
                const lower = my + mh * 0.60 + mw * 0.50 * taper;
                y = upper + v * Math.max(0.05, (lower - upper) * open);
              } else {
                y = my + (y - my) * open;
              }
            }
            const mood = smile + mouthForm * 0.45;
            x += mood * mw * 0.066 * rel;
            y -= mood * mw * 0.078 * rel * rel;
          } else if (role === 'face' && cheekPuff > 0) {
            // Cute puffed-cheek volume bulge on lower cheeks (strictly outside chin & eyes!)
            const fu = (x - headDeformer.cx) / (hw * 0.5);
            const fv = (y - hy) / hh;
            const puffMask = ease(0.45, 0.68, fv) * (1 - ease(0.84, 0.96, fv)) * ease(0.35, 0.75, Math.abs(fu));
            x += Math.sign(fu) * hw * 0.042 * cheekPuff * puffMask;
          } else if (role === 'tail' && !chain) {
            const dx = x - tx, dy = y - ty;
            const free = ease(0.58, 1.04, Math.hypot(dx, dy) / Math.max(w, h));
            x += free * (dx * (tc - 1) - dy * ts);
            y += free * (dx * ts + dy * (tc - 1));
          }

          // 2) Waist-anchored body translation + 3D GarmentVolume ribcage twist (feet stay planted!)
          const bw = bodyWeightAt(mesh.verts[i], mesh.verts[i + 1], layer);
          let baseX = x + bw * (hw * 0.24 * bx + 0.004 * (x - headDeformer.cx) * breath);
          let baseY = y - bw * lift;
          if (isBody && bw > 0) {
            const gc = garment.projectCloth(x, y, depth, bodyX, bodyY);
            baseX += gc.dx * gc.weight * bw;
            baseY += gc.dy * gc.weight * bw;
          }
          if (isBody) {
            verts[i] = baseX; verts[i + 1] = baseY;
            continue;
          }

          // 3) Unified 3D Ellipsoidal Head Projection (mouth/cavity coupled to EXACT same surface as face!)
          const proj = headDeformer.projectDelta(x, y, yaw, pitch, depth);
          const rx = (x + proj.dx) - headDeformer.cx;
          const ry = (y + proj.dy) - headDeformer.cy;
          let headX = baseX + (rx * cosR - ry * sinR) - (x - headDeformer.cx);
          let headY = baseY + (rx * sinR + ry * cosR) - (y - headDeformer.cy);

          if (isNeck) {
            // Smooth continuous neck cylinder bridge: 100% head behind chin -> 0% at collarbone!
            const blendNeck = ease(hy + hh * 0.85, Math.max(hy + hh * 1.15, top + h * 0.92), mesh.verts[i + 1]);
            headX += (baseX - headX) * blendNeck;
            headY += (baseY - headY) * blendNeck;
          } else if (isBackHair) {
            // Back hair counter-anchors slightly at upper torso/shoulders so it never detaches!
            const backAnchor = ease(hy + hh * 1.05, Math.max(hy + hh * 2.2, top + h * 0.98), mesh.verts[i + 1]) * 0.65;
            headX += (baseX - headX) * backAnchor;
            headY += (baseY - headY) * backAnchor;
          } else if (isHair && !chain && mesh.verts[i + 1] > hy + hh * 1.05) {
            // Long chest-draping sidelocks taper softly toward torso motion below the chin!
            const lockAnchor = ease(hy + hh * 1.05, hy + hh * 2.25, mesh.verts[i + 1]) * 0.55;
            headX += (baseX - headX) * lockAnchor;
            headY += (baseY - headY) * lockAnchor;
          }

          // 4) Soft hair sway physics (only when unchained)
          if (isHair && !chain) {
            const loose = ease(hy + hh * 0.35, hy + hh * 1.35, mesh.verts[i + 1]) *
              (isBackHair ? 0.65 : ease(0.28, 0.85, Math.abs(x - headDeformer.cx) / Math.max(1, hw * 0.5)));
            headX -= loose * hw * (0.048 * lagX + 0.018 * pose.z);
            headY += loose * hh * (0.024 * lagY + 0.008 * breath);
          }

          verts[i] = headX; verts[i + 1] = headY;
        }

        // Positive-Jacobian guard prevents folded/accordion triangles on deformed face/hair meshes
        if (anyMoving && (role === 'face' || role === 'hair' || role === 'mouth' || role === 'ear') && !chain) {
          guardMeshPositiveJacobian(mesh.verts, verts, mesh.tris, glue.pinnedVerts.get(id), 0.05, 3);
        }

        const visible = isExprVisible && (!layer.generated || byId.get(layer.owner)?.visible) && opacity > 0.0001;
        layers[id] = { verts, opacity: visible ? opacity : 0, visible };

        // Dynamic Z-order: tuck far-side ears & braids cleanly behind face_skin_base on yaw turns!
        let order = baseOrder.get(id);
        if (faceId && (yawDeg > 0) && Math.abs(pose.x) > 0.30) {
          const faceOrder = baseOrder.get(faceId) ?? 500;
          if (occSets.R.has(id) && pose.x > 0.30) order = Math.min(order, faceOrder - 1.5);
          if (occSets.L.has(id) && pose.x < -0.30) order = Math.min(order, faceOrder - 1.5);
          if (braidSets.R.has(id) && pose.x > 0.55) order = Math.min(order, faceOrder - 1.0);
          if (braidSets.L.has(id) && pose.x < -0.55) order = Math.min(order, faceOrder - 1.0);
        }
        drawOrder.set(id, order);

        // Optional branchless metallic glint (strictly 0.000 at neutral rest!)
        if ((layer.blend === 'metallic' || layer.specular) && motionEnergy > 0.001) {
          const sp = layer.specular || {};
          const phase = limit(pose.x * 0.45 + pose.y * 0.25 + lagX * 0.25, -0.6, 0.6);
          extraMeta[id] = {
            spec: [phase, motionEnergy * (sp.gain ?? 0.65), sp.tilt ?? 0.38, sp.warmth ?? 0.0],
          };
        }

        // Anime see-through brow/eye pass rendered translucently above front hair bangs!
        if (lastFrontHairIdx >= 0 && visible) {
          if (seeThroughAmt > 0.004 && role === 'brow') {
            const stAlpha = (layer.seeThrough ?? seeThroughAmt) * opacity;
            if (stAlpha > 0.004) {
              extraPasses.push({
                id, afterIdx: lastFrontHairIdx, opacity: stAlpha,
                blend: layer.blend || 'normal', tint: layer.tint || null,
              });
            }
          } else if (seeThroughEyeAmt > 0.004 && (role === 'lash' || role === 'lid')) {
            const stAlpha = (layer.seeThrough ?? seeThroughEyeAmt) * opacity;
            if (stAlpha > 0.004) {
              extraPasses.push({
                id, afterIdx: lastFrontHairIdx, opacity: stAlpha,
                blend: layer.blend || 'normal', tint: layer.tint || null,
              });
            }
          }
        }
      }

      // Apply exact barycentric Mesh Glue seam pins (zero gap!)
      glue(layers);

      // Apply waist-anchored body roll & lean (feet stay planted on ground!)
      if (thetaBody || leanScale !== 1) {
        const [ox, oy] = waistPivot;
        for (const layer of rig.layers) {
          const verts = layers[layer.id]?.verts;
          if (!verts) continue;
          const baseV = layer.mesh.verts;
          for (let i = 0; i < verts.length; i += 2) {
            const bw = bodyWeightAt(baseV[i], baseV[i + 1], layer);
            if (bw <= 0) continue;
            const localTheta = thetaBody * bw;
            const localScale = 1 + (leanScale - 1) * bw;
            const c = localScale * Math.cos(localTheta), s = localScale * Math.sin(localTheta);
            const dx = verts[i] - ox, dy = verts[i + 1] - oy;
            verts[i] = ox + dx * c - dy * s;
            verts[i + 1] = oy + dx * s + dy * c;
          }
        }
      }

      // Build final dynamically sorted order array
      const order = rig.layers
        .map((l, idx) => ({ id: l.id, key: drawOrder.get(l.id) ?? idx, idx }))
        .sort((a, b) => a.key - b.key || a.idx - b.idx)
        .map(row => row.id);

      return { layers, order, meta: extraMeta, extraPasses };
    }

    return { solve };
  }

  function create(rig, options) {
    return rig?.solver === 'legacy' ? createLegacy(rig) : createV3(rig, options);
  }

  globalThis.L2DBinding = { create };
})();
