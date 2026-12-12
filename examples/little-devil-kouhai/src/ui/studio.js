import { WebGLArtMeshRenderer } from '../engine/webgl-artmesh.js';
import { CommercialLive2DPhysics } from '../engine/physics.js';
import { CommercialRigSolver } from '../engine/rig-solver.js';
import { PixelAttributionInspector, canvas4KToScreen, screenToCanvas4K } from '../engine/pixel-inspector.js';
import { SSRIdleDriver, VowelMicLipSync, WebcamFaceTracker } from '../engine/tracking.js';
import { createDemoRecorder } from './demo-recorder.js';
import { LiveExpression } from '../engine/live-expression.js';

const PARAM_SPECS = [
  { key: 'angleX', label: '头部左右转 AngleX (±42°)', min: -42, max: 42, step: 0.5, def: 0 },
  { key: 'angleY', label: '头部上下抬 AngleY (±38°)', min: -38, max: 38, step: 0.5, def: 0 },
  { key: 'angleZ', label: '头部歪头 AngleZ (±38°)', min: -38, max: 38, step: 0.5, def: 0 },
  { key: 'bodyLeanZ', label: '前倾贴脸 / 后仰透视 LeanZ', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'bodyAngleX', label: '身体转向 BodyX (±28°)', min: -28, max: 28, step: 0.5, def: 0 },
  { key: 'bodyAngleY', label: '身体俯仰扩胸 BodyY (±22°)', min: -22, max: 22, step: 0.5, def: 0 },
  { key: 'bodyAngleZ', label: '身体S型摆动 BodyZ (±24°)', min: -24, max: 24, step: 0.5, def: 0 },
  { key: 'eyeOpenL', label: '左眼开合 EyeL', min: 0, max: 1.15, step: 0.01, def: 1 },
  { key: 'eyeOpenR', label: '右眼开合 EyeR', min: 0, max: 1.15, step: 0.01, def: 1 },
  { key: 'eyeSmile', label: '笑眼弯弧 EyeSmile (0平闭↔1笑眼)', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'pupilScale', label: '瞳孔缩放 (惊恐缩瞳 0.64↔1.0)', min: 0.60, max: 1.05, step: 0.02, def: 1.0 },
  { key: 'eyeBallX', label: '视线左右 GazeX', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'eyeBallY', label: '视线上下 GazeY', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'browLY', label: '左眉高度 BrowL (联动猫嘴)', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'browRY', label: '右眉高度 BrowR (联动猫嘴)', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'mouthOpen', label: '张嘴程度 MouthOpen', min: 0, max: 1, step: 0.01, def: 0 },
  { key: 'mouthForm', label: '口型元音 (U/O↔A↔I)', min: -1, max: 1, step: 0.02, def: 0.25 },
  { key: 'mouthMood', label: '3x3x3情绪嘴 (努努嘴↔猫猫嘴:3)', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'mouthX', label: 'VB 歪嘴左右 MouthX', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'cheekPuff', label: 'VB 鼓嘴吹腮 CheekPuff', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'tongueOut', label: 'VB 小恶魔吐舌 TongueOut', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'mouthShrug', label: 'VB 撅嘴耸唇 MouthShrug', min: -1, max: 1, step: 0.02, def: 0 },
  { key: 'shyBlush', label: '苹果肌红晕 ShyBlush', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'eyeSparkle', label: '星星眼高光 (喜情绪)', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'gloom', label: '黑脸阴沉影 (怒/惊恐)', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'tearAmt', label: '含泪流泪 Tear (哀情绪)', min: 0, max: 1, step: 0.02, def: 0 },
  { key: 'keyformWeight', label: 'V3 9轴光流立体度', min: 0, max: 1.5, step: 0.05, def: 1.0 },
];

const BASE_EXPR_ZERO = {
  angleX: 0, angleY: 0, angleZ: 0, bodyAngleX: 0, bodyAngleY: 0, bodyAngleZ: 0, bodyLeanZ: 0,
  eyeOpenL: 1.0, eyeOpenR: 1.0, eyeSmile: 0.0, eyeSmileL: null, eyeSmileR: null, pupilScale: 1.0,
  browLY: 0.0, browRY: 0.0, browAngle: 0.0,
  mouthOpen: 0.0, mouthForm: 0.25, mouthMood: 0.0, laughWeight: 0, jawDamping: 0,
  mouthX: 0.0, cheekPuff: 0.0, tongueOut: 0.0, mouthShrug: 0.0,
  shyBlush: 0.0, eyeSparkle: 0.0, gloom: 0.0, tearAmt: 0.0,
};

// Commercial VTuber Emotion Hierarchy: 4 Core Emotions (喜·怒·哀·乐) + Forward Lean + VBridger (鼓嘴/吐舌) + Extensions!
const EXPRESSIONS = {
  smug:    { ...BASE_EXPR_ZERO, mouthForm: 0.25 },
  joy:     { ...BASE_EXPR_ZERO, jawDamping: 0.68, eyeOpenL: 0.96, eyeOpenR: 0.96, eyeSmile: 0.52, browLY: 0.42, browRY: 0.42, browAngle: 0.24, mouthOpen: 0.34, mouthForm: 0.62, mouthMood: 0.72, shyBlush: 0.42, eyeSparkle: 1.0, angleZ: 8 },
  angry:   { ...BASE_EXPR_ZERO, eyeOpenL: 0.76, eyeOpenR: 0.76, eyeSmile: 0.0, browLY: -0.74, browRY: -0.74, browAngle: -0.82, mouthOpen: 0.0, mouthForm: -0.68, mouthMood: -1.0, gloom: 1.0, angleY: -8 },
  sad:     { ...BASE_EXPR_ZERO, eyeOpenL: 0.74, eyeOpenR: 0.74, eyeSmile: 0.0, browLY: -0.18, browRY: -0.18, browAngle: 0.88, mouthOpen: 0.0, mouthForm: -0.64, mouthMood: -0.84, shyBlush: 0.24, tearAmt: 1.0, angleY: -12, angleZ: -10 },
  vowelA:  { ...BASE_EXPR_ZERO, eyeOpenL: 0.04, eyeOpenR: 0.04, eyeSmile: 0.78, browLY: 0.32, browRY: 0.32, browAngle: 0.28, mouthOpen: 0.48, mouthForm: 0.30, mouthMood: 0.27, laughWeight: 1, shyBlush: 0.22, angleY: 2, angleZ: -3 },
  lean:    { ...BASE_EXPR_ZERO, jawDamping: 0.68, bodyLeanZ: 1.0, angleY: -10, angleZ: 10, eyeSmile: 0.40, browLY: 0.35, browRY: 0.35, mouthOpen: 0.28, mouthForm: 0.55, eyeSparkle: 0.75, shyBlush: 0.32 },
  puff:    { ...BASE_EXPR_ZERO, cheekPuff: 1.0, mouthX: -0.10, mouthShrug: -0.12, mouthForm: -0.36, mouthMood: -0.46, browLY: -0.32, browRY: 0.26, angleZ: -14, bodyLeanZ: 0.35, shyBlush: 0.16 },
  blep:    { ...BASE_EXPR_ZERO, jawDamping: 0.68, tongueOut: 1.0, mouthX: 0.42, eyeOpenL: 1.00, eyeOpenR: 0.0, eyeSmile: 0.0, eyeSmileL: 0.16, eyeSmileR: 0.88, browLY: 0.34, browRY: -0.08, browAngle: 0.18, angleZ: 16, bodyLeanZ: 0.45, eyeSparkle: 0.76, shyBlush: 0.30 },
  shock:   { ...BASE_EXPR_ZERO, jawDamping: 0.72, eyeOpenL: 1.15, eyeOpenR: 1.15, eyeSmile: 0.0, pupilScale: 0.64, browLY: 0.88, browRY: 0.88, browAngle: 0.38, mouthOpen: 0.44, mouthForm: -0.84, mouthMood: -0.25, gloom: 0.52, angleY: 10, bodyLeanZ: -0.35 },
  shy:     { ...BASE_EXPR_ZERO, eyeOpenL: 0.78, eyeOpenR: 0.78, eyeSmile: 0.16, browLY: 0.42, browRY: 0.42, browAngle: 0.48, mouthOpen: 0.0, mouthForm: -0.25, mouthMood: 0.32, shyBlush: 0.64, angleX: 14, angleY: -12, angleZ: -12 },
  wink:    { ...BASE_EXPR_ZERO, jawDamping: 0.70, eyeOpenL: 1.02, eyeOpenR: 0.0, eyeSmile: 0.0, eyeSmileL: 0.14, eyeSmileR: 0.88, browLY: 0.32, browRY: -0.08, browAngle: 0.20, mouthOpen: 0.34, mouthForm: 0.56, mouthMood: 0.38, shyBlush: 0.26, eyeSparkle: 0.72, angleZ: 16, angleX: -10 },
  blink:   { ...BASE_EXPR_ZERO, eyeOpenL: 0.0, eyeOpenR: 0.0, eyeSmile: 0.0, browLY: -0.06, browRY: -0.06 },
  vowelI:  { ...BASE_EXPR_ZERO, jawDamping: 0.83, eyeOpenL: 0.86, eyeOpenR: 0.86, eyeSmile: 0.68, browLY: -0.10, browRY: 0.32, browAngle: -0.10, mouthOpen: 0.62, mouthForm: 0.88, shyBlush: 0.18, angleZ: 10 },
  vowelUO: { ...BASE_EXPR_ZERO, jawDamping: 0.87, eyeOpenL: 0.90, eyeOpenR: 0.96, eyeSmile: 0.28, browLY: 0.38, browRY: -0.10, browAngle: 0.24, mouthOpen: 0.78, mouthForm: -0.92, shyBlush: 0.38, angleZ: -10 },
  grin:    { ...BASE_EXPR_ZERO, jawDamping: 0.83, mouthOpen: 0.52, mouthForm: 0.95, eyeSmile: 0.45 },
  pout:    { ...BASE_EXPR_ZERO, mouthForm: -0.78, mouthMood: -0.82, cheekPuff: 0.52 },
  smirk:   { ...BASE_EXPR_ZERO, jawDamping: 0.76, eyeOpenL: 0.80, eyeOpenR: 0.98, eyeSmile: 0.24, browLY: -0.17, browRY: 0.38, mouthX: 0.36, mouthMood: 0.23, mouthForm: 0.55, angleZ: -4 },
  holdSmile: { ...BASE_EXPR_ZERO, eyeOpenL: 0.58, eyeOpenR: 0.58, eyeSmile: 0.77, browLY: 0.13, browRY: 0.13, mouthMood: 0.26, mouthForm: 0.54, cheekPuff: 0.19, shyBlush: 0.14 },
  deadpan: { ...BASE_EXPR_ZERO, eyeOpenL: 0.50, eyeOpenR: 0.50, browLY: -0.18, browRY: -0.18, browAngle: -0.05, mouthForm: 0.02, mouthMood: -0.10, angleY: -3 },
  puzzled: { ...BASE_EXPR_ZERO, jawDamping: 0.83, eyeOpenL: 1.02, eyeOpenR: 0.83, browLY: 0.58, browRY: -0.18, browAngle: 0.20, mouthOpen: 0.14, mouthForm: -0.37, mouthX: -0.10, angleZ: 11 },
  disdain: { ...BASE_EXPR_ZERO, eyeOpenL: 0.63, eyeOpenR: 0.54, browLY: -0.34, browRY: -0.22, browAngle: -0.48, mouthX: -0.24, mouthForm: -0.30, mouthMood: -0.56, angleY: 5, angleZ: -6 },
  giggle:  { ...BASE_EXPR_ZERO, jawDamping: 0.80, eyeOpenL: 0.43, eyeOpenR: 0.51, eyeSmile: 0.78, browLY: 0.20, browRY: 0.28, mouthOpen: 0.21, mouthForm: 0.53, mouthMood: 0.34, mouthX: 0.12, shyBlush: 0.18, angleZ: 5 },
  laughEyes: { ...BASE_EXPR_ZERO, eyeOpenL: 0.0, eyeOpenR: 0.0, eyeSmile: 1.0, browLY: 0.20, browRY: 0.20, browAngle: 0.18, mouthOpen: 0.40, mouthForm: 0.30, mouthMood: 0.27, laughWeight: 1, shyBlush: 0.18, angleY: 4 },
};

