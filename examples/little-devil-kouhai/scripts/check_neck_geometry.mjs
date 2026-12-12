import { buildMotionFrames, applyMotionPose } from '../src/engine/expression-regression.js';

// Source-art coordinates mark painted intersections on the 2304px master.
// The low heart can rotate within the width of its interlocking silver rim.
const stations = [
  ['left-back-collar', 'sailor_collar_L', 'back_collar_inner', 1044, 1211, 2.5],
  ['right-back-collar', 'sailor_collar_R', 'back_collar_inner', 1360, 1204, 2.5],
  ['left-collar-cast', 'sailor_collar_L', 'shirt_shadow_collar_mul', 1000, 1445, 4, 16],
  ['right-collar-cast', 'sailor_collar_R', 'shirt_shadow_collar_mul', 1438, 1425, 4, 16],
  ['left-leather-on-neck', 'neck_cylinder_bleed', 'choker_band', 1097, 1255, 2.5],
  ['right-leather-on-neck', 'neck_cylinder_bleed', 'choker_band', 1312, 1235, 2.5],
  ['upper-heart-left-on-leather', 'choker_band', 'choker_heart_ring', 1225, 1304, 2.5],
  ['upper-heart-right-on-leather', 'choker_band', 'choker_heart_ring', 1270, 1298, 2.5],
  ['interlocked-hearts-left', 'choker_heart_ring', 'choker_heart_charm', 1231, 1324, 4],
  ['interlocked-hearts-right', 'choker_heart_ring', 'choker_heart_charm', 1265, 1315, 4],
];

export function checkNeckGeometry({ solver, layers, rigData, neutralParams, zeroPhys, evalMeshAtPoint, physics, replay }) {
  const scale = rigData.canvasSize[0] / 2304;
  const probes = stations.map(([name, parent, child, x, y, limit, shadowY = 0]) =>
    ({ name, parent, child, x, y, limit, shadowY, max: 0, frame: 'neutral', covered: true }));
  let frames = 0;
  function at(id, x, y) {
    const mesh = layers.get(id);
    return mesh && evalMeshAtPoint(mesh, x * scale, y * scale, Infinity);
  }
  function inspect(frame, params, state) {
    solver.solve(params, state);
    frames++;
    for (const p of probes) {
      if (!p.covered) continue;
      const a = at(p.parent, p.x, p.y);
      const b = at(p.child, p.x, p.y + p.shadowY);
      if (!a || !b) { p.covered = false; p.max = null; p.frame = frame; continue; }
      const distance = Math.hypot((b[0] - a[0]) / scale, (b[1] - a[1]) / scale - p.shadowY);
      if (!Number.isFinite(distance)) throw new Error(`Invalid neck geometry for ${p.name} at ${frame}`);
      if (distance > p.max) { p.max = distance; p.frame = frame; }
    }
  }
  const fps = 30;
  physics.resetNeutral();
  for (const frame of buildMotionFrames({ fps })) {
    const params = applyMotionPose(neutralParams, frame);
    inspect(`${frame.segment}#${frame.index}`, params, physics.update(params, 1 / fps));
  }
  for (const direction of [-1, 1]) {
    inspect(`opposed-twist-${direction}`, { ...neutralParams, angleX: 42 * direction, angleY: -38,
      angleZ: 38 * direction, bodyAngleX: -28 * direction, bodyAngleZ: -24 * direction, bodyLeanZ: 1 },
      { ...zeroPhys, chokerCharm: 0.6 * direction });
  }
  const replayCounts = {};
  if (replay) {
    if (!replay.completed || !Number.isFinite(replay.fps) || replay.fps <= 0 || !replay.presets?.length ||
        replay.presets.map(p => p.id).join(',') !== replay.expectedPresets?.join(',')) {
      throw new Error('Expected a completed Studio expression manifest with matching preset IDs');
    }
    for (const preset of replay.presets) {
      physics.resetNeutral();
      if (!preset.frames.length) throw new Error(`No Studio frames for ${preset.id}`);
      for (const [index, frame] of preset.frames.entries()) {
        if (frame.index !== index || !Number.isFinite(frame.params?.angleX)) {
          throw new Error(`Missing pose or out-of-order frame in ${preset.id}#${index}`);
        }
        // The manifest stores actual solved Studio parameters once per output
        // frame. Recompute the springs at that sample rate from a neutral reset.
        const params = { ...neutralParams, ...frame.params };
        inspect(`${preset.id}/${frame.segment}#${frame.index}`, params, physics.update(params, 1 / replay.fps));
      }
      replayCounts[preset.id] = preset.frames.length;
    }
  }
  inspect('return-neutral', neutralParams, zeroPhys);
  const failures = probes.filter(p => !p.covered || p.max > p.limit).map(p => !p.covered
    ? `${p.name}: no shared mesh coverage at ${p.x},${p.y}`
    : `${p.name}: ${p.max.toFixed(2)}px exceeds ${p.limit}px at ${p.frame}`);
  const tips = [];
  for (const direction of [-1, 1]) {
    solver.solve(neutralParams, { ...zeroPhys, chokerCharm: direction * 0.6 });
    const tip = at('choker_heart_charm', 1256, 1358);
    if (tip) tips.push(tip);
  }
  const freeTipTravel = tips.length === 2
    ? Math.hypot(tips[0][0] - tips[1][0], tips[0][1] - tips[1][1]) / scale : null;
  if (freeTipTravel === null || freeTipTravel < 5) failures.push('Lower heart has less than 5px free tip swing');
  return { frames, probes, freeTipTravel, replayCounts, failures };
}
