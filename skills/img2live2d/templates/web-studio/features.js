/* Studio capture and input. Adapted from Antigravity's original Studio
 * src/ui/demo-recorder.js and src/engine/tracking.js, MIT.
 */
(() => {
'use strict';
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

const TRAJECTORY_PATTERNS = {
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

function pickSupportedVideoFormat(preferFormat = 'auto') {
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

function createDemoRecorder(studio) {
  const { canvas, getMode: getDriveMode, setMode: setDriveMode,
    getExpression: getCurrentExpression, applyExpression } = studio;
  const labels = new Map([...document.querySelectorAll('.hud-bottom [data-expr]')]
    .map(btn => [btn.dataset.expr, btn.textContent.trim()]));
  const EXPRESSION_CATALOG = [...document.querySelectorAll('.hud-bottom [data-expr]:not(:disabled)')].map(button=>button.dataset.expr)
    .map(key => ({ key, label: labels.get(key) || key }));
  const CORE_EXPRESSION_KEYS = EXPRESSION_CATALOG.slice(0, 6).map(item => item.key);
  const firstKey = EXPRESSION_CATALOG[0].key;
  const byId = id => document.getElementById(id);
  if (byId('demo-sel-all')) byId('demo-sel-all').textContent = '全部 ' + EXPRESSION_CATALOG.length + ' 个';
  if (byId('demo-sel-core')) {
    byId('demo-sel-core').textContent = '精选 ' + CORE_EXPRESSION_KEYS.length + ' 个';
    byId('demo-sel-core').hidden = EXPRESSION_CATALOG.length <= 6;
  }
  const pointer = { nx:0, ny:0 };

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
  let pending = false;
  let disposed = false;
  let opener = null;
  function restoreFocus() {
    if (!disposed && opener?.isConnected) opener.focus({preventScroll: true});
  }
  function trapFocus(wrap) {
    wrap?.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const list = [...wrap.querySelectorAll('button:not(:disabled),input:not(:disabled),video[controls]')]
        .filter(el => el.getClientRects().length);
      if (!list.length) return;
      const [edge, next] = e.shiftKey ? [list[0], list.at(-1)] : [list.at(-1), list[0]];
      if (document.activeElement === edge) {
        e.preventDefault();
        next.focus();
      }
    });
  }
  trapFocus(modal);
  trapFocus(resultModal);
  let runStartMs = 0;
  let lastExprIndex = -1;
  let currentExprKey = firstKey;
  let currentExprLabel = EXPRESSION_CATALOG[0].label;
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
      chip.dataset.demoExpr = item.key;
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
      el.classList.toggle('active', sel.has(el.dataset.demoExpr));
    });
  }

  function computeStageBox(totalW, totalH, panelVisible) {
    const panel = byId('studio-panel')?.getBoundingClientRect();
    const panelW = panelVisible && panel?.left > 0 && panel.left < innerWidth
      ? (innerWidth - panel.left) * totalW / innerWidth : 0;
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
   * Reads exact DOM bounding boxes & live parameter states so exported video matches the real browser UI at export scale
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
        ctx.fillText(`${metaLayer}  /  ${metaTri}  /  ${metaFps}`, r.left * sx + padL, (r.top + 35) * sy);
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
      studio.setCamera(s.camera);
      applyExpression(s.expression || firstKey);
      if (s.driveMode === 'manual') studio.setPose(s.pose);
      setDriveMode(s.driveMode);
      pointer.inside = false;
      pointer.nx = 0;
      pointer.ny = 0;
    }
    restoreFocus();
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
    btnResultClose?.focus();
  }

  async function finalizeRun(shouldExport) {
    if (!active) return;
    const wasRecording = recording;
    const elapsedSec = Math.max(0.1, (performance.now() - runStartMs) * 0.001);
    const capture = activeStream?.getVideoTracks()[0]?.getSettings();
    const exportW = recCanvas?.width || capture?.width || window.innerWidth;
    const exportH = recCanvas?.height || capture?.height || window.innerHeight;
    const fmt = activeFormat;

    active = false;
    recording = false;
    pending = true;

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

    pending = false;
    restoreSavedState();

    if (!disposed && wasRecording && shouldExport && !chunks.length) {
      studio.toast('没有录到有效画面，请重新录制并稍后停止。');
    }
    if (!disposed && wasRecording && shouldExport && chunks.length > 0) {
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
    if (active || pending || disposed) return;
    pending = true;
    try {
      await prepareRun(record);
    } catch (err) {
      if (active) await finalizeRun(false);
      else {
        activeStream?.getTracks().forEach(t => t.stop());
        mediaRecorder = activeStream = recCanvas = recCtx = null;
        restoreSavedState();
      }
      studio.toast(err.name === 'NotAllowedError'
        ? '未获得录屏权限，可以改用画布合成。'
        : '视频编码失败，请切换到 30 FPS 后重试。');
    } finally {
      pending = false;
    }
  }
  async function prepareRun(record) {
    if (modal) modal.classList.add('hidden');
    if (resultModal) resultModal.classList.add('hidden');

    // Capture current Studio state so we restore cleanly after export/cancel
    const activeTabBtn = document.querySelector('.tab-btn.active');
    savedSnapshot = {
      panelCollapsed: document.body.classList.contains('panel-collapsed'),
      hudHidden: document.body.classList.contains('hud-hidden'),
      activeTabId: activeTabBtn ? activeTabBtn.dataset.tab : 'tab-drive',
      camera: {...studio.getCamera()},
      pose: {...studio.getPose()},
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
      studio.setCamera({ zoom: 0.94, panX: 0, panY: -0.02, orbitYaw: 0, orbitPitch: 0 });
    } else {
      // Focused Model mode: suppress right-panel offset so character is centered cleanly!
      suppressPanelShift = true;
      document.body.classList.add('demo-model-focus');
      const framing = MODEL_FRAMINGS[config.modelFraming] || MODEL_FRAMINGS.bust;
      if (framing.zoom !== null) {
        studio.setCamera({ zoom: framing.zoom, panX: framing.panX, panY: framing.panY, orbitYaw: 0, orbitPitch: 0 });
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
        studio.toast('此浏览器不支持录制视频，仍可预览轨迹。');
        return;
      }
      activeFormat = fmt;

      if (config.exportMode === 'workbench' && config.workbenchEngine === 'tab') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          restoreSavedState();
          studio.toast('浏览器无法录制标签页，请选择画布合成。');
          return;
        }
        try {
          activeStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: config.fps, displaySurface: 'browser' },
            audio: false,
            preferCurrentTab: true,
            selfBrowserSurface: 'include',
          });
          if (disposed) {
            activeStream.getTracks().forEach(t => t.stop());
            return;
          }
          // Stop cleanly if user clicks Chrome's native "Stop sharing" button
          const vTrack = activeStream.getVideoTracks()[0];
          if (vTrack) {
            vTrack.addEventListener('ended', () => {
              if (active && recording) finalizeRun(true);
            }, { once: true });
          }
        } catch (err) {
          restoreSavedState();
          studio.toast('标签页录屏已取消。可以改用画布合成。');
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
          outW = Math.max(2, Math.round((vw * sc) / 2) * 2);
          outH = Math.max(2, Math.round((vh * sc) / 2) * 2);
        } else {
          const asp = MODEL_ASPECTS[config.modelAspect] || MODEL_ASPECTS['16:9'];
          outW = asp.w;
          outH = asp.h;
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
        const mime = mediaRecorder.mimeType;
        const ext = mime.includes('mp4') ? 'mp4' : 'webm';
        activeFormat = { mime, ext, label: ext.toUpperCase() };
      }
      mediaRecorder.addEventListener('error', () => {
        if (!active) return;
        finalizeRun(false);
        studio.toast('录制中断，请降低帧率并重试。');
      });
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
    }

    // Initialize choreography state
    setDriveMode('cursor');
    active = true;
    recording = record;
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

    btnRecStop?.focus({preventScroll:true});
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
    if (active || pending || disposed) return;
    opener = document.activeElement;
    if (presetMode) {
      config.exportMode = presetMode;
      modal?.querySelectorAll('[data-demo-mode]').forEach((b) => b.classList.toggle('active', b.dataset.demoMode === presetMode));
    }
    updateSummaryUi();
    modal?.classList.remove('hidden');
    modal?.querySelector('.demo-mode-card.active')?.focus({preventScroll:true});
  }

  btnOpenTop?.addEventListener('click', () => openModal());
  btnOpenStage?.addEventListener('click', () => openModal());
  function closeModal(){ modal?.classList.add('hidden'); restoreFocus(); }
  btnCloseModal?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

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
    config.selectedExprs = [getCurrentExpression() || firstKey];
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
    restoreFocus();
  });
  resultModal?.addEventListener('click', (e) => {
    if (e.target === resultModal) {
      resultVideo?.pause();
      resultModal.classList.add('hidden');
      restoreFocus();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (modal && !modal.classList.contains('hidden')) closeModal();
      else if (resultModal && !resultModal.classList.contains('hidden')) {
        resultVideo?.pause();
        resultModal.classList.add('hidden');
        restoreFocus();
      } else if (active) {
        finalizeRun(false);
      }
    }
  });

  buildExpressionChips();
  updateSummaryUi();

  const api = {
    dispose() {
      disposed = true;
      if (active) finalizeRun(false);
      activeStream?.getTracks().forEach(t => t.stop());
      resultVideo?.pause();
      if (lastExportUrl) URL.revokeObjectURL(lastExportUrl);
    },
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

const lerp = (a,b,t) => a + (b-a) * t;
class VowelMicLipSync {
  constructor() {
    this.active = false;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.data = null;
    this.open = 0;
    this.form = 0.25;
  }

  async start() {
    if (this.active) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    if (this.cancelled) return this.stop();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.cancelled) return this.stop();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.55;
    src.connect(this.analyser);
    this.data = new Uint8Array(this.analyser.frequencyBinCount);
    this.active = true;
  }

  stop() {
    this.cancelled = true;
    this.active = false;
    this.open = 0;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
  }

  sample() {
    if (!this.active || !this.analyser || !this.data) return { open: 0, form: 0.15 };
    this.analyser.getByteFrequencyData(this.data);
    // Real sampleRate-aware vocal formant bands (fixes 48kHz bin-shift bug where "Ah" was trapped in U/O!):
    // - bandU  (150–520 Hz): low F1 round resonance (U / O)
    // - bandA  (580–1380 Hz): true vocal F1+F2 open vowel peak (A)
    // - bandIE (1450–3400 Hz): bright F2/F3 spread resonance (I / E)
    const sr = this.ctx?.sampleRate || 48000;
    const hzPerBin = sr / this.analyser.fftSize;
    const avgHz = (loHz, hiHz) => {
      const a = clamp(Math.floor(loHz / hzPerBin), 1, this.data.length - 1);
      const b = clamp(Math.ceil(hiHz / hzPerBin), a + 1, this.data.length);
      let s = 0;
      for (let i = a; i < b; i++) s += this.data[i];
      return s / ((b - a) * 255);
    };
    const uE = avgHz(150, 520);
    const aE = avgHz(580, 1380);
    const ieE = avgHz(1450, 3400);
    const speechE = uE * 0.28 + aE * 0.46 + ieE * 0.26;

    // Noise floor gate (eliminates room hum jitter) + Fast Attack / Smooth Release envelope
    const rawOpen = speechE < 0.036 ? 0 : Math.pow(clamp((speechE - 0.036) * 4.2, 0, 1), 0.85);
    this.open = lerp(this.open, rawOpen, rawOpen > this.open ? 0.62 : 0.16);

    // Pre-emphasis tilt compensation (+6 dB/oct) cancels natural glottal roll-off so "Ah" cleanly maps to A (~+0.05..+0.20)!
    if (rawOpen > 0.14) {
      const wU = uE * 0.52;
      const wA = aE * 1.15;
      const wIE = ieE * 1.85;
      const total = wU + wA + wIE + 1e-4;
      const aDom = wA / total;
      // Strong bandA holds form cleanly around open A (+0.08); dominant bandU -> -0.85; dominant bandIE -> +0.85!
      const rawBias = ((wIE - wU) / total) * 1.85;
      const rawForm = clamp(rawBias * (1.0 - clamp((aDom - 0.36) * 1.6, 0, 0.78)) + 0.06 * aDom, -0.95, 0.95);
      this.form = lerp(this.form, rawForm, 0.20);
    } else if (this.open < 0.04) {
      // Sticky vowel release: NEVER snap to U/O when volume trails off; settle gently to neutral smirk only after fully closed
      this.form = lerp(this.form, 0.15, 0.03);
    }
    return { open: this.open, form: this.form };
  }
}

