const unit = n => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;

export class BlendShapeDrawOrderController {
  constructor(layersDef = [], rules = []) {
    this.orders = new Map(layersDef.map((layer, index) => [
      typeof layer === 'string' ? layer : layer.id, 1000 * index / Math.max(1, layersDef.length - 1),
    ]));
    this.setRules(rules);
  }

  setRules(rules) { this.rules = [...rules]; }
  addRule(rule) { this.rules.push(rule); }
  getRules() { return [...this.rules]; }
  getBaseOrder(layerId) { return this.orders.get(layerId); }

  // The input is a fresh solver draw list. Preserve duplicate clip passes and
  // their per-pass opacity, and leave the caller's entries untouched.
  apply(drawList, ctx = {}) {
    const items = drawList.map((item, index) => ({
      index, item: { ...item }, base: this.getBaseOrder(item.id) ?? 1000 * index / Math.max(1, drawList.length - 1),
    }));
    const byId = new Map();
    for (const row of items) {
      row.item.drawOrder = row.base;
      if (!byId.has(row.item.id)) byId.set(row.item.id, []);
      byId.get(row.item.id).push(row);
    }
    const activeRules = [], targets = new Map(), mutes = new Map();
    let sort = false;
    for (const rule of this.rules) {
      if (rule.type === 'blendshape') {
        if (!byId.has(rule.layerId)) continue;
        // Authored pass opacity is the full-weight opacity. Multiple drivers of
        // one target take the strongest weight; independent mutes multiply.
        const w = unit(rule.weightFn(ctx));
        targets.set(rule.layerId, Math.max(w, targets.get(rule.layerId) ?? 0));
        if (w === 0) continue;
        for (const id of rule.muteLayers ?? []) {
          mutes.set(id, (mutes.get(id) ?? 1) * (1 - w * unit(rule.muteStrength ?? 1)));
        }
        activeRules.push({ id: rule.id, weight: w });
      } else if (rule.type === 'drawOrder') {
        const w = unit(rule.when(ctx));
        if (w === 0 || (rule.mode === 'override' && w <= (rule.threshold ?? 0))) continue;
        const ref = rule.behindLayer;
        if (ref != null && !byId.has(ref)) continue;
        let matched = false;
        for (const id of rule.targetLayers) {
          for (const row of byId.get(id) ?? []) {
            let delta = rule.deltaOrder;
            // A named reference also works on a sparse or differently spaced rig.
            if (ref != null) delta = Math.min(delta, byId.get(ref)[0].base - 0.001 - row.base);
            const previous = row.item.drawOrder;
            row.item.drawOrder = rule.mode === 'override' ? row.base + delta : previous + delta * w;
            sort ||= row.item.drawOrder !== previous;
            matched = true;
          }
        }
        if (matched) activeRules.push({ id: rule.id, weight: w });
      }
    }
    for (const { item } of items) {
      if (targets.has(item.id) || mutes.has(item.id)) {
        item.opacity = (item.opacity ?? 1) * (targets.get(item.id) ?? 1) * (mutes.get(item.id) ?? 1);
      }
    }
    if (sort) items.sort((a, b) => a.item.drawOrder - b.item.drawOrder || a.index - b.index);
    const orderChanges = [];
    items.forEach(({ item, index }, to) => {
      if (index !== to) orderChanges.push({ id: item.id, from: index, to });
    });
    return { drawList: items.map(row => row.item), activeRules, orderChanges };
  }
}

// Positive yaw hides the right side. Supply ears/braids as { L: [...], R: [...] }.
export function createDefaultHeadOcclusionRules(opts = {}) {
  const rules = [];
  for (const side of ['L', 'R']) {
    const ears = opts.ears?.[side] ?? [
      `ear_${side}_base`, `ear_${side}_helix_stud`, `ear_${side}_cuff_ring`, `earring_${side}_spade_heart`,
    ];
    const braids = opts.braids?.[side] ?? [`side_braid_${side}`];
    for (const [name, layers, start, end, delta] of [
      ['ear', ears, 0.25, 0.80, -180], ['braid', braids, 0.55, 0.85, -120],
    ]) {
      rules.push({
        id: `far_${side}_${name}`, type: 'drawOrder', targetLayers: [...layers],
        behindLayer: opts.faceLayer ?? 'face_skin_base', deltaOrder: delta,
        when: ctx => {
          const yaw = (ctx.dYaw || 0) * (side === 'R' ? 1 : -1);
          const t = unit((yaw - start) / (end - start));
          return t * t * (3 - 2 * t);
        },
      });
    }
  }
  return rules;
}