// The artwork visible at rest in each button pose. Direct voice and webcam
// input keep using the continuous phoneme controls in the solver.
const PRESET_MOUTH = {
  smirk: 'mouth_closed_smirk_line', holdSmile: 'mouth_closed_smirk_line', deadpan: 'mouth_closed_smirk_line',
  puzzled: 'mouth_cavity_mask', disdain: 'mouth_form_pout', giggle: 'mouth_cavity_mask', laughEyes: 'mouth_expr_laugh',
  smug: 'mouth_closed_smirk_line', shy: 'mouth_closed_smirk_line', blink: 'mouth_closed_smirk_line',
  joy: 'mouth_cavity_mask', wink: 'mouth_cavity_mask', lean: 'mouth_cavity_mask', blep: 'mouth_cavity_mask',
  angry: 'mouth_form_pout', sad: 'mouth_form_pout', puff: 'mouth_form_pout', pout: 'mouth_form_pout',
  grin: 'mouth_form_I_grin', vowelI: 'mouth_form_I_grin',
  shock: 'mouth_form_U_O_shape', vowelUO: 'mouth_form_U_O_shape', vowelA: 'mouth_expr_laugh',
};

// Removable accessories list for Round 14 NB3 Deep-Clean Inspection toggle!
const HEAD_ACCESSORY_IDS = [
  'choker_band', 'choker_heart_ring', 'choker_heart_charm',
  'ear_L_helix_stud', 'ear_L_cuff_ring', 'ear_R_helix_stud', 'ear_R_cuff_ring',
  'earring_L_spade_heart', 'earring_R_spade_heart',
  'hairpin_bat', 'hairpin_cross_bar_A', 'hairpin_cross_bar_B',
  'horn_L_base', 'horn_L_silver_ring', 'horn_L_heart_charm',
  'horn_R_base', 'horn_R_silver_ring', 'horn_R_heart_charm',
  'hair_ribbon_L_bow', 'hair_ribbon_L_heart_gem', 'hair_ribbon_L_tails',
  'hair_ribbon_R_bow', 'hair_ribbon_R_heart_gem', 'hair_ribbon_R_tails',
  'face_cheek_heart_sticker',
];
const BODY_ACCESSORY_IDS = [
  'cardigan_btn_L_01', 'cardigan_btn_L_02', 'cardigan_btn_L_03',
  'cardigan_pin_cat', 'cardigan_pin_bat', 'cardigan_pin_safety', 'cardigan_crest_heart_wings',
  'waist_belt_shadow_mul', 'waist_belt_strap', 'waist_belt_heart_buckle',
  'waist_chain_links', 'waist_chain_seg_01', 'waist_chain_seg_02', 'waist_chain_seg_03',
  'waist_chain_seg_04', 'waist_chain_seg_05', 'waist_chain_seg_06', 'waist_chain_bat_charm',
  'waist_bow_shadow_mul', 'waist_bow_knot', 'waist_bow_loop_L', 'waist_bow_loop_R', 'waist_bow_tail_L', 'waist_bow_tail_R',
  'tail_bow_shadow_mul', 'tail_bow_knot', 'tail_bow_loop_L', 'tail_bow_loop_R', 'tail_bow_ribbon_tails',
];
const ALL_REMOVABLE_ACC_IDS = [...HEAD_ACCESSORY_IDS, ...BODY_ACCESSORY_IDS];

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function createAtlasInspector(rig, renderer) {
  const scratch = document.createElement('canvas');
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  const buffers = renderer.atlasImages.map((img, i) => {
    scratch.width = img.naturalWidth;
    scratch.height = img.naturalHeight;
    ctx.drawImage(img, 0, 0);
    const clear = renderer.atlasClearRects[i];
    if (clear) ctx.clearRect(...clear);
    return ctx.getImageData(0, 0, scratch.width, scratch.height);
  });
  scratch.width = scratch.height = 0;
  return new PixelAttributionInspector(rig, buffers);
}

function createDevPanel({ canvas, rig, solver, params, camera, flatView, redraw, preparePick, inspectPixel }) {
  const style = document.createElement('style');
  style.textContent = `
    #dev-pill { margin-left:auto; height:23px; border-radius:20px; padding:0 8px; box-shadow:none }
    #dev-panel { position:fixed; top:80px; left:18px; z-index:26; width:min(288px,94vw);
      max-height:calc(100vh - 118px); overflow:auto; padding:14px; border-radius:12px;
      border:1px solid var(--border); background:var(--surface-strong); box-shadow:var(--shadow); font-size:12px }
    #dev-panel header, #dev-panel .dev-range { display:flex; align-items:center; justify-content:space-between; gap:8px }
    #dev-panel header { margin-bottom:10px }
    #dev-panel fieldset { margin:10px 0; padding:8px; border:1px solid var(--border); border-radius:8px }
    #dev-panel legend { color:var(--ink-muted); padding:0 4px }
    #dev-panel label { display:inline-flex; align-items:center; gap:5px; margin:3px 5px 3px 0 }
    #dev-panel input[type=range] { width:94px }
    #dev-panel output { min-width:30px; font-variant-numeric:tabular-nums }
    #dev-panel pre { white-space:pre-wrap; overflow-wrap:anywhere; font:11px/1.5 monospace; user-select:text }
    #dev-overlay { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:17 }
    body:is(.hud-hidden,.cook-clean) :is(#dev-panel,#dev-overlay,#dev-pill) { display:none }
  `;
  document.head.append(style);
  const pill = document.createElement('button');
  pill.id = 'dev-pill';
  pill.className = 'pill-btn';
  pill.textContent = 'Dev';
  pill.setAttribute('aria-controls', 'dev-panel');
  pill.setAttribute('aria-expanded', 'false');
  document.querySelector('.brand-mark').append(pill);
  const panel = document.createElement('section');
  panel.id = 'dev-panel';
  panel.className = 'hud-el';
  panel.hidden = true;
  const sliders = [
    ['perspectiveStrength', '透视强度', 1], ['ellipsoidDepth', '椭球深度', 2],
    ['chinPitchTaper', '下颌收窄', 1], ['foreheadRollback', '额头回收', 1],
  ];
  const defaults = solver.getDeformer3DConfig();
  panel.innerHTML = `<header><strong>Dev 3D/调试</strong><button type="button" class="pill-btn" data-reset>重置变形器</button></header>
    <fieldset><legend>3D 变形器</legend><label><input type="checkbox" data-enabled>启用变形器</label>
    ${sliders.map(([key, label, max]) => `<label class="dev-range">${label}<input type="range" data-key="${key}" min="0" max="${max}" step="0.01"><output></output></label>`).join('')}</fieldset>
    <fieldset><legend>可视化</legend><label><input type="checkbox" data-grid>3D 深度网格</label>
    <label><input type="checkbox" data-bands>Glue 权重带</label>
    <label><input type="checkbox" data-glue checked>袖缝粘合</label></fieldset>
    <label><input type="checkbox" data-order checked>动态 DrawOrder</label><pre data-rules></pre>
    <fieldset><legend>像素归属</legend><label><input type="checkbox" data-pick>Pick Pixel</label><pre data-hits></pre></fieldset>
    <button type="button" class="pill-btn" data-export>导出 JSON 配置</button>`;
  canvas.parentElement.append(panel);
  const overlay = document.createElement('canvas');
  overlay.id = 'dev-overlay';
  overlay.hidden = true;
  canvas.after(overlay);
  const get = key => panel.querySelector(`[data-${key}]`);
  const enabled = get('enabled'), grid = get('grid'), bands = get('bands'), pick = get('pick');
  const rules = get('rules'), hits = get('hits');
  const inputs = panel.querySelectorAll('[data-key]');
  const active = () => !panel.hidden && !document.body.classList.contains('hud-hidden') && !document.body.classList.contains('cook-clean');
  const picking = () => active() && pick.checked && flatView();
  function syncConfig() {
    const config = solver.getDeformer3DConfig();
    enabled.checked = config.enabled;
    for (const input of inputs) {
      input.value = config[input.dataset.key];
      input.nextElementSibling.value = Number(input.value).toFixed(2);
    }
  }
  syncConfig();
  function setConfig(partial) {
    solver.setDeformer3DConfig(partial);
    syncConfig();
    redraw();
  }
  for (const input of inputs) input.oninput = () => setConfig({ [input.dataset.key]: Number(input.value) });
  enabled.onchange = () => setConfig({ enabled: enabled.checked });
  get('reset').onclick = () => setConfig(defaults);
  get('order').onchange = e => { solver.setDynamicDrawOrderEnabled(e.target.checked); redraw(); };
  get('glue').onchange = e => { solver.setMeshGlueEnabled(e.target.checked); redraw(); };
  grid.onchange = bands.onchange = redraw;
  pick.onchange = () => {
    if (pick.checked) preparePick();
    hits.textContent = pick.checked ? '点击画布查看图层' : '';
    redraw();
  };
  pill.onclick = () => {
    panel.hidden = !panel.hidden;
    pill.setAttribute('aria-expanded', String(!panel.hidden));
    pill.classList.toggle('active', !panel.hidden);
    if (panel.hidden) overlay.hidden = true;
    redraw();
  };
  canvas.addEventListener('click', e => {
    if (!picking()) return;
    const r = canvas.getBoundingClientRect();
    const p = screenToCanvas4K(e.clientX - r.left, e.clientY - r.top, r.width, r.height, ...rig.canvasSize, camera);
    const result = inspectPixel(p.x, p.y);
    hits.textContent = result.topContributors.map(h =>
      `${h.id} · ${h.drawOrder.toFixed(1)}\n${h.blend} ${h.opacity.toFixed(2)} · RGBA(${h.localRgba.map(Math.round).join(', ')})`
    ).join('\n') || '透明像素';
  });
  get('export').onclick = () => {
    const config = { deformer3d: solver.getDeformer3DConfig(), dynamicDrawOrder: solver.isDynamicDrawOrderEnabled(),
      meshGlue: solver.isMeshGlueEnabled(), params: { ...params } };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }));
    link.download = 'studio-3d.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  function draw() {
    if (!active()) return;
    const report = solver.getLastDrawOrderReport();
    const status = `${report.activeRules.map(r => r.id).join(', ') || '无活动规则'} · 位移 ${new Set(report.orderChanges.map(c => c.id)).size} 层`;
    const ortho = flatView();
    const readout = !ortho && (grid.checked || bands.checked || pick.checked) ? status + '\n网格与取样需正视图，请复位相机并收起拆层。' : status;
    if (rules.textContent !== readout) rules.textContent = readout;
    overlay.hidden = !ortho || !(grid.checked || bands.checked);
    if (overlay.hidden) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (overlay.width !== canvas.width) overlay.width = canvas.width;
    if (overlay.height !== canvas.height) overlay.height = canvas.height;
    const ctx = overlay.getContext('2d');
    ctx.setTransform(overlay.width / w, 0, 0, overlay.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const project = (x, y) => canvas4KToScreen(x, y, w, h, ...rig.canvasSize, camera);
    const line = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    if (grid.checked) {
      const { yawRad, pitchRad } = solver.headAngles;
      const { cols, points } = solver.deformer3d.sampleDepthGrid(14, 18, yawRad, pitchRad);
      const screen = points.map(({ bx, by }) => project(...solver.projectFacePoint(bx, by)));
      ctx.lineWidth = 1;
      points.forEach(({ zNorm }, i) => {
        ctx.strokeStyle = `hsla(${180 + 120 * zNorm},95%,56%,0.85)`;
        if (i % cols) line(screen[i-1], screen[i]);
        if (i >= cols) line(screen[i-cols], screen[i]);
      });
    }
    if (bands.checked) for (const { from, to, weight } of solver.getMeshGlueDebugBands()) {
      const a = project(...from);
      ctx.strokeStyle = ctx.fillStyle = `rgba(118,245,52,${0.25 + 0.75 * weight})`;
      line(a, project(...to));
      ctx.fillRect(a.x - 1, a.y - 1, 2, 2);
    }
  }
  return { draw, picking, syncConfig };
}

