/**
 * Web-side One-Click Live2D Demo Video Generator
 * - Runs deterministic fixed mouse trajectories (Horizontal Figure-8 ∞, 360° Circle, Cross, 4-Corners)
 * - Completes one full trajectory cycle per expression before smoothly advancing to the next expression
 * - Supports TWO export modes:
 *     1. 'workbench' — Full Studio Workbench UI (true 1-click zero-prompt Canvas2D mirror + optional browser tab capture)
 *     2. 'model'     — Clean Focused Model export (16:9 / 9:16 / 1:1, Full / Bust / Face / Current framing)
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const EXPRESSION_CATALOG = [
  { key: 'smug',    label: '常态' },
  { key: 'joy',     label: '喜·开心' },
  { key: 'angry',   label: '怒·阴沉' },
  { key: 'sad',     label: '哀·流泪' },
  { key: 'vowelA',  label: '乐·大笑' },
  { key: 'grin',    label: '呲牙' },
  { key: 'pout',    label: '嘟嘴' },
  { key: 'lean',    label: '前倾贴脸' },
  { key: 'puff',    label: '鼓嘴' },
  { key: 'blep',    label: '吐舌' },
  { key: 'shock',   label: '惊恐缩瞳' },
  { key: 'shy',     label: '害羞' },
  { key: 'wink',    label: 'Wink' },
  { key: 'blink',   label: '平闭' },
  { key: 'vowelI',  label: '呲牙 I' },
  { key: 'vowelUO', label: '嘟嘴 U/O' },
  { key: 'smirk', label: '单侧坏笑' },
  { key: 'holdSmile', label: '憋笑' },
  { key: 'deadpan', label: '无语' },
  { key: 'puzzled', label: '疑惑' },
  { key: 'disdain', label: '嫌弃' },
  { key: 'giggle', label: '偷笑' },
  { key: 'laughEyes', label: '笑到闭眼' },
];

export const CORE_EXPRESSION_KEYS = ['smug', 'joy', 'angry', 'sad', 'lean', 'wink'];

export const TRAJECTORY_PATTERNS = {
  figure8: {
    id: 'figure8',
    label: '横 8 字 (∞)',
    desc: '经典横置 ∞ 轨迹，一次完整扫过左右侧颜与四个斜角并丝滑回中',
    sample(u, ampX, ampY) {
      // Smooth sine-eased start/end velocity so the ∞ loop launches & lands gracefully at (0, 0)
      const s = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI) * 0.14;
      const th = 2 * Math.PI * s;
      return {
        x: ampX * Math.sin(th),
        y: ampY * Math.sin(2 * th),
      };
    },
  },
  circle: {
    id: 'circle',
    label: '圆形九轴',
    desc: '由中心平滑切入完整 360° 椭圆画圈并回中，重点展示九轴下巴弧线',
    sample(u, ampX, ampY) {
      const lead = 0.14;
      const tail = 0.14;
      if (u < lead) {
        const w = smoothstep(0, lead, u);
        return { x: ampX * w, y: 0 };
      }
      if (u > 1 - tail) {
        const w = 1 - smoothstep(1 - tail, 1, u);
        return { x: ampX * w, y: 0 };
      }
      const p = (u - lead) / (1 - lead - tail);
      const th = 2 * Math.PI * p;
      return {
        x: ampX * Math.cos(th),
        y: ampY * Math.sin(th),
      };
    },
  },
  cross: {
    id: 'cross',
    label: '十字四向',
    desc: '中心 → 右 → 左 → 中心 → 上 → 下 → 中心，清晰展示纯 X/Y 轴范围',
    sample(u, ampX, ampY) {
      const segs = [
        [0, 0, ampX, 0],
        [ampX, 0, -ampX, 0],
        [-ampX, 0, 0, 0],
        [0, 0, 0, ampY],
        [0, ampY, 0, -ampY],
        [0, -ampY, 0, 0],
      ];
      const weights = [0.12, 0.24, 0.14, 0.12, 0.24, 0.14];
      let acc = 0;
      for (let i = 0; i < segs.length; i++) {
        const next = acc + weights[i];
        if (u <= next || i === segs.length - 1) {
          const t = smoothstep(0, 1, (u - acc) / weights[i]);
          const [x0, y0, x1, y1] = segs[i];
          return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
        }
        acc = next;
      }
      return { x: 0, y: 0 };
    },
  },
  corners: {
    id: 'corners',
    label: '四角巡航',
    desc: '依次扫过右上 → 左上 → 左下 → 右下四大斜角极限并回到中心',
    sample(u, ampX, ampY) {
      const pts = [
        [0, 0],
        [ampX, ampY],
        [-ampX, ampY],
        [-ampX, -ampY],
        [ampX, -ampY],
        [0, 0],
      ];
      const n = pts.length - 1;
      const scaled = clamp(u, 0, 1) * n;
      const idx = Math.min(n - 1, Math.floor(scaled));
      const t = smoothstep(0, 1, scaled - idx);
      const [x0, y0] = pts[idx];
      const [x1, y1] = pts[idx + 1];
      return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
    },
  },
};

const MODEL_FRAMINGS = {
  full:    { label: '全身展示', zoom: 0.94, panX: 0, panY: -0.02 },
  bust:    { label: '半身聚焦', zoom: 1.32, panX: 0, panY: -0.17 },
  face:    { label: '头脸特写', zoom: 1.80, panX: 0, panY: -0.44 },
  current: { label: '保持当前视角', zoom: null, panX: null, panY: null },
};

const MODEL_ASPECTS = {
  '16:9': { label: '16:9 横屏 (1920×1080)', w: 1920, h: 1080 },
  '9:16': { label: '9:16 竖屏 (1080×1920)', w: 1080, h: 1920 },
  '1:1':  { label: '1:1 方形 (1080×1080)',  w: 1080, h: 1080 },
};

const MIME_CANDIDATES = [
  { mime: 'video/mp4;codecs=avc1.640028', ext: 'mp4',  label: 'MP4 (H.264)' },
  { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4',  label: 'MP4 (H.264)' },
  { mime: 'video/mp4',                    ext: 'mp4',  label: 'MP4' },
  { mime: 'video/webm;codecs=vp9',        ext: 'webm', label: 'WebM (VP9)' },
  { mime: 'video/webm;codecs=vp8',        ext: 'webm', label: 'WebM (VP8)' },
  { mime: 'video/webm',                   ext: 'webm', label: 'WebM' },
];

export function pickSupportedVideoFormat(preferFormat = 'auto') {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }
  const pool = preferFormat === 'webm'
    ? MIME_CANDIDATES.filter((c) => c.ext === 'webm')
    : preferFormat === 'mp4'
      ? MIME_CANDIDATES.filter((c) => c.ext === 'mp4').concat(MIME_CANDIDATES.filter((c) => c.ext === 'webm'))
      : MIME_CANDIDATES;
  for (const c of pool) {
    try {
      if (MediaRecorder.isTypeSupported(c.mime)) return c;
    } catch {}
  }
  return { mime: '', ext: 'webm', label: 'WebM' };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawBackdrop(ctx, w, h, bodyClassList) {
  if (bodyClassList.contains('bg-chroma')) {
    ctx.fillStyle = '#00ff66';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (bodyClassList.contains('bg-dark')) {
    const grad = ctx.createRadialGradient(w * 0.42, h * 0.38, 0, w * 0.42, h * 0.38, Math.max(w, h) * 0.78);
    grad.addColorStop(0, '#232530');
    grad.addColorStop(0.72, '#14161d');
    grad.addColorStop(1, '#0e1016');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (bodyClassList.contains('bg-checker')) {
    ctx.fillStyle = '#d8d9de';
    ctx.fillRect(0, 0, w, h);
    const tile = Math.max(14, Math.round(Math.min(w, h) / 48));
    ctx.fillStyle = '#eceef2';
    for (let y = 0; y < h; y += tile) {
      for (let x = ((Math.floor(y / tile) % 2) * tile); x < w; x += tile * 2) {
        ctx.fillRect(x, y, tile, tile);
      }
    }
    return;
  }
  ctx.fillStyle = '#f0f2f8';
  ctx.fillRect(0, 0, w, h);
}

function formatClock(sec) {
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function timestampTag() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function createDemoRecorder(studio) {
  const {
    canvas,
    renderer,
    params,
    targetParams,
    camera,
    targetCamera,
    pointer,
    PARAM_SPECS,
    applyExpression,
    getCurrentExpression,
    setDriveMode,
    getDriveMode,
    setZoomUi,
    syncSize,
    renderNow,
  } = studio;

  // Virtual cursor overlay canvas (sits over the stage for live visual feedback!)
  const overlayCanvas = document.getElementById('demo-cursor-overlay');
  const overlayCtx = overlayCanvas ? overlayCanvas.getContext('2d') : null;

  // UI elements
  const modal = document.getElementById('demo-modal');
  const btnOpenTop = document.getElementById('btn-demo-video');
  const btnOpenStage = document.getElementById('btn-demo-video-stage');
  const btnCloseModal = document.getElementById('btn-demo-close');
  const btnStartRecord = document.getElementById('btn-demo-start');
  const btnPreviewOnly = document.getElementById('btn-demo-preview');
  const exprChipWrap = document.getElementById('demo-expr-chips');
  const modelOnlyRows = document.getElementById('demo-model-options');
  const workbenchOnlyRows = document.getElementById('demo-workbench-options');
  const summaryEl = document.getElementById('demo-summary-text');
  const formatHintEl = document.getElementById('demo-format-hint');

  // Floating progress HUD (intentionally excluded from recorded Workbench canvas!)
  const recHud = document.getElementById('demo-rec-hud');
  const recDot = document.getElementById('demo-rec-dot');
  const recStatusText = document.getElementById('demo-rec-status');
  const recTimeText = document.getElementById('demo-rec-time');
  const recFill = document.getElementById('demo-rec-fill');
  const btnRecStop = document.getElementById('demo-rec-stop');
  const btnRecCancel = document.getElementById('demo-rec-cancel');

  // Export result preview modal
  const resultModal = document.getElementById('demo-result-modal');
  const resultVideo = document.getElementById('demo-result-video');
  const resultMeta = document.getElementById('demo-result-meta');
  const btnResultDownload = document.getElementById('demo-result-download');
  const btnResultClose = document.getElementById('demo-result-close');

  // Configuration state
  const config = {
    exportMode: 'workbench',     // 'workbench' | 'model'
    workbenchEngine: 'canvas',   // 'canvas' (0-prompt 1-click) | 'tab' (getDisplayMedia)
    pattern: 'figure8',          // 'figure8' | 'circle' | 'cross' | 'corners'
    perExprSec: 4.0,             // Full trajectory cycle duration per expression (seconds)
    holdStartSec: 0.42,          // Settle lead-in at (0,0) when switching expression
    holdEndSec: 0.18,            // Tail settle at (0,0) before advancing
    ampX: 0.86,                  // Horizontal trajectory amplitude (0.4..1.0)
    ampY: 0.76,                  // Vertical trajectory amplitude (0.4..1.0)
    fps: 60,                     // 30 | 60
    modelFraming: 'bust',        // 'full' | 'bust' | 'face' | 'current'
    modelAspect: '16:9',         // '16:9' | '9:16' | '1:1'
    showCursorTrail: true,       // Draw virtual cursor + fading trajectory ribbon
    showGuidePath: true,         // Subtle dashed guide path of the fixed trajectory
    showExprBadgeInModel: true,  // Minimal expression pill in focused model mode
    preferFormat: 'auto',        // 'auto' | 'mp4' | 'webm'
    selectedExprs: EXPRESSION_CATALOG.map((e) => e.key),
  };

  // Runtime state
  let active = false;
  let recording = false;
  let suppressPanelShift = false;
  let cancelled = false;
  let runStartMs = 0;
  let lastExprIndex = -1;
  let currentExprKey = 'smug';
  let currentExprLabel = '常态';
  let currentExprProgress = 0;
  let currentPhase = 'hold';
  let switchPulse = 0;
  let cursorPt = { x: 0, y: 0 };
  let trail = []; // [{x, y, age}]
  let savedSnapshot = null;

  // MediaRecorder state
  let recCanvas = null;
  let recCtx = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let activeStream = null;
  let activeFormat = null;
  let lastExportUrl = null;
  let lastExportFilename = '';
  let cachedGuidePoints = [];
  let cachedGuideKey = '';

  function getSelectedEntries() {
    const set = new Set(config.selectedExprs);
    const list = EXPRESSION_CATALOG.filter((e) => set.has(e.key));
    return list.length > 0 ? list : [EXPRESSION_CATALOG[0]];
  }

  function getSlotDuration() {
    return config.holdStartSec + config.perExprSec + config.holdEndSec;
  }

  function getTotalDuration() {
    return getSelectedEntries().length * getSlotDuration();
  }

  function updateSummaryUi() {
    const entries = getSelectedEntries();
    const total = entries.length * getSlotDuration();
    const pat = TRAJECTORY_PATTERNS[config.pattern] || TRAJECTORY_PATTERNS.figure8;
    const modeName = config.exportMode === 'workbench'
      ? (config.workbenchEngine === 'tab' ? '完整工作台(标签页录屏)' : '完整工作台界面')
      : `聚焦模型 · ${MODEL_FRAMINGS[config.modelFraming].label} · ${config.modelAspect}`;
    if (summaryEl) {
      summaryEl.textContent = `${modeName} · ${pat.label} · ${entries.length} 个表情 · 预计 ${total.toFixed(1)} 秒`;
    }
    const fmt = pickSupportedVideoFormat(config.preferFormat);
    if (formatHintEl) {
      formatHintEl.textContent = fmt ? `自动编码：${fmt.label} · ${config.fps} FPS` : '当前浏览器不支持 MediaRecorder';
    }
    if (modelOnlyRows) modelOnlyRows.classList.toggle('hidden', config.exportMode !== 'model');
    if (workbenchOnlyRows) workbenchOnlyRows.classList.toggle('hidden', config.exportMode !== 'workbench');
  }

  function buildExpressionChips() {
    if (!exprChipWrap) return;
    exprChipWrap.innerHTML = '';
    const sel = new Set(config.selectedExprs);
    for (const item of EXPRESSION_CATALOG) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'demo-chip' + (sel.has(item.key) ? ' active' : '');
      chip.dataset.expr = item.key;
      chip.textContent = item.label;
      chip.addEventListener('click', () => {
        const cur = new Set(config.selectedExprs);
        if (cur.has(item.key)) {
          if (cur.size > 1) cur.delete(item.key);
        } else {
          cur.add(item.key);
        }
        config.selectedExprs = EXPRESSION_CATALOG.filter((e) => cur.has(e.key)).map((e) => e.key);
        syncChipClasses();
        updateSummaryUi();
      });
      exprChipWrap.appendChild(chip);
    }
  }

  function syncChipClasses() {
    if (!exprChipWrap) return;
    const sel = new Set(config.selectedExprs);
    exprChipWrap.querySelectorAll('.demo-chip').forEach((el) => {
      el.classList.toggle('active', sel.has(el.dataset.expr));
    });
  }

  function computeStageBox(totalW, totalH, panelVisible) {
    const panelW = panelVisible ? (316 + 22) * (totalW / Math.max(1, window.innerWidth || totalW)) : 0;
    const stageW = Math.max(120, totalW - panelW);
    const stageH = totalH;
    const cx = stageW * 0.5;
    const cy = stageH * 0.46;
    const rx = Math.min(stageW * 0.36, stageH * 0.42);
    const ry = Math.min(stageH * 0.28, stageW * 0.30);
    return { stageW, stageH, cx, cy, rx, ry };
  }

  function getGuidePoints(patId, ampX, ampY) {
    const key = `${patId}_${ampX.toFixed(2)}_${ampY.toFixed(2)}`;
    if (cachedGuideKey === key) return cachedGuidePoints;
    const pat = TRAJECTORY_PATTERNS[patId] || TRAJECTORY_PATTERNS.figure8;
    const pts = [];
    const N = 120;
    for (let i = 0; i <= N; i++) {
      pts.push(pat.sample(i / N, ampX, ampY));
    }
    cachedGuideKey = key;
    cachedGuidePoints = pts;
    return pts;
  }

  // Draw crisp virtual cursor + smooth fading trajectory ribbon onto any 2D context
  function drawCursorAndTrail(ctx, w, h, panelVisible, scale = 1) {
    if (!config.showCursorTrail) return;
    const { cx, cy, rx, ry } = computeStageBox(w, h, panelVisible);
    const toPx = (nx, ny) => [cx + nx * rx, cy - ny * ry];

    // 1. Subtle dashed guide track so viewers immediately recognize the horizontal ∞ / fixed path
    if (config.showGuidePath) {
      const guide = getGuidePoints(config.pattern, config.ampX, config.ampY);
      ctx.save();
      ctx.beginPath();
      guide.forEach((p, idx) => {
        const [gx, gy] = toPx(p.x, p.y);
        if (idx === 0) ctx.moveTo(gx, gy);
        else ctx.lineTo(gx, gy);
      });
      ctx.setLineDash([6 * scale, 6 * scale]);
      ctx.lineWidth = 1.6 * scale;
      ctx.strokeStyle = document.body.classList.contains('bg-dark')
        ? 'rgba(244, 114, 152, 0.24)'
        : 'rgba(184, 36, 75, 0.16)';
      ctx.stroke();
      ctx.restore();
    }

    // 2. Luminous fading cursor trail ribbon
    if (trail.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1];
        const b = trail[i];
        const life = clamp(1 - b.age / 0.85, 0, 1);
        if (life <= 0.01) continue;
        const [x0, y0] = toPx(a.x, a.y);
        const [x1, y1] = toPx(b.x, b.y);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = (1.5 + 3.8 * life) * scale;
        ctx.strokeStyle = `rgba(184, 36, 75, ${(0.58 * life * life).toFixed(3)})`;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Switch pulse ring when entering a new expression
    const [px, py] = toPx(cursorPt.x, cursorPt.y);
    if (switchPulse > 0.01) {
      const p = 1 - switchPulse;
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, (10 + 34 * p) * scale, 0, Math.PI * 2);
      ctx.lineWidth = 2.2 * scale;
      ctx.strokeStyle = `rgba(184, 36, 75, ${(0.65 * switchPulse).toFixed(3)})`;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Crisp Studio pointer arrow + glowing target ring
    ctx.save();
    ctx.translate(px, py);
    // Target anchor dot
    ctx.beginPath();
    ctx.arc(0, 0, 4.2 * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(184, 36, 75, 0.85)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 8.5 * scale, 0, Math.PI * 2);
    ctx.lineWidth = 1.4 * scale;
    ctx.strokeStyle = 'rgba(184, 36, 75, 0.35)';
    ctx.stroke();

    // Pointer arrow tip anchored at (0, 0)
    ctx.shadowColor = 'rgba(20, 16, 26, 0.28)';
    ctx.shadowBlur = 7 * scale;
    ctx.shadowOffsetY = 2 * scale;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 19.5 * scale);
    ctx.lineTo(4.8 * scale, 15.1 * scale);
    ctx.lineTo(8.4 * scale, 22.4 * scale);
    ctx.lineTo(11.3 * scale, 20.9 * scale);
    ctx.lineTo(7.7 * scale, 13.7 * scale);
    ctx.lineTo(14.0 * scale, 13.5 * scale);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.6 * scale;
    ctx.strokeStyle = '#19171e';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // Draw optional minimal expression badge in Focused Model mode
  function drawModelExprBadge(ctx, w, h, scale) {
    if (!config.showExprBadgeInModel) return;
    const isDark = document.body.classList.contains('bg-dark');
    const padX = 16 * scale;
    const padY = 10 * scale;
    const margin = 26 * scale;
    const entries = getSelectedEntries();
    const idxText = `${Math.min(entries.length, Math.max(1, lastExprIndex + 1))}/${entries.length}`;
    const patLabel = (TRAJECTORY_PATTERNS[config.pattern] || TRAJECTORY_PATTERNS.figure8).label;

    ctx.save();
    ctx.font = `650 ${16 * scale}px "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    const titleW = ctx.measureText(currentExprLabel).width;
    ctx.font = `500 ${12 * scale}px "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    const subText = `${idxText} · ${patLabel}`;
    const subW = ctx.measureText(subText).width;
    const boxW = Math.max(titleW + 26 * scale, subW + 26 * scale) + padX * 2;
    const boxH = 54 * scale;
    const x = margin;
    const y = h - margin - boxH;

    ctx.shadowColor = 'rgba(20, 16, 26, 0.14)';
    ctx.shadowBlur = 18 * scale;
    ctx.shadowOffsetY = 6 * scale;
    roundRectPath(ctx, x, y, boxW, boxH, 13 * scale);
    ctx.fillStyle = isDark ? 'rgba(24, 26, 35, 0.86)' : 'rgba(255, 255, 255, 0.88)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1 * scale;
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(25,23,30,0.10)';
    ctx.stroke();

    // Accent dot
    ctx.beginPath();
    ctx.arc(x + padX + 5 * scale, y + 19 * scale, 4.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#b8244b';
    ctx.fill();

    // Expression name
    ctx.fillStyle = isDark ? '#f0eef5' : '#19171e';
    ctx.textBaseline = 'middle';
    ctx.font = `650 ${15.5 * scale}px "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(currentExprLabel, x + padX + 16 * scale, y + 19 * scale);

    // Subtitle
    ctx.fillStyle = isDark ? '#9f9aa9' : '#645f6e';
    ctx.font = `500 ${11.5 * scale}px "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(subText, x + padX + 16 * scale, y + 38 * scale);

    // Tiny progress bar along bottom edge of badge
    const barX = x + padX;
    const barY = y + boxH - 4.5 * scale;
    const barW = boxW - padX * 2;
    roundRectPath(ctx, barX, barY, barW, 2.5 * scale, 2 * scale);
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(25,23,30,0.08)';
    ctx.fill();
    if (currentExprProgress > 0.005) {
      roundRectPath(ctx, barX, barY, barW * clamp(currentExprProgress, 0, 1), 2.5 * scale, 2 * scale);
      ctx.fillStyle = '#b8244b';
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Authentic 1:1 Canvas2D Mirror of the Full Live2D Studio Workbench UI
   * Reads exact DOM bounding boxes & live parameter states so exported video matches the real browser UI pixel-for-pixel
   * without requiring browser screen-share permission dialogs or showing the recording stop bar!
   */
  function drawWorkbenchUiMirror(ctx, outW, outH) {
    const vw = window.innerWidth || outW;
    const vh = window.innerHeight || outH;
    const sx = outW / vw;
    const sy = outH / vh;
    const s = Math.min(sx, sy);

    const cs = getComputedStyle(document.body);
    const isDark = document.body.classList.contains('bg-dark');
    const cInk = cs.getPropertyValue('--ink').trim() || (isDark ? '#f0eef5' : '#19171e');
    const cMuted = cs.getPropertyValue('--ink-muted').trim() || (isDark ? '#9f9aa9' : '#645f6e');
    const cAccent = cs.getPropertyValue('--accent').trim() || '#b8244b';
    const cAccentSoft = cs.getPropertyValue('--accent-soft').trim() || 'rgba(184, 36, 75, 0.11)';
    const cSurface = isDark ? 'rgba(24, 26, 35, 0.88)' : 'rgba(255, 255, 255, 0.90)';
    const cSurfaceStrong = isDark ? 'rgba(28, 30, 41, 0.96)' : 'rgba(255, 255, 255, 0.96)';
    const cBorder = cs.getPropertyValue('--border').trim() || (isDark ? 'rgba(255,255,255,0.11)' : 'rgba(25,23,30,0.10)');
    const fontFamily = '"Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

    const drawGlassCard = (rect, radius, fill = cSurface) => {
      ctx.save();
      ctx.shadowColor = isDark ? 'rgba(0,0,0,0.34)' : 'rgba(20,16,26,0.08)';
      ctx.shadowBlur = 22 * s;
      ctx.shadowOffsetY = 8 * s;
      roundRectPath(ctx, rect.left * sx, rect.top * sy, rect.width * sx, rect.height * sy, radius * s);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = Math.max(1, 1 * s);
      ctx.strokeStyle = cBorder;
      ctx.stroke();
      ctx.restore();
    };

    const hudHidden = document.body.classList.contains('hud-hidden');
    if (hudHidden) return;

    // 1. Top-Left Studio Brand Badge
    const topLeft = document.querySelector('.hud-top-left');
    if (topLeft) {
      const r = topLeft.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        drawGlassCard(r, 12, cSurface);
        ctx.save();
        const padL = 14 * sx;
        const yTitle = (r.top + 17) * sy;
        ctx.beginPath();
        ctx.arc(r.left * sx + padL + 4 * s, yTitle, 4 * s, 0, Math.PI * 2);
        ctx.fillStyle = cAccent;
        ctx.fill();

        ctx.textBaseline = 'middle';
        ctx.fillStyle = cInk;
        ctx.font = `650 ${13 * s}px ${fontFamily}`;
        const titleTxt = topLeft.querySelector('.brand-title')?.textContent?.trim() || 'Live2D Studio';
        ctx.fillText(titleTxt, r.left * sx + padL + 15 * s, yTitle);

        const metaLayer = document.getElementById('meta-layer-count')?.textContent?.trim() || '-- 图层';
        const metaTri = document.getElementById('meta-tri-count')?.textContent?.trim() || '-- 三角面';
        const metaFps = document.getElementById('meta-fps')?.textContent?.trim() || '60 FPS';
        ctx.fillStyle = cMuted;
        ctx.font = `400 ${11 * s}px ${fontFamily}`;
        ctx.fillText(`4K ROI + Pixel-Lift  /  ${metaLayer}  /  ${metaTri}  /  ${metaFps}`, r.left * sx + padL, (r.top + 35) * sy);
        ctx.restore();
      }
    }

    // 2. Top-Right Stage Tool Pills
    const topRight = document.querySelector('.hud-top-right');
    if (topRight) {
      topRight.querySelectorAll('.pill-btn').forEach((btn) => {
        const r = btn.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        const isAct = btn.classList.contains('active');
        drawGlassCard(r, 10, isAct ? cAccent : cSurface);
        ctx.save();
        ctx.fillStyle = isAct ? '#ffffff' : cInk;
        ctx.font = `560 ${(btn.classList.contains('icon-only') ? 15 : 12) * s}px ${fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(btn.textContent.trim(), (r.left + r.width * 0.5) * sx, (r.top + r.height * 0.5) * sy);
        ctx.restore();
      });
    }

    // 3. Bottom Floating Expression Dock
    const hudBottom = document.querySelector('.hud-bottom');
    if (hudBottom) {
      const rb = hudBottom.getBoundingClientRect();
      if (rb.width > 0 && rb.height > 0) {
        drawGlassCard(rb, 13, cSurface);
        hudBottom.querySelectorAll('.dock-divider').forEach((div) => {
          const rd = div.getBoundingClientRect();
          if (rd.width <= 0 || rd.height <= 0) return;
          ctx.fillStyle = cBorder;
          ctx.fillRect(rd.left * sx, rd.top * sy, Math.max(1, rd.width * sx), rd.height * sy);
        });
        hudBottom.querySelectorAll('.expr-btn, .action-btn').forEach((btn) => {
          const r = btn.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return;
          const isAct = btn.classList.contains('active');
          const isAction = btn.classList.contains('action-btn');
          ctx.save();
          if (isAct || isAction) {
            roundRectPath(ctx, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 8 * s);
            if (isAct) {
              ctx.fillStyle = isDark || isAction ? cAccent : cInk;
              ctx.fill();
            } else if (isAction) {
              ctx.fillStyle = cSurfaceStrong;
              ctx.fill();
              ctx.lineWidth = Math.max(1, 1 * s);
              ctx.strokeStyle = cBorder;
              ctx.stroke();
            }
          }
          ctx.fillStyle = isAct ? '#ffffff' : cInk;
          ctx.font = `530 ${12 * s}px ${fontFamily}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(btn.textContent.trim(), (r.left + r.width * 0.5) * sx, (r.top + r.height * 0.5) * sy);
          ctx.restore();
        });
      }
    }

    // 4. Right Collapsible Inspector Drawer (#studio-panel)
    const panel = document.getElementById('studio-panel');
    if (panel && !document.body.classList.contains('panel-collapsed')) {
      const rp = panel.getBoundingClientRect();
      if (rp.width > 0 && rp.height > 0) {
        drawGlassCard(rp, 14, cSurfaceStrong);

        // Clip interior to panel card
        ctx.save();
        roundRectPath(ctx, rp.left * sx, rp.top * sy, rp.width * sx, rp.height * sy, 14 * s);
        ctx.clip();

        // Tabs bar
        const tabsBar = panel.querySelector('.panel-tabs');
        if (tabsBar) {
          const rt = tabsBar.getBoundingClientRect();
          ctx.fillStyle = cBorder;
          ctx.fillRect(rt.left * sx, rt.bottom * sy, rt.width * sx, Math.max(1, 1 * s));
          tabsBar.querySelectorAll('.tab-btn').forEach((tb) => {
            const r = tb.getBoundingClientRect();
            const isAct = tb.classList.contains('active');
            if (isAct) {
              roundRectPath(ctx, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 8 * s);
              ctx.fillStyle = cAccentSoft;
              ctx.fill();
            }
            ctx.fillStyle = isAct ? cAccent : cMuted;
            ctx.font = `600 ${12 * s}px ${fontFamily}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tb.textContent.trim(), (r.left + r.width * 0.5) * sx, (r.top + r.height * 0.5) * sy);
          });
        }

        // Active Tab Pane (#tab-drive — we ensure tab-drive is active in workbench mode!)
        const activePane = panel.querySelector('.tab-pane.active');
        if (activePane) {
          const rPane = activePane.getBoundingClientRect();
          ctx.save();
          ctx.beginPath();
          ctx.rect(rPane.left * sx, rPane.top * sy, rPane.width * sx, rPane.height * sy);
          ctx.clip();

          // Section dividers & labels
          activePane.querySelectorAll('.panel-section').forEach((sec, secIdx, all) => {
            const rs = sec.getBoundingClientRect();
            if (secIdx < all.length - 1 && rs.bottom > rPane.top && rs.bottom < rPane.bottom) {
              ctx.fillStyle = cBorder;
              ctx.fillRect(rs.left * sx, rs.bottom * sy, rs.width * sx, Math.max(1, 1 * s));
            }
          });
          activePane.querySelectorAll('.section-label').forEach((lbl) => {
            const r = lbl.getBoundingClientRect();
            if (r.bottom < rPane.top || r.top > rPane.bottom) return;
            ctx.fillStyle = cMuted;
            ctx.font = `700 ${11 * s}px ${fontFamily}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(lbl.textContent.trim(), r.left * sx, (r.top + r.height * 0.5) * sy);
          });

          // Drive mode segmented control
          const seg = activePane.querySelector('#drive-mode-seg');
          if (seg) {
            const rSeg = seg.getBoundingClientRect();
            roundRectPath(ctx, rSeg.left * sx, rSeg.top * sy, rSeg.width * sx, rSeg.height * sy, 9 * s);
            ctx.fillStyle = 'rgba(120, 115, 130, 0.10)';
            ctx.fill();
            seg.querySelectorAll('.seg-btn').forEach((sb) => {
              const r = sb.getBoundingClientRect();
              const isAct = sb.classList.contains('active');
              if (isAct) {
                roundRectPath(ctx, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 7 * s);
                ctx.fillStyle = cSurfaceStrong;
                ctx.fill();
              }
              ctx.fillStyle = isAct ? cInk : cMuted;
              ctx.font = `560 ${11.5 * s}px ${fontFamily}`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(sb.textContent.trim(), (r.left + r.width * 0.5) * sx, (r.top + r.height * 0.5) * sy);
            });
          }

          // Checkboxes & reset button
          activePane.querySelectorAll('.switch-label').forEach((sw) => {
            const inp = sw.querySelector('input[type="checkbox"]');
            const span = sw.querySelector('span');
            if (!inp || !span) return;
            const ri = inp.getBoundingClientRect();
            const rt = span.getBoundingClientRect();
            if (ri.bottom < rPane.top || ri.top > rPane.bottom) return;
            roundRectPath(ctx, ri.left * sx, ri.top * sy, ri.width * sx, ri.height * sy, 3.5 * s);
            if (inp.checked) {
              ctx.fillStyle = cAccent;
              ctx.fill();
              ctx.beginPath();
              ctx.moveTo((ri.left + ri.width * 0.22) * sx, (ri.top + ri.height * 0.52) * sy);
              ctx.lineTo((ri.left + ri.width * 0.44) * sx, (ri.top + ri.height * 0.74) * sy);
              ctx.lineTo((ri.left + ri.width * 0.78) * sx, (ri.top + ri.height * 0.28) * sy);
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.8 * s;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.stroke();
            } else {
              ctx.strokeStyle = cBorder;
              ctx.lineWidth = 1.2 * s;
              ctx.stroke();
            }
            ctx.fillStyle = cInk;
            ctx.font = `400 ${12 * s}px ${fontFamily}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(span.textContent.trim(), rt.left * sx, (rt.top + rt.height * 0.5) * sy);
          });

          activePane.querySelectorAll('.ghost-btn').forEach((gb) => {
            const r = gb.getBoundingClientRect();
            if (r.width <= 0 || r.bottom < rPane.top || r.top > rPane.bottom) return;
            roundRectPath(ctx, r.left * sx, r.top * sy, r.width * sx, r.height * sy, 7 * s);
            ctx.strokeStyle = cBorder;
            ctx.lineWidth = Math.max(1, 1 * s);
            ctx.stroke();
            ctx.fillStyle = cMuted;
            ctx.font = `400 ${11.5 * s}px ${fontFamily}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(gb.textContent.trim(), (r.left + r.width * 0.5) * sx, (r.top + r.height * 0.5) * sy);
          });

          // All visible Live2D parameter sliders (with real-time moving thumbs & values!)
          activePane.querySelectorAll('.slider-item').forEach((item) => {
            const rItem = item.getBoundingClientRect();
            if (rItem.bottom < rPane.top - 4 || rItem.top > rPane.bottom + 4) return;
            const head = item.querySelector('.slider-head');
            const inp = item.querySelector('input[type="range"]');
            if (!head || !inp) return;
            const spans = head.querySelectorAll('span');
            const labelTxt = spans[0]?.textContent?.trim() || '';
            const numTxt = spans[1]?.textContent?.trim() || '';
            const rh = head.getBoundingClientRect();
            const rr = inp.getBoundingClientRect();

            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = cInk;
            ctx.font = `400 ${11.5 * s}px ${fontFamily}`;
            ctx.fillText(labelTxt, rh.left * sx, (rh.top + rh.height * 0.5) * sy);

            ctx.textAlign = 'right';
            ctx.fillStyle = cMuted;
            ctx.font = `400 ${11 * s}px ${fontFamily}`;
            ctx.fillText(numTxt, rh.right * sx, (rh.top + rh.height * 0.5) * sy);

            // Track
            const minV = parseFloat(inp.min);
            const maxV = parseFloat(inp.max);
            const curV = parseFloat(inp.value);
            const frac = clamp((curV - minV) / Math.max(1e-6, maxV - minV), 0, 1);
            const trackH = 5 * sy;
            const trackY = (rr.top + rr.height * 0.5) * sy - trackH * 0.5;
            const trackX = rr.left * sx;
            const trackW = rr.width * sx;

            roundRectPath(ctx, trackX, trackY, trackW, trackH, 3 * s);
            ctx.fillStyle = 'rgba(128, 122, 138, 0.22)';
            ctx.fill();

            // Subtle accent fill from zero/min to thumb
            const zeroFrac = minV < 0 && maxV > 0 ? (0 - minV) / (maxV - minV) : 0;
            const f0 = Math.min(zeroFrac, frac);
            const f1 = Math.max(zeroFrac, frac);
            if (f1 - f0 > 0.004) {
              roundRectPath(ctx, trackX + trackW * f0, trackY, trackW * (f1 - f0), trackH, 3 * s);
              ctx.fillStyle = 'rgba(184, 36, 75, 0.42)';
              ctx.fill();
            }

            // Crimson thumb with crisp white rim
            const thumbX = trackX + (6.5 * s) + frac * Math.max(0, trackW - 13 * s);
            const thumbY = (rr.top + rr.height * 0.5) * sy;
            ctx.save();
            ctx.shadowColor = 'rgba(0,0,0,0.22)';
            ctx.shadowBlur = 4 * s;
            ctx.shadowOffsetY = 1 * s;
            ctx.beginPath();
            ctx.arc(thumbX, thumbY, 6.2 * s, 0, Math.PI * 2);
            ctx.fillStyle = cAccent;
            ctx.fill();
            ctx.shadowColor = 'transparent';
            ctx.lineWidth = 2 * s;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
            ctx.restore();
          });

          ctx.restore();
        }
        ctx.restore();
      }
    }
  }

  function compositeRecordingFrame() {
    if (!recCanvas || !recCtx) return;
    const outW = recCanvas.width;
    const outH = recCanvas.height;
    const ctx = recCtx;

    // 1. Studio Backdrop
    drawBackdrop(ctx, outW, outH, document.body.classList);

    if (config.exportMode === 'workbench') {
      // Exact 1:1 WYSIWYG full Studio Workbench frame
      ctx.drawImage(canvas, 0, 0, outW, outH);
      const panelOpen = !document.body.classList.contains('panel-collapsed') && !document.body.classList.contains('hud-hidden');
      const s = Math.min(outW / Math.max(1, window.innerWidth || outW), outH / Math.max(1, window.innerHeight || outH));
      drawCursorAndTrail(ctx, outW, outH, panelOpen, s);
      drawWorkbenchUiMirror(ctx, outW, outH);
    } else {
      // Focused Model export: center-fit WebGL canvas cleanly without stretching or clipping!
      const glW = canvas.width;
      const glH = canvas.height;
      const glAspect = glW / Math.max(1, glH);
      const outAspect = outW / Math.max(1, outH);
      if (glAspect >= outAspect) {
        // Source is wider than target (e.g. 16:9 viewport -> 9:16 vertical or 1:1 square): crop centered vertical slice!
        const srcH = glH;
        const srcW = Math.min(glW, Math.round(srcH * outAspect));
        const srcX = Math.round((glW - srcW) * 0.5);
        ctx.drawImage(canvas, srcX, 0, srcW, srcH, 0, 0, outW, outH);
      } else {
        // Target is wider than source (e.g. 4:3 viewport -> 16:9): fit full height centered cleanly over seamless backdrop!
        const dstH = outH;
        const dstW = Math.round(dstH * glAspect);
        const dstX = Math.round((outW - dstW) * 0.5);
        ctx.drawImage(canvas, 0, 0, glW, glH, dstX, 0, dstW, dstH);
      }
      const s = outH / 1080;
      drawCursorAndTrail(ctx, outW, outH, false, s);
      drawModelExprBadge(ctx, outW, outH, s);
    }
  }

  function renderLiveOverlay(dt) {
    if (!overlayCanvas || !overlayCtx) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.max(2, Math.floor(vw * dpr));
    const ph = Math.max(2, Math.floor(vh * dpr));
    if (overlayCanvas.width !== pw || overlayCanvas.height !== ph) {
      overlayCanvas.width = pw;
      overlayCanvas.height = ph;
    }
    overlayCtx.clearRect(0, 0, pw, ph);
    if (!active) return;

    const panelOpen = !suppressPanelShift
      && !document.body.classList.contains('panel-collapsed')
      && !document.body.classList.contains('hud-hidden');
    drawCursorAndTrail(overlayCtx, pw, ph, panelOpen, dpr);
  }

  function restoreSavedState() {
    suppressPanelShift = false;
    document.body.classList.remove('demo-recording-active', 'demo-model-focus');
    if (savedSnapshot) {
      const s = savedSnapshot;
      savedSnapshot = null;
      document.body.classList.toggle('panel-collapsed', s.panelCollapsed);
      document.getElementById('btn-panel-toggle')?.classList.toggle('active', !s.panelCollapsed);
      document.body.classList.toggle('hud-hidden', s.hudHidden);
      if (s.activeTabId) {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === s.activeTabId));
        document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === s.activeTabId));
      }
      setZoomUi(s.zoom);
      targetCamera.panX = s.panX;
      targetCamera.panY = s.panY;
      targetCamera.orbitYaw = s.orbitYaw;
      targetCamera.orbitPitch = s.orbitPitch;
      setDriveMode(s.driveMode);
      applyExpression(s.expression || 'smug');
      pointer.inside = false;
      pointer.nx = 0;
      pointer.ny = 0;
    }
    syncSize();
    if (overlayCtx && overlayCanvas) {
      overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    }
    if (recHud) recHud.classList.add('hidden');
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function showResultModal(blob, filename, durationSec, width, height, formatLabel) {
    if (lastExportUrl) {
      try { URL.revokeObjectURL(lastExportUrl); } catch {}
    }
    lastExportUrl = URL.createObjectURL(blob);
    lastExportFilename = filename;
    triggerDownload(lastExportUrl, filename);

    if (resultVideo) {
      resultVideo.src = lastExportUrl;
      resultVideo.play().catch(() => {});
    }
    if (resultMeta) {
      resultMeta.textContent = `${width}×${height} · ${formatLabel} · ${durationSec.toFixed(1)} 秒 · ${formatBytes(blob.size)}`;
    }
    if (resultModal) resultModal.classList.remove('hidden');
  }

  async function finalizeRun(shouldExport) {
    if (!active) return;
    const wasRecording = recording;
    const elapsedSec = Math.max(0.1, (performance.now() - runStartMs) * 0.001);
    const exportW = recCanvas ? recCanvas.width : window.innerWidth;
    const exportH = recCanvas ? recCanvas.height : window.innerHeight;
    const fmt = activeFormat;

    active = false;
    recording = false;
    cancelled = !shouldExport;

    const mr = mediaRecorder;
    mediaRecorder = null;

    if (wasRecording && mr && mr.state !== 'inactive') {
      await new Promise((resolve) => {
        mr.addEventListener('stop', resolve, { once: true });
        try { mr.stop(); } catch { resolve(); }
      });
    }

    if (activeStream) {
      activeStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      activeStream = null;
    }

    const chunks = recordedChunks;
    recordedChunks = [];
    recCanvas = null;
    recCtx = null;

    restoreSavedState();

    if (wasRecording && shouldExport && chunks.length > 0) {
      const mime = (fmt && fmt.mime) || chunks[0].type || 'video/webm';
      const ext = (fmt && fmt.ext) || (mime.includes('mp4') ? 'mp4' : 'webm');
      const blob = new Blob(chunks, { type: mime });
      const modeTag = config.exportMode === 'workbench' ? 'workbench' : `model_${config.modelFraming}_${config.modelAspect.replace(':', 'x')}`;
      const filename = `live2d_demo_${modeTag}_${config.pattern}_${timestampTag()}.${ext}`;
      showResultModal(blob, filename, elapsedSec, exportW, exportH, (fmt && fmt.label) || ext.toUpperCase());
      return { exported: true, filename, size: blob.size, durationSec: elapsedSec, width: exportW, height: exportH, mime };
    }
    return { exported: false };
  }

  async function startRun({ record = true } = {}) {
    if (active) return;
    if (modal) modal.classList.add('hidden');
    if (resultModal) resultModal.classList.add('hidden');

    // Capture current Studio state so we restore cleanly after export/cancel
    const activeTabBtn = document.querySelector('.tab-btn.active');
    savedSnapshot = {
      panelCollapsed: document.body.classList.contains('panel-collapsed'),
      hudHidden: document.body.classList.contains('hud-hidden'),
      activeTabId: activeTabBtn ? activeTabBtn.dataset.tab : 'tab-drive',
      zoom: targetCamera.zoom,
      panX: targetCamera.panX,
      panY: targetCamera.panY,
      orbitYaw: targetCamera.orbitYaw,
      orbitPitch: targetCamera.orbitPitch,
      driveMode: getDriveMode(),
      expression: getCurrentExpression(),
    };

    // Configure Studio layout for chosen export mode
    if (config.exportMode === 'workbench') {
      suppressPanelShift = false;
      document.body.classList.remove('panel-collapsed', 'hud-hidden');
      document.getElementById('btn-panel-toggle')?.classList.add('active');
      // Switch right drawer to live 9-Axis Parameters tab so viewers see real-time moving sliders!
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'tab-drive'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'tab-drive'));
      // Reset to clean default workbench framing
      setZoomUi(0.94);
      targetCamera.panX = 0;
      targetCamera.panY = -0.02;
      targetCamera.orbitYaw = 0;
      targetCamera.orbitPitch = 0;
      camera.zoom = targetCamera.zoom;
      camera.panY = targetCamera.panY;
    } else {
      // Focused Model mode: suppress right-panel offset so character is centered cleanly!
      suppressPanelShift = true;
      document.body.classList.add('demo-model-focus');
      const framing = MODEL_FRAMINGS[config.modelFraming] || MODEL_FRAMINGS.bust;
      if (framing.zoom !== null) {
        setZoomUi(framing.zoom);
        targetCamera.panX = framing.panX;
        targetCamera.panY = framing.panY;
        targetCamera.orbitYaw = 0;
        targetCamera.orbitPitch = 0;
        camera.zoom = targetCamera.zoom;
        camera.panX = targetCamera.panX;
        camera.panY = targetCamera.panY;
      }
    }

    // Prepare recording stream if record=true
    recordedChunks = [];
    activeFormat = null;
    recCanvas = null;
    recCtx = null;

    if (record) {
      const fmt = pickSupportedVideoFormat(config.preferFormat);
      if (!fmt) {
        restoreSavedState();
        alert('当前浏览器不支持 MediaRecorder 视频导出，请使用最新版 Chrome 或 Edge。');
        return;
      }
      activeFormat = fmt;

      if (config.exportMode === 'workbench' && config.workbenchEngine === 'tab' && navigator.mediaDevices?.getDisplayMedia) {
        try {
          activeStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: config.fps, displaySurface: 'browser' },
            audio: false,
            preferCurrentTab: true,
            selfBrowserSurface: 'include',
          });
          // Stop cleanly if user clicks Chrome's native "Stop sharing" button
          const vTrack = activeStream.getVideoTracks()[0];
          if (vTrack) {
            vTrack.addEventListener('ended', () => {
              if (active && recording) finalizeRun(true);
            }, { once: true });
          }
        } catch (err) {
          restoreSavedState();
          return;
        }
      } else {
        // Pure zero-prompt native Canvas2D + WebGL2 compositor stream!
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const dpr = window.devicePixelRatio || 1;
        let outW, outH;
        if (config.exportMode === 'workbench') {
          // Crisp 1080p-class even dimensions matching exact live viewport aspect (1:1 WYSIWYG)
          const targetLong = 1920;
          const sc = Math.min(targetLong / Math.max(vw, vh), Math.max(dpr, 1.5));
          outW = Math.max(640, Math.round((vw * sc) / 2) * 2);
          outH = Math.max(480, Math.round((vh * sc) / 2) * 2);
          // Match WebGL backing resolution ONCE at recording start (zero per-frame reallocation!)
          const needDpr = clamp(Math.max(outW / vw, outH / vh), dpr, 2.25);
          renderer.resize(vw, vh, needDpr);
        } else {
          const asp = MODEL_ASPECTS[config.modelAspect] || MODEL_ASPECTS['16:9'];
          outW = asp.w;
          outH = asp.h;
          const needDpr = clamp(outH / vh, dpr, 2.35);
          renderer.resize(vw, vh, needDpr);
        }

        recCanvas = document.createElement('canvas');
        recCanvas.width = outW;
        recCanvas.height = outH;
        recCtx = recCanvas.getContext('2d', { alpha: false });
        activeStream = recCanvas.captureStream(config.fps);
      }

      const mrOpts = { videoBitsPerSecond: 10_000_000 };
      if (activeFormat.mime) mrOpts.mimeType = activeFormat.mime;
      try {
        mediaRecorder = new MediaRecorder(activeStream, mrOpts);
      } catch {
        mediaRecorder = new MediaRecorder(activeStream);
      }
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
    }

    // Initialize choreography state
    setDriveMode('cursor');
    active = true;
    recording = record;
    cancelled = false;
    lastExprIndex = -1;
    trail = [];
    cursorPt = { x: 0, y: 0 };
    switchPulse = 1.0;
    runStartMs = performance.now();

    const first = getSelectedEntries()[0];
    currentExprKey = first.key;
    currentExprLabel = first.label;
    lastExprIndex = 0;
    applyExpression(first.key);
    pointer.inside = true;
    pointer.nx = 0;
    pointer.ny = 0;

    document.body.classList.add('demo-recording-active');
    if (recHud) {
      recHud.classList.remove('hidden');
      recDot?.classList.toggle('preview', !record);
      if (btnRecStop) btnRecStop.textContent = record ? '停止并导出' : '结束预览';
    }

    // Pre-draw initial frame cleanly before starting MediaRecorder
    if (record && recCanvas) {
      renderNow(0.001);
      compositeRecordingFrame();
    }
    if (record && mediaRecorder) {
      mediaRecorder.start(250);
    }
  }

  // Called right BEFORE cursor-mode param computation inside advanceFrame(now, dt)
  function beforeFrame(now, dt) {
    if (!active) return;
    const entries = getSelectedEntries();
    const slotDur = getSlotDuration();
    const totalDur = entries.length * slotDur;
    const elapsed = Math.max(0, (now - runStartMs) * 0.001);

    if (elapsed >= totalDur) {
      // Completed every expression's full trajectory cycle!
      finalizeRun(true);
      return;
    }

    const exprIdx = clamp(Math.floor(elapsed / slotDur), 0, entries.length - 1);
    const localT = elapsed - exprIdx * slotDur;
    const entry = entries[exprIdx];

    if (exprIdx !== lastExprIndex) {
      lastExprIndex = exprIdx;
      currentExprKey = entry.key;
      currentExprLabel = entry.label;
      applyExpression(entry.key);
      trail = [];
      switchPulse = 1.0;
    }

    switchPulse = Math.max(0, switchPulse - dt * 2.4);

    // Evaluate phase inside this expression slot
    const pat = TRAJECTORY_PATTERNS[config.pattern] || TRAJECTORY_PATTERNS.figure8;
    let pt = { x: 0, y: 0 };
    if (localT < config.holdStartSec) {
      currentPhase = 'hold';
      currentExprProgress = 0;
      pt = { x: 0, y: 0 };
    } else if (localT <= config.holdStartSec + config.perExprSec) {
      currentPhase = 'sweep';
      const u = clamp((localT - config.holdStartSec) / Math.max(0.05, config.perExprSec), 0, 1);
      currentExprProgress = u;
      pt = pat.sample(u, config.ampX, config.ampY);
    } else {
      currentPhase = 'settle';
      currentExprProgress = 1;
      pt = { x: 0, y: 0 };
    }

    cursorPt = pt;
    pointer.inside = true;
    pointer.nx = pt.x;
    pointer.ny = pt.y;

    // Update trail buffer
    for (let i = 0; i < trail.length; i++) trail[i].age += dt;
    while (trail.length > 0 && trail[0].age > 0.88) trail.shift();
    if (currentPhase === 'sweep') {
      trail.push({ x: pt.x, y: pt.y, age: 0 });
      if (trail.length > 72) trail.shift();
    }

    // Update floating HUD progress pill (never drawn into exported Canvas2D video!)
    if (recStatusText) {
      const patLabel = pat.label;
      const pct = Math.round(currentExprProgress * 100);
      const actionTag = recording ? '录制中' : '轨迹预览';
      recStatusText.textContent = `${actionTag} · [${exprIdx + 1}/${entries.length}] ${entry.label} · ${patLabel} ${pct}%`;
    }
    if (recTimeText) {
      recTimeText.textContent = `${formatClock(elapsed)} / ${formatClock(totalDur)}`;
    }
    if (recFill) {
      recFill.style.width = `${clamp((elapsed / Math.max(0.1, totalDur)) * 100, 0, 100).toFixed(1)}%`;
    }
  }

  // Called synchronously RIGHT AFTER renderer.render(...) inside advanceFrame(now, dt)
  function afterRender(now, dt) {
    if (!active) return;
    renderLiveOverlay(dt);
    if (recording && recCanvas) {
      compositeRecordingFrame();
    }
  }

  // Wire Modal Controls
  function openModal(presetMode = null) {
    if (active) return;
    if (presetMode) {
      config.exportMode = presetMode;
      modal?.querySelectorAll('[data-demo-mode]').forEach((b) => b.classList.toggle('active', b.dataset.demoMode === presetMode));
    }
    updateSummaryUi();
    modal?.classList.remove('hidden');
  }

  btnOpenTop?.addEventListener('click', () => openModal());
  btnOpenStage?.addEventListener('click', () => openModal());
  btnCloseModal?.addEventListener('click', () => modal?.classList.add('hidden'));
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });

  // Export mode cards (Workbench vs Focused Model)
  modal?.querySelectorAll('[data-demo-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.exportMode = btn.dataset.demoMode;
      modal.querySelectorAll('[data-demo-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });

  // Workbench capture engine selector
  modal?.querySelectorAll('[data-wb-engine]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.workbenchEngine = btn.dataset.wbEngine;
      modal.querySelectorAll('[data-wb-engine]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });

  // Trajectory pattern pills
  modal?.querySelectorAll('[data-demo-pattern]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.pattern = btn.dataset.demoPattern;
      modal.querySelectorAll('[data-demo-pattern]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });

  // Model framing & aspect pills
  modal?.querySelectorAll('[data-model-framing]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.modelFraming = btn.dataset.modelFraming;
      modal.querySelectorAll('[data-model-framing]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });
  modal?.querySelectorAll('[data-model-aspect]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.modelAspect = btn.dataset.modelAspect;
      modal.querySelectorAll('[data-model-aspect]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });

  // FPS & Format pills
  modal?.querySelectorAll('[data-demo-fps]').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.fps = parseInt(btn.dataset.demoFps, 10) || 60;
      modal.querySelectorAll('[data-demo-fps]').forEach((b) => b.classList.toggle('active', b === btn));
      updateSummaryUi();
    });
  });

  // Duration & Amplitude sliders
  const rngDur = document.getElementById('demo-rng-dur');
  const valDur = document.getElementById('demo-val-dur');
  rngDur?.addEventListener('input', () => {
    config.perExprSec = parseFloat(rngDur.value);
    if (valDur) valDur.textContent = `${config.perExprSec.toFixed(1)} 秒`;
    updateSummaryUi();
  });

  const rngAmp = document.getElementById('demo-rng-amp');
  const valAmp = document.getElementById('demo-val-amp');
  rngAmp?.addEventListener('input', () => {
    const pct = parseInt(rngAmp.value, 10);
    config.ampX = clamp(pct / 100, 0.4, 1.0);
    config.ampY = clamp((pct / 100) * 0.88, 0.35, 0.92);
    if (valAmp) valAmp.textContent = `${pct}%`;
  });

  // Overlay toggles
  document.getElementById('demo-chk-cursor')?.addEventListener('change', (e) => {
    config.showCursorTrail = e.target.checked;
  });
  document.getElementById('demo-chk-guide')?.addEventListener('change', (e) => {
    config.showGuidePath = e.target.checked;
  });
  document.getElementById('demo-chk-badge')?.addEventListener('change', (e) => {
    config.showExprBadgeInModel = e.target.checked;
  });

  // Quick expression selection buttons
  document.getElementById('demo-sel-all')?.addEventListener('click', () => {
    config.selectedExprs = EXPRESSION_CATALOG.map((e) => e.key);
    syncChipClasses(); updateSummaryUi();
  });
  document.getElementById('demo-sel-core')?.addEventListener('click', () => {
    config.selectedExprs = [...CORE_EXPRESSION_KEYS];
    syncChipClasses(); updateSummaryUi();
  });
  document.getElementById('demo-sel-current')?.addEventListener('click', () => {
    config.selectedExprs = [getCurrentExpression() || 'smug'];
    syncChipClasses(); updateSummaryUi();
  });

  // Primary CTA buttons
  btnStartRecord?.addEventListener('click', () => startRun({ record: true }));
  btnPreviewOnly?.addEventListener('click', () => startRun({ record: false }));
  btnRecStop?.addEventListener('click', () => finalizeRun(true));
  btnRecCancel?.addEventListener('click', () => finalizeRun(false));

  // Result modal controls
  btnResultDownload?.addEventListener('click', () => {
    if (lastExportUrl && lastExportFilename) triggerDownload(lastExportUrl, lastExportFilename);
  });
  btnResultClose?.addEventListener('click', () => {
    resultVideo?.pause();
    resultModal?.classList.add('hidden');
  });
  resultModal?.addEventListener('click', (e) => {
    if (e.target === resultModal) {
      resultVideo?.pause();
      resultModal.classList.add('hidden');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (modal && !modal.classList.contains('hidden')) modal.classList.add('hidden');
      else if (resultModal && !resultModal.classList.contains('hidden')) {
        resultVideo?.pause();
        resultModal.classList.add('hidden');
      } else if (active && !recording) {
        finalizeRun(false);
      }
    }
  });

  buildExpressionChips();
  updateSummaryUi();

  const api = {
    isActive: () => active,
    isRecording: () => recording,
    shouldSuppressPanelShift: () => suppressPanelShift,
    beforeFrame,
    afterRender,
    openModal,
    startRun,
    stopRun: (shouldExport = true) => finalizeRun(shouldExport),
    getConfig: () => ({ ...config }),
    setConfig(patch = {}) {
      Object.assign(config, patch);
      syncChipClasses();
      updateSummaryUi();
    },
    getLastExport() {
      return { url: lastExportUrl, filename: lastExportFilename };
    },
    getState() {
      return {
        active, recording, currentExprKey, currentExprLabel,
        currentExprIndex: lastExprIndex, currentExprProgress, currentPhase,
        cursorPt: { ...cursorPt },
      };
    },
  };
  window.__DEMO_RECORDER__ = api;
  return api;
}
