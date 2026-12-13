/** Orthographic Studio coordinates. Pixel centers in a raster are (column + .5, row + .5). */
export function screenToCanvas4K(screenX, screenY, viewW, viewH, canvasW, canvasH, camera = {}) {
  const halfH = 1 / (camera.zoom || 1);
  const worldX = (2 * screenX / viewW - 1) * halfH * viewW / viewH - (camera.panX || 0);
  const worldY = (1 - 2 * screenY / viewH) * halfH - (camera.panY || 0);
  return { x: (worldX * canvasH + canvasW) / 2, y: (1 - worldY) * canvasH / 2 };
}

export function canvas4KToScreen(x, y, viewW, viewH, canvasW, canvasH, camera = {}) {
  const scale = (camera.zoom || 1) * viewH / 2;
  return {
    x: viewW / 2 + ((2 * x - canvasW) / canvasH + (camera.panX || 0)) * scale,
    y: viewH / 2 - (1 - 2 * y / canvasH + (camera.panY || 0)) * scale,
  };
}

function bounds(pos) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let i = 0; i < pos.length; i += 2) {
    left = Math.min(left, pos[i]);
    right = Math.max(right, pos[i]);
    top = Math.min(top, pos[i + 1]);
    bottom = Math.max(bottom, pos[i + 1]);
  }
  return [left, top, right, bottom];
}

function smooth(lo, hi, x) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function bilinear({ width, height, data }, u, v) {
  const x = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const y = Math.max(0, Math.min(height - 1, v * height - 0.5));
  const col = Math.floor(x), row = Math.floor(y);
  const right = Math.min(col + 1, width - 1), bottom = Math.min(row + 1, height - 1);
  const dx = x - col, dy = y - row;
  const a = 4 * (row * width + col), b = 4 * (row * width + right);
  const c = 4 * (bottom * width + col), d = 4 * (bottom * width + right);
  return [0, 1, 2, 3].map(k =>
    (data[a + k] * (1 - dx) + data[b + k] * dx) * (1 - dy) +
    (data[c + k] * (1 - dx) + data[d + k] * dx) * dy);
}

function sourceColor(hit, tint, spec) {
  const rgb = hit.rgba.slice(0, 3).map((v, i) => v * tint[i]);
  if (!spec) return rgb;
  const [phase, strength, tilt, warmth] = spec;
  const diag = (hit.localU - 0.5) * 0.88 + (hit.localV - 0.5) * tilt;
  const band1 = Math.exp(-(((diag - phase) * 6.2) ** 2));
  const band2 = 0.36 * Math.exp(-(((diag + phase * 0.52 - 0.24) * 3.8) ** 2));
  const [r, g, b] = hit.rgba;
  const mask = smooth(0.14, 0.72, (0.299 * r + 0.587 * g + 0.114 * b) / 255);
  const highlight = (band1 * 0.54 + band2 * 0.20) * mask * strength * 255;
  const color = [0.95 + 0.05 * warmth, 0.98 - 0.11 * warmth, 1 - 0.06 * warmth];
  return rgb.map((v, i) => Math.min(255, v * (1 + strength * (band2 - 0.08) * 0.32) + color[i] * highlight));
}

export class PixelAttributionInspector {
  constructor(rigData, atlasBuffers) {
    this.rigData = rigData;
    this.atlasBuffers = atlasBuffers;
    this.bounds = new WeakMap();
  }

  /** Call after each solve, even if the solver reused the mesh objects. */
  prepareFrame(layersMap) {
    for (const ml of layersMap.values()) this.bounds.set(ml, bounds(ml.curPos));
  }

  sampleLayerAt(ml, x, y, edgeFade = null) {
    return this.fragmentsAt(ml, x, y, edgeFade).next().value || { hit: false };
  }