async function boot() {
  const loadingEl = document.getElementById('loading-overlay');
  const loadingText = document.getElementById('loading-text');
  const canvas = document.getElementById('gl-canvas');

  let rigData;
  try {
    const resp = await fetch('./assets/rig_v3.json', { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    rigData = await resp.json();
  } catch (err) {
    loadingText.textContent = `加载 rig_v3.json 失败: ${err.message}`;
    return;
  }

  const renderer = new WebGLArtMeshRenderer(canvas, rigData.canvasSize[0], rigData.canvasSize[1]);
  await renderer.loadRig(rigData, (done, total) => {
    loadingText.textContent = `正在加载 4K 图集 (${done}/${total})…`;
  });

  let physics = new CommercialLive2DPhysics();
  const solver = new CommercialRigSolver(rigData, renderer);
  const idleDriver = new SSRIdleDriver(EXPRESSIONS);
  let showcaseTime = 0;
  let beforeShowcase = null;
  const mic = new VowelMicLipSync();
  const cam = new WebcamFaceTracker();
  const performanceMixer = new LiveExpression();

  const totalTris = renderer.orderedLayers.reduce((acc, m) => acc + m.triCount / 3, 0);
  document.getElementById('meta-layer-count').textContent = `${rigData.layers.length} 图层`;
  document.getElementById('meta-tri-count').textContent = `${totalTris.toLocaleString()} 三角面`;

  const params = {
    angleX: 0, angleY: 0, angleZ: 0,
    bodyAngleX: 0, bodyAngleY: 0, bodyAngleZ: 0, bodyLeanZ: 0,
    eyeOpenL: 1, eyeOpenR: 1, eyeSmile: 0, eyeSmileL: 0, eyeSmileR: 0, pupilScale: 1.0,
    eyeBallX: 0, eyeBallY: 0,
    browLY: 0, browRY: 0, browAngle: 0.0,
    mouthOpen: 0, mouthForm: 0.25, mouthMood: 0, laughWeight: 0, jawDamping: 0,
    mouthX: 0, cheekPuff: 0, tongueOut: 0, mouthShrug: 0,
    shyBlush: 0, eyeSparkle: 0, gloom: 0, tearAmt: 0,
    keyformWeight: 1.0,
    autoBlink: true,
    synergy: true,
  };
  const targetParams = { ...params };
  const exprOffset = { ...EXPRESSIONS.smug };
  let driveMode = 'cursor';
  let physicsStrength = 1.0;
  let cookFrozen = false;
  let cookZeroPhysics = false;
  let demoRecorder = null;

  const camera = { zoom: 0.94, panX: 0, panY: -0.02, orbitYaw: 0, orbitPitch: 0 };
  const targetCamera = { ...camera };
  let explode = 0, targetExplode = 0, wireframe = false;
  const qs = new URLSearchParams(location.search);
  if (qs.get('cleanHud') === 'true') document.body.classList.add('hud-hidden', 'cook-clean');
  let inspector, lastDrawList, preparedList;
  function preparePick() {
    inspector ??= createAtlasInspector(rigData, renderer);
    if (lastDrawList && preparedList !== lastDrawList) {
      inspector.prepareFrame(renderer.layers);
      preparedList = lastDrawList;
    }
  }
  function inspectPixel(x, y) {
    if (!lastDrawList) renderNow(0);
    preparePick();
    return inspector.inspectPoint(x, y, renderer.layers, lastDrawList, { topK: 5 });
  }
  const dev = qs.get('cook') === '1' ? null : createDevPanel({
    canvas, rig: rigData, solver, params, camera, redraw: () => renderNow(0), preparePick, inspectPixel,
    flatView: () => explode <= 0.004 && Math.abs(camera.orbitYaw) <= 0.004 && Math.abs(camera.orbitPitch) <= 0.004,
  });
  const pointer = { nx: 0, ny: 0, inside: false, dragging: false, lastX: 0, lastY: 0 };

  function computeStageCenterOffsetX(zoom) {
    if (demoRecorder?.shouldSuppressPanelShift()) return 0;
    const panelOpen =
      !document.body.classList.contains('panel-collapsed') &&
      !document.body.classList.contains('hud-hidden');
    if (!panelOpen) return 0;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const panelW = 336;
    const ndcShift = -(panelW / vw);
    const halfWorldW = (vw / vh) / (zoom || 1.0);
    return ndcShift * halfWorldW;
  }

  // Sliders
  const sliderEls = {};
  const sliderWrap = document.getElementById('param-sliders');
  for (const spec of PARAM_SPECS) {
    const item = document.createElement('div');
    item.className = 'slider-item';
    item.innerHTML = `
      <div class="slider-head">
        <span>${spec.label}</span>
        <span class="num">${spec.def.toFixed(spec.step < 0.1 ? 2 : 1)}</span>
      </div>
      <input type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${spec.def}" />
    `;
    sliderWrap.appendChild(item);
    const input = item.querySelector('input');
    const num = item.querySelector('.num');
    input.addEventListener('input', () => {
      const val = parseFloat(input.value);
      setDriveMode('manual');
      if (['mouthOpen', 'mouthForm', 'mouthMood', 'mouthX', 'mouthShrug', 'cheekPuff', 'tongueOut'].includes(spec.key)) {
        mouthSwitch = null;
        params.mouthHandoff = null;
      }
      targetParams[spec.key] = val;
      params[spec.key] = val;
      if (spec.key === 'eyeSmile') {
        targetParams.eyeSmileL = targetParams.eyeSmileR = val;
        params.eyeSmileL = params.eyeSmileR = val;
      }
      num.textContent = val.toFixed(spec.step < 0.1 ? 2 : 1);
    });
    sliderEls[spec.key] = { input, num, spec };
  }

  // 200+ Layer Cubism Folder Tree
  const treeEl = document.getElementById('layer-tree');
  const layerRowEls = new Map();
  const groupCardEls = new Map();

  [...rigData.groups].reverse().forEach((grp, gIdx) => {
    const layersInGroup = rigData.layers.filter((l) => l.group === grp.id).reverse();
    const card = document.createElement('div');
    card.className = 'group-card' + (gIdx < 2 ? ' open' : '');
    card.innerHTML = `
      <div class="group-head">
        <div class="group-title-wrap">
          <span class="group-arrow">${gIdx < 2 ? '▾' : '▸'}</span>
          <span>${grp.label}</span>
          <span class="group-count">(${layersInGroup.length})</span>
        </div>
        <button class="group-eye" title="切换整组显隐">显隐</button>
      </div>
      <div class="group-body"></div>
    `;
    const head = card.querySelector('.group-head');
    const arrow = card.querySelector('.group-arrow');
    const eyeBtn = card.querySelector('.group-eye');
    const body = card.querySelector('.group-body');

    head.addEventListener('click', (e) => {
      if (e.target === eyeBtn) return;
      const open = card.classList.toggle('open');
      arrow.textContent = open ? '▾' : '▸';
    });

    let groupOn = true;
    eyeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      groupOn = !groupOn;
      eyeBtn.classList.toggle('off', !groupOn);
      solver.setGroupVisible(grp.id, groupOn);
      for (const l of layersInGroup) {
        layerRowEls.get(l.id)?.classList.toggle('off', !groupOn);
      }
    });

    for (const l of layersInGroup) {
      const row = document.createElement('div');
      row.className = 'layer-row' + (l.defaultVisible === false ? ' off' : '');
      row.dataset.search = `${l.id} ${l.label} ${grp.id} ${grp.label}`.toLowerCase();
      let badges = '';
      if (l.blend === 'multiply') badges += '<span class="badge">MUL</span>';
      if (l.blend === 'add') badges += '<span class="badge">ADD</span>';
      if (l.clipBy) badges += '<span class="badge badge-clip">CLIP</span>';
      row.innerHTML = `
        <span class="layer-name" title="${l.id}">${l.label || l.id}</span>
        <span class="layer-badges">${badges}<span class="layer-z">${l.zExplode >= 0 ? '+' : ''}${l.zExplode.toFixed(2)}</span></span>
      `;
      row.addEventListener('click', () => {
        const next = !solver.isLayerVisible(l.id);
        solver.setLayerVisible(l.id, next);
        row.classList.toggle('off', !next);
      });
      body.appendChild(row);
      layerRowEls.set(l.id, row);
    }

    treeEl.appendChild(card);
    groupCardEls.set(grp.id, card);
  });

  // Layer search filter
  document.getElementById('layer-search').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    for (const [gid, card] of groupCardEls.entries()) {
      let anyMatch = false;
      card.querySelectorAll('.layer-row').forEach((row) => {
        const match = !q || row.dataset.search.includes(q);
        row.style.display = match ? '' : 'none';
        if (match) anyMatch = true;
      });
      card.style.display = anyMatch ? '' : 'none';
      if (q && anyMatch) card.classList.add('open');
    }
  });

  function setDriveMode(mode) {
    if (driveMode !== 'idle' && mode === 'idle') {
      beforeShowcase = { ...targetParams };
      showcaseTime = 0;
    } else if (driveMode === 'idle' && mode !== 'idle') {
      if (beforeShowcase) Object.assign(targetParams, beforeShowcase);
      targetParams.laughWeight = exprOffset.laughWeight;
      targetParams.jawDamping = exprOffset.jawDamping;
      beforeShowcase = null;
    }
    driveMode = mode;
    document.querySelectorAll('#drive-mode-seg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }

  function showStatus(msg) {
    const el = document.getElementById('status-banner');
    if (!msg) { el.classList.add('hidden'); return; }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  // Tabs & Segmented
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('active');
    });
  });
  document.querySelectorAll('#drive-mode-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => setDriveMode(b.dataset.mode));
  });
  document.getElementById('chk-autoblink').addEventListener('change', (e) => {
    params.autoBlink = e.target.checked;
  });
  const chkSynergy = document.getElementById('chk-synergy');
  if (chkSynergy) {
    chkSynergy.addEventListener('change', (e) => { params.synergy = e.target.checked; });
  }

  let secondsSincePreset = Infinity;
  let currentExpression = 'smug';
  let mouthSwitch = null;
  function startMouthSwitch(name) {
    const previous = params.mouthHandoff;
    const from = previous?.family ?? PRESET_MOUTH[currentExpression];
    const to = PRESET_MOUTH[name];
    const opening = previous?.opening ?? 1;
    const vowels = ['mouth_form_I_grin', 'mouth_form_U_O_shape'];
    if (vowels.includes(from) && vowels.includes(to) && (from !== to || previous?.roundness != null)) {
      mouthSwitch = { from, to, time: 0, startRound: previous?.roundness ?? Number(from === vowels[1]), endRound: Number(to === vowels[1]) };
      return;
    }
    const restLaugh = [from, to].includes('mouth_expr_laugh') && [from, to].includes('mouth_closed_smirk_line');
    // The laugh already has an authored fold against the resting lip.
    if (!to || !from || (!previous && (to === from || restLaugh))) {
      mouthSwitch = null;
      return;
    }
    mouthSwitch = { from, to, opening, closingTime: from === to ? 0 : 0.10 * opening, time: 0 };
  }
  function advanceMouthSwitch(dt) {
    if (!mouthSwitch) return null;
    const s = mouthSwitch;
    s.time += dt;
    // MouthForm eases more slowly than the lip opening. Keep the intended
    // artwork selected until interpolating I to U/O no longer traverses A.
    if (s.time >= 0.72) {
      mouthSwitch = null;
      return null;
    }
    if (s.startRound != null) {
      const t = Math.min(1, s.time / 0.26);
      const roundness = lerp(s.startRound, s.endRound, t * t * (3 - 2 * t));
      return { family: roundness < 0.5 ? 'mouth_form_I_grin' : 'mouth_form_U_O_shape', opening: 1, roundness };
    }
    const closing = s.time < s.closingTime;
    const t = closing ? s.time / s.closingTime : Math.min(1, (s.time - s.closingTime) / 0.18);
    const ease = t * t * (3 - 2 * t);
    const opening = closing ? s.opening * (1 - ease) : s.from === s.to ? lerp(s.opening, 1, ease) : ease;
    return { family: closing ? s.from : s.to, opening };
  }
  function applyExpression(name) {
    startMouthSwitch(name);
    currentExpression = name;
    secondsSincePreset = 0;
    Object.assign(exprOffset, { ...BASE_EXPR_ZERO, ...EXPRESSIONS[name] });
    targetParams.laughWeight = exprOffset.laughWeight;
    targetParams.jawDamping = exprOffset.jawDamping;
    document.querySelectorAll('.expr-btn').forEach((b) => b.classList.toggle('active', b.dataset.expr === name));
    const extraSelected = document.querySelector('#extra-expressions .active');
    document.getElementById('more-expressions').textContent = extraSelected ? extraSelected.textContent + ' ▴' : '更多表情 ▴';
    // Isolate preset clicks on bottom HUD dock from inheriting extreme bottom-edge cursor Pitch Down!
    pointer.inside = false;
    pointer.nx = 0;
    pointer.ny = 0;
    if (driveMode === 'manual') {
      for (const [k, v] of Object.entries(exprOffset)) {
        if (k in targetParams && v !== null) targetParams[k] = v;
      }
      const esBase = exprOffset.eyeSmile ?? 0;
      targetParams.eyeSmileL = exprOffset.eyeSmileL ?? esBase;
      targetParams.eyeSmileR = exprOffset.eyeSmileR ?? esBase;
    }
  }
  const emotionDock = document.querySelector('[data-expr="vowelA"]').parentElement;
  for (const [key, label] of [['grin', '呲牙'], ['pout', '嘟嘴']]) {
    const button = document.createElement('button');
    button.className = 'expr-btn';
    button.dataset.expr = key;
    button.textContent = label;
    emotionDock.append(button);
  }
  document.querySelectorAll('.expr-btn').forEach((b) => b.addEventListener('click', () => applyExpression(b.dataset.expr)));
  const more = document.getElementById('more-expressions');
  const extra = document.getElementById('extra-expressions');
  const toggleExtras = show => {
    extra.hidden = !show;
    more.setAttribute('aria-expanded',String(show));
  };
  more.onclick = () => toggleExtras(extra.hidden);
  extra.addEventListener('click', e => {
    if (e.target.closest('.expr-btn')) toggleExtras(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !extra.hidden) { toggleExtras(false); more.focus(); }
  });
  document.addEventListener('pointerdown', e => {
    if (!extra.hidden && !extra.contains(e.target) && !more.contains(e.target)) toggleExtras(false);
  });
  document.getElementById('btn-reset-params').addEventListener('click', () => {
    for (const s of PARAM_SPECS) { targetParams[s.key] = s.def; params[s.key] = s.def; }
    applyExpression('smug');
  });

  // Explode & Wireframe
  const rngExplode = document.getElementById('rng-explode');
  const valExplode = document.getElementById('val-explode');
  const btnExplodeQuick = document.getElementById('btn-explode-quick');
  function setExplode(v01, autoOrbit = false) {
    targetExplode = clamp(v01, 0, 1);
    rngExplode.value = String(Math.round(targetExplode * 100));
    valExplode.textContent = `${Math.round(targetExplode * 100)}%`;
    btnExplodeQuick.classList.toggle('active', targetExplode > 0.05);
    if (autoOrbit) {
      if (targetExplode > 0.1) {
        targetCamera.orbitYaw = 0.58; targetCamera.orbitPitch = -0.05; targetCamera.zoom = 0.86;
      } else {
        targetCamera.orbitYaw = 0; targetCamera.orbitPitch = 0; targetCamera.zoom = 0.94;
      }
      rngZoom.value = String(Math.round(targetCamera.zoom * 100));
      valZoom.textContent = `${Math.round(targetCamera.zoom * 100)}%`;
    }
  }
  rngExplode.addEventListener('input', () => {
    const v = parseInt(rngExplode.value, 10) / 100;
    setExplode(v, false);
    if (v > 0.08 && Math.abs(targetCamera.orbitYaw) < 0.05) targetCamera.orbitYaw = 0.52;
    else if (v <= 0.02) { targetCamera.orbitYaw = 0; targetCamera.orbitPitch = 0; }
  });
  btnExplodeQuick.addEventListener('click', () => setExplode(targetExplode > 0.2 ? 0 : 0.88, true));

  const chkWire = document.getElementById('chk-wireframe');
  const btnWireQuick = document.getElementById('btn-wire-quick');
  function setWireframe(on) {
    wireframe = on; chkWire.checked = on; btnWireQuick.classList.toggle('active', on);
  }
  chkWire.addEventListener('change', (e) => setWireframe(e.target.checked));
  btnWireQuick.addEventListener('click', () => setWireframe(!wireframe));

  // Round 14 1-Click Removable Accessories Toggle (proves NB3 spotless deep-clean underlayers live!)
  let accHidden = false;
  const btnToggleAcc = document.getElementById('btn-toggle-acc');
  function setHiddenLayers(idsToHide = []) {
    const hideSet = new Set(idsToHide);
    for (const l of rigData.layers) {
      const show = !hideSet.has(l.id);
      solver.setLayerVisible(l.id, show);
      layerRowEls.get(l.id)?.classList.toggle('off', !show);
    }
  }
  if (btnToggleAcc) {
    btnToggleAcc.addEventListener('click', () => {
      accHidden = !accHidden;
      btnToggleAcc.classList.toggle('active', accHidden);
      btnToggleAcc.textContent = accHidden ? '恢复饰品' : '隐藏饰品 (NB3验货)';
      setHiddenLayers(accHidden ? ALL_REMOVABLE_ACC_IDS : []);
    });
  }

  // Panel / HUD / Quick Layer Filters
  const btnPanelToggle = document.getElementById('btn-panel-toggle');
  btnPanelToggle.addEventListener('click', () => {
    const c = document.body.classList.toggle('panel-collapsed');
    btnPanelToggle.classList.toggle('active', !c);
  });
  const toggleHud = () => document.body.classList.toggle('hud-hidden');
  document.getElementById('btn-hud-hide').addEventListener('click', toggleHud);
  document.getElementById('btn-hud-restore').addEventListener('click', toggleHud);
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (demoRecorder?.isActive()) return;
    if (e.key === 'h' || e.key === 'H') toggleHud();
  });

  const setGroupFilter = (allowFn) => {
    for (const l of rigData.layers) {
      const show = allowFn(l);
      solver.setLayerVisible(l.id, show);
      layerRowEls.get(l.id)?.classList.toggle('off', !show);
    }
  };
  document.getElementById('btn-all-on').addEventListener('click', () => setGroupFilter(() => true));
  document.getElementById('btn-head-only').addEventListener('click', () =>
    setGroupFilter((l) => ['07_Face_Ears_Accessories', '08_Eyes_Optical_LR', '09_Mouth_Modular_AEIOU', '10_Hair_Front_Crown_Horns', '01_Twintails_Back'].includes(l.group))
  );
  document.getElementById('btn-body-only').addEventListener('click', () =>
    setGroupFilter((l) => ['02_Back_Wings_Tail', '03_Lower_Body_Legs', '04_Skirt_Waist_Accessories', '05_Torso_Shirt_Collar_Bow', '06_Chest_Bow_Cardigan_Arms'].includes(l.group))
  );

  // Backdrop & Camera Zoom Presets
  document.querySelectorAll('#bg-picker .bg-swatch').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('#bg-picker .bg-swatch').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      document.body.classList.remove('bg-paper', 'bg-dark', 'bg-checker', 'bg-chroma');
      document.body.classList.add(b.dataset.bg);
    });
  });

  const rngZoom = document.getElementById('rng-zoom');
  const valZoom = document.getElementById('val-zoom');
  const setZoomUi = (z) => { targetCamera.zoom = z; rngZoom.value = String(Math.round(z * 100)); valZoom.textContent = `${Math.round(z * 100)}%`; };
  rngZoom.addEventListener('input', () => setZoomUi(parseInt(rngZoom.value, 10) / 100));

  const rngPhys = document.getElementById('rng-physics');
  const valPhys = document.getElementById('val-physics');
  rngPhys.addEventListener('input', () => { physicsStrength = parseInt(rngPhys.value, 10) / 100; valPhys.textContent = `${rngPhys.value}%`; });

  document.getElementById('btn-reset-cam').addEventListener('click', () => {
    setZoomUi(0.94); targetCamera.panX = 0; targetCamera.panY = -0.02;
    targetCamera.orbitYaw = targetExplode > 0.1 ? 0.54 : 0; targetCamera.orbitPitch = 0;
  });
  document.getElementById('btn-focus-face').addEventListener('click', () => {
    setZoomUi(2.05); targetCamera.panX = 0; targetCamera.panY = -0.58;
  });
  document.getElementById('btn-focus-body').addEventListener('click', () => {
    setZoomUi(1.65); targetCamera.panX = 0; targetCamera.panY = 0.04;
  });
  document.getElementById('btn-focus-full').addEventListener('click', () => {
    setZoomUi(0.94); targetCamera.panX = 0; targetCamera.panY = -0.02;
  });

  // Webcam and microphone own their resources independently. Only a user
  // click starts a device. Cancelling during a permission prompt is safe.
  const btnCam = document.getElementById('btn-cam');
  const camPip = document.getElementById('cam-pip');
  const camVideo = document.getElementById('cam-video');
  const camStatus = document.getElementById('cam-status');
  const btnMic = document.getElementById('btn-mic');
  const stateEl = document.getElementById('speech-state');
  const meter = document.getElementById('speech-meter');
  const preview = document.getElementById('btn-try-speech');
  const autoExpression = document.getElementById('auto-expression');
  const smileMeter = document.getElementById('live-expression');
  const trim = document.getElementById('mic-trim');
  const gain = document.getElementById('mic-gain');
  gain.oninput = () => {
    mic.gainDb = Number(gain.value);
    document.getElementById('mic-gain-label').textContent = (mic.gainDb > 0 ? '+' : '') + gain.value + ' dB';
  };
  // A short, silent two-phrase rehearsal for checking articulation without
  // devices. These knots are never sampled while a live input is selected.
  const rehearsal = [
    [0,0,.25],[.09,.21,.36],[.17,.08,.18],[.29,.36,.13],[.40,.13,-.10],[.49,0,.18],
    [.59,.16,.39],[.70,.045,.19],[.78,.28,.12],[.91,.17,-.16],[1.04,0,.25],
    [1.33,0,.25],[1.43,.30,.20],[1.56,.09,.32],[1.66,.22,.37],[1.75,0,.19],
    [1.83,.12,-.20],[1.95,.32,.09],[2.06,.14,.11],[2.16,.23,.28],[2.31,0,.25],[2.56,0,.25],
  ];
  let demoTime = null, speakingUntil = -Infinity;
  function previewSample(dt) {
    if (demoTime == null) return null;
    demoTime += dt;
    const i = rehearsal.findIndex(([t]) => t > demoTime);
    if (i < 1) { endPreview(); return null; }
    const a = rehearsal[i-1], b = rehearsal[i];
    const u = (demoTime - a[0]) / (b[0] - a[0]);
    const weight = u*u*(3 - 2*u);
    return { open: lerp(a[1], b[1], weight), form: lerp(a[2], b[2], weight) };
  }
  function endPreview() {
    demoTime = null;
    preview.textContent = '说话预览';
    preview.setAttribute('aria-pressed','false');
  }
  preview.onclick = () => {
    if (demoTime != null) return endPreview();
    if (cam.active || mic.active || cam.loading || mic.loading) return;
    demoTime = 0;
    preview.textContent = '停止预览';
    preview.setAttribute('aria-pressed','true');
  };
  function syncInputs(error = '') {
    for (const [button, device] of [[btnMic,mic], [btnCam,cam]]) {
      button.classList.toggle('active', device.active || device.loading);
      button.setAttribute('aria-pressed', String(device.active || device.loading));
    }
    camPip.classList.toggle('hidden', !(cam.active || cam.loading));
    trim.hidden = !mic.active;
    preview.hidden = mic.active || cam.active || mic.loading || cam.loading;
    showStatus(error || (mic.loading ? '正在请求麦克风权限…' :
      cam.active && mic.active ? '面捕与麦克风同步中' :
      mic.active ? '麦克风已开启' : cam.active || cam.loading ? camStatus.textContent : ''));
  }
  function connect(button, device, start, name) {
    device.onEnded = error => syncInputs(error.message);
    button.onclick = async () => {
      endPreview();
      if (device.active || device.loading) { device.stop(); syncInputs(); return; }
      try {
        const task = start();
        syncInputs();
        await task;
        if (device.active) syncInputs();
      } catch (error) {
        const reason = error.name === 'NotAllowedError' ? '请检查浏览器的设备权限' : error.message;
        syncInputs(name + '未开启，' + reason);
      }
    };
  }
  connect(btnCam, cam, () => cam.start(camVideo, status => {
    camStatus.textContent = status;
    syncInputs();
  }), '摄像头');
  connect(btnMic, mic, () => mic.start(), '麦克风');
  window.addEventListener('pagehide', () => {
    endPreview(); mic.stop(); cam.stop(); syncInputs();
  });
  syncInputs();
  function displaySpeech(active, speaking) {
    const label = !active ? (cam.loading || mic.loading ? '启动中' : '未开启') :
      speaking ? '说话中' : cam.active && !mic.active && !cam.tracked ? '等人脸' : '停顿';
    if (stateEl.textContent !== label) {
      stateEl.textContent = label;
      stateEl.classList.toggle('speaking', speaking);
    }
    const value = active ? Math.round(params.mouthOpen * 100) / 100 : 0;
    if (meter.value !== value) meter.value = value;
  }

  // Pointer & Wheel (with strict HUD UI hover isolation so clicking bottom presets or right drawer NEVER drags gaze/pitch down!)
  let pointerOverUi = false;
  document.querySelectorAll('.hud-el, #studio-panel, #demo-modal, #demo-rec-hud, #demo-result-modal').forEach((el) => {
    el.addEventListener('pointerenter', () => {
      pointerOverUi = true;
      if (!demoRecorder?.isActive()) pointer.inside = false;
    });
    el.addEventListener('pointerleave', () => {
      pointerOverUi = false;
    });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (demoRecorder?.isActive() || dev?.picking() || pointerOverUi || e.target !== canvas) return;
    const rect = canvas.getBoundingClientRect();
    pointer.inside = true;
    pointer.nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    if (pointer.dragging) {
      const dx = e.clientX - pointer.lastX, dy = e.clientY - pointer.lastY;
      pointer.lastX = e.clientX; pointer.lastY = e.clientY;
      if (targetExplode > 0.05 || e.shiftKey) {
        targetCamera.orbitYaw = clamp(targetCamera.orbitYaw + dx * 0.0075, -1.25, 1.25);
        targetCamera.orbitPitch = clamp(targetCamera.orbitPitch + dy * 0.0055, -0.55, 0.55);
      } else {
        targetCamera.panX = clamp(targetCamera.panX + dx * 0.0022, -0.8, 0.8);
        targetCamera.panY = clamp(targetCamera.panY - dy * 0.0022, -1.0, 0.9);
      }
    }
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (demoRecorder?.isActive() || dev?.picking()) return;
    pointer.dragging = true; pointer.lastX = e.clientX; pointer.lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (demoRecorder?.isActive()) return;
    pointer.dragging = false; try { canvas.releasePointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointerleave', () => {
    if (!demoRecorder?.isActive()) pointer.inside = false;
  });
  canvas.addEventListener('wheel', (e) => {
    if (demoRecorder?.isActive()) return;
    e.preventDefault();
    setZoomUi(clamp(targetCamera.zoom - e.deltaY * 0.001, 0.6, 2.4));
  }, { passive: false });
  canvas.addEventListener('dblclick', () => {
    if (demoRecorder?.isActive()) return;
    setZoomUi(0.94); targetCamera.panX = 0; targetCamera.panY = -0.02;
    targetCamera.orbitYaw = targetExplode > 0.1 ? 0.54 : 0; targetCamera.orbitPitch = 0;
  });

  function syncSize() {
    if (demoRecorder?.isRecording()) return;
    const r = canvas.getBoundingClientRect();
    renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
  }
  window.addEventListener('resize', syncSize);
  syncSize();
  loadingEl.classList.add('done');

  demoRecorder = createDemoRecorder({
    canvas,
    renderer,
    params,
    targetParams,
    camera,
    targetCamera,
    pointer,
    PARAM_SPECS,
    applyExpression,
    getCurrentExpression: () => currentExpression,
    setDriveMode,
    getDriveMode: () => driveMode,
    setZoomUi,
    syncSize,
    renderNow,
  });

  // Deterministic Cook Harness API (instant zero-lag pose/camera snapshots!)
  let currentFps = 60;
  window.__COOK__ = {
    setDeformer3D(partial) { solver.setDeformer3DConfig(partial); dev?.syncConfig(); renderNow(0); },
    getDeformer3D: () => solver.getDeformer3DConfig(),
    getDrawOrderReport: () => solver.getLastDrawOrderReport(),
    inspectPixel,
    setPose(p, opts = {}) {
      mouthSwitch = null;
      params.mouthHandoff = null;
      cookFrozen = !!opts.freeze;
      cookZeroPhysics = !!opts.zeroPhysics;
      setDriveMode('manual');
      params.autoBlink = opts.autoBlink ?? false;
      Object.assign(params, p);
      Object.assign(targetParams, p);
      if (p.eyeSmile !== undefined) {
        if (p.eyeSmileL == null) params.eyeSmileL = targetParams.eyeSmileL = p.eyeSmile;
        if (p.eyeSmileR == null) params.eyeSmileR = targetParams.eyeSmileR = p.eyeSmile;
      }
      if (cookZeroPhysics) {
        physics.resetNeutral();
        renderNow(0.0);
        return;
      }
      if (opts.breath !== undefined) {
        physics.breathPhase = Math.asin(clamp(opts.breath * 2 - 1, -1, 1));
      }
      const ticks = opts.settleTicks ?? 12;
      for (let i = 0; i < ticks; i++) {
        physics.update(params, 0.016, opts.physicsStrength ?? physicsStrength);
      }
      renderNow(0.016);
    },
    setView(v) {
      Object.assign(camera, v);
      Object.assign(targetCamera, v);
      if (v.explode !== undefined) { explode = targetExplode = v.explode; }
      if (v.wireframe !== undefined) { setWireframe(v.wireframe); }
      if (v.cleanHud !== undefined) {
        document.body.classList.toggle('hud-hidden', v.cleanHud);
        document.body.classList.toggle('cook-clean', v.cleanHud);
      }
      renderNow(0.001);
    },
    release() {
      cookFrozen = false;
      cookZeroPhysics = false;
      params.autoBlink = true;
      document.body.classList.remove('hud-hidden', 'cook-clean');
      setDriveMode('cursor');
    },
    async captureAll() {
      // Composite the Studio canvas at a fixed resolution for offline comparison.
      const dump = async (relName, bgHex = '#f0f2f8', outW = 1024, outH = 1536) => {
        const off = document.createElement('canvas');
        off.width = outW;
        off.height = outH;
        const ctx = off.getContext('2d');
        ctx.fillStyle = bgHex;
        ctx.fillRect(0, 0, outW, outH);
        renderer.resize(outW, outH, 1);
        renderNow(0.001);
        ctx.drawImage(canvas, 0, 0, outW, outH);
        const dataUrl = off.toDataURL('image/png');
        if (!window.saveCookPlate) throw new Error('Use the local QA runner with --plates DIR.');
        await window.saveCookPlate(relName, dataUrl);
      };

      cookFrozen = true;
      document.body.classList.add('hud-hidden', 'cook-clean');
      const neutral = {
        angleX: 0, angleY: 0, angleZ: 0, bodyAngleX: 0, bodyAngleY: 0, bodyAngleZ: 0, bodyLeanZ: 0,
        eyeOpenL: 1, eyeOpenR: 1, eyeSmile: 0, pupilScale: 1.0,
        eyeBallX: 0, eyeBallY: 0,
        browLY: 0, browRY: 0, browAngle: 0.0,
        mouthOpen: 0, mouthForm: 0.25, mouthMood: 0, laughWeight: 0, jawDamping: 0,
        mouthX: 0, cheekPuff: 0, tongueOut: 0, mouthShrug: 0,
        shyBlush: 0, eyeSparkle: 0, gloom: 0, tearAmt: 0,
        keyformWeight: 1.0, synergy: true,
      };
      setHiddenLayers([]);
      // S01 Full Neutral (exact 1:1 orthographic 2:3 with ZERO physics/breath/saccade drift!)
      this.setView({ zoom: 1.0, panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false });
      this.setPose(neutral, { freeze: true, zeroPhysics: true });
      await dump('S01_full.png', '#f0f2f8', 1024, 1536);

      // S04 9-Grid Extreme Pose Stress Tests (Surpassing BV1sUs16eEKD: +-40 Yaw, +-36 Pitch, +-34 Roll, BodyX +26 / BodyZ -22!)
      const gridCases = [
        ['S04_1_yawL.png',      { ...neutral, angleX: -40, eyeBallX: -0.82, bodyAngleX: -14 }, { zoom: 1.32, panY: -0.32 }, 0.35],
        ['S04_2_yawR.png',      { ...neutral, angleX:  40, eyeBallX:  0.82, bodyAngleX:  14 }, { zoom: 1.32, panY: -0.32 }, 0.35],
        ['S04_3_pitchU.png',    { ...neutral, angleY:  36, bodyAngleY: 16, eyeBallY:  0.72, browLY: 0.40, browRY: 0.40, browAngle: 0.22 }, { zoom: 1.38, panY: -0.34 }, 0.55],
        ['S04_4_pitchD.png',    { ...neutral, angleY: -36, bodyAngleY: -15, eyeBallY:  0.78, browLY: -0.22, browRY: -0.22, browAngle: -0.18 }, { zoom: 1.38, panY: -0.34 }, 0.30],
        ['S04_5_wink.png',      { ...neutral, eyeOpenL: 1.02, eyeOpenR: 0.0, eyeSmile: 0.0, eyeSmileL: 0.14, eyeSmileR: 0.88, angleZ: 30, angleX: -14, bodyAngleZ: 14, browLY: 0.32, browRY: -0.08, browAngle: 0.20, mouthOpen: 0.34, mouthForm: 0.56, mouthMood: 0.38, eyeSparkle: 0.72, shyBlush: 0.26 }, { zoom: 1.38, panY: -0.34 }, 0.50],
        ['S04_6_vowelA.png',    { ...neutral, ...EXPRESSIONS.vowelA, angleZ: -34, bodyAngleZ: -14 }, { zoom: 1.36, panY: -0.32 }, 0.65],
        ['S04_7_vowelI.png',    { ...neutral, eyeOpenL: 0.86, eyeOpenR: 0.86, eyeSmile: 0.68, browLY: -0.10, browRY: 0.32, browAngle: -0.10, mouthOpen: 0.62, mouthForm: 0.88, shyBlush: 0.18, angleZ: 12 }, { zoom: 1.62, panY: -0.44 }, 0.50],
        ['S04_8_vowelUO.png',   { ...neutral, eyeOpenL: 0.90, eyeOpenR: 0.96, eyeSmile: 0.28, eyeBallX: 0.28, browLY: 0.38, browRY: -0.10, browAngle: 0.24, mouthOpen: 0.78, mouthForm: -0.92, shyBlush: 0.38, angleZ: -12 }, { zoom: 1.62, panY: -0.44 }, 0.50],
        ['S04_9_bodyTwist.png', { ...neutral, bodyAngleX: 26, bodyAngleY: 10, bodyAngleZ: -22, angleX: 24, angleY: 12, angleZ: -16, eyeSmile: 0.40, mouthOpen: 0.46, mouthForm: 0.22 }, { zoom: 0.94, panY: 0.0 }, 1.0],
      ];
      for (const [fn, p, v, br] of gridCases) {
        physics.resetNeutral();
        this.setView({ panX: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, ...v });
        this.setPose(p, { freeze: true, zeroPhysics: false, breath: br, settleTicks: 22, physicsStrength: 0.85 });
        await dump(fn, '#f0f2f8', 880, 1040);
      }

      // S06 Dedicated 2x2 EyeOpen x EyeSmile Spherical Eyelid Proof Strip!
      const eyeCases = [
        ['S06_1_open.png',           { ...neutral, eyeOpenL: 1.0, eyeOpenR: 1.0, eyeSmile: 0.0 }],
        ['S06_2_halfBlink.png',      { ...neutral, eyeOpenL: 0.48, eyeOpenR: 0.48, eyeSmile: 0.0, eyeBallY: -0.25 }],
        ['S06_3_flatBlink.png',      { ...neutral, eyeOpenL: 0.0, eyeOpenR: 0.0, eyeSmile: 0.0 }],
        ['S06_4_smileLaugh.png',     { ...neutral, ...EXPRESSIONS.vowelA, angleY: 0, angleZ: 0 }],
        ['S06_5_yawFlatBlink.png',   { ...neutral, angleX: 34, eyeOpenL: 0.0, eyeOpenR: 0.0, eyeSmile: 0.0 }],
        ['S06_6_pitchDownBlink.png', { ...neutral, angleY: -30, eyeOpenL: 0.0, eyeOpenR: 0.0, eyeSmile: 0.0 }],
      ];
      for (const [fn, p] of eyeCases) {
        physics.resetNeutral();
        this.setView({ zoom: 2.05, panX: 0, panY: -0.56, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false });
        this.setPose(p, { freeze: true, zeroPhysics: true });
        await dump(fn, '#f0f2f8', 760, 760);
      }

      // S07 Commercial Emotions (喜怒哀乐 + 惊恐缩瞳) & 3x3x3 Facial Synergy Proof Strip!
      const emoCases = [
        ['S07_1_joy.png',      { ...neutral, ...EXPRESSIONS.joy }, 28],
        ['S07_2_angry.png',    { ...neutral, ...EXPRESSIONS.angry }, 28],
        ['S07_3_sad.png',      { ...neutral, ...EXPRESSIONS.sad }, 48],
        ['S07_4_shock.png',    { ...neutral, ...EXPRESSIONS.shock }, 28],
        ['S07_5_catMouth.png', { ...neutral, browLY: 0.92, browRY: 0.34, browAngle: 0.22, eyeOpenL: 0.88, eyeOpenR: 0.78, mouthOpen: 0.0, mouthForm: 0.42, mouthMood: 0.82, eyeSparkle: 0.45, shyBlush: 0.25 }, 28],
        ['S07_6_shyBlush.png', { ...neutral, ...EXPRESSIONS.shy }, 28],
      ];
      for (const [fn, p, ticks] of emoCases) {
        physics.resetNeutral();
        this.setView({ zoom: 1.95, panX: 0, panY: -0.54, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false });
        this.setPose(p, { freeze: true, zeroPhysics: false, breath: 0.4, settleTicks: ticks, physicsStrength: 0.7 });
        await dump(fn, '#f0f2f8', 760, 760);
      }

      // S08 Round 14 Proof Sheet: Forward/Back Close-Up Lean + VBridger (Puff/MouthX/TongueOut) + NB3 Clean Accessory Toggle-Off!
      const s08Cases = [
        ['S08_1_leanForward.png',    { ...neutral, bodyLeanZ: 1.0, angleY: -8, angleZ: 8, eyeSmile: 0.35, mouthOpen: 0.26, mouthForm: 0.50, eyeSparkle: 0.65, shyBlush: 0.25 }, { zoom: 0.96, panY: -0.02 }, [], 24],
        ['S08_2_leanBack.png',       { ...neutral, bodyLeanZ: -0.85, angleY: 22, angleX: -12, bodyAngleX: -12, mouthOpen: 0.22, mouthForm: 0.35 }, { zoom: 0.96, panY: -0.02 }, [], 24],
        ['S08_3_vbPuffMouthX.png',   { ...neutral, ...EXPRESSIONS.puff }, { zoom: 1.78, panY: -0.48 }, [], 24],
        ['S08_4_vbTongueBlep.png',   { ...neutral, tongueOut: 1.0, mouthX: 0.42, eyeOpenL: 1.00, eyeOpenR: 0.0, eyeSmile: 0.0, eyeSmileL: 0.16, eyeSmileR: 0.88, browLY: 0.34, browRY: -0.08, browAngle: 0.18, angleZ: 16, bodyLeanZ: 0.36, eyeSparkle: 0.76, shyBlush: 0.30 }, { zoom: 1.78, panY: -0.48 }, [], 24],
        ['S08_5_headAccOffNB3.png',  { ...neutral, angleY: 14 }, { zoom: 1.56, panY: -0.44 }, HEAD_ACCESSORY_IDS, 0],
        ['S08_6_bodyAccOffNB3.png',  { ...neutral }, { zoom: 1.36, panY: 0.14 }, BODY_ACCESSORY_IDS, 0],
      ];
      for (const [fn, p, v, hiddenIds, ticks] of s08Cases) {
        setHiddenLayers(hiddenIds);
        physics.resetNeutral();
        this.setView({ panX: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, ...v });
        this.setPose(p, { freeze: true, zeroPhysics: ticks === 0, breath: 0.45, settleTicks: ticks, physicsStrength: 0.8 });
        await dump(fn, '#f0f2f8', 820, 960);
      }
      setHiddenLayers([]);

      // S09 Round 15+16 Proof Sheet: 4-Corner Diagonal Oblique + Exact Worst-Case LeanZ/PitchDown/MidSmile/Hairpin Macro QA!
      const s09Cases = [
        ['S09_1_topRightCorner.png',    { ...neutral, angleX:  38, angleY:  34, angleZ: -20, bodyAngleX:  20, bodyAngleY:  14, bodyAngleZ: -14, eyeBallX:  0.88, eyeBallY:  0.80, browLY:  0.22, browRY:  0.22 }, { zoom: 1.72, panY: -0.46 }, 24],
        ['S09_2_topLeftCorner.png',     { ...neutral, angleX: -38, angleY:  34, angleZ:  20, bodyAngleX: -20, bodyAngleY:  14, bodyAngleZ:  14, eyeBallX: -0.88, eyeBallY:  0.80, browLY:  0.22, browRY:  0.22 }, { zoom: 1.72, panY: -0.46 }, 24],
        ['S09_3_botRightCorner.png',    { ...neutral, angleX:  38, angleY: -32, angleZ: -18, bodyAngleX:  18, bodyAngleY: -12, bodyAngleZ: -12, eyeBallX:  0.88, eyeBallY: -0.60, browLY: -0.15, browRY: -0.15 }, { zoom: 1.72, panY: -0.46 }, 24],
        ['S09_4_botLeftCorner.png',     { ...neutral, angleX: -38, angleY: -32, angleZ:  18, bodyAngleX: -18, bodyAngleY: -12, bodyAngleZ:  12, eyeBallX: -0.88, eyeBallY: -0.60, browLY: -0.15, browRY: -0.15 }, { zoom: 1.72, panY: -0.46 }, 24],
        ['S09_5_leanPitchDownSmile.png',{ ...neutral, bodyLeanZ: 1.0, angleY: -34, angleZ: 12, bodyAngleY: -10, bodyAngleZ: 8, eyeSmile: 0.40, browLY: 0.35, browRY: 0.35, mouthOpen: 0.28, mouthForm: 0.55, eyeSparkle: 0.75, shyBlush: 0.32 }, { zoom: 1.32, panY: -0.28 }, 24],
        ['S09_6_leanMidSmileMacro.png', { ...neutral, bodyLeanZ: 0.90, angleX: 20, angleY: -14, angleZ: 16, mouthOpen: 0.28, mouthForm: 0.55, eyeSmile: 0.42, browLY: 0.32, browRY: 0.32, eyeSparkle: 0.70, shyBlush: 0.30 }, { zoom: 1.92, panY: -0.48 }, 24],
      ];
      for (const [fn, p, v, ticks] of s09Cases) {
        physics.resetNeutral();
        this.setView({ panX: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, ...v });
        this.setPose(p, { freeze: true, zeroPhysics: false, breath: 0.42, settleTicks: ticks, physicsStrength: 0.8 });
        await dump(fn, '#f0f2f8', 820, 820);
      }

      // S10 Round 18 Dynamic Peak-Spring Seam & 2.5D Accessory Perspective Macro Proof Sheet!
      // Drives live sinusoidal body/head sweeps and freezes AT PEAK SPRING DEFLECTION (catching real-time motion seam/perspective flaws!)
      const runDynamicSweepToPeak = (poseFn, totalFrames, targetFrame, viewCfg) => {
        physics.resetNeutral();
        cookFrozen = true;
        cookZeroPhysics = false;
        this.setView({ panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, ...viewCfg });
        const nSteps = Math.min(totalFrames, targetFrame);
        for (let f = 0; f <= nSteps; f++) {
          const pCur = poseFn(f / Math.max(1, totalFrames));
          Object.assign(params, pCur);
          Object.assign(targetParams, pCur);
          physics.update(params, 1 / 60, 1.0);
        }
        renderNow(0, false);
      };

      // 1. Left Armpit & Sleeve Macro at Peak Left Twist + Spring Sway (targets User Figs 2 & 4!)
      runDynamicSweepToPeak(
        (u) => ({ ...neutral, bodyAngleX: -26 * Math.sin(u * Math.PI), bodyAngleZ: 20 * Math.sin(u * Math.PI), angleX: -36 * Math.sin(u * Math.PI), angleZ: 22 * Math.sin(u * Math.PI) }),
        44, 24, { zoom: 2.35, panX: 0.38, panY: -0.14 }
      );
      await dump('S10_1_armpitL_peak.png', '#f0f2f8', 820, 820);

      // 2. Right Armpit & Sleeve Macro at Peak Right Twist + Spring Sway (targets User Fig 1!)
      runDynamicSweepToPeak(
        (u) => ({ ...neutral, bodyAngleX: 26 * Math.sin(u * Math.PI), bodyAngleZ: -20 * Math.sin(u * Math.PI), angleX: 36 * Math.sin(u * Math.PI), angleZ: -22 * Math.sin(u * Math.PI) }),
        44, 24, { zoom: 2.35, panX: -0.38, panY: -0.14 }
      );
      await dump('S10_2_armpitR_peak.png', '#f0f2f8', 820, 820);

      // 3. Lower-Left Cardigan Pins & Buttons Macro at BodyX +26° Far-Side 2.5D Foreshortening + Peak Sway (targets User Fig 3!)
      runDynamicSweepToPeak(
        (u) => ({ ...neutral, bodyAngleX: 26 * Math.sin(u * Math.PI * 0.7), bodyAngleZ: -18 * Math.sin(u * Math.PI * 0.7), angleX: 28 * Math.sin(u * Math.PI * 0.7) }),
        44, 30, { zoom: 2.55, panX: 0.44, panY: 0.28 }
      );
      await dump('S10_3_cardiganPins25D.png', '#f0f2f8', 820, 820);

      // 4. Right Chest Crest & Shoulder Knit Macro at Peak Cardigan Sway (targets User Figs 5 & 6!)
      runDynamicSweepToPeak(
        (u) => ({ ...neutral, bodyAngleX: -24 * Math.sin(u * Math.PI * 1.15), bodyAngleZ: 18 * Math.sin(u * Math.PI * 1.15), angleX: -28 * Math.sin(u * Math.PI * 1.15) }),
        44, 26, { zoom: 2.50, panX: -0.40, panY: -0.06 }
      );
      await dump('S10_4_chestCrestPeak.png', '#f0f2f8', 820, 820);

      // 5. Wing Root & Skirt Pleats Macro at Peak Flap + Hip Twist (targets hidden wing/skirt slip!)
      runDynamicSweepToPeak(
        (u) => ({ ...neutral, bodyAngleX: 26 * Math.sin(u * Math.PI), bodyAngleY: 16 * Math.sin(u * Math.PI), bodyAngleZ: -22 * Math.sin(u * Math.PI), angleY: 22 * Math.sin(u * Math.PI) }),
        44, 24, { zoom: 1.85, panX: 0.16, panY: 0.24 }
      );
      await dump('S10_5_wingSkirtPeak.png', '#f0f2f8', 820, 820);

      // 6. 4-Frame Dynamic Motion Sequence Strip (t = 15%, 40%, 65%, 90% across fast BodyX -26 -> +26 sweep on Left Cardigan + Armpit + Pins!)
      const seqPose = (u) => ({
        ...neutral,
        bodyAngleX: -26 + 52 * u,
        bodyAngleZ: 18 - 36 * u,
        angleX: -32 + 64 * u,
      });
      for (const [tag, frac] of [['a', 0.15], ['b', 0.40], ['c', 0.65], ['d', 0.90]]) {
        runDynamicSweepToPeak(seqPose, 48, Math.round(48 * frac), { zoom: 1.82, panX: 0.34, panY: 0.08 });
        await dump(`S10_6${tag}_seq.png`, '#f0f2f8', 460, 460);
      }

      // S05 Exploded 200+ Layers 3D View + CDT ArtMesh Wireframe (clean zero-drift neutral)
      this.setView({ zoom: 0.84, panX: 0, panY: 0, orbitYaw: 0.60, orbitPitch: -0.05, explode: 0.90, wireframe: false });
      this.setPose(neutral, { freeze: true, zeroPhysics: true });
      await dump('S05_explode.png', '#161822', 1120, 992);

      this.setView({ zoom: 1.35, panX: 0, panY: -0.26, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: true });
      this.setPose(neutral, { freeze: true, zeroPhysics: true });
      await dump('S05_wire.png', '#161822', 1120, 992);

      // Restore normal responsive size & release
      syncSize();
      this.setView({ zoom: 0.94, panX: 0, panY: -0.02, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false, cleanHud: false });
      this.release();
      return this.getMetrics();
    },
    getMetrics() {
      return {
        layerCount: rigData.layers.length,
        groupCount: rigData.groups.length,
        triangleCount: totalTris,
        atlasCount: rigData.atlases.length,
        fps: currentFps,
      };
    },
  };

  let lastTs = performance.now(), fpsAcc = 0, fpsN = 0;
  const fpsEl = document.getElementById('meta-fps');

  function renderNow(dt, diag = false, observe = null) {
    // A detected blink already comes from the camera. Leave the user's
    // auto-blink setting intact for loss of tracking and device shutdown.
    const pose = cam.active && cam.tracked && params.autoBlink ? { ...params, autoBlink: false } : params;
    const phys = cookZeroPhysics
      ? physics.getNeutralState()
      : physics.update(pose, dt, cookFrozen ? 0.65 : physicsStrength);
    const drawList = solver.solve(pose, phys);
    lastDrawList = drawList;
    if (dev?.picking()) preparePick();
    dev?.draw();
    if (observe) observe(drawList);
    return renderer.render(drawList, camera, { explode, wireframe, diag });
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - lastTs) / 1000, 0.05);
    lastTs = now;
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 0.5) {
      currentFps = Math.round(fpsN / fpsAcc);
      fpsEl.textContent = `${currentFps} FPS`;
      fpsAcc = 0; fpsN = 0;
    }
    if (cookFrozen) return;

    advanceFrame(now, dt);
  }

  function advanceFrame(now, dt, observe = null) {
    demoRecorder?.beforeFrame(now, dt);
    const t = now * 0.001;
    if (driveMode === 'cursor') {
      const cx = pointer.inside ? pointer.nx : Math.sin(t * 0.55) * 0.22;
      const cy = pointer.inside ? pointer.ny : Math.sin(t * 0.42) * 0.12;
      const centerProx = pointer.inside ? clamp(1.0 - Math.hypot(cx * 0.9, cy - 0.15) * 1.15, 0, 1) : 0;
      const cursorPitchGain = Math.abs(exprOffset.bodyLeanZ || 0) > 0.5 ? 24 : 34;
      // Round 20+21 BV1Hw411W7Fy 00:11 Elliptical Head-Body Feel: lush sweeping arc with boundary-safe diagonal roll!
      targetParams.angleX = clamp(cx * 40 + (exprOffset.angleX || 0) * (1 - 0.35 * Math.abs(cx)), -42, 42);
      targetParams.angleY = clamp(cy * cursorPitchGain + (exprOffset.angleY || 0) * (1 - 0.40 * Math.abs(cy)), -38, 38);
      targetParams.angleZ = clamp(-cx * 18 + cx * cy * 7 + (exprOffset.angleZ || 0) * (1 - 0.35 * Math.abs(cx)), -28, 28);
      targetParams.bodyAngleX = clamp(cx * 24 + (exprOffset.bodyAngleX || 0), -28, 28);
      targetParams.bodyAngleY = clamp(cy * 16 + (exprOffset.bodyAngleY || 0), -22, 22);
      targetParams.bodyAngleZ = clamp(-cx * 16 + (exprOffset.bodyAngleZ || 0), -24, 24);
      targetParams.bodyLeanZ = clamp((exprOffset.bodyLeanZ || 0) + (pointer.inside ? (centerProx * 0.26 - Math.max(0, cy - 0.4) * 0.18) : 0), -1, 1);
      targetParams.eyeBallX = clamp(cx * 0.95, -1, 1);
      targetParams.eyeBallY = clamp(cy * 0.85, -1, 1);
      targetParams.eyeOpenL = exprOffset.eyeOpenL ?? 1;
      targetParams.eyeOpenR = exprOffset.eyeOpenR ?? 1;
      targetParams.eyeSmile = exprOffset.eyeSmile ?? 0;
      targetParams.eyeSmileL = exprOffset.eyeSmileL ?? targetParams.eyeSmile;
      targetParams.eyeSmileR = exprOffset.eyeSmileR ?? targetParams.eyeSmile;
      targetParams.pupilScale = exprOffset.pupilScale ?? 1.0;
      // Alive cursor micro-synergy: gentle brow follow when looking up/down -> triggers natural :3 / coy liveliness!
      const cursorBrow = params.synergy ? clamp(cy * 0.24, -0.22, 0.28) : 0;
      targetParams.browLY = clamp((exprOffset.browLY ?? 0) + cursorBrow, -1, 1);
      targetParams.browRY = clamp((exprOffset.browRY ?? 0) + cursorBrow, -1, 1);
      targetParams.browAngle = exprOffset.browAngle ?? 0.0;
      targetParams.mouthOpen = exprOffset.mouthOpen ?? 0;
      targetParams.mouthForm = exprOffset.mouthForm ?? 0.25;
      targetParams.mouthMood = exprOffset.mouthMood ?? 0;
      targetParams.mouthX = exprOffset.mouthX ?? 0;
      targetParams.cheekPuff = exprOffset.cheekPuff ?? 0;
      targetParams.tongueOut = exprOffset.tongueOut ?? 0;
      targetParams.mouthShrug = exprOffset.mouthShrug ?? 0;
      targetParams.shyBlush = exprOffset.shyBlush ?? 0;
      targetParams.eyeSparkle = exprOffset.eyeSparkle ?? 0;
      targetParams.gloom = exprOffset.gloom ?? 0;
      targetParams.tearAmt = exprOffset.tearAmt ?? 0;
    } else if (driveMode === 'idle') {
      const idl = idleDriver.sample(showcaseTime);
      showcaseTime = (showcaseTime + dt) % 20;
      Object.assign(targetParams, idl);
      const idlEs = idl.eyeSmile ?? 0;
      targetParams.eyeSmileL = idl.eyeSmileL ?? idlEs;
      targetParams.eyeSmileR = idl.eyeSmileR ?? idlEs;
    }

    // Device input is an overlay. Do not write a held jaw, gaze, or angle
    // back to the user's manual sliders or to the current preset.
    const face = cam.active ? cam.update(now) : null;
    const audio = mic.active ? mic.sample(now) : previewSample(dt);
    const live = Boolean(face || audio);
    const trackedFace = face && cam.tracked ? face : null;
    if (!live || (!trackedFace && !audio)) performanceMixer.reset();
    // Preserve the selected dock preset for exit. A live input during SSR
    // uses this beat's actual pose, never the preset selected before entry.
    const showcase = driveMode === 'idle';
    const goal = live ? performanceMixer.resolve(targetParams, showcase ? idleDriver.active : currentExpression,
      showcase ? targetParams : exprOffset,
      trackedFace || (!audio ? face : null), trackedFace ? cam.scores : null, audio, dt, autoExpression.checked) : targetParams;
    // Phrase ownership spans brief closures. Never pin the jaw open for
    // the duration of a phrase or bring back a tongue-out pose mid-word.
    if (!live) speakingUntil = -Infinity;
    else if (goal.mouthOpen > 0.075) speakingUntil = now + 125;
    const speaking = live && (!!audio?.speaking || now < speakingUntil);

    // Ease into a dock change so the first frame doesn't take most of a head turn.
    // Normal tracking and slider response resume once the new preset has settled.
    const fade = clamp((secondsSincePreset + dt * 0.5) / 0.20, 0, 1);
    const presetRate = 0.12 + 0.88 * fade * fade * (3 - 2 * fade);
    secondsSincePreset += dt;
    const r1 = 1 - Math.exp(-dt * 11.5 * presetRate);
    const r2 = 1 - Math.exp(-dt * 20.0 * presetRate);
    const response = 1 - Math.exp(-dt * 64);
    for (const k of ['angleX', 'angleY', 'angleZ', 'bodyAngleX', 'bodyAngleY', 'bodyAngleZ', 'bodyLeanZ', 'browLY', 'browRY', 'browAngle', 'eyeSmile', 'eyeSmileL', 'eyeSmileR', 'pupilScale', 'mouthForm', 'mouthMood', 'mouthX', 'cheekPuff', 'tongueOut', 'mouthShrug', 'shyBlush', 'eyeSparkle', 'gloom', 'tearAmt', 'keyformWeight']) {
      const tracked = (face && (k in face || k === 'bodyAngleX' || k === 'bodyAngleZ')) ||
        (audio && (k === 'mouthForm' || (speaking && ['tongueOut','cheekPuff','mouthShrug','mouthX','mouthMood'].includes(k))));
      params[k] = lerp(params[k], goal[k], tracked ? response : r1);
    }
    for (const k of ['eyeOpenL', 'eyeOpenR', 'eyeBallX', 'eyeBallY', 'mouthOpen']) {
      params[k] = lerp(params[k], goal[k], face || (audio && k === 'mouthOpen') ? response : r2);
    }
    // Live capture supplies its own jaw and vowel performance.
    // Keep the same lip geometry through the closing frames if a device
    // disconnects mid-syllable. Releasing the chin sooner causes a bounce.
    const closing = params.liveSpeech && !live && goal.mouthOpen === 0 &&
      params.mouthOpen > 0.012 && !mouthSwitch && driveMode !== 'idle';
    const liveMouth = live || closing || driveMode === 'idle';
    if (live || closing) {
      params.liveSpeech = true;
      if (live) {
        params.liveSmile = goal.liveSmile;
        params.liveLaugh = goal.liveLaugh;
        params.liveLaughBlend = goal.liveLaughBlend;
      }
      params.mouthOpen = clamp(params.mouthOpen, 0, face ? 0.60 : 0.54);
      params.mouthForm = clamp(params.mouthForm, -0.65, 0.68);
    } else if (params.liveSpeech) {
      delete params.liveSpeech;
      delete params.liveLaugh;
      delete params.liveLaughBlend;
      delete params.liveSmile;
    }
    const liveLabel = !live ? '' : params.liveLaugh ? '大笑' :
      trackedFace ? '笑意 ' + Math.round(params.liveSmile*100) + '%' :
      audio?.laughStatus || '';
    if (smileMeter.textContent !== liveLabel) smileMeter.textContent = liveLabel;
    if (liveMouth) mouthSwitch = null;
    params.mouthHandoff = advanceMouthSwitch(dt);
    if (showcase && !live && !closing) {
      // Exchange the lip drawings on a shared closed line, just like a
      // dock selection. Measure the eased weights so release works at any fps.
      const cues = [['vowelA', params.laughWeight], ['puff', params.cheekPuff],
                    ['blep', params.tongueOut], ['joy', params.mouthOpen / EXPRESSIONS.joy.mouthOpen]];
      const [id, weight] = cues.find(([,v])=>v>.006) ?? ['smug',0];
      if (id !== 'smug' && weight < .40) {
        const outgoing = weight < .085;
        const u = clamp(outgoing ? (.085-weight)/.079 : (weight-.085)/.315, 0, 1);
        params.mouthHandoff = {family:PRESET_MOUTH[outgoing ? 'smug' : id],opening:u*u*(3-2*u)};
      }
    }
    for (const key of ['laughWeight', 'jawDamping']) {
      // Lip articulation must never drag the entire chin down, even on the
      // first loud frame or after switching away from a laughing preset.
      params[key] = live || closing ? (key === 'jawDamping' ? 0.91 : 0)
        : lerp(params[key], targetParams[key], r2);
    }

    displaySpeech(live, speaking);
    const cr = 1 - Math.exp(-dt * 8.5);
    camera.zoom = lerp(camera.zoom, targetCamera.zoom, cr);
    const sx = computeStageCenterOffsetX(camera.zoom);
    camera.panX = lerp(camera.panX, targetCamera.panX + sx, cr);
    camera.panY = lerp(camera.panY, targetCamera.panY, cr);
    camera.orbitYaw = lerp(camera.orbitYaw, targetCamera.orbitYaw, cr);
    camera.orbitPitch = lerp(camera.orbitPitch, targetCamera.orbitPitch, cr);
    explode = lerp(explode, targetExplode, cr);

    if (driveMode !== 'manual') {
      for (const s of PARAM_SPECS) {
        const ui = sliderEls[s.key];
        const v = params[s.key];
        ui.input.value = String(v);
        ui.num.textContent = v.toFixed(s.step < 0.1 ? 2 : 1);
      }
    }

    renderNow(dt, false, observe);
    demoRecorder?.afterRender(now, dt);
  }

  if (qs.get('regression') === 'expressions') {
    const { installExpressionCapture } = await import('../../scripts/expression_regression_browser.js');
    let captureFrame = advanceFrame;
    if (qs.has('seamDetails')) {
      const { createSeamSampler } = await import('../../scripts/seam_detail_browser.js');
      let solved;
      window.__SEAM_DETAILS__ = createSeamSampler(renderer, () => solved);
      captureFrame = (now, dt, observe) => advanceFrame(now, dt, list => {
        solved = list;
        if (observe) observe(list);
      });
    }
    installExpressionCapture({
      canvas, renderer, solver, rigData, params, targetParams, camera, targetCamera, pointer,
      expressions: EXPRESSIONS, setDriveMode, advanceFrame: captureFrame,
      resetPhysics() { physics = new CommercialLive2DPhysics(); physics.resetNeutral(); },
    });
  } else {
    requestAnimationFrame(frame);
  }

  // Only an explicit capture runner can persist plates.
  const autoRound = qs.get('autorun');
  if (qs.get('cook') === '1' && autoRound === 'diag') {
    setTimeout(() => {
      cookFrozen = true;
      window.__COOK__.setView({ zoom: 0.965, panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0, explode: 0, wireframe: false });
      const info = renderNow(0.001, true);
      const badge = document.createElement('pre');
      badge.id = 'cook-done-badge';
      badge.style.cssText = 'position:fixed;inset:12px;z-index:99;padding:12px;background:#111;color:#0f8;font:12px monospace;overflow:auto;white-space:pre-wrap;';
      badge.textContent = JSON.stringify(info, null, 2);
      document.body.appendChild(badge);
    }, 300);
  } else if (qs.get('cook') === '1' && autoRound && window.saveCookPlate) {
    setTimeout(async () => {
      try {
        const res = await window.__COOK__.captureAll();
        document.title = `COOK_DONE:${autoRound}:${JSON.stringify(res)}`;
        const badge = document.createElement('div');
        badge.id = 'cook-done-badge';
        badge.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:99;padding:4px 8px;background:#111;color:#0f8;font:11px monospace;border-radius:6px;';
        badge.textContent = `COOK_DONE ${autoRound} (${res.layerCount} layers, ${res.triangleCount} tris)`;
        document.body.appendChild(badge);
      } catch (err) {
        document.title = `COOK_ERR:${err.message}`;
      }
    }, 400);
  }
}

export { EXPRESSIONS, PRESET_MOUTH };
if (typeof document !== 'undefined') boot();
