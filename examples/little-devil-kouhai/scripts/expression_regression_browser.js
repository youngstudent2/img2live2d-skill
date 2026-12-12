import { applyMotionPose, buildMotionFrames, createGeometryMonitor } from '../src/engine/expression-regression.js';

// Only imported by the isolated ?regression=expressions page. Studio owns the renderer,
// input listeners, parameter smoothing and physics; the driver supplies their clock.
export function installExpressionCapture(studio) {
  const { canvas, renderer, rigData, params, targetParams, camera, targetCamera } = studio;
  const defaults = { ...params, autoBlink: false };
  const shotCamera = { zoom: 0.97, panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0 };
  const buttons = [...document.querySelectorAll('.expr-btn')];
  const presets = buttons.map(b => ({ id: b.dataset.expr, label: b.textContent.trim() }));
  const available = Object.keys(studio.expressions);
  if (presets.length !== available.length || new Set(presets.map(p => p.id)).size !== available.length
      || presets.some(p => !available.includes(p.id))) {
    throw new Error('Studio expression buttons and preset definitions disagree');
  }
  const offscreen = document.createElement('canvas');
  const surface = offscreen.getContext('2d', { alpha: false });
  let plan, fps, substeps, active, seed, ticks, monitor;
  let previousPose, nextIndex;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function setPose(values) {
    Object.assign(params, values);
    Object.assign(targetParams, values);
    if (values.eyeSmile !== undefined) {
      params.eyeSmileL = targetParams.eyeSmileL = values.eyeSmileL ?? values.eyeSmile;
      params.eyeSmileR = targetParams.eyeSmileR = values.eyeSmileR ?? values.eyeSmile;
    }
  }

  function advance(observe = null) {
    const step = 1 / (fps * substeps);
    const priorRandom = Math.random;
    Math.random = random;
    try {
      ticks += 1;
      studio.advanceFrame(ticks * step * 1000, step, observe);
    } finally {
      Math.random = priorRandom;
    }
  }

  window.__EXPRESSION_CAPTURE__ = {
    presets, camera: shotCamera, modelSize: rigData.canvasSize,
    frozenNeutral() {
      const original = rigData.layers.map(l => [l.id, studio.solver.isLayerVisible(l.id)]);
      try {
        for (const [id] of original) studio.solver.setLayerVisible(id, true);
        offscreen.width = 1024;
        offscreen.height = 1536;
        renderer.resize(1024, 1536, 1);
        window.__COOK__.setView({ zoom: 1, panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false });
        window.__COOK__.setPose({ ...defaults, ...studio.expressions.smug }, { freeze: true, zeroPhysics: true });
        surface.fillStyle = '#f0f2f8';
        surface.fillRect(0, 0, 1024, 1536);
        surface.drawImage(canvas, 0, 0);
        return offscreen.toDataURL('image/png').split(',')[1];
      } finally {
        for (const [id,visible] of original) studio.solver.setLayerVisible(id, visible);
        window.__COOK__.release();
      }
    },
    prepare({ id, width, height, rate, randomSeed, smoke }) {
      fps = rate;
      substeps = Math.ceil(48 / fps);
      seed = randomSeed;
      ticks = 0;
      nextIndex = 0;
      active = id;
      studio.resetPhysics();
      studio.setDriveMode('manual');
      Object.assign(params, defaults);
      Object.assign(targetParams, defaults);
      Object.assign(studio.pointer, { nx: 0, ny: 0, inside: false, dragging: false });
      Object.assign(camera, shotCamera);
      Object.assign(targetCamera, shotCamera);
      document.body.classList.add('panel-collapsed');
      renderer.resize(width, height, 1);
      offscreen.width = width;
      offscreen.height = height;
      monitor = createGeometryMonitor(renderer, rigData);
      const entry = Math.max(2, Math.round(0.50 * fps));
      const exit = Math.max(2, Math.round(0.50 * fps));
      const motion = buildMotionFrames({ fps });
      const samples = smoke ? motion.slice(0, Math.min(4, motion.length)) : motion;
      plan = [{ phase: 'predecessor', landmark: 'before-switch' }];
      for (let i = 0; i < entry; i++) plan.push({ phase: 'transition-in' });
      for (const frame of samples) plan.push({ phase: 'sweep', ...frame });
      const neutralClick = plan.length;
      for (let i = 0; i < exit; i++) plan.push({ phase: 'transition-out', landmark: i === exit - 1 ? 'neutral-settled' : null });
      return { count: plan.length, neutralClick, substeps, coverage: monitor.coverage };
    },
    prime() {
      // The predecessor was just clicked through the normal dock in manual mode.
      setPose({ ...targetParams });
      for (let i = 0; i < substeps * Math.ceil(fps / 3); i++) advance();
      previousPose = { ...params };
    },
    cursorMode() { studio.setDriveMode('cursor'); },
    step(index) {
      if (index !== nextIndex++ || !plan[index]) throw new Error('Out-of-order capture');
      const item = plan[index];
      let pose = null;
      if (item.phase === 'sweep') {
        if (plan[index - 1]?.phase !== 'sweep') studio.setDriveMode('manual');
        pose = applyMotionPose(studio.expressions[active], item);
      }
      const time = index / fps;
      const segment = item.segment ?? item.phase;
      let observations;
      for (let i = 1; i <= substeps; i++) {
        if (pose) {
          const fraction = i / substeps;
          const values = {};
          for (const [key, value] of Object.entries(pose)) {
            values[key] = typeof value === 'number'
              ? (previousPose[key] ?? value) * (1 - fraction) + value * fraction : value;
          }
          setPose(values);
        }
        advance(i === substeps ? drawList => {
          observations = monitor.inspect(drawList, { index, time, segment, landmark: item.landmark, params });
        } : null);
      }
      previousPose = { ...params };
      surface.fillStyle = '#f0f2f8';
      surface.fillRect(0, 0, offscreen.width, offscreen.height);
      surface.drawImage(canvas, 0, 0);
      if (renderer.gl.isContextLost()) throw new Error('WebGL context lost during capture');
      const data = offscreen.toDataURL('image/jpeg', 0.94).split(',')[1];
      const actual = Object.fromEntries(Object.entries(params).map(([k,v]) =>
        [k, typeof v === 'number' ? Number(v.toFixed(5)) : v]));
      return {
        data, index, time, segment, phase: item.phase, pose: item.landmark ?? null,
        landmark: item.landmark ?? null, params: actual,
        metrics: observations.metrics, issues: observations.events,
      };
    },
  };
}
