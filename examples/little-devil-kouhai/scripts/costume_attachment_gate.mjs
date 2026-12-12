import { buildMotionFrames, applyMotionPose } from '../src/engine/expression-regression.js';

// All stations are in native master-art pixels. Separate positions on the two
// surfaces allow us to measure displacement at a painted shadow offset.
export function checkCostumeAttachments({ solver, layers, rigData, neutralParams, zeroPhys, evalMeshAtPoint, physics }) {
  const scale = rigData.canvasSize[0] / 2304;
  const probes = [], failures = [];
  function add(name, caster, child, x, y, limit, dx = 0, dy = 0) {
    const parentMesh = layers.get(caster), childMesh = layers.get(child);
    const sample = (mesh, x, y) => mesh && evalMeshAtPoint(mesh, x * scale, y * scale, Infinity);
    const measure = () => {
      const p = sample(parentMesh, x, y);
      const q = sample(childMesh, x + dx, y + dy);
      if (!p || !q) return NaN;
      return Math.hypot((q[0] - p[0]) / scale - dx, (q[1] - p[1]) / scale - dy);
    };
    if (!Number.isFinite(measure())) {
      failures.push(`${name}: no mesh coverage at ${x},${y} (${caster} / ${child})`);
      return;
    }
    probes.push({ name, limit, measure, max: 0, frame: 'neutral' });
  }

  solver.solve(neutralParams, zeroPhys);
  const links = layers.has('waist_chain_links')
    ? ['waist_chain_links'] : Array.from({ length: 6 }, (_, i) => 'waist_chain_seg_0' + (i + 1));
  const claspLink = links.length === 1 ? links[0] : links[2];
  add('chain-left-fastener', 'waist_belt_strap', links[0], 960, 2090, 2);
  add('chain-right-fastener', 'waist_belt_strap', links.at(-1), 1149, 2175, 2);
  add('bat-clasp-left', claspLink, 'waist_chain_bat_charm', 1025, 2299, 2);
  add('bat-clasp-right', claspLink, 'waist_chain_bat_charm', 1033, 2299, 2);
  if (links.length > 1) {
    const joins = [[989, 2243], [1023, 2291], [1059, 2285], [1096, 2261], [1132, 2213]];
    joins.forEach(([x, y], i) => add(`chain-join-${i + 1}`, links[i], links[i + 1], x, y, 2));
  }
  add('hip-bow-pin', 'waist_belt_strap', 'waist_bow_knot', 1542, 2147, 2.5);
  add('hip-bow-L-loop', 'waist_bow_knot', 'waist_bow_loop_L', 1550, 2135, 2);
  add('hip-bow-R-loop', 'waist_bow_knot', 'waist_bow_loop_R', 1585, 2141, 2);
  add('hip-bow-L-tail', 'waist_bow_knot', 'waist_bow_tail_L', 1532, 2192, 2);
  add('hip-bow-R-tail', 'waist_bow_knot', 'waist_bow_tail_R', 1571, 2155, 2);
  // The older rig cut the ribbon into broad overlapping rectangles. The new
  // plates meet at the actual knot contour. These three stations contain
  // opaque dye from both adjoining plates in their respective source atlas.
  const paintedKnot = layers.has('leg_R_garter_bow_knot_shadow_mul');
  const tie = paintedKnot ? [[1668, 2679], [1700, 2668], [1680, 2692]] :
    [[1663, 2689], [1674, 2678], [1675, 2709]];
  add('garter-bow-L', 'leg_R_garter_bow_knot', 'leg_R_garter_bow_L', ...tie[0], 2);
  add('garter-bow-R', 'leg_R_garter_bow_knot', 'leg_R_garter_bow_R', ...tie[1], 2);
  add('garter-bow-tail', 'leg_R_garter_bow_knot', 'leg_R_garter_tails', ...tie[2], 2);

  // Five source pixels accommodate interpolation across coarse triangles of the
  // soft shadow. The contact probes on the hard-edged metal are tighter.
  add('left-hem-shadow', 'skirt_pleat_L2', 'leg_L_thigh_shadow_mul', 780, 2550, 5, 0, 20);
  add('right-hem-shadow', 'skirt_lace_hem_R', 'leg_R_thigh_shadow_mul', 1245, 2724, 5, 0, 20);
  add('left-cardigan-shadow', 'cardigan_flap_L_main', 'shirt_shadow_cardigan_L_mul', 822, 1643, 5, 20, 10);
  add('right-cardigan-shadow', 'cardigan_flap_R_main', 'shirt_shadow_cardigan_R_mul', 1673, 1551, 5, -20, 10);
  add('belt-shadow', 'waist_belt_strap', 'waist_belt_shadow_mul', 1240, 2166, 5, 0, 18);
  add('bow-shadow', 'waist_bow_loop_L', 'waist_bow_shadow_mul', 1502, 2140, 5, -6, 14);
  // These shadows are painted directly in receiver coordinates. The same
  // material station must follow the leg's affine field during motion.
  add('garter-heart-shadow', 'leg_L_garter_heart_buckle', 'leg_L_garter_heart_buckle_shadow_mul',
    951, 2700, 2);
  add('garter-buckle-inset', 'leg_L_garter_strap', 'leg_L_garter_buckle_inset', 934, 2718, 2);
  add('garter-bat-shadow', 'leg_L_garter_bat_charm', 'leg_L_garter_bat_charm_shadow_mul',
    955, 2789, 2);
  add('garter-streamer-shadow', 'leg_R_garter_tails', 'leg_R_garter_tails_shadow_mul',
    1650, 2734, 2);

  const clips = {
    leg_L_thigh_shadow_mul: 'leg_L_thigh_skin', leg_R_thigh_shadow_mul: 'leg_R_thigh_skin',
    shirt_shadow_cardigan_L_mul: 'shirt_torso_base', shirt_shadow_cardigan_R_mul: 'shirt_torso_base',
    waist_belt_shadow_mul: 'skirt_shadow_receiver', waist_bow_shadow_mul: 'skirt_shadow_receiver',
  };
  const garters = ['leg_L_garter_strap', 'leg_L_garter_heart_buckle', 'leg_L_garter_bat_charm',
    'leg_R_garter_strap', 'leg_R_garter_tails', 'leg_R_garter_bow_L', 'leg_R_garter_bow_R',
    'leg_R_garter_bow_knot'];
  for (const id of garters) clips[id + '_shadow_mul'] = id.slice(0, 5) + '_thigh_skin';
  let frameCount = 0;
  function inspect(label, draw) {
    for (const probe of probes) {
      const drift = probe.measure();
      if (!Number.isFinite(drift)) throw new Error(`${probe.name}: non-finite result at ${label}`);
      if (drift > probe.max) { probe.max = drift; probe.frame = label; }
    }
    frameCount++;
    if (frameCount !== 1) return;
    for (const [id, receiver] of Object.entries(clips)) {
      const item = draw.find(d => d.id === id && d.visible && d.opacity > 0);
      if (!item || !layers.has(receiver) || item.clipBy !== receiver)
        failures.push(`${id}: expected active receiver ${receiver}, got ${item?.clipBy ?? 'none'}`);
    }
    if (draw.some(d => d.id === 'skirt_under_shadow_mul' && d.visible && d.opacity > 0))
      failures.push('The general skirt shadow still draws over the two per-thigh shadows');
    if (draw.some(d => d.id === 'skirt_shadow_receiver' && d.visible && d.opacity > 0))
      failures.push('The skirt stencil draws over the visible skirt art');
  }

  const rate = 30;
  physics.resetNeutral();
  for (const frame of buildMotionFrames({ fps: rate })) {
    const params = applyMotionPose(neutralParams, frame);
    const draw = solver.solve(params, physics.update(params, 1 / rate));
    inspect(`${frame.segment}#${frame.index}`, draw);
  }
  // Opposed swing at full torso rotation additionally covers rapid tracking
  // reversals. Static geometry passes attachment checks, so verify free swing.
  const swings = [];
  for (const sign of [-1, 1]) {
    const phys = { ...zeroPhys, waistChain: sign * 0.8, waistBow: sign * 0.7,
      skirtWave: sign * 0.95, cardiganL: sign, cardiganR: -sign, time: 1.7 };
    const params = { ...neutralParams, bodyAngleX: 28 * sign, bodyAngleY: -18 * sign,
      bodyAngleZ: 24 * sign, bodyLeanZ: -0.85, angleX: 42 * sign, angleZ: -28 * sign };
    inspect(`opposed-swing-${sign}`, solver.solve(params, phys));
    solver.solve(neutralParams, phys);
    const chain = layers.get(claspLink);
    const cur = chain && evalMeshAtPoint(chain, 1030 * scale, 2299 * scale, Infinity);
    if (cur) swings.push(cur);
  }
  const amplitude = swings.length === 2 ? Math.hypot(swings[1][0] - swings[0][0], swings[1][1] - swings[0][1]) / scale : 0;
  if (amplitude < 6) failures.push(`Free chain swing only ${amplitude.toFixed(2)}px between opposite spring states`);
  // Use the same visibility API as the Studio layer panel. Switching off one
  // small ornament must remove its own cast while keeping its neighbours.
  const visibility = [];
  function switchTest(name, toggle, off, stayOn = []) {
    const original = toggle.map(id => solver.isLayerVisible(id));
    const active = draw => new Set(draw.filter(d => d.visible && d.opacity > 0.004).map(d => d.id));
    try {
      for (const id of toggle) solver.setLayerVisible(id, false);
      const hidden = active(solver.solve(neutralParams, zeroPhys));
      toggle.forEach((id, i) => solver.setLayerVisible(id, original[i]));
      const restored = active(solver.solve(neutralParams, zeroPhys));
      const passed = off.every(id => !hidden.has(id) && restored.has(id))
        && stayOn.every(id => hidden.has(id) && restored.has(id));
      visibility.push({ name, passed });
      if (!passed) failures.push(`${name}: shadow visibility failed its hide/restore cycle`);
    } finally {
      toggle.forEach((id, i) => solver.setLayerVisible(id, original[i]));
    }
  }
  for (const id of garters) {
    const shadow = id + '_shadow_mul';
    if (!layers.has(shadow)) continue; // Its missing packed layer has already failed the clip gate.
    const neighbours = garters.filter(peer => peer !== id && peer.slice(0, 5) === id.slice(0, 5));
    switchTest(id, [id], [shadow], neighbours.map(peer => peer + '_shadow_mul'));
  }
  for (const side of ['L', 'R']) {
    const leg = 'leg_' + side;
    const own = garters.filter(id => id.startsWith(leg)).map(id => id + '_shadow_mul');
    const oppositeHem = 'leg_' + (side === 'L' ? 'R' : 'L') + '_thigh_shadow_mul';
    switchTest(leg + '-skin', [leg + '_thigh_skin'], [leg + '_thigh_shadow_mul', ...own], [oppositeHem]);
  }
  switchTest('shirt', ['shirt_torso_base'], ['shirt_shadow_cardigan_L_mul', 'shirt_shadow_cardigan_R_mul']);
  switchTest('belt', ['waist_belt_strap'], ['waist_belt_shadow_mul']);
  switchTest('hip-bow', ['waist_bow_knot', 'waist_bow_loop_L', 'waist_bow_loop_R',
    'waist_bow_tail_L', 'waist_bow_tail_R'], ['waist_bow_shadow_mul']);
  const inset = 'leg_L_garter_buckle_inset', strap = 'leg_L_garter_strap', heart = 'leg_L_garter_heart_buckle';
  switchTest('buckle-inset-without-strap', [strap], [inset], [heart]);
  switchTest('buckle-inset-without-heart', [heart], [inset], [strap]);
  switchTest('buckle-inset-toggle', [inset], [inset], [strap, heart]);
  switchTest('skirt', ['L3', 'L2', 'L1', 'C', 'R1', 'R2', 'R3'].map(id => 'skirt_pleat_' + id),
    ['leg_L_thigh_shadow_mul', 'leg_R_thigh_shadow_mul', 'waist_belt_shadow_mul', 'waist_bow_shadow_mul']);
  for (const p of probes) {
    if (p.max > p.limit) failures.push(`${p.name}: ${p.max.toFixed(2)}px > ${p.limit}px at ${p.frame}`);
  }
  return { frames: frameCount, freeChainTravel: amplitude, probes: probes.map(({ measure, ...p }) => p),
    visibility, failures };
}