  // A folded mesh can cover the same point more than once. Stencil uses the
  // union of those triangles; painter's blending visits each in index order.
  *fragmentsAt(ml, x, y, edgeFade = null) {
    const p = ml.curPos, tris = ml.tris;
    const [left, top, right, bottom] = this.bounds.get(ml) || bounds(p);
    if (x < left || x > right || y < top || y > bottom) return;
    let sharedEdges;
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 2, b = tris[i + 1] * 2, c = tris[i + 2] * 2;
      const bx = p[b] - p[a], by = p[b + 1] - p[a + 1];
      const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1];
      const det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-12) continue;
      const dx = x - p[a], dy = y - p[a + 1];
      const w1 = (dx * cy - dy * cx) / det, w2 = (bx * dy - by * dx) / det;
      const w0 = 1 - w1 - w2;
      if (Math.min(w0, w1, w2) < -1e-4) continue;
      if (Math.min(w0, w1, w2) <= 1e-4) {
        const support = [];
        if (w0 > 1e-4) support.push(a);
        if (w1 > 1e-4) support.push(b);
        if (w2 > 1e-4) support.push(c);
        const edge = support.sort((l, r) => l - r).join(',');
        sharedEdges ??= new Set();
        if (sharedEdges.has(edge)) continue;
        sharedEdges.add(edge);
      }
      const interp = (uv, k) => w0 * uv[a + k] + w1 * uv[b + k] + w2 * uv[c + k];
      const u = interp(ml.uvs, 0), v = interp(ml.uvs, 1);
      const localU = ml.localUV ? interp(ml.localUV, 0) : 0, localV = ml.localUV ? interp(ml.localUV, 1) : 0;
      const rgba = bilinear(this.atlasBuffers[ml.def.atlas], u, v);
      if (edgeFade && edgeFade[1]) {
        const [side, strength, start, full] = edgeFade;
        const edgeCoord = side * (localU - 0.5) * 2;
        const sideRamp = start < 0 ? smooth(start, full, edgeCoord) : smooth(0.08, 0.62, edgeCoord);
        const band = start < 0 ? 1 : smooth(start, full, localV) * (1 - smooth(0.84, 0.96, localV));
        rgba[3] *= 1 - strength * sideRamp * band;
      }
      yield { hit: true, tri: i / 3, u, v, localU, localV, rgba };
    }
  }

  /** finalRgba and rgbDelta are in premultiplied framebuffer bytes. effectiveAlpha is 0..1. */
  inspectPoint(x, y, layersMap, drawList, { topK = 5, minAlpha = 2 } = {}) {
    const dst = [0, 0, 0, 0], hits = [], masks = new Map();
    for (const [drawIndex, item] of drawList.entries()) {
      const ml = layersMap.get(item.id);
      if (!ml || !item.visible || item.opacity <= 0.004) continue;
      const def = ml.def;
      if (def.bbox && def.bbox[2] <= 4 && def.bbox[3] <= 4) continue;
      const blend = item.blend || def.blend || 'normal';
      const over = blend !== 'multiply' && blend !== 'add';
      const spec = over && item.spec?.[1] > 0.002 ? item.spec : null;
      const inverse = item.inverseClipBy || def.inverseClipBy;
      const mask = layersMap.get(item.clipBy || def.clipBy || inverse);
      if (mask) {
        if (!masks.has(mask)) {
          let painted = false;
          for (const m of this.fragmentsAt(mask, x, y)) {
            if (m.rgba[3] >= 0.16 * 255) { painted = true; break; }
          }
          masks.set(mask, painted);
        }
        if (masks.get(mask) === Boolean(inverse)) continue;
      }
      let before, localRgba, transmission = 1;
      for (const sample of this.fragmentsAt(ml, x, y, over && !spec ? item.edgeFade : null)) {
        const alpha = sample.rgba[3] / 255 * item.opacity;
        if (alpha < 0.004) continue;
        before ??= dst.slice(0, 3);
        localRgba = sample.rgba;
        transmission *= 1 - alpha;
        const src = sourceColor(sample, item.tint || [1, 1, 1], spec);
        for (let k = 0; k < 3; k++) {
          if (blend === 'multiply') dst[k] *= 1 - alpha + alpha * src[k] / 255;
          else if (blend === 'add') dst[k] = Math.min(255, dst[k] + alpha * src[k]);
          else dst[k] = alpha * src[k] + (1 - alpha) * dst[k];
        }
        if (over) dst[3] = 255 * alpha + (1 - alpha) * dst[3];
      }
      if (!before) continue;
      hits.push({
        id: item.id, group: def.group, label: def.label, drawIndex, drawOrder: item.drawOrder ?? drawIndex,
        blend, opacity: item.opacity, localRgba, effectiveAlpha: 1 - transmission,
        rgbDelta: Math.hypot(dst[0] - before[0], dst[1] - before[1], dst[2] - before[2]), contributionScore: 0,
      });
    }
    let transmission = 1;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      const over = h.blend !== 'multiply' && h.blend !== 'add';
      const colorChange = h.rgbDelta / (255 * Math.sqrt(3));
      h.contributionScore = transmission * (over ? (h.effectiveAlpha + colorChange) / 2 : colorChange);
      if (over) transmission *= 1 - h.effectiveAlpha;
    }
    // Reporting threshold never changes compositing or occlusion.
    const allHits = hits.filter(h => h.effectiveAlpha * 255 + 1e-10 >= minAlpha);
    // Some layers (e.g. lash wings) have multiple draw passes. Keep those in
    // allHits, but a physical layer only occupies one slot in the ranking.
    const totals = new Map();
    for (const h of allHits) {
      const t = totals.get(h.id);
      if (t) {
        t.score += h.contributionScore;
        if (h.contributionScore >= t.hit.contributionScore) t.hit = h;
      } else totals.set(h.id, { score: h.contributionScore, hit: h });
    }
    const ranked = topK ? [...totals.values()].sort((a, b) => b.score - a.score || b.hit.drawIndex - a.hit.drawIndex)
      .slice(0, topK).map(t => ({ ...t.hit, contributionScore: t.score })) : [];
    return { x, y, finalRgba: dst.map(Math.round), totalLayersHit: totals.size, topContributors: ranked, allHits };
  }

  inspectRegion(x0, y0, x1, y1, layersMap, drawList, { grid = 5, topK = 5 } = {}) {
    if (!Number.isSafeInteger(grid) || grid < 1) throw new RangeError('grid must be a positive integer');
    const totals = new Map();
    for (let row = 0; row < grid; row++) {
      for (let col = 0; col < grid; col++) {
        const x = x0 + (x1 - x0) * (grid === 1 ? 0.5 : col / (grid - 1));
        const y = y0 + (y1 - y0) * (grid === 1 ? 0.5 : row / (grid - 1));
        const { allHits } = this.inspectPoint(x, y, layersMap, drawList, { topK: 0 });
        const seen = new Set();
        for (const h of allHits) {
          let t = totals.get(h.id);
          if (!t) {
            t = { id: h.id, group: h.group, label: h.label, drawOrder: h.drawOrder, blend: h.blend,
              opacity: h.opacity, hitCount: 0, contributionScore: 0, meanLocalRgba: [0, 0, 0, 0] };
            totals.set(h.id, t);
          }
          t.contributionScore += h.contributionScore;
          if (seen.has(h.id)) continue;
          seen.add(h.id);
          t.hitCount++;
          for (let k = 0; k < 4; k++) t.meanLocalRgba[k] += h.localRgba[k];
        }
      }
    }
    for (const t of totals.values()) t.meanLocalRgba = t.meanLocalRgba.map(v => v / t.hitCount);
    const ranked = [...totals.values()].sort((a, b) => b.contributionScore - a.contributionScore || b.hitCount - a.hitCount || b.drawOrder - a.drawOrder);
    return { box: [x0, y0, x1, y1], grid, sampleCount: grid * grid, totalLayersHit: totals.size, topContributors: ranked.slice(0, topK) };
  }
}