class WebcamFaceTracker {
  constructor() {
    this.active = false;
    this.loading = false;
    this.video = null;
    this.stream = null;
    this.landmarker = null;
    this.lastTime = -1;
    this.baseTz = null;
    this.result = {
      angleX: 0, angleY: 0, angleZ: 0,
      bodyAngleY: 0, bodyLeanZ: 0,
      eyeOpenL: 1, eyeOpenR: 1,
      eyeSmileL: 0, eyeSmileR: 0, eyeSmile: 0,
      eyeBallX: 0, eyeBallY: 0,
      browLY: 0, browRY: 0, browAngle: 0,
      mouthOpen: 0, mouthForm: 0.25, mouthMood: 0,
      mouthX: 0, cheekPuff: 0, tongueOut: 0, mouthShrug: 0,
      pupilScale: 1.0,
    };
  }

  async start(videoEl, onStatus) {
    if (this.active || this.loading) return;
    this.loading = true;
    this.video = videoEl;
    try {
      onStatus?.('正在请求摄像头权限…');
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' },
        audio: false,
      });
      if (this.cancelled) return this.stop();
      videoEl.srcObject = this.stream;
      await videoEl.play();
      if (this.cancelled) return this.stop();

      if (!this.landmarker) {
        onStatus?.('正在加载 MediaPipe ARKit 面捕…');
        const visionMod = await import(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs'
        );
        if (this.cancelled) return this.stop();
        const { FaceLandmarker, FilesetResolver } = visionMod;
        const fileset = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        if (this.cancelled) return this.stop();
        const create = delegate => FaceLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
            delegate,
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
        try { this.landmarker = await create('GPU'); }
        catch (err) {
          if (this.cancelled) return this.stop();
          this.landmarker = await create('CPU');
        }
        if (this.cancelled) return this.stop();
      }
      this.active = true;
      onStatus?.('面捕已开启');
    } catch (err) {
      this.stop();
      throw err;
    } finally {
      this.loading = false;
    }
  }

  stop() {
    this.cancelled = true;
    this.active = false;
    this.loading = false;
    if (this.video && this.video.srcObject === this.stream) this.video.srcObject = null;
    if (this.landmarker) {
      try { this.landmarker.close(); } catch {}
      this.landmarker = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video = null;
  }

  update(nowMs) {
    if (!this.active || !this.landmarker || !this.video || this.video.readyState < 2) return null;
    if (this.video.currentTime === this.lastTime) return this.result;
    this.lastTime = this.video.currentTime;

    const out = this.landmarker.detectForVideo(this.video, nowMs);
    if (!out.faceBlendshapes?.length) return this.result;
    const bs = {};
    for (const c of out.faceBlendshapes[0].categories) bs[c.categoryName] = c.score;

    let yaw = 0, pitch = 0, roll = 0, tz = 0;
    if (out.facialTransformationMatrixes?.length) {
      const m = out.facialTransformationMatrixes[0].data;
      const sy = Math.sqrt(m[0] * m[0] + m[1] * m[1]);
      pitch = Math.atan2(m[6], m[10]) * (180 / Math.PI);
      yaw = Math.atan2(-m[2], sy) * (180 / Math.PI);
      roll = Math.atan2(m[1], m[0]) * (180 / Math.PI);
      tz = m[14] ?? 0;
      if (this.baseTz === null && Math.abs(tz) > 1e-3) this.baseTz = tz;
    }

    const r = this.result;
    const s = 0.34;
    r.angleX = lerp(r.angleX, clamp(-yaw * 1.45, -42, 42), s);
    r.angleY = lerp(r.angleY, clamp(-pitch * 1.38, -38, 38), s);
    r.angleZ = lerp(r.angleZ, clamp(roll * 1.25, -38, 38), s);
    r.bodyAngleY = clamp(r.angleY * 0.45, -22, 22);
    // Forward/Back close-up lean from webcam head Z depth (moving closer -> bodyLeanZ -> +1.0!)
    const rawLean = this.baseTz !== null ? clamp((tz - this.baseTz) / 14.0, -1, 1) : 0;
    r.bodyLeanZ = lerp(r.bodyLeanZ, rawLean, 0.24);
    const wideL = (bs.eyeWideRight ?? 0) * 0.22;
    const wideR = (bs.eyeWideLeft ?? 0) * 0.22;
    r.eyeOpenL = lerp(r.eyeOpenL, clamp(1.0 - (bs.eyeBlinkRight ?? 0) * 1.38 + wideL, 0, 1.15), 0.54);
    r.eyeOpenR = lerp(r.eyeOpenR, clamp(1.0 - (bs.eyeBlinkLeft ?? 0) * 1.38 + wideR, 0, 1.15), 0.54);
    const shockWide = clamp((0.5 * ((bs.eyeWideLeft ?? 0) + (bs.eyeWideRight ?? 0)) - 0.38) * 1.8, 0, 1);
    r.pupilScale = lerp(r.pupilScale, 1.0 - shockWide * 0.36, 0.36);
    r.eyeBallX = lerp(r.eyeBallX, clamp(((bs.eyeLookInRight ?? 0) - (bs.eyeLookOutRight ?? 0)) * 1.6, -1, 1), 0.42);
    r.eyeBallY = lerp(r.eyeBallY, clamp((((bs.eyeLookUpLeft ?? 0) + (bs.eyeLookUpRight ?? 0)) - ((bs.eyeLookDownLeft ?? 0) + (bs.eyeLookDownRight ?? 0))) * 0.85, -1, 1), 0.42);

    // Pillar 6: Full ARKit 52 independent left/right eyebrows (enables single-brow devil smirk!) + cheekSquint -> EyeSmile!
    const bUpL = (bs.browOuterUpRight ?? 0) * 0.8 + (bs.browInnerUp ?? 0) * 0.45;
    const bDnL = (bs.browDownRight ?? 0);
    const bUpR = (bs.browOuterUpLeft ?? 0) * 0.8 + (bs.browInnerUp ?? 0) * 0.45;
    const bDnR = (bs.browDownLeft ?? 0);
    r.browLY = lerp(r.browLY, clamp((bUpL - bDnL) * 1.5, -1, 1), 0.35);
    r.browRY = lerp(r.browRY, clamp((bUpR - bDnR) * 1.5, -1, 1), 0.35);
    r.browAngle = lerp(r.browAngle, clamp(((bs.browInnerUp ?? 0) - 0.5 * (bDnL + bDnR)) * 1.2, -0.8, 0.8), 0.32);

    const jaw = bs.jawOpen ?? 0;
    const smileL = bs.mouthSmileRight ?? 0;
    const smileR = bs.mouthSmileLeft ?? 0;
    const smile = 0.5 * (smileL + smileR);
    const pucker = (bs.mouthPucker ?? 0) + (bs.mouthFunnel ?? 0) * 0.6;
    r.mouthOpen = lerp(r.mouthOpen, clamp(jaw * 1.65, 0, 1), 0.5);
    r.mouthForm = lerp(r.mouthForm, clamp(smile * 1.4 - pucker * 1.35, -1, 1), 0.38);
    // Cross-feature synergy: BrowY -> 3rd mouth dimension (raised brow -> :3 cat mouth, furrowed -> sulky pout!)
    r.mouthMood = lerp(r.mouthMood, clamp(0.5 * (r.browLY + r.browRY) * 1.15, -1, 1), 0.32);

    // Round 14 VBridger ARKit 52 micro-expressions (MouthX, CheekPuff, TongueOut, MouthShrug!)
    const rawMouthX = ((bs.mouthLeft ?? 0) - (bs.mouthRight ?? 0)) * 1.65;
    r.mouthX = lerp(r.mouthX, clamp(rawMouthX, -1, 1), 0.42);
    r.cheekPuff = lerp(r.cheekPuff, clamp((bs.cheekPuff ?? 0) * 1.5, 0, 1), 0.40);
    r.tongueOut = lerp(r.tongueOut, clamp((bs.tongueOut ?? 0) * 1.55, 0, 1), 0.46);
    const shrugVal = ((bs.mouthShrugUpper ?? 0) + (bs.mouthShrugLower ?? 0)) * 0.85
      - 0.5 * ((bs.mouthLowerDownLeft ?? 0) + (bs.mouthLowerDownRight ?? 0));
    r.mouthShrug = lerp(r.mouthShrug, clamp(shrugVal, -1, 1), 0.38);

    // Real cheekSquint + eyeSquint + mouthSmile drive EyeSmileL/R (natural flat blink when NOT smiling, crescent arc when smiling!)
    const sqL = (bs.cheekSquintRight ?? 0) * 0.65 + (bs.eyeSquintRight ?? 0) * 0.35 + smileL * 0.55;
    const sqR = (bs.cheekSquintLeft ?? 0) * 0.65 + (bs.eyeSquintLeft ?? 0) * 0.35 + smileR * 0.55;
    r.eyeSmileL = lerp(r.eyeSmileL, clamp((sqL - 0.22) * 1.65, 0, 1), 0.42);
    r.eyeSmileR = lerp(r.eyeSmileR, clamp((sqR - 0.22) * 1.65, 0, 1), 0.42);
    r.eyeSmile = 0.5 * (r.eyeSmileL + r.eyeSmileR);
    return r;
  }
}


function install(studio) {
  const byId = id => document.getElementById(id);
  const demo = createDemoRecorder(studio);
  const camPip = byId('cam-pip');
  const status = byId('cam-status');
  if (status) status.setAttribute('aria-live','polite');

  // A fresh driver for each request keeps late permission responses from
  // re-opening a cancelled stream or stopping a newer stream.
  function input(button, name, Driver, open) {
    let device = null;
    const initial = button?.textContent;
    function stop() {
      const previous = device;
      device = null;
      previous?.stop();
      button?.classList.remove('active');
      button?.setAttribute('aria-pressed', 'false');
      if (button) button.textContent = initial;
      if (Driver === WebcamFaceTracker) camPip?.classList.add('hidden');
    }
    async function toggle() {
      if (device) return stop();
      if (!navigator.mediaDevices?.getUserMedia) {
        studio.toast('请通过 localhost 或 HTTPS 打开页面，并允许使用' + name + '。');
        return;
      }
      button.classList.add('active');
      button.setAttribute('aria-pressed', 'true');
      button.textContent = '取消连接';
      const driver = new Driver();
      device = driver;
      try {
        await open(driver);
        if (driver !== device) return driver.stop();
        const onEnded = () => {
          if (driver !== device) return;
          stop();
          studio.toast(name + '已断开。');
        };
        const track = driver.stream?.getTracks()[0];
        if (!track || track.readyState === 'ended') return onEnded();
        track.addEventListener('ended', onEnded, {once:true});
        button.textContent = Driver === WebcamFaceTracker ? '关闭面捕' : '关闭麦克风';
      } catch (err) {
        if (driver !== device) return driver.stop();
        stop();
        if (err.name === 'NotAllowedError') studio.toast('没有获得' + name + '权限，请检查浏览器的站点权限。');
        else if (err.name === 'NotFoundError') studio.toast('没有检测到' + name + '。');
        else if (err.name === 'NotReadableError') studio.toast(name + '可能正在被其他程序占用。');
        else studio.toast(Driver === WebcamFaceTracker ? '面捕加载失败，请检查网络或摄像头。' : '麦克风初始化失败，请检查音频设备。');
      }
    }
    button?.setAttribute('aria-pressed', 'false');
    button?.addEventListener('click', toggle);
    return { stop, current: () => device?.active ? device : null };
  }

  // The model and WASM are fetched on demand. Camera frames and microphone
  // samples remain in the page. No audio is added to the exported movie.
  const camButton = byId('btn-cam');
  if (camButton) camButton.title = '开启后下载 MediaPipe 模型，在本机处理画面';
  const camera = input(camButton, '摄像头', WebcamFaceTracker, driver => {
    camPip?.classList.remove('hidden');
    return driver.start(byId('cam-video'), text => { if (status) status.textContent = text; });
  });
  const mic = input(byId('btn-mic'), '麦克风', VowelMicLipSync, driver => driver.start());

  const backgrounds = [...document.querySelectorAll('#bg-picker [data-bg]')];
  for (const button of backgrounds) {
    button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    button.addEventListener('click', () => {
      for (const swatch of backgrounds) {
        const active = swatch === button;
        document.body.classList.toggle(swatch.dataset.bg, active);
        swatch.classList.toggle('active', active);
        swatch.setAttribute('aria-pressed', String(active));
      }
    });
  }
  // Copy immediately after drawing, before WebGL clears a non-preserved buffer.
  let snapshotQueued = false;
  const snapshot = byId('btn-snapshot');
  if (snapshot) {
    snapshot.title = '导出不含界面的 PNG。选择透明棋盘可保留透明背景。';
    snapshot.addEventListener('click', () => { snapshotQueued = true; });
  }
  function saveSnapshot() {
    const { canvas } = studio;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext('2d');
    if (!document.body.classList.contains('bg-checker')) {
      drawBackdrop(ctx, copy.width, copy.height, document.body.classList);
    }
    ctx.drawImage(canvas, 0, 0);
    copy.toBlob(blob => {
      if (!blob) return studio.toast('无法保存当前画布，请重试。');
      const link = document.createElement('a');
      link.download = 'live2d_' + timestampTag() + '.png';
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }, 'image/png');
  }

  window.addEventListener('pagehide', e => {
    camera.stop();
    mic.stop();
    if (e.persisted) demo.stopRun(false);
    else demo.dispose();
  });

  return {
    beforeFrame(now, dt) {
      demo.beforeFrame(now, dt);
      if (demo.isActive()) {
        const {x, y} = demo.getState().cursorPt;
        return { angleX:x, angleY:y, angleZ:-x*.42, gazeX:x, gazeY:y, bodyX:x*.54, bodyY:y*.5 };
      }
      const tracker = camera.current();
      const lipSync = mic.current();
      if (!tracker && !lipSync) return null;
      const pose = {};
      if (tracker) {
        try {
          const face = tracker.update(now);
          if (face) {
            const x = face.angleX / 42;
            const y = face.angleY / 38;
            const blinkL = clamp(1-face.eyeOpenL,0,1);
            const blinkR = clamp(1-face.eyeOpenR,0,1);
            Object.assign(pose, {
              angleX:x, angleY:y, angleZ:face.angleZ / 38, bodyX:x*.54, bodyY:y*.5,
              gazeX:face.eyeBallX, gazeY:face.eyeBallY, blinkL, blinkR,
              blink:(blinkL+blinkR)/2, smile:Math.max(0, face.mouthForm), mouth:face.mouthOpen,
            });
          }
        } catch {
          camera.stop();
          studio.toast('面捕已停止，请重新连接摄像头。');
        }
      }
      if (lipSync) pose.mouth = lipSync.sample().open;
      return pose;
    },
    afterRender(now, dt) {
      try { demo.afterRender(now, dt); }
      catch {
        demo.stopRun(false);
        studio.toast('视频画面合成失败，请缩小窗口后重试。');
      }
      if (snapshotQueued) {
        snapshotQueued = false;
        try { saveSnapshot(); }
        catch { studio.toast('截图失败，请检查画布是否可读取。'); }
      }
    },
  };
}

window.L2DFeatures = { install };
})();
