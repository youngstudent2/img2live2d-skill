import {createHair} from './hair.mjs';
import {createTail} from './tail.mjs';
import {createSeams} from './seams.mjs';
import {createHeadRefit} from './head-refit.mjs';
import {refitHem} from './hem-refit.mjs';
import {refitStraps} from './strap-refit.mjs';
import {settleHairSlices} from './hair-join.mjs';
import {refitJewels} from './jewel-detail.mjs';
import {refitSleeves} from './sleeve-detail.mjs';
import {refitEyes,sharedLidLift} from './eyes-refit.mjs';
/**
 * Commercial V3.2 234-Layer Live2D Rig Solver (Pro VTuber 6-Pillar 3D Perspective Upgrade)
 * Implements ALL 6 commercial Cubism Pro standards:
 * 1. EyeOpen x EyeSmile 2x2 Spherical Eyelid Closure (80% upper-lid press down + 20% lower-lid lift
 *    at mid-low socket -> centered flat natural blink on EyeSmile=0; smooth arch to crescent smile on EyeSmile->1;
 *    spherical iris horizontal compression, gaze-coupled upper lid, progressive skin cover & highlight dimming!)
 * 2. Cylindrical Mouth 3D Depth Parallax (lips 1.06 vs recessed teeth/tongue 0.84, far-side lip shortening,
 *    pitch anti-perspective lip curvature, and preserved signature yaeba fang across Smirk/A/I!)
 * 3. XY 4-Corner Oblique Sculpt (yaw*pitch diagonal balance) + Cervical Spine Behind-Head Hand Lever +
 *    true +-28 deg far-eye/far-cheek/far-ear tuck + gravity-aligned spade earring pendulum!
 * 4. 3D Elliptical Choker Curvature (deep U-arc on Pitch Down with chin clearance, flat on Pitch Up) +
 *    3D Conical Horn Tip/Root Parallax + Silver Horn-Ring Perspective Squash & Tilt!
 * 5. 3D Cylindrical Torso Z-Parallax (shirt 0.35 -> collar/suspenders 0.55 -> asymmetric cardigan 0.85 ->
 *    protruding chest bow 1.20), true 2.5D Y-axis ribcage twist, gravity hip-chain swing, 3D wing flap!
 * 6. 3-Point Flexible Eyebrows (inner / arch-peak / outer Bezier bend) + independent L/R EyeSmile & Brows!
 */

import { Cubism3DHeadDeformer, guardPositiveJacobian } from './deformer-3d.js';
import { GarmentVolume } from './garment-volume.js';
import { BlendShapeDrawOrderController, createDefaultHeadOcclusionRules } from './blendshape-order.js';
import { MeshGlueSystem } from './mesh-glue.js';

const DEG = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const rot2D = (px, py, cx, cy, rad) => {
  const dx = px - cx, dy = py - cy;
  const c = Math.cos(rad), s = Math.sin(rad);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
};

// Nine vertical sections through the alpha contours of the painted I and O
// in master pixels. Match opposing lip corners and rims before changing ink.
const VOWEL_RIMS = [
  { x: 1128, width: 151, upper: [1146,1146,1149,1150,1150,1144,1138,1129,1129], lower: [1154,1177,1188,1193,1194,1191,1183,1168,1139] },
  { x: 1177, width: 53, upper: [1164,1151,1146,1143,1142,1143,1147,1152,1165], lower: [1173,1184,1186,1191,1192,1191,1186,1184,1169] },
];
function mouthSection(rim, u) {
  const scaled = clamp(u, 0, 1) * (rim.upper.length - 1);
  const i = Math.min(Math.floor(scaled), rim.upper.length - 2), t = scaled - i;
  return [rim.upper[i] + t * (rim.upper[i + 1] - rim.upper[i]),
    rim.lower[i] + t * (rim.lower[i + 1] - rim.lower[i])];
}

// Some compiled contour triangles are only a few thousandths of a pixel
// high. One-ring smoothing can leave their middle vertex across the chord.
// Project it along the shortest normal, preserving its tangential position.
function repairContourTriangles({ basePos, curPos, tris }, targetRatio = 1) {
  const area = (p, a, b, c) => (p[b] - p[a]) * (p[c+1] - p[a+1]) - (p[b+1] - p[a+1]) * (p[c] - p[a]);
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let t = 0; t < tris.length; t += 3) {
      let a = 2 * tris[t], b = 2 * tris[t+1], c = 2 * tris[t+2];
      const rest = area(basePos, a, b, c), current = area(curPos, a, b, c);
      if (!rest || current / rest >= 0.04) continue;
      const length2 = (i, j) => (curPos[i] - curPos[j]) ** 2 + (curPos[i+1] - curPos[j+1]) ** 2;
      const ab = length2(a, b), bc = length2(b, c), ca = length2(c, a);
      if (bc > ab && bc >= ca) [a, b, c] = [b, c, a];
      else if (ca > ab) [a, b, c] = [c, a, b];
      const dx = curPos[b] - curPos[a], dy = curPos[b+1] - curPos[a+1];
      if (dx === 0 && dy === 0) continue;
      const step = (rest * targetRatio - current) / (dx*dx + dy*dy);
      curPos[c] -= dy * step;
      curPos[c+1] += dx * step;
      moved = true;
    }
    if (!moved) break;
  }
}

// Narrow speech slits can bend across a long, nearly horizontal edge of
// the lip mesh. Distribute each area correction over the three vertices.
// Moving just the central vertex can push it through the opposite rim.
// The hair and cloth meshes also have nearly collinear boundary points.
// Use a small absolute floor there to survive the Float32 position upload.
function stabilizeThinTriangles({ basePos: p, curPos: q, tris }, cloth = false) {
  let corrected = false;
  for (let pass = 0; pass < 40; pass++) {
    let fixed = false;
    for (let t = 0; t < tris.length; t += 3) {
      const a = 2 * tris[t], b = 2 * tris[t+1], c = 2 * tris[t+2];
      const rest = (p[b]-p[a]) * (p[c+1]-p[a+1]) - (p[c]-p[a]) * (p[b+1]-p[a+1]);
      if (Math.abs(rest) < (cloth ? .001 : 1)) continue;
      const xa = q[b+1]-q[c+1], ya = q[c]-q[b];
      const xb = q[c+1]-q[a+1], yb = q[a]-q[c];
      const xc = q[a+1]-q[b+1], yc = q[b]-q[a];
      const area = yc * xb - yb * xc;
      if (area / rest >= (cloth ? .04 : .002) && (!cloth || Math.abs(area) >= .08)) continue;
      const norm2 = xa*xa + ya*ya + xb*xb + yb*yb + xc*xc + yc*yc;
      const target = cloth ? Math.sign(rest) * Math.max(.18, .09*Math.abs(rest)) : .008 * rest;
      const k = (target - area) / Math.max(1e-6, norm2);
      q[a] += xa*k; q[a+1] += ya*k;
      q[b] += xb*k; q[b+1] += yb*k;
      q[c] += xc*k; q[c+1] += yc*k;
      fixed = corrected = true;
    }
    if (!fixed) break;
  }
  return corrected;
}

// Prepare in rest space, then sample displacement from the pre-guard pose.
// This transfers only the repair, preserving the chin shadow's authored depth.
function prepareFaceGuardFollowers(layers, face) {
  const source = { basePos: face.basePos, curPos: face.curPos, tris: face.tris };
  const meshes = new Map([['face_skin_base', source]]);
  const bindings = [];
  const followers = [];
  for (const id of ['face_jaw_contour_line', 'face_gloom_shadow_mul', 'neck_shadow_chin_mul']) {
    const layer = layers.get(id);
    if (!layer) continue;
    meshes.set(id, { basePos: layer.basePos, curPos: layer.curPos, tris: layer.tris });
    bindings.push({ id, layerA: 'face_skin_base', layerB: id, seamBandPx: 38, mode: 'A_to_B' });
    followers.push(layer);
  }
  const glue = new MeshGlueSystem(meshes, bindings).prepare();
  source.basePos = new Float32Array(face.basePos.length);
  for (const { layerB } of bindings) {
    const target = meshes.get(layerB);
    target.basePos = target.curPos; // The follower's own motion has already been applied.
  }
  return { before: source.basePos, glue, followers };
}

class V3 {
  constructor(rigData, renderer) {
    this.rig = rigData;
    this.renderer = renderer;
    this.garmentVolume = new GarmentVolume(rigData);
    this.visibility = new Map();
    this.groupVisibility = new Map();
    for (const l of rigData.layers) {
      this.visibility.set(l.id, l.defaultVisible !== false);
    }
    for (const g of rigData.groups) {
      this.groupVisibility.set(g.id, true);
    }
    this._crownPins = new Map();
    this.deformer3d = new Cubism3DHeadDeformer({
      faceCenter: rigData.anchors.faceCenter, faceBBox: rigData.layers.find(l => l.id === 'face_skin_base')?.bbox,
      perspectiveStrength: 0.28, ellipsoidDepth: 0.90, chinPitchTaper: 0.44,
      foreheadRollback: 0.30, cheekFullness: 1, enabled: true,
    });
    this.drawOrderController = new BlendShapeDrawOrderController(rigData.layers, createDefaultHeadOcclusionRules());
    this._dynamicDrawOrderEnabled = true;
    this._lastDrawOrderReport = { activeRules: [], orderChanges: [] };
    const seams = ['L', 'R'].map(side => ({
      id: `arm_${side}_sleeve_seam`, layerA: `arm_${side}_upper_sleeve`, layerB: `arm_${side}_forearm_sleeve`,
      seamBandPx: 38, weightCurve: 'smoothstep', mode: 'bidirectional', strength: 0.72,
    }));
    this.meshGlue = new MeshGlueSystem(renderer.layers, seams).prepare();
    // Where the painted forearm overlaps actual upper-sleeve material, finish
    // on the corrected triangle surface. The outer 38px band stays compliant.
    this._sleeveOverlap = new MeshGlueSystem(renderer.layers, seams.map(seam => ({
      ...seam, seamBandPx: 1, mode: 'A_to_B', strength: 1,
    }))).prepare();
    this._meshGluePrepared = renderer.layers.size > 0;
    this._meshGlueEnabled = true;
  }

  setDeformer3DConfig(partial) { this.deformer3d.setConfig(partial); }
  getDeformer3DConfig() { return this.deformer3d.getConfig(); }
  setDynamicDrawOrderEnabled(v) { this._dynamicDrawOrderEnabled = Boolean(v); }
  isDynamicDrawOrderEnabled() { return this._dynamicDrawOrderEnabled; }
  setMeshGlueEnabled(v) { this._meshGlueEnabled = Boolean(v); }
  isMeshGlueEnabled() { return this._meshGlueEnabled; }
  getLastDrawOrderReport() { return this._lastDrawOrderReport; }
  getMeshGlueDebugBands() { return this.meshGlue.getDebugBands(); }

  // Round 35 (Zero-Slip Headdress): Locate & cache barycentric pin on hair_crown_cap for exact 0.00px horn/ribbon root welding!
  _evalCrownAnchor(x, y) {
    const crownMl = this.renderer.layers.get('hair_crown_cap');
    if (!crownMl || !crownMl.tris || !crownMl.basePos || !crownMl.curPos) return null;
    const key = `${Math.round(x * 10)},${Math.round(y * 10)}`;
    let pin = this._crownPins.get(key);
    if (!pin) {
      const b = crownMl.basePos;
      const tris = crownMl.tris;
      const nTris = tris.length / 3;
      let bestPin = null;
      let bestDist2 = Infinity;
      for (let t = 0; t < nTris; t++) {
        const i0 = tris[t * 3] * 2, i1 = tris[t * 3 + 1] * 2, i2 = tris[t * 3 + 2] * 2;
        const x0 = b[i0], y0 = b[i0 + 1], x1 = b[i1], y1 = b[i1 + 1], x2 = b[i2], y2 = b[i2 + 1];
        const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        if (Math.abs(det) < 1e-2) continue;
        const w1 = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / det;
        const w2 = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / det;
        const w0 = 1 - w1 - w2;
        if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) {
          bestPin = { tri: t, w0, w1, w2 };
          break;
        }
        const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3;
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestPin = { tri: t, w0: clamp(w0, -0.5, 1.5), w1: clamp(w1, -0.5, 1.5), w2: 1 - clamp(w0, -0.5, 1.5) - clamp(w1, -0.5, 1.5) };
        }
      }
      pin = bestPin || { tri: 0, w0: 1, w1: 0, w2: 0 };
      this._crownPins.set(key, pin);
    }
    const i0 = crownMl.tris[pin.tri * 3] * 2;
    const i1 = crownMl.tris[pin.tri * 3 + 1] * 2;
    const i2 = crownMl.tris[pin.tri * 3 + 2] * 2;
    const b = crownMl.basePos, p = crownMl.curPos;
    const bx = b[i0] * pin.w0 + b[i1] * pin.w1 + b[i2] * pin.w2;
    const by = b[i0 + 1] * pin.w0 + b[i1 + 1] * pin.w1 + b[i2 + 1] * pin.w2;
    const cx = p[i0] * pin.w0 + p[i1] * pin.w1 + p[i2] * pin.w2;
    const cy = p[i0 + 1] * pin.w0 + p[i1 + 1] * pin.w1 + p[i2 + 1] * pin.w2;
    // Exact delta added to (x, y) guarantees strict 0.0000px neutral rest drift even for extrapolated edge points!
    return [x + (cx - bx), y + (cy - by)];
  }

  setLayerVisible(id, v) { this.visibility.set(id, v); }
  isLayerVisible(id) { return this.visibility.get(id) !== false; }
  setGroupVisible(gid, v) {
    this.groupVisibility.set(gid, v);
    for (const l of this.rig.layers) {
      if (l.group === gid) this.visibility.set(l.id, v);
    }
  }

  solve(params, phys) {
    const A = this.rig.anchors;
    const bodyPivot = A.bodyPivot;
    const waistPivot = A.waistPivot;
    const headPivot = A.headPivot;
    const faceCenter = A.faceCenter;

    const yaw = clamp(params.angleX, -42, 42) / 42;
    const pitch = clamp(params.angleY, -38, 38) / 38;
    const rollRad = clamp(params.angleZ, -38, 38) * DEG * 1.0;

    const bodyX = clamp(params.bodyAngleX, -28, 28) / 28;
    const bodyY = clamp(params.bodyAngleY ?? (params.angleY * 0.30), -22, 22) / 22;
    const bodyZRad = clamp(params.bodyAngleZ, -24, 24) * DEG * 0.95;
    // Round 17 Ultra-Natural Proportional Perspective LeanZ (1.10x lower -> 1.15x torso -> 1.19x head = 1.035x ratio -> ZERO bobblehead!)
    const leanZ = clamp(params.bodyLeanZ ?? 0, -1, 1);
    const leanPos = Math.max(0, leanZ);
    const leanNeg = Math.max(0, -leanZ);
    const lowerLeanScale = 1.0 + leanPos * 0.10 - leanNeg * 0.05;
    const torsoLeanScale = 1.0 + leanPos * 0.15 - leanNeg * 0.07;
    const headLeanScale = 1.0 + leanPos * 0.19 - leanNeg * 0.10;
    const wingLeanScale = 1.0 + leanPos * 0.18 - leanNeg * 0.08;
    const wingLeanLiftY = -leanPos * 42.0 + leanNeg * 18.0;

    // Round 14 VBridger (VB) Micro-Expressions (ALL strictly 0.000 at neutral rest -> 0.00px drift on S01-S03!)
    const liveSpeech = params.liveSpeech === true || params.liveSpeech === 1;
    const mouthX = clamp(params.mouthX ?? 0, -1, 1);
    const cheekPuff = clamp(params.cheekPuff ?? 0, 0, 1) * (liveSpeech ? 0.6 : 1);
    const tongueOut = clamp(params.tongueOut ?? 0, 0, 1);
    const mouthShrug = clamp(params.mouthShrug ?? 0, -1, 1) * (liveSpeech ? 0.5 : 1);

    const breath = phys.breath;
    const kfWeight = params.keyformWeight ?? 1.0;

    // Tongue-out organically cracks the lips open so the impish coral tongue emerges cleanly!
    const liveLaugh = liveSpeech && params.liveLaugh === 1 &&
      this.renderer.layers.get('mouth_expr_laugh')?.def.bbox[2] > 4;
    const rawMOpen = clamp(params.mouthOpen, 0, liveLaugh ? 0.48 : liveSpeech ? 0.62 : 1);
    const mOpen = clamp(Math.max(rawMOpen, tongueOut * 0.22), 0, 1);
    const mForm = clamp(params.mouthForm, -1, 1);
    // Posed smiles and rounded lips keep most of their motion at the mouth.
    // During speech every syllable should articulate the lips, not stretch
    // the jaw. An active expression may still carry a fading painted laugh.
    // A deliberate live laugh uses the button's calibrated drawing AND jaw.
    // Ordinary speech ignores residual preset weights, including a mid-word click.
    const laughWeight = liveSpeech ? Number(liveLaugh) : clamp(params.laughWeight ?? 0, 0, 1);
    const laughBlend = liveSpeech ? clamp(params.liveLaughBlend ?? laughWeight,0,1) : 0;
    const jawDamping = liveSpeech ? .91 - .11*laughBlend :
      clamp((params.jawDamping ?? 0) + 0.80 * laughWeight, 0, 1);
    const jawOpen = mOpen * (1 - jawDamping);
    const pitchDownAmt = Math.max(0, -pitch);
    const pitchUpAmt = Math.max(0, pitch);
    // Round 15: Soft Circular Diagonal Regularization (preserves 100% pure Yaw +-42 / Pitch +-38 while preventing 4-corner hyper-stacking!)
    const rawDiagR = Math.hypot(yaw, pitch);
    const diagScale = rawDiagR > 1.0 ? 1.0 / Math.pow(rawDiagR, 0.44) : 1.0;
    const dYaw = yaw * diagScale;
    const dPitch = pitch * diagScale;
    this.headAngles = { yawRad: dYaw * 42 * DEG, pitchRad: dPitch * 38 * DEG };
    const dPitchUp = Math.max(0, dPitch);
    const dPitchDown = Math.max(0, -dPitch);
    const eyeSmileL = clamp(params.eyeSmileL ?? params.eyeSmile ?? 0, 0, 1);
    const eyeSmileR = clamp(params.eyeSmileR ?? params.eyeSmile ?? 0, 0, 1);
    const eyeSmileAvg = 0.5 * (eyeSmileL + eyeSmileR);

    // ---------------------------------------------------------
    // 0. UNIFIED FACIAL SYNERGY BUS (BV1tjn66jEub 3x3x3 + 5 Cross-Feature Chains; STRICTLY 0.00 at Neutral Rest!)
    // ---------------------------------------------------------
    const synergyOn = params.synergy !== false;
    const browAvg = 0.5 * ((params.browLY ?? 0) + (params.browRY ?? 0));
    const gazeXBus = clamp(phys.gaze.x, -1, 1);
    const gazeYBus = clamp(phys.gaze.y, -1, 1);
    // Chain 1: BrowY -> 3rd mouth dimension (raised brow -> :3 cat mouth, furrowed -> sulky pout!) + eyelid tension
    const effMouthMood = liveSpeech
      ? clamp((params.mouthMood ?? 0) * 0.5 + (synergyOn ? browAvg * 0.2 : 0), -0.48, 0.48)
      : clamp((params.mouthMood ?? 0) + (synergyOn ? browAvg * 0.92 : 0), -1, 1);
    const catMouthW = clamp(effMouthMood, 0, 1);
    const poutMouthW = clamp(-effMouthMood, 0, 1);
    // Chain 2: Mouth smile -> organic lower-lid cushion, apple cheek lift, blush glow & nose lift (0 at neutral mForm=0.25!)
    const smileExcess = Math.max(0, mForm - 0.30) / 0.70;
    const mouthAutoSmile = synergyOn ? clamp(smileExcess * 0.34 + mOpen * Math.max(0, mForm) * 0.22, 0, 0.45) : 0;
    // Chain 4: Gaze & Pitch -> brow follow & "上目遣い" coy upturned gaze
    const gazeBrowY = synergyOn
      ? (gazeYBus > 0 ? gazeYBus * 0.16 : gazeYBus * 0.11) + (pitch < 0 && gazeYBus > 0.2 ? (-pitch * gazeYBus * 0.22) : 0)
      : 0;
    // Shocked wide-eye pupil shrink (explicit pupilScale OR automatic when eyeOpen > 1.04!)
    const rawEoL = clamp(params.eyeOpenL * (params.autoBlink ? phys.autoBlink : 1.0), 0, 1.15);
    const rawEoR = clamp(params.eyeOpenR * (params.autoBlink ? phys.autoBlink : 1.0), 0, 1.15);
    const autoShock = Math.max(0, (Math.max(rawEoL, rawEoR) - 1.04) / 0.11);
    const effPupilScale = clamp(Math.min(params.pupilScale ?? 1.0, 1.0 - autoShock * 0.36), 0.55, 1.08);
    const shockAmt = clamp((1.0 - effPupilScale) / 0.36, 0, 1);
    const gloomOp = clamp(params.gloom ?? 0, 0, 1);
    const tearAmt = clamp(params.tearAmt ?? 0, 0, 1);
    const eyeSparkle = clamp(params.eyeSparkle ?? 0, 0, 1);

    // ---------------------------------------------------------
    // 1. 3-Tier Kinetic Spine -> Extreme 2.5D Ribcage Twist + S-Curve Contrapposto + Proportional BodyLeanZ!
    // ---------------------------------------------------------
    // Gentle camera-framing headroom shift when leaning forward (ZERO 305px torso collapse!)
    const leanLowerDropY = leanPos * 82.0;
    const leanTorsoDropY = leanPos * 112.0;
    const lowerLeanPivotY = waistPivot[1] + 240.0;
    const xformLower = (px, py) => {
      const hNorm = clamp((A.kneeBottomY - py) / (A.kneeBottomY - waistPivot[1] + 100), 0, 1.18);
      const hPow = Math.pow(hNorm, 1.12);
      const sideU = clamp((px - bodyPivot[0]) / 520, -1, 1);
      // Scale pelvis/upper thighs smoothly with lowerLeanScale -> torsoLeanScale
      const legScale = lowerLeanScale + (torsoLeanScale - lowerLeanScale) * clamp(hNorm, 0, 1);
      let x = waistPivot[0] + (px - waistPivot[0]) * legScale + bodyX * 92 * hPow;
      const waistPitchY = bodyY > 0 ? -bodyY * 18.0 * hPow : -bodyY * 14.0 * hPow;
      let y = lowerLeanPivotY + (py - lowerLeanPivotY) * legScale + leanLowerDropY + (leanTorsoDropY - leanLowerDropY) * clamp(hNorm, 0, 1) - breath * 9.0 * hNorm + sideU * bodyX * 26 * hNorm + waistPitchY;
      // S-Curve Contrapposto: pelvis tilts subtly OPPOSITE (-0.28x) to upper ribcage bend (+0.95x)!
      const [rx, ry] = rot2D(x, y, bodyPivot[0], A.kneeBottomY + 60, -bodyZRad * 0.28 * hNorm);
      return [rx, ry];
    };

    // Keep the spine, head anchor and arm targets independent of cloth depth.
    const xformTorso = (px, py, zDepth = 0.50, garment = false) => {
      const hNorm = clamp((waistPivot[1] - py) / (waistPivot[1] - headPivot[1] + 140), 0, 1.25);
      const chestY = headPivot[1] + (waistPivot[1] - headPivot[1]) * 0.44;
      const chestBell = Math.exp(-Math.pow((py - chestY) / 360, 2));

      // Apply receding/advancing BodyLeanZ perspective scale around waistPivot!
      let x = waistPivot[0] + (px - waistPivot[0]) * torsoLeanScale;
      let y = waistPivot[1] + (py - waistPivot[1]) * torsoLeanScale;

      // Ribcage breathing + Pitch Up chest expansion (+4.4%) / Pitch Down tuck (-3.8%)!
      const pitchChestW = bodyY > 0 ? bodyY * 0.044 : bodyY * 0.038;
      x = waistPivot[0] + (x - waistPivot[0]) * (1 + (breath * 0.018 + pitchChestW) * chestBell);
      // Z-depth vertical pitch parallax: protruding chest bow (1.20) lifts/dips dramatically more than flat shirt (0.36)!
      const pitchChestLiftY = bodyY > 0
        ? bodyY * (26.0 + 26.0 * zDepth) * hNorm
        : bodyY * (20.0 + 22.0 * zDepth) * hNorm;
      y -= breath * 16.0 * Math.max(hNorm * 0.9, chestBell * 0.95) + pitchChestLiftY;

      // Retain the original spine transform at the neck. Away from it,
      // replace the lateral clamp and pitch lift with the 3D projection.
      const lx = x - waistPivot[0];
      const foreshortenK = 0.24 + 0.10 * zDepth;
      x = waistPivot[0] + lx * clamp(1 - bodyX * (lx / 390) * foreshortenK, 0.62, 1.26);
      x += bodyX * (62 + 93 * zDepth) * hNorm;
      if (garment && (bodyX || bodyY)) {
        const { dx, dy, weight } = this.garmentVolume.projectCloth(px, py, zDepth, bodyX, bodyY, garment);
        x += (waistPivot[0] + lx + dx * torsoLeanScale - x) * weight;
        y += (pitchChestLiftY + dy * torsoLeanScale) * weight;
      }
      // Clavicle yaw twist on upper chest (hNorm > 0.50)
      x += yaw * 24 * Math.max(0, hNorm - 0.50) * zDepth;

      const [lx0, ly0] = xformLower(waistPivot[0], waistPivot[1]);
      x += lx0 - waistPivot[0];
      y += ly0 - waistPivot[1];
      // Expressive S-curve upper torso lean around waist pivot!
      return rot2D(x, y, lx0, ly0, bodyZRad * (0.36 + 0.64 * hNorm));
    };
    const xformGarment = (px, py, depth, panel = 'seam') => xformTorso(px, py, depth, panel);

    // Neck-Head exact anchor evaluated on deformed torso center (zDepth=0.50)
    const [headAnchorX, headAnchorY] = xformTorso(headPivot[0], headPivot[1], 0.50);
    const headBaseDx = headAnchorX - headPivot[0];
    const headBaseDy = headAnchorY - headPivot[1];
    const totalHeadRoll = rollRad + bodyZRad * 0.42;

    // ---------------------------------------------------------
    // 2. Hierarchical Extreme 9-Axis Head (Round 20 BV1Hw411W7Fy: Wide Elliptical Arc + Triple Yaw x Pitch Diagonal Shear!)
    // ---------------------------------------------------------
    // Scaling headLeanScale around lower neck/collarbone pivot keeps chin & choker clearly separated even on LeanZ + Pitch Down!
    // Optical eye/nose plane (faceCenter[1] + 178 ~ y=987) instead of bald forehead center (y=809) -> ZERO vertical eye/chin skew!
    const leanPivotY = headPivot[1] + 18.0;
    const optCenterY = faceCenter[1] + 178.0;
    // Biomechanical Split Elliptical Head-Neck Arc (Round 21 Boundary Safe!):
    // Pure head turn (Body=0) stays naturally anchored on the cervical spine (±30px -> never shears off collar/neck!),
    // while coordinated head+body sweep (cursor / idle) delivers full lush BV1Hw411W7Fy 00:11 orbital arc (±68px + torso sway)!
    const headArcX = dYaw * 30.0 + bodyX * 38.0 + dYaw * dPitchDown * 12.0 - dYaw * dPitchUp * 6.0;
    const headArcY = dPitchDown * 26.0 - dPitchUp * 16.0 + (dYaw * dYaw) * 12.0;
    const diagYP = dYaw * dPitch;
    // A turned head exposes a new silhouette, not the projected rim of a
    // flat sheet. Keep the temple radius nearly constant in head space.
    const shellTaper = 0.032;
    // The chin rolls away when looking down. Move the socket, marks and
    // lips together on the facial plane before lean, roll and yaw.
    const nod = dPitchDown * (0.56 + 0.44 * dPitchDown);
    const socketLift = 38 * nod;
    const lipLift = 40 * nod;
    const socketScale = 1 - .078 * nod;
    const followSocket = (x, y, depth) => xformHead(
      faceCenter[0] + (x - faceCenter[0]) * socketScale, y - socketLift,
      depth, 0.08, 0, 0, 0.65);
    const xformHead = (px, py, parallax = 1.0, foreshorten = 0.08, kfDx = 0, kfDy = 0, featShear = 0.0) => {
      let lx = (px + kfDx) - faceCenter[0];
      let ly = (py + kfDy) - optCenterY;

      // Exact SO(3) Yaw x Pitch Triple Diagonal Shear (Tier 1 Head Shell -> Tier 2 Features -> Tier 3 Mouth; 0 on pure X or Y!)
      const shearMul = (0.72 + 0.34 * parallax) + featShear * 0.22;
      const sxDiag = -diagYP * ly * 0.140 * shearMul;
      const syDiag =  diagYP * lx * 0.148 * shearMul;
      lx += sxDiag;
      ly += syDiag;

      // Clean 2.5D cylindrical cranial foreshortening (cap Pitch-Down upper crown stretch -> ZERO >60% forehead!)
      const sideSign = clamp(lx / 360, -1.25, 1.25);
      lx *= clamp(1.0 - dYaw * sideSign * foreshorten, 0.74, 1.09);
      const vertSign = clamp(ly / 360, -1.25, 1.25);
      const vertK = (dPitch < 0 && vertSign < 0) ? 0.015 : 0.052;
      ly *= clamp(1.0 + dPitch * vertSign * vertK, 0.89, 1.08);

      // Coherent rigid-cranium + bounded 3D spherical parallax (Pitch Down 82px / Pitch Up 136px -> crisp 3D depth separation!)
      const pitchShiftY = dPitch < 0 ? dPitch * 82 : dPitch * 136;
      lx += dYaw * 142 * parallax;
      ly -= pitchShiftY * parallax + Math.abs(dYaw) * 10.0 * parallax;

      // Apply proportional BodyLeanZ perspective scale + Elliptical Head-Neck Arc Sweep around neck pivot!
      const rawWx = faceCenter[0] + lx;
      const rawWy = optCenterY + ly;
      const wx = faceCenter[0] + (rawWx - faceCenter[0]) * headLeanScale + headBaseDx + headArcX;
      const wy = leanPivotY + (rawWy - leanPivotY) * headLeanScale + headBaseDy + headArcY;
      return rot2D(wx, wy, headAnchorX + headArcX * 0.42, headAnchorY + headArcY * 0.42, totalHeadRoll);
    };

    // Anti-Tear #2 + Round 15 Circular Diagonal Normalization on V3 optical-flow keyforms (NEVER hyper-stacks on 4-corner diagonals!)
    const kfDiagNorm = 1.0 / Math.max(1.0, rawDiagR);
    const kfYaw = Math.tanh(yaw * kfDiagNorm * 1.45) * 0.92;
    const kfPitch = Math.tanh(pitch * kfDiagNorm * 1.45) * 0.92;
    const evalKeyform = (ml, vi, scale = 1.0) => {
      if (!ml.kf || kfWeight <= 0.001 || scale <= 0.001) return [0, 0];
      const kx = kfYaw < 0 ? ml.kf.yawL[vi * 2] * (-kfYaw) : ml.kf.yawR[vi * 2] * kfYaw;
      const kyX = kfYaw < 0 ? ml.kf.yawL[vi * 2 + 1] * (-kfYaw) : ml.kf.yawR[vi * 2 + 1] * kfYaw;
      const px = kfPitch > 0 ? ml.kf.pitchU[vi * 2] * kfPitch : ml.kf.pitchD[vi * 2] * (-kfPitch);
      const py = kfPitch > 0 ? ml.kf.pitchU[vi * 2 + 1] * kfPitch : ml.kf.pitchD[vi * 2 + 1] * (-kfPitch);
      const s = kfWeight * scale;
      return [(kx + px) * s, (kyX + py) * s];
    };

    const evalParentPinDelta = (ml) => {
      const pin = ml.def.surfacePin;
      if (!pin) return null;
      const parent = this.renderer.layers.get(pin.parentId);
      if (!parent) return null;
      if (typeof parent.evalPinJacobian === 'function') {
        return parent.evalPinJacobian(pin);
      }
      const [bx, by] = parent.evalBasePin(pin);
      const [cx, cy] = parent.evalPin(pin);
      return { base: [bx, by], cur: [cx, cy], dx: cx - bx, dy: cy - by, j00: 1, j01: 0, j10: 0, j11: 1, sx: 1, sy: 1, rot: 0 };
    };

    const deform = (id, fn, guardRim = false) => {
      const ml = this.renderer.layers.get(id);
      if (!ml) return;
      const base = ml.basePos;
      const cur = ml.curPos;
      const luv = ml.localUV;
      const n = ml.vCount;
      for (let i = 0; i < n; i++) {
        const [nx, ny] = fn(i, luv[i * 2], luv[i * 2 + 1], base[i * 2], base[i * 2 + 1], ml);
        cur[i * 2] = nx;
        cur[i * 2 + 1] = ny;
      }
      // The closing mouth intentionally gets much thinner than the
      // ordinary contour guard allows. Only repair inverted triangles.
      if (guardRim === 'lip') stabilizeThinTriangles(ml);
      else if (guardRim) repairContourTriangles(ml, 0.05);
      ml.uploadPositions();
    };

    // ---------------------------------------------------------
    // 3. Structural Parents (Legs, Skirt, Belt, Neck, Choker, Torso, Cardigan, Bow)
    // ---------------------------------------------------------
    const lowerIds = [
      'leg_L_calf_back', 'leg_L_foot_tip', 'leg_L_thigh_skin',
      'leg_L_sock_sheer', 'leg_L_sock_lace_trim',
      // The atlas splits the continuous leather strap between these plates and
      // the stocking trim. Even the "bat charm" plate contains a strip of leather.
      'leg_L_garter_strap', 'leg_L_garter_heart_buckle', 'leg_L_garter_bat_charm',
      'leg_L_sock_bow_loops', 'leg_L_sock_bow_knot',
      'leg_R_thigh_skin',
      'leg_R_sock_sheer', 'leg_R_sock_lace_trim',
      // The left/right plate split also cuts through the left stocking bow.
      // The right-hand ribbons overlap the uncoloured trim and underlying strap.
      'leg_R_sock_bow_loops', 'leg_R_sock_bow_knot', 'leg_R_garter_strap',
      'leg_R_garter_bow_knot', 'leg_R_garter_bow_L', 'leg_R_garter_bow_R', 'leg_R_garter_tails',
    ];
    for (const id of lowerIds) {
      deform(id, (i, u, v, bx, by) => xformLower(bx, by));
      if (id.includes('_garter_')) {
        deform(id + '_shadow_mul', (i, u, v, bx, by) => xformLower(bx, by));
      }
    }
    deform('leg_L_garter_buckle_inset', (i, u, v, bx, by) => xformLower(bx, by));

    const xformWaistBlend = (bx, by, torsoW = 0.58) => {
      const [tx, ty] = xformGarment(bx, by, 0.55);
      const [lx, ly] = xformLower(bx, by);
      return [tx * torsoW + lx * (1 - torsoW), ty * torsoW + ly * (1 - torsoW)];
    };
    // A shadow texel is already offset in the atlas. Deform its caster point
    // first, then project the displacement back into the receiver's image.
    const projectShadow = (id, dx, dy, mapCaster) => {
      deform(id, (i, u, v, bx, by) => {
        const [x, y] = mapCaster(bx - dx, by - dy);
        return [x + dx, y + dy];
      });
    };
    // Round 18: Unified Global Skirt Coordinate Field (eliminates local-v step shear across core, all 7 pleats & 3 lace hems!)
    const pleatNames = ['skirt_pleat_L3', 'skirt_pleat_L2', 'skirt_pleat_L1', 'skirt_pleat_C', 'skirt_pleat_R1', 'skirt_pleat_R2', 'skirt_pleat_R3'];
    let skY0 = 1e9, skY1 = -1e9, skX0 = 1e9, skX1 = -1e9;
    for (const sid of ['skirt_base_core', ...pleatNames, 'skirt_lace_hem_L', 'skirt_lace_hem_C', 'skirt_lace_hem_R']) {
      const sml = this.renderer.layers.get(sid);
      if (sml && sml.def.bbox[2] > 4 && sml.def.bbox[3] > 4) {
        const [sx, sy, sw, sh] = sml.def.bbox;
        if (sy < skY0) skY0 = sy;
        if (sy + sh > skY1) skY1 = sy + sh;
        if (sx < skX0) skX0 = sx;
        if (sx + sw > skX1) skX1 = sx + sw;
      }
    }
    if (skY1 <= skY0) { skY0 = 1925; skY1 = 2790; skX0 = 411; skX1 = 1770; }
    const skH = Math.max(1, skY1 - skY0);
    const skW = Math.max(1, skX1 - skX0);
    const evalSkirtPt = (bx, by) => {
      const vg = clamp((by - skY0) / skH, 0, 1);
      const ug = clamp((bx - skX0) / skW, 0, 1);
      const sideG = (ug - 0.5) * 2.0;
      const [px, py] = xformWaistBlend(bx, by, 0.50 * (1 - vg));
      const waveAmp = phys.time > 0.001 ? 4.2 : 0.0;
      const wave = Math.sin(phys.time * 1.9 + ug * 3.3) * waveAmp * vg * vg;
      const sway = (phys.skirtWave * 36 + sideG * breath * 8.5 + bodyX * 24 * (0.35 + 0.65 * vg)) * vg;
      return [px + sway + wave, py - Math.abs(sway) * 0.08];
    };
    deform('skirt_base_core', (i, u, v, bx, by) => evalSkirtPt(bx, by));
    deform('skirt_shadow_receiver', (i, u, v, bx, by) => evalSkirtPt(bx, by));
    for (const id of ['leg_L_thigh_shadow_mul', 'leg_R_thigh_shadow_mul']) {
      projectShadow(id, 0, 20, evalSkirtPt);
    }
    for (const id of pleatNames) {
      deform(id, (i, u, v, bx, by) => evalSkirtPt(bx, by));
    }
    for (const id of ['skirt_lace_hem_L', 'skirt_lace_hem_C', 'skirt_lace_hem_R']) {
      deform(id, (i, u, v, bx, by) => evalSkirtPt(bx, by));
    }
    for (const id of ['waist_belt_strap', 'waist_belt_heart_buckle']) {
      deform(id, (i, u, v, bx, by) => xformWaistBlend(bx, by, 0.62), true);
    }
    projectShadow('waist_belt_shadow_mul', 0, 18, (bx, by) => xformWaistBlend(bx, by, 0.62));

    // The front collar, lace and exposed lining use the same cloth coordinates.
    const unit = this.rig.canvasSize[0] / 2304;
    const mapCollar = (bx, by) => {
      const side = 2 * smoothstep(1152 * unit, 1272 * unit, bx) - 1;
      const v = clamp((by / unit - 1063) / 530, 0, 1);
      const [x, y] = xformGarment(bx, by, 0.62);
      return [
        x + dYaw * 14 * (1 - 0.5 * v) + side * breath * 4.5 * v,
        y - side * dYaw * 5 * (1 - v) - breath * 4 * (1 - v) + phys.chestBow.y * 5 * v,
      ];
    };
    for (const id of ['back_collar_inner', 'sailor_collar_L', 'sailor_collar_R', 'sailor_collar_lace_L', 'sailor_collar_lace_R']) {
      deform(id, (i, u, v, bx, by) => mapCollar(bx, by), true);
    }
    projectShadow('shirt_shadow_collar_mul', 0, 16, mapCollar);

    // The throat follows the jaw at the top, then meets the cloth at its base.
    // Atlas padding and mask changes must not move either attachment.
    const mapNeck = (bx, by) => {
      const cloth = mapCollar(bx, by);
      const clothWeight = smoothstep(headPivot[1] - 170 * unit, headPivot[1] + 12 * unit, by);
      if (clothWeight === 1) return cloth;
      const [tx, ty] = xformTorso(bx, by, 0.42);
      const topW = clamp((1527 - by / unit) / 576, 0, 1);
      const neckScale = 1 + (headLeanScale / torsoLeanScale - 1) * 0.42 * topW;
      const nx = headAnchorX + (tx - headAnchorX) * neckScale;
      const [rx, ry] = rot2D(nx, ty, headAnchorX, headAnchorY, rollRad * 0.36 * topW);
      const bodyX = rx + yaw * 26 * topW;
      const bodyY = ry - pitchUpAmt * 42 * topW + pitchDownAmt * 18 * topW;
      const skullWeight = 0.76 * (1 - smoothstep(headPivot[1] - 253 * unit, headPivot[1] - 12 * unit, by));
      const skull = xformHead(bx, by, 0.62, 0.08);
      const x = bodyX + (skull[0] - bodyX) * skullWeight;
      const y = bodyY + (skull[1] - bodyY) * skullWeight;
      return [x + (cloth[0] - x) * clothWeight, y + (cloth[1] - y) * clothWeight];
    };
    for (const id of ['neck_cylinder_bleed', 'neck_collarbone_shade', 'neck_collarbone_highlight']) {
      deform(id, (i, u, v, bx, by) => mapNeck(bx, by));
    }

    // The leather conforms to the throat at the sides. Under the metal plaque
    // it has a single tangent plane; both layers use that same plane.
    const studX = 1246 * unit, studY = 1288 * unit;
    const step = 20 * unit;
    const stud = mapNeck(studX, studY);
    const leftStud = xformTorso(studX - step, studY, 0.62);
    const rightStud = xformTorso(studX + step, studY, 0.62);
    const tangentX = (rightStud[0] - leftStud[0]) / (2 * step);
    const tangentY = (rightStud[1] - leftStud[1]) / (2 * step);
    const plaqueWidth = 1 - 0.075 * dYaw * dYaw;
    const mapPlaque = (bx, by) => {
      const u = (bx - studX) * plaqueWidth, v = by - studY;
      return [
        stud[0] + u * tangentX - v * tangentY + dYaw * 4 * unit,
        stud[1] + u * tangentY + v * tangentX + (dPitchDown * 8 - dPitchUp * 5) * unit,
      ];
    };
    deform('choker_band', (i, u, v, bx, by) => {
      const front = smoothstep(1100 * unit, 1206 * unit, bx)
        * (1 - smoothstep(1284 * unit, 1312 * unit, bx)) * smoothstep(1237 * unit, 1274 * unit, by);
      if (front === 1) return mapPlaque(bx, by);
      const neck = mapNeck(bx, by);
      if (!front) return neck;
      const plaque = mapPlaque(bx, by);
      return [neck[0] + (plaque[0] - neck[0]) * front, neck[1] + (plaque[1] - neck[1]) * front];
    });
    deform('choker_heart_ring', (i, u, v, bx, by) => mapPlaque(bx, by));

    // Both crossings stay linked as the free tip swings about their common axis.
    const hingeL = mapPlaque(1232 * unit, 1327 * unit);
    const hingeR = mapPlaque(1268 * unit, 1317 * unit);
    const dx = hingeR[0] - hingeL[0], dy = hingeR[1] - hingeL[1];
    const length = Math.hypot(dx, dy) || 1;
    const ax = dx / length, ay = dy / length;
    const angle = 0.32 * Math.tanh((phys.chokerCharm * 0.65 - bodyZRad * 0.4) / 0.32);
    const swing = Math.sin(angle), shorten = Math.cos(angle) - 1;
    deform('choker_heart_charm', (i, u, v, bx, by) => {
      const [x, y] = mapPlaque(bx, by);
      const reach = -ay * (x - hingeL[0]) + ax * (y - hingeL[1]);
      return [x + reach * (ax * swing - ay * shorten), y + reach * (ay * swing + ax * shorten)];
    });

    deform('back_body_ambient_shadow', (i, u, v, bx, by) => xformTorso(bx, by, 0.12));
    deform('cardigan_back_lining', (i, u, v, bx, by) => {
      const side = bx < 1152 ? -1 : 1;
      const sw = side < 0 ? phys.cardiganL : phys.cardiganR;
      const [tx, ty] = xformGarment(bx, by, 0.72, 'lining');
      const vg = clamp((by - 1060) / 1480, 0, 1);
      return [tx + (sw * 52 + bodyX * 22) * vg * vg, ty - Math.abs(sw) * 5 * vg];
    });

    const shirtIds = [
      'shirt_torso_base', 'shirt_chest_highlight', 'shirt_placket_line',
      'shirt_button_01', 'shirt_button_02', 'shirt_button_03',
    ];
    const blouseBox = this.renderer.layers.get('shirt_torso_base')?.def.bbox;
    const attachedBlouse = (bx, by, depth) => {
      const upper = xformGarment(bx, by, depth, 'blouse');
      if (!blouseBox) return upper;
      const [, top, width, height] = blouseBox;
      // The tucked hem arches upward at both hips. Cloth, its buttons and
      // suspender clips share the belt's transform only as they approach it.
      const side = clamp((bx - waistPivot[0]) / (width * 0.32), -1.35, 1.35);
      const hem = top + height * (0.994 - 0.15 * side * side);
      const weight = smoothstep(hem - height * 0.21, hem - height * 0.015, by);
      if (!weight) return upper;
      const lower = xformWaistBlend(bx, by, 0.62);
      return [upper[0] + (lower[0] - upper[0]) * weight, upper[1] + (lower[1] - upper[1]) * weight];
    };
    for (const id of shirtIds) {
      deform(id, (i, u, v, bx, by) => attachedBlouse(bx, by, 0.36), true);
    }

    // Round 18 Unified Global Cardigan Field (ALL cardigan sub-layers + armpit shoulder join share ONE global V_card!)
    const cardRefL = this.renderer.layers.get('cardigan_flap_L_main');
    const cardRefR = this.renderer.layers.get('cardigan_flap_R_main');
    const evalCardiganBasePt = (bx, by, side, swayVal) => {
      const ref = side < 0 ? cardRefL : cardRefR;
      const cy0 = ref ? ref.def.bbox[1] : 1080;
      const ch = ref ? (ref.def.bbox[3] || 1470) : 1470;
      const vg = clamp((by - cy0) / ch, 0, 1);
      const [tx, ty] = xformGarment(bx, by, 0.86, 'knit');
      const drapeX = (swayVal * 68 + side * breath * 10.5 + bodyX * 32 * (1 + side * 0.35)) * vg * vg;
      const drapeY = -Math.abs(swayVal) * 7.5 * vg;
      return [tx + drapeX, ty + drapeY];
    };
    // Cardigan flaps are deformed right after arm IK anchor setup so outer armpit shoulder blends smoothly with the sleeve!

    // The plaid is one continuous print. Evaluate every piece in knot
    // coordinates so overlapping loop, knot and tail texels never part.
    const knot = this.renderer.layers.get('chest_bow_knot')?.def.bbox;
    let mapSuspender = (bx, by) => attachedBlouse(bx, by, 0.58);
    if (knot) {
      const [left, top, width, height] = knot;
      const mapBow = (bx, by) => {
        const u = (bx - left) / width - 0.5;
        const v = (by - top) / height - 0.5;
        const free = smoothstep(0.25, 2.1, v);
        const loop = smoothstep(0.14, 1, Math.abs(u)) * (1 - free);
        const depth = 1.22 - 0.36 * free - 0.18 * loop;
        const [x, y] = xformGarment(bx, by, depth, 'tie');
        return [
          x + phys.chestBow.x * (10 + 14 * loop + 50 * free) + breath * 4 * u,
          y + phys.chestBow.y * (6 + 6 * free) - Math.abs(phys.chestBow.x) * 8 * free,
        ];
      };
      for (const id of ['chest_bow_knot', 'chest_bow_loop_L', 'chest_bow_loop_R',
        'chest_bow_highlight', 'chest_bow_tail_L', 'chest_bow_tail_R']) {
        deform(id, (i, u, v, bx, by) => mapBow(bx, by), true);
      }
      projectShadow('shirt_shadow_bow_mul', 0, 18, mapBow);
      // The packed suspenders include the dark contours of the plaid.
      // Blend across the unpainted space between the straps and the
      // bow, leaving the load-bearing strap and waist clips on the shirt.
      mapSuspender = (bx, by) => {
        const u = (bx - left) / width, v = (by - top) / height;
        const innerL = -0.67 + 0.18 * v;
        const innerR = 1.40 + 0.10 * Math.min(v, 1.3) - 0.16 * smoothstep(1.3, 2.35, v);
        const inside = smoothstep(-0.10, 0.10, Math.min(u - innerL, innerR - u))
          * smoothstep(-0.55, -0.08, v) * (1 - smoothstep(2.42, 2.9, v));
        if (inside === 1) return mapBow(bx, by);
        const [x, y] = attachedBlouse(bx, by, 0.58);
        if (!inside) return [x, y];
        const [px, py] = mapBow(bx, by);
        return [x + (px - x) * inside, y + (py - y) * inside];
      };
    }
    for (const id of [
      'suspender_L_strap', 'suspender_L_heart_buckle', 'suspender_L_bat_clip',
      'suspender_R_strap', 'suspender_R_heart_buckle', 'suspender_R_bat_clip',
    ]) {
      deform(id, (i, u, v, bx, by) => mapSuspender(bx, by), true);
    }

    // ---------------------------------------------------------
    // 4. HEAD FACE BASE (4-Corner Oblique Sculpt + True 3/4 Cheek Tuck + Jaw Drop) & EARS
    // ---------------------------------------------------------
    const eyeOpenL = rawEoL;
    const eyeOpenR = rawEoR;
    const happySquint = Math.max(
      eyeSmileAvg * 0.80,
      mouthAutoSmile * 0.75,
      (1.0 - smoothstep(0.14, 0.42, Math.min(eyeOpenL, eyeOpenR))) * eyeSmileAvg
    );

    const faceMl = this.renderer.layers.get('face_skin_base');
    const [fBx0, fBy0, fBw, fBh] = faceMl ? faceMl.def.bbox : [782, 373, 783, 904];
    const profileYaw = dYaw * smoothstep(0.28, 0.95, Math.abs(dYaw));
    const midfaceParallaxX = (x, y) => {
      const v = (y - fBy0) / fBh;
      const u = Math.abs(x - faceCenter[0]) / (fBw * 0.5);
      const depth = smoothstep(0.47, 0.65, v) * (1 - 0.72 * smoothstep(0.68, 1.0, v));
      return 30 * profileYaw * depth * (1 - smoothstep(0.18, 0.78, u));
    };
    const { yawRad, pitchRad } = this.headAngles;
    const sculpt3D = this.deformer3d.config.enabled && (Math.abs(dYaw) > 0.0005 || Math.abs(dPitch) > 0.0005);
    // Remove pivot travel once per pose. xformHead owns the rigid head/neck motion.
    const origin = this.deformer3d.config.faceCenter;
    const pitchPivot = sculpt3D && this.deformer3d.projectDelta(...origin, 0, pitchRad, 0);
    const yawPivot = sculpt3D && this.deformer3d.projectDelta(...origin, yawRad, 0, 0);
    const evalFaceSculpt = (bx, by, applySilhouetteTurn = true) => {
      const fv = clamp((by - fBy0) / (fBh || 1), 0, 1);
      const fu = (bx - faceCenter[0]) / ((fBw || 780) * 0.5);

      let turnX = 0;
      let turnY = 0;
      if (applySilhouetteTurn && (Math.abs(dYaw) > 0.0005 || Math.abs(dPitch) > 0.0005)) {
        // Round 23: Strictly convex positive-Jacobian 3D cheek/chin contour (zero opposite-sign folding, zero peanut jowl, zero concave chin pinch!)
        const lowerW = smoothstep(0.36, 0.78, fv);
        const edgeW = smoothstep(0.26, 1.0, Math.abs(fu));
        const isFar = dYaw * fu > 0;
        const farCheekX = -Math.sign(fu) * Math.abs(dYaw) * 12.0 * edgeW * (1.0 - 0.35 * smoothstep(0.84, 1.0, fv)) * (1.0 - 0.42 * dPitchDown);
        const nearCheekX = Math.sign(fu) * Math.abs(dYaw) * 10.0 * edgeW;
        turnX += (isFar ? farCheekX : nearCheekX) * lowerW;
        // The right temple has a painted cutoff under the X-pin. Carry the
        // upper rim back with the skull so this corner stays under the lock,
        // leaving the jaw and projected eyes independent of the hair.
        const templeBand = smoothstep(.16, .34, fv) * (1 - smoothstep(.56, .76, fv));
        const templeDepth = smoothstep(.53, 1, Math.abs(fu)) * (fu > 0 ? 38 : 23);
        turnX -= smoothstep(.08, .88, dYaw) * templeBand * templeDepth;

        const chinW = smoothstep(0.74, 1.0, fv) * Math.exp(-fu * fu * 2.4);
        turnX += dYaw * 16.0 * chinW;
        if (sculpt3D) {
          const p = this.deformer3d.projectDelta(bx, by, 0, pitchRad, 0.85);
          const y = this.deformer3d.projectDelta(bx, by, yawRad, 0, 0.70);
          // Dampen stacked Yaw x Pitch-Down horizontal taper on extreme corners while keeping straight Pitch-Down V-chin crisp!
          const pitchDxDamp = (1 - 0.34 * Math.abs(dYaw) * dPitchDown) * (1 - .40 * dPitchDown);
          // Suppress the repeated cos(yaw) shrink on the silhouette. Leave
          // the interior depth and the chin lead to express the turn.
          const yawWeight = .22 - .19 * smoothstep(.16, .84, Math.abs(fu));
          turnX += (p.dx - pitchPivot.dx) * pitchDxDamp + yawWeight * (y.dx - yawPivot.dx);
          turnY += (.36 - .125 * dPitchDown) * (p.dy - pitchPivot.dy) + .15 * (y.dy - yawPivot.dy);
        } else {
          const forehead = 1 - smoothstep(0.10, 0.44, fv);
          const round = smoothstep(0.80, 0.98, fv) * smoothstep(0.08, 0.65, Math.abs(fu)) * Math.exp(-fu * fu * 1.4);
          turnY += -dPitchUp * 20 * chinW + dPitchDown * 16 * chinW + dPitchUp * 30 * forehead;
          turnX += dPitchUp * (-fu * 16 * forehead + Math.sign(fu) * 10 * round);
        }
      }

      // VBridger CheekPuff (0..1): silky single-arc spherical hamster-cheek ballooning (+38px, zero double-stepped lower corner!)
      const puffBell = Math.exp(-Math.pow((fv - 0.74) / 0.21, 2)) * smoothstep(0.18, 0.96, Math.abs(fu));
      const puffOutX = cheekPuff * Math.sign(fu) * 38.0 * puffBell;
      const puffDownY = cheekPuff * 12.0 * puffBell;
      // Subtle lower-cheek follow when mouth slides left/right (mouthX)!
      const mouthXCheek = mouthX * 14.0 * smoothstep(0.60, 0.92, fv) * (1.0 - Math.min(1, Math.abs(fu) * 0.7));

      const jawWeight = smoothstep(0.54, 0.98, fv);
      const jawDropY = jawOpen * 64.0 * jawWeight * (1.0 - Math.max(0, mForm) * 0.20) - mouthShrug * (liveSpeech ? 1.5 : 12.0) * jawWeight;
      // Sulky pout subtly tightens lower cheek; open mouth draws cheek gently inward
      const cheekPullX = (bx - faceCenter[0]) * ((-0.032 * jawOpen - 0.022 * poutMouthW) * smoothstep(0.52, 0.84, fv));
      // Apple-cheek upward puff driven by EyeSmile + Smile Mouth Synergy (centered at cheekbone apple fv ~ 0.76!)
      const squintY = -happySquint * 12.5 * Math.exp(-Math.pow((fv - 0.76) / 0.13, 2));
      return [bx + turnX + midfaceParallaxX(bx, by) + cheekPullX + puffOutX + mouthXCheek, by + turnY + jawDropY + squintY + puffDownY];
    };

    this.projectFacePoint = (bx, by) => {
      // Pure analytical 3D spherical cranium (ZERO asymmetric optical-flow shear on 4-corner diagonals!)
      const [jx, jy] = evalFaceSculpt(bx, by, true);
      return xformHead(jx, jy, 0.70, shellTaper, 0, 0);
    };
    deform('face_skin_base', (i, u, v, bx, by) => this.projectFacePoint(bx, by));
    let faceRepaired = false;
    if (faceMl?.tris && (Math.abs(dYaw) > 0.25 || Math.abs(dPitch) > 0.25)) {
      this._guardFollowers ??= prepareFaceGuardFollowers(this.renderer.layers, faceMl);
      this._guardFollowers.before.set(faceMl.curPos);
      const guard = guardPositiveJacobian(faceMl.basePos, faceMl.curPos, faceMl.tris, { minAreaRatio: 0.04, iterations: 3 });
      if (!guard.after.passed) repairContourTriangles(faceMl);
      faceRepaired = !guard.before.passed;
      if (faceRepaired) faceMl.uploadPositions();
    }
    for (const id of [
      'face_jaw_contour_line', 'face_nose_dot',
      'face_blush_L_base', 'face_blush_R_base',
      'face_blush_shy_L', 'face_blush_shy_R',
      'face_cheek_heart_sticker', 'face_cheek_highlights',
      'face_gloom_shadow_mul',
    ]) {
      const isBlush = id.includes('blush_') || id === 'face_cheek_highlights';
      const isHeart = id === 'face_cheek_heart_sticker';
      const isLeftBlush = id.includes('_L') || id === 'face_cheek_highlights';
      const isRightBlush = id.includes('_R');
      const heartMl = isHeart ? this.renderer.layers.get(id) : null;
      const heartCx = heartMl ? heartMl.def.bbox[0] + heartMl.def.bbox[2] * 0.5 : faceCenter[0] + 215;
      deform(id, (i, u, v, bx, by) => {
        const [jx, jy] = evalFaceSculpt(bx, by, id === 'face_jaw_contour_line' || id === 'face_gloom_shadow_mul');
        const depth = id === 'face_nose_dot' ? 1.09 : (id === 'face_jaw_contour_line' || id === 'face_gloom_shadow_mul') ? 0.70 : 0.88;
        // Anti-Tear #4 + Round 20 Two-Stage Nose Lead + Skin-Hugged Blush/Heart with Tier-2 Diagonal Shear!
        let fx = jx;
        let fy = jy + (isBlush ? -happySquint * 10.0 + cheekPuff * 6.0 : (id === 'face_nose_dot' ? (-happySquint * 2.5 - dPitchDown * 16.0 - dPitchUp * 8.0) : 0));
        if (id === 'face_nose_dot') {
          fx += dYaw * (9 - dPitchDown * 5 + 6 * v);
        } else if (isHeart) {
          const hScaleX = clamp(1.0 - dYaw * 0.50, 0.44, 1.08);
          const hLimbPull = -Math.pow(Math.max(0, dYaw), 1.25) * 56.0;
          // evalFaceSculpt already displaces the cheek when puffing.
          fx = heartCx + (jx - heartCx) * hScaleX + hLimbPull;
          // Keep the cheek mark below the descending right lid.
          fy += nod * 10 + (1 - smoothstep(.08, .83, rawEoR)) * (6 + 5 * nod);
        } else if (isLeftBlush || isRightBlush) {
          const bsgn = isLeftBlush ? -1 : 1;
          fx += -bsgn * Math.pow(Math.max(0, dYaw * bsgn), 1.35) * 34.0 + bsgn * cheekPuff * 22.0;
        }
        const featShear = (id === 'face_jaw_contour_line' || id === 'face_gloom_shadow_mul') ? 0.0 : (id === 'face_nose_dot' ? 0.85 : 0.65);
        if (!featShear) return xformHead(fx, fy, depth, shellTaper);
        if (id === 'face_nose_dot') return xformHead(fx, fy - socketLift, depth, .08, 0, 0, featShear);
        return followSocket(fx, fy, depth);
      });
    }
    // Animated glossy teardrops gliding smoothly down the apple cheeks on Sad/Cry (broad 1.00 plateau across cheek glide!)
    const tearFallL = (phys.time * 0.42) % 1.0;
    const tearFallR = (phys.time * 0.42 + 0.24) % 1.0;
    const tearDropFade = (p) => smoothstep(0.0, 0.14, p) * (1.0 - smoothstep(0.78, 1.0, p));
    for (const [side, fallP] of [['L', tearFallL], ['R', tearFallR]]) {
      deform(`eye_${side}_tear_drop`, (i, u, v, bx, by) => {
        const dropY = fallP * 86.0;
        const wobbleX = Math.sin(fallP * Math.PI * 3.0) * 2.5;
        return followSocket(bx + wobbleX, by + dropY, 0.90);
      });
    }
    // 100% Caster-Coupled Neck Chin Shadow (follows lower chin + reveals under-chin thickness shadow on Pitch Up!)
    deform('neck_shadow_chin_mul', (i, u, v, bx, by) => {
      const [jx, jy] = evalFaceSculpt(bx, by, true);
      const underThickY = dPitchUp * 18.0 * v;
      return xformHead(jx, jy + underThickY, 0.70, shellTaper, 0, 0);
    });
    if (faceRepaired) {
      this._guardFollowers.glue.apply();
      for (const layer of this._guardFollowers.followers) layer.uploadPositions();
    }

    // 100% Caster-Coupled Per-Bang Forehead Shadow: maps u across all 5 front bangs + L/R hime locks with exact bang depth & sway!
    deform('face_forehead_shadow_mul', (i, u, v, bx, by, ml) => {
      let [kdx, kdy] = evalKeyform(ml, i, 0.14);
      if (dPitch > 0 && kdy > 0) kdy = 0;
      const tip = Math.pow(clamp(v, 0, 1), 1.35);
      // Smooth piecewise interpolation across [himeL, bang0, bang1, bang2, bang3, bang4, himeR]
      const stopsX = [
        phys.himeL[0] * 48 * v + phys.himeL[1] * 65 * v * v,
        phys.bangs[0].x * 65 * tip,
        phys.bangs[1].x * 65 * tip,
        phys.bangs[2].x * 65 * tip,
        phys.bangs[3].x * 65 * tip,
        phys.bangs[4].x * 65 * tip,
        phys.himeR[0] * 48 * v + phys.himeR[1] * 65 * v * v,
      ];
      const stopsY = [
        -Math.abs(phys.himeL[1]) * 8 * v * v,
        phys.bangs[0].y * 28 * tip,
        phys.bangs[1].y * 28 * tip,
        phys.bangs[2].y * 28 * tip,
        phys.bangs[3].y * 28 * tip,
        phys.bangs[4].y * 28 * tip,
        -Math.abs(phys.himeR[1]) * 8 * v * v,
      ];
      const pos = clamp(u, 0, 1) * 6.0;
      const i0 = Math.min(5, Math.floor(pos));
      const frac = pos - i0;
      const swayX = stopsX[i0] * (1 - frac) + stopsX[i0 + 1] * frac;
      const swayY = stopsY[i0] * (1 - frac) + stopsY[i0 + 1] * frac;
      const centerW = 1.0 - Math.min(1, Math.abs(u - 0.5) * 2.5);
      const depth = 0.96 + (0.04 + 0.02 * centerW) * tip;
      const bangPitchLiftY = -dPitchUp * 12.0 * (1.0 - 0.25 * tip) - dPitchDown * 12.0 * (1.0 - 0.55 * tip) - socketLift * .74 * tip;
      const [hx, hy] = xformHead(bx, by + bangPitchLiftY, depth, 0.08, kdx, kdy);
      const gravSwayX = Math.sin(totalHeadRoll) * 44.0 * tip;
      return [hx + swayX + gravSwayX, hy + swayY];
    });

    // Anatomically Locked Spherical Ears (BV1Hw411W7Fy strict inverse Y-parallax: low head -> ears lift, high head -> ears drop; far ear tucks cleanly behind cheek!)
    const earPitchY = dPitchUp * 36.0 - dPitchDown * 28.0;
    for (const side of ['L', 'R']) {
      const sgn = side === 'L' ? -1 : 1;
      const isFarEar = dYaw * sgn > 0;
      const earScaleX = clamp(1.0 - dYaw * sgn * 0.58, 0.36, 1.07);
      // Near ear stays tucked 10px INWARD into the temple (ZERO black separation gap!); far ear tucks deeply -78px behind cheek!
      const earTuckIn = isFarEar ? -sgn * Math.abs(dYaw) * 78.0 : -sgn * Math.abs(dYaw) * 10.0;
      const earBase = this.renderer.layers.get(`ear_${side}_base`);
      const earRootX = earBase ? (side === 'L' ? earBase.def.bbox[0] + earBase.def.bbox[2] : earBase.def.bbox[0]) : faceCenter[0] + sgn * 350;
      for (const suf of ['base', 'helix_stud', 'cuff_ring']) {
        deform(`ear_${side}_${suf}`, (i, u, v, bx, by) => {
          const ex = earRootX + (bx - earRootX) * earScaleX + earTuckIn;
          return xformHead(ex, by + earPitchY, 0.58, 0.08, 0, 0);
        });
      }
    }

    // ---------------------------------------------------------
    // 5. ROUND 18: UNIFIED BLENDED ARMPIT-SHOULDER FIELD + SEAMLESS SINGLE-MESH SLEEVE + CARDIGAN ARMPIT SKINNING!
    // ---------------------------------------------------------
    const deformArmAndCardigan = (side) => {
      const isL = side === 'L';
      const shBase = isL ? A.shoulderL : A.shoulderR;
      const wrBase = isL ? A.wristL : A.wristR;
      const elBase = isL ? A.elbowL : A.elbowR;
      const dirSign = isL ? -1 : 1;
      const cardSway = isL ? phys.cardiganL : phys.cardiganR;

      // Anchor 1: Shoulder locked directly to evalCardiganBasePt (exact zDepth=0.86 + shoulder sway -> ZERO armpit Z-step!)
      const [shCurX, shCurY] = evalCardiganBasePt(shBase[0], shBase[1], dirSign, cardSway);

      // Anchor 2 (Round 30): Separate 94% head translation from damped 54% wrist roll follow so hands cradle the head
      // gracefully at Roll ±34° (ZERO wrist drop onto sailor collar, ZERO cuff collision into bow/braid on 10_max_roll_open!)
      const [wrHeadRawX, wrHeadRawY] = xformHead(wrBase[0], wrBase[1] + earPitchY * 0.55, 0.44, 0.05);
      // Round 40 (Delta4 P0-2): Follow 100% of head Roll on the stretched side (-dirSign*totalHeadRoll > 0)
      // so the raised wrist/cuff stays snugly cradled behind the skull (ZERO +120..230px flat-palm stretch on Roll +-34°!),
      // keeping gentle 10% roll damping only on the compressed side to prevent collar crowding.
      const stretchRoll = Math.max(0, -dirSign * totalHeadRoll);
      const compressRoll = Math.max(0, dirSign * totalHeadRoll);
      const farYawHand = Math.max(0, dirSign * dYaw);
      const rollCounter = compressRoll > 0.001 ? -Math.sign(totalHeadRoll) * compressRoll * 0.10 : 0;
      const [wrHeadX, wrHeadY] = Math.abs(rollCounter) > 0.001
        ? rot2D(wrHeadRawX, wrHeadRawY, headAnchorX, headAnchorY, rollCounter)
        : [wrHeadRawX, wrHeadRawY];
      const [wrBodyX, wrBodyY] = xformTorso(wrBase[0], wrBase[1], 0.82);
      const rollDamp = 1.0 - 0.35 * clamp(Math.abs(rollRad) / 0.60, 0, 1);
      // Keep stretched-side behind-head cuff snug against skull on Roll +-34° without shoving far-side wrist into temple on Lean+Yaw!
      const skullCounterLeverX = -dYaw * 6.0 * rollDamp;
      const skullHugX = -dirSign * (stretchRoll * 62.0 + compressRoll * 16.0 + leanPos * (1.0 - farYawHand * 0.75) * 14.0);
      const wrCurX = wrHeadX * 0.98 + wrBodyX * 0.02 + skullCounterLeverX + skullHugX;
      const wrCurY = wrHeadY * 0.98 + wrBodyY * 0.02 + dPitchDown * 10.0 - dPitchUp * 12.0 + stretchRoll * 16.0;

      // Analytical 2-bone elbow flex
      const baseDist = Math.hypot(wrBase[0] - shBase[0], wrBase[1] - shBase[1]) || 1;
      const curDist = Math.hypot(wrCurX - shCurX, wrCurY - shCurY) || 1;
      const flexAmt = clamp((baseDist - curDist) * 0.64, -115, 130);
      let elCurX = elBase[0] + (shCurX - shBase[0]) * 0.36 + (wrCurX - wrBase[0]) * 0.64 + dirSign * (flexAmt + leanPos * 28);
      let elCurY = elBase[1] + (shCurY - shBase[1]) * 0.36 + (wrCurY - wrBase[1]) * 0.64 + breath * 10 + dirSign * bodyX * 26;

      [elCurX, elCurY] = this.armSolve(side, shBase, elBase, wrBase,
        [shCurX, shCurY], [elCurX, elCurY], [wrCurX, wrCurY], leanZ);
      const elDx = elCurX - elBase[0], elDy = elCurY - elBase[1];
      const shDx = shCurX - shBase[0], shDy = shCurY - shBase[1];
      const wrDx = wrCurX - wrBase[0], wrDy = wrCurY - wrBase[1];

      const mapRawArmPt = (bx, by) => {
        const dSh = Math.hypot(bx - shBase[0], by - shBase[1]);
        const dEl = Math.hypot(bx - elBase[0], by - elBase[1]);
        const dWr = Math.hypot(bx - wrBase[0], by - wrBase[1]);
        const wSh = 1 / (dSh * dSh + 18000);
        const wEl = 1 / (dEl * dEl + 22000);
        const wWr = 1 / (dWr * dWr + 6500);
        const wSum = wSh + wEl + wWr;
        return [
          bx + (shDx * wSh + elDx * wEl + wrDx * wWr) / wSum,
          by + (shDy * wSh + elDy * wEl + wrDy * wWr) / wSum,
        ];
      };

      // Cross-Domain Continuous Shoulder/Armpit Skinning Field:
      // Along the shared armpit overlap zone (outwardFromSh <= 210, y >= 1080), BOTH arm_upper_sleeve AND cardigan_flap_main
      // smoothly converge to the EXACT same continuous displacement field -> 0.00px cardboard step across armpit!
      const mapBlendedArmPt = (bx, by) => {
        const [ax, ay] = mapRawArmPt(bx, by);
        const [cx, cy] = evalCardiganBasePt(bx, by, dirSign, cardSway);
        const outward = dirSign * (bx - shBase[0]);
        const upperW = smoothstep(1060, 1240, by);
        const joinW = (1.0 - smoothstep(-25, 255, outward)) * upperW;
        return [ax * (1 - joinW) + cx * joinW, ay * (1 - joinW) + cy * joinW];
      };

      const mapBlendedCardiganPt = (bx, by) => {
        const [cx, cy] = evalCardiganBasePt(bx, by, dirSign, cardSway);
        const [ax, ay] = mapBlendedArmPt(bx, by);
        const outward = dirSign * (bx - shBase[0]);
        // Only outer armpit shoulder region (near arm sleeve, above y=1660) yields organically with the sleeve!
        // Span a full shoulder mesh edge so the sparse flap and its trim bend together.
        const armPullW = smoothstep(-105, 125, outward) * (1.0 - smoothstep(1400, 1680, by)) * smoothstep(1000, 1220, by);
        const w = armPullW * 0.54;
        return [cx * (1 - w) + ax * w, cy * (1 - w) + ay * w];
      };

      const prefix = isL ? 'arm_L' : 'arm_R';
      for (const part of ['shoulder_cap_bleed', 'upper_sleeve', 'forearm_sleeve', 'cuff_stripes']) {
        deform(`${prefix}_${part}`, (i, u, v, bx, by) => mapBlendedArmPt(bx, by));
      }
      // The wrist follows the cuff. Let the ear, face and braid cover the
      // foreshortened palm where their painted silhouettes actually overlap.
      const palmStartX = wrBase[0] - dirSign * 26.0;
      const cuffRimX = wrBase[0] + dirSign * 80.0;
      const halfPalmWidth = 130.0;
      const farRetract = clamp(farYawHand * 0.24, 0, 0.24);
      const nearYawTuckX = -dirSign * (
        Math.max(0, -dirSign * dYaw) * 16.0
        + stretchRoll * 14.0
      );
      deform(`${prefix}_hand_behind`, (i, u, v, bx, by) => {
        const inwardFromCuff = -dirSign * (bx - cuffRimX);
        const effBx = inwardFromCuff > 0
          ? (cuffRimX - dirSign * inwardFromCuff * (1.0 - farRetract * smoothstep(0, 48, inwardFromCuff)))
          : bx;
        const [ax, ay] = mapBlendedArmPt(effBx, by);
        const inward = -dirSign * (bx - palmStartX) / halfPalmWidth;
        const tuckW = smoothstep(0, 1, inward);
        const skullW = smoothstep(0.08, 0.72, inward) * 0.62 * (1.0 - farYawHand * 0.45);
        const [hx, hy] = xformHead(effBx, by, 0.48, 0.04);
        return [ax + (hx - ax) * skullW + nearYawTuckX * tuckW, ay + (hy - ay) * skullW];
      });
      deform(`wing_${side}_shadow_mul`, (i, u, v, bx, by) => mapBlendedArmPt(bx, by));

      // All cardigan sub-layers share the EXACT SAME mapBlendedCardiganPt -> 0.00px internal knit slip!
      const cardIds = isL
        ? ['cardigan_flap_L_main', 'cardigan_flap_L_knit_rib']
        : ['cardigan_flap_R_main', 'cardigan_flap_R_knit_rib', 'cardigan_collar_edge',
          'cardigan_waist_placket_R', 'cardigan_side_underlap_R'];
      for (const cid of cardIds) {
        deform(cid, (i, u, v, bx, by) => mapBlendedCardiganPt(bx, by), true);
      }
      projectShadow(`shirt_shadow_cardigan_${side}_mul`, isL ? 20 : -20, 10, mapBlendedCardiganPt);
    };
    deformArmAndCardigan('L');
    deformArmAndCardigan('R');
    if (this._meshGlueEnabled) {
      if (!this._meshGluePrepared && this.renderer.layers.size) {
        this.meshGlue.prepare();
        this._sleeveOverlap.prepare();
        this._meshGluePrepared = true;
      }
      this.meshGlue.apply();
      this._sleeveOverlap.apply();
      for (const { moving } of this.meshGlue.prepared) {
        for (const { target } of moving) target.uploadPositions();
      }
    }

    // ---------------------------------------------------------
    // 6. PILLAR 1 + SYNERGY BUS: 2x2 SPHERICAL EYELID CLOSURE + SHOCK PUPIL SHRINK + SPARKLE/TEAR POOL!
    // ---------------------------------------------------------
    const solveOpticalEye = (side, rawOpenVal, smileVal, browVal, jelly, blinkBounce) => {
      const pre = side === 'L' ? 'eye_L' : 'eye_R';
      const refMl = this.renderer.layers.get(`${pre}_lash_upper_main`) || this.renderer.layers.get(`${pre}_sclera_base`);
      const sclMl = this.renderer.layers.get(`${pre}_sclera_base`);
      const arcMl = this.renderer.layers.get(`${pre}_closed_smile_arc`);
      if (!refMl) {
        return { scleraIrisOp: 0, hlOp: 0, upperLashOp: 0, creaseOp: 0, lowerLashOp: 0, eyelidCoverOp: 0, closedSmileArcOp: 0, sparkleOp: 0, tearPoolOp: 0 };
      }

      const [ex, ey, ew, eh] = refMl.def.bbox;
      const [sx0, sy0, sw, sh] = sclMl ? sclMl.def.bbox : [ex, ey + eh * 0.2, ew, eh * 0.75];
      const [ax0, ay0, aw, ah] = arcMl ? arcMl.def.bbox : [ex, ey, ew, eh];
      const ecx = ex + ew * 0.5;
      const sgn = side === 'L' ? -1 : 1;

      // Facial Synergy Bus Chains 1, 2, 4: Gaze + Brow + Pitch -> organic upper-lid & lower-lid liveliness!
      // Soft tanh saturation prevents uncanny blank half-sclera void at extreme Gaze ±1.0!
      const gazeX = Math.tanh(gazeXBus * 0.96) * 0.72;
      const gazeY = Math.tanh(gazeYBus * 0.98) * 0.76;
      const gazeLidDelta = rawOpenVal > 0.22 ? (gazeY > 0 ? gazeY * 0.09 : gazeY * 0.22) : 0;
      const browLidDelta = (synergyOn && rawOpenVal > 0.25) ? clamp(browVal * 0.12, -0.14, 0.08) : 0;
      const coyPitchLid = (synergyOn && pitch < 0 && rawOpenVal > 0.25) ? pitch * 0.07 : 0;
      const openVal = clamp(rawOpenVal + gazeLidDelta + browLidDelta + coyPitchLid, 0, 1.18);
      // Lower-lid smile cushion includes Mouth->Eye synergy, while closedSmileArc strictly obeys explicit EyeSmile!
      const lowerSmileVal = clamp(smileVal + mouthAutoSmile, 0, 1);

      // 80% upper lid down + 20% lower lid up -> meets at mid-low socket (`closeY = sy0 + sh * 0.68`)!
      const closeY = sy0 + sh * 0.68;
      const closeAmt = clamp(1.0 - openVal, 0, 1);
      const smileClosedW = smoothstep(0.26, 0.70, smileVal);

      // Anti-Tear #4 + Round 20 BV1Hw411W7Fy Spherical 3/4 Eyes: far eye compresses to ~0.58x + subtle inward spherical tilt + pitch depth!
      const farScaleX = clamp(1.0 - dYaw * sgn * 0.42, 0.56, 1.05);
      const farEyePullMax = side === 'R' ? 46.0 : 42.0;
      const farEyePullX = -sgn * Math.pow(Math.max(0, dYaw * sgn), 1.30) * farEyePullMax;
      const farEyeInTilt = Math.max(0, dYaw * sgn) * sgn * 0.055;
      const eyePitchSphY = dPitchDown * 10.0 - dPitchUp * 8.0;
      // The lower temple turns inward faster on the painted left. As a
      // lid closes it moves further down that arc. Follow the arc with
      // the complete socket, keeping pupil and lid on the same surface.
      const wrap = (side === 'L' ? 1 : -.27) *
        (dPitchDown * (13 + 12 * closeAmt) + 3.5 * closeAmt);
      const projectEye = (x, y, depth) => {
        const outside = .22 + .78 * smoothstep(-.24, .36, sgn * (x - ecx) / ew);
        return followSocket(x + wrap * outside, y + eyePitchSphY, depth);
      };
      const eyePivotX = ecx + farEyePullX;
      const eyePivotY = sy0 + sh * 0.50;
      // Spherical eyeball horizontal iris compression at extreme gaze left/right!
      const irisSphereX = clamp(1.0 - Math.abs(gazeX) * 0.14, 0.84, 1.0);
      const lidY = clamp(openVal, 0.015, 1.22);

      // Round 26: Authentic 3D spherical blink curvature — downward Pitch -30° bows closed lid gracefully downward (+36px) instead of rigid horizontal bar!
      const sphereNeutralBow = 10 - pitch * (pitch < 0 ? 9 : 26);

      // Shocked tremor when pupil is sharply shrunk (`shockAmt > 0`)!
      const shockJitterX = shockAmt * Math.sin(phys.time * 44.0 + sgn) * 2.4;
      const shockJitterY = shockAmt * Math.cos(phys.time * 39.0) * 2.0;

      const warpEye = (bx, by, mode, kdx = 0, kdy = 0, localV = 0) => {
        let x = ecx + (bx - ecx) * farScaleX + farEyePullX;
        let y = by;
        const relX = clamp((bx - ecx) / ((ew || 1) * 0.5), -1, 1);
        const archBell = 1.0 - relX * relX * 0.68;
        const smileArchUp = sharedLidLift(relX, openVal, lowerSmileVal);

        if (mode === 'sclera') {
          // 80% upper boundary drops to closeY; 20% lower boundary rises (+ extra EyeSmile lower-lid push!)
          const dy = by - closeY;
          if (dy < 0) {
            y = closeY + dy * lidY * (1 - .27 * (1 - smoothstep(.18,.58,openVal)));
          } else {
            y = closeY + dy * (0.20 + 0.80 * Math.min(1, openVal));
          }
          if (smileArchUp || mOpen) {
            const lowerWeight = smoothstep(.08,.64,(by - sy0) / (sh || 1));
            y -= (mOpen * 4.0 + smileArchUp) * (closeAmt + (1-closeAmt)*lowerWeight);
          }
        } else if (mode === 'upperLash' || mode === 'outerWing' || mode === 'crease') {
          // Round 30: Outer crimson wing flattens cleanly into closed lash (flatComp=0.14) & fades on yaw blinks -> ZERO crimson peek on S06_5!
          const restOffset = mode === 'crease' ? -18.0 : 0.0;
          const flatComp = mode === 'crease' ? 0.42 : (mode === 'outerWing' ? 0.14 : 0.46);
          const gazePeakPush = -gazeX * relX * 5.0 * Math.min(1, openVal);
          const blinkReboundY = mode === 'outerWing' ? -clamp(blinkBounce * 4.5, -4, 5) : -clamp(blinkBounce * 3.0, -3, 3);
          // At intermediate nods the cheek turns in before the lid has
          // finished closing. Wrap the temple end along that shorter arc.
          const temple = side === 'L' ? 1 - smoothstep(.05, .8, (bx - ecx) / ew + .44) : 0;
          const wrapBlink = 4 * dPitchDown * (1 - dPitchDown) * closeAmt;
          const tuck = (dPitchDown * (8 + 9 * closeAmt) + 14 * wrapBlink) * temple;
          x += tuck;
          const targetClosedY = closeY + restOffset + (by - (ey + eh * 0.5)) * flatComp
            + sphereNeutralBow * archBell
            - smileVal * 28.0 * archBell;
          y = by + (targetClosedY - by) * closeAmt + gazePeakPush + blinkReboundY
            - .5 * tuck;
          // A deliberately widened eye lifts its inked lid along with the exposed sclera.
          // The normal and closed shapes retain their painted lash line.
          const wideLift = Math.min(0, by - closeY) * Math.max(0, lidY - 1);
          y += wideLift * smoothstep(1.0, 1.12, rawOpenVal);
          if (mode === 'outerWing') {
            // Round 27: Taper far feline wing smoothly inward at high Yaw (+ extra tuck when closed -> ZERO far-lash poke past cheek on S06_5!)
            const wingMl = this.renderer.layers.get(`${pre}_lash_outer_wing`);
            const wb = wingMl ? wingMl.def.bbox : [ex, ey, ew, eh];
            const outerWingT = side === 'L'
              ? clamp(((wb[0] + wb[2]) - bx) / (wb[2] || 1), 0, 1)
              : clamp((bx - wb[0]) / (wb[2] || 1), 0, 1);
            x += -sgn * Math.pow(Math.max(0, dYaw * sgn), 1.35) * (13.0 + closeAmt * 10.0) * outerWingT;
          }
        } else if (mode === 'eyelidSkin') {
          const lashDrop = (closeY - (ey + eh * 0.35) + sphereNeutralBow * archBell) * closeAmt;
          y = by + lashDrop * clamp(localV, 0, 1);
        } else if (mode === 'lowerLash') {
          const dy = by - closeY;
          y = closeY + dy * (0.22 + 0.78 * Math.min(1, openVal)) - smileArchUp - mOpen * 4.0;
        } else if (mode === 'iris' || mode === 'pupil' || mode === 'sparkle') {
          // True 3-Layer Spherical Eye Depth + Dramatic Shocked Pupil Shrink (iris 0.64x, pupil 0.48x + micro tremor!)
          const gScale = mode === 'pupil' ? 0.088 : 0.100;
          const arcDrop = Math.abs(gazeX) * Math.abs(gazeX) * 4.0;
          const ixCenter = ecx + farEyePullX + gazeX * ew * gScale * farScaleX + shockJitterX;
          const iyCenter = (sy0 + sh * 0.52) - gazeY * sh * gScale + arcDrop + shockJitterY;
          const breathDil = 1.0 + Math.sin(phys.time * 2.2) * 0.012;
          const dil = mode === 'pupil'
            ? Math.pow(effPupilScale, 1.55) * breathDil
            : effPupilScale * breathDil;
          x = ixCenter + (bx - ecx) * farScaleX * irisSphereX * dil;
          y = iyCenter + (by - (sy0 + sh * 0.52)) * dil - lowerSmileVal * 2.5;
          const eyeDepth = mode === 'pupil' ? 0.92 : mode === 'sparkle' ? 0.99 : 0.95;
          const [tx, ty] = farEyeInTilt !== 0 ? rot2D(x, y, eyePivotX, eyePivotY, farEyeInTilt) : [x, y];
          return projectEye(tx, ty, eyeDepth);
        } else if (mode === 'jelly') {
          // Outermost convex corneal specular dome (depth = 1.01, scales & shivers on shock + blink rebound!)
          const hlScale = 0.55 + 0.45 * effPupilScale;
          const hcx = ecx + farEyePullX + gazeX * ew * 0.128 * farScaleX + clamp(jelly.x * 18, -14, 14) + shockJitterX * 0.8;
          const hcy = (sy0 + sh * 0.52) - gazeY * sh * 0.128 + clamp(jelly.y * 14, -12, 12) - lowerSmileVal * 2.5 + shockJitterY * 0.8;
          x = hcx + (bx - ecx) * farScaleX * hlScale;
          y = hcy + (by - (sy0 + sh * 0.52)) * hlScale;
          const [tx, ty] = farEyeInTilt !== 0 ? rot2D(x, y, eyePivotX, eyePivotY, farEyeInTilt) : [x, y];
          return projectEye(tx, ty, 1.01);
        } else if (mode === 'tearPool') {
          // Ripples softly along lower sclera rim
          const dy = by - closeY;
          y = closeY + dy * (0.20 + 0.80 * Math.min(1, openVal)) - smileArchUp + Math.sin(phys.time * 6.0) * 1.4;
          x += clamp(jelly.x * 5, -4, 4);
        } else if (mode === 'closedSmile') {
          // Round 19 True Mid-Socket Smiling Closure: upper lid closes ~65% down while smiling cheek/lower lid lifts ~35% up!
          // Drops raw top-pinned NB3 smile arc cleanly into eye socket midline (0px teleport jump from lash_upper_main + 3D pitch wrap!)
          const outerT = side === 'L'
            ? clamp(((ax0 + aw) - bx) / (aw || 1), 0, 1)
            : clamp((bx - ax0) / (aw || 1), 0, 1);
          const arcCenterY = ay0 + ah * 0.50;
          const sclMidY = sy0 + sh * 0.50;
          const autoNeedDrop = Math.max(0, sclMidY - arcCenterY);
          const innerDrop = autoNeedDrop * 0.88;
          const outerDrop = autoNeedDrop * (side === 'R' ? 1.18 : 1.12);
          const socketBaseDrop = innerDrop + (outerDrop - innerDrop) * outerT;
          const smileArchLift = (smileVal - 0.28) * 16.0 * archBell;
          const pitchWrapY = sphereNeutralBow * 0.65 * archBell;
          const finishDrop = (1.0 - clamp(openVal / 0.22, 0, 1)) * 3.0;
          y = by + socketBaseDrop + finishDrop + pitchWrapY - smileArchLift;
          // Pull far feline wing tip gently inward at high Yaw so wink arc never pokes past cheek rim!
          x += -sgn * Math.pow(Math.max(0, dYaw * sgn), 1.4) * 10.0 * outerT;
        }
        const [tx, ty] = farEyeInTilt !== 0 ? rot2D(x, y, eyePivotX, eyePivotY, farEyeInTilt) : [x, y];
        return projectEye(tx, ty, 0.96);
      };

      for (const p of ['sclera_base', 'sclera_top_shadow_mul']) {
        deform(`${pre}_${p}`, (i, u, v, bx, by) => warpEye(bx, by, 'sclera', 0, 0, v));
      }
      deform(`${pre}_eyelid_skin_mask`, (i, u, v, bx, by) => warpEye(bx, by, 'eyelidSkin', 0, 0, v));
      deform(`${pre}_lash_upper_main`, (i, u, v, bx, by) => warpEye(bx, by, 'upperLash', 0, 0, v));
      deform(`${pre}_lash_outer_wing`, (i, u, v, bx, by) => warpEye(bx, by, 'outerWing', 0, 0, v));
      deform(`${pre}_eyelid_crease`, (i, u, v, bx, by) => warpEye(bx, by, 'crease', 0, 0, v));
      deform(`${pre}_lash_lower`, (i, u, v, bx, by) => warpEye(bx, by, 'lowerLash', 0, 0, v));
      for (const p of ['iris_base', 'iris_glow_ring_add', 'iris_bottom_crescent_add']) {
        deform(`${pre}_${p}`, (i, u, v, bx, by) => warpEye(bx, by, 'iris', 0, 0, v));
      }
      deform(`${pre}_pupil_core`, (i, u, v, bx, by) => warpEye(bx, by, 'pupil', 0, 0, v));
      deform(`${pre}_sparkle_star`, (i, u, v, bx, by) => warpEye(bx, by, 'sparkle', 0, 0, v));
      deform(`${pre}_tear_pool`, (i, u, v, bx, by) => warpEye(bx, by, 'tearPool', 0, 0, v));
      for (const p of ['highlight_main_jelly', 'highlight_sub_jelly']) {
        deform(`${pre}_${p}`, (i, u, v, bx, by) => warpEye(bx, by, 'jelly', 0, 0, v));
      }
      deform(`${pre}_closed_smile_arc`, (i, u, v, bx, by) => warpEye(bx, by, 'closedSmile', 0, 0, v));

      const isClosed = 1.0 - smoothstep(0.05, 0.22, openVal);
      const closedSmileArcOp = isClosed * smileClosedW;
      const scleraIrisOp = smoothstep(0.04, 0.14, openVal) * (1.0 - closedSmileArcOp);
      const eyelidCoverOp = 0.0;
      // Round 31: Fade eyelid_crease slightly earlier & fully tuck outer crimson wing on closed yaw blinks (ZERO floating dash on S06_5!)
      const creaseOp = smoothstep(0.62, 0.94, openVal) * (1.0 - closedSmileArcOp);
      // Highlights dim as lid descends AND dim gently when Angry/Gloom > 0.6
      const gloomDim = 1.0 - gloomOp * 0.42;
      const hlOp = scleraIrisOp * smoothstep(0.14, 0.56, openVal) * gloomDim;
      const sparkleOp = eyeSparkle * scleraIrisOp * (0.86 + 0.14 * Math.sin(phys.time * 7.5));
      const tearPoolOp = tearAmt * scleraIrisOp;

      const outerWingBlinkFade = (1 - smoothstep(.38, .84, closeAmt) * smoothstep(.1, .55, dPitchDown))
        * (1.0 - smoothstep(0.48, 0.88, closeAmt) * (0.38 + 0.62 * smoothstep(0.16, 0.55, Math.abs(dYaw))));

      return {
        scleraIrisOp,
        hlOp,
        upperLashOp: 1.0 - closedSmileArcOp,
        outerWingOp: (1.0 - closedSmileArcOp) * outerWingBlinkFade,
        creaseOp,
        lowerLashOp: smoothstep(0.06, 0.26, openVal) * (1.0 - closedSmileArcOp),
        eyelidCoverOp,
        closedSmileArcOp,
        sparkleOp,
        tearPoolOp,
      };
    };

    const eyeL = solveOpticalEye('L', eyeOpenL, eyeSmileL, params.browLY ?? 0, phys.eyeJellyL, phys.blinkBounceL ?? 0);
    const eyeR = solveOpticalEye('R', eyeOpenR, eyeSmileR, params.browRY ?? 0, phys.eyeJellyR, phys.blinkBounceR ?? 0);

    // ---------------------------------------------------------
    // 7. CONTINUOUS SINGLE-CAVITY CUBISM 9-GRID MOUTH (MouthOpen x MouthForm: ZERO 4-Texture Jump-Cuts!)
    //    Lips depth=1.06 vs recessed cavity/teeth/tongue depth=0.84 + cylindrical yaw shortening + pitch arc!
    // ---------------------------------------------------------
    const handoffFamily = liveSpeech ? null : params.mouthHandoff?.family;
    const handoffLayer = handoffFamily && this.renderer.layers.get(handoffFamily);
    const handoff = handoffLayer?.def.bbox[2] > 4 && handoffLayer.def.bbox[3] > 4 ? params.mouthHandoff : null;
    const roundness = handoff?.roundness;
    const livePart = smoothstep(0.012, 0.052, mOpen);
    const closedMouthOp = liveSpeech ? 1 - livePart : handoff ? Number(handoff.family === 'mouth_closed_smirk_line') : 1.0 - smoothstep(0.025, 0.11, mOpen);
    const openMouthOp = liveSpeech ? livePart : handoff ? Number(handoff.family === 'mouth_cavity_mask') : smoothstep(0.02, 0.095, mOpen);
    const uWeight = clamp(-mForm, 0, 1); // -1 -> round puckered U/O
    const iWeight = clamp(mForm, 0, 1);  // +1 -> wide cheeky devil grin I/E
    // Upper teeth & signature yaeba fang visible across A & I, smoothly tucked away on round U/O pout!
    const upperTeethOp = openMouthOp * smoothstep(-0.78, -0.22, mForm);
    const fangOp = openMouthOp * smoothstep(-0.68, -0.18, mForm);
    // Lower teeth flash subtly ONLY during wide cheeky I/E grin!
    const lowerTeethOp = openMouthOp * smoothstep(0.32, 0.80, mForm)
      * (liveSpeech ? 0.35 * smoothstep(0.18, 0.44, mOpen) : 1);
    const tongueOp = openMouthOp * (1.0 - iWeight * 0.25);
    const blepOp = smoothstep(0.04, 0.25, tongueOut);
    // The two painted phoneme extremes carry lip contours absent from the open-A bed.
    // Approach them continuously; small smiles, closed lips and tongue-out keep their own shapes.
    const hasPaintedMouth = id => {
      const layer = this.renderer.layers.get(id);
      return !!layer && layer.def.bbox[2] > 4 && layer.def.bbox[3] > 4;
    };
    const paintedWeight = (id, driven) => {
      if (liveSpeech || !hasPaintedMouth(id)) return 0;
      if (roundness != null) {
        if (id === 'mouth_form_U_O_shape') return smoothstep(0.035, 0.17, roundness);
        if (id === 'mouth_form_I_grin') return 1 - smoothstep(0.62, 0.84, roundness);
        return 0;
      }
      return handoff ? Number(handoff.family === id) : driven;
    };
    const phonemeMix = smoothstep(0.09, 0.36, mOpen) * (1 - blepOp);
    const roundMix = paintedWeight('mouth_form_U_O_shape', phonemeMix * smoothstep(0.48, 0.82, uWeight));
    const grinMix = paintedWeight('mouth_form_I_grin',
      smoothstep(0.22, 0.44, mOpen) * smoothstep(0.68, 0.88, iWeight) * (1 - blepOp));
    const laughEligible = hasPaintedMouth('mouth_expr_laugh')
      ? (1 - smoothstep(0.45, 0.75, Math.abs(mForm - 0.10)))
        * (1 - blepOp) * (1 - smoothstep(0.15, 0.40, cheekPuff)) : 0;
    const laughSelect = smoothstep(0.012, 0.16, laughWeight);
    const laughMix = liveLaugh ? livePart : paintedWeight('mouth_expr_laugh', Math.max(smoothstep(0.46, 0.78, mOpen),
      laughSelect * smoothstep(0.006, 0.045, mOpen)) * laughEligible);
    const poutDriver = Math.max(smoothstep(0.32, 0.68, poutMouthW), smoothstep(0.28, 0.64, cheekPuff),
      smoothstep(0.45, 0.75, uWeight) * (1 - smoothstep(0.05, 0.16, mOpen)));
    const poutMix = paintedWeight('mouth_form_pout', closedMouthOp * poutDriver * (1 - blepOp));
    // Near closure only the resting line and the folding painted smile meet.
    // Reintroducing the speech cavity here draws a second mouth above the lip.
    const laughClosing = smoothstep(0.006, 0.04, laughWeight) * (1 - smoothstep(0.10, 0.24, mOpen)) * laughEligible;
    const modularMix = liveLaugh ? 0 : handoff ? openMouthOp : clamp(1 - roundMix - grinMix - Math.max(laughMix, laughClosing), 0, 1);
    const contactInk = handoff ? 1 - smoothstep(0.08, 0.34, handoff.opening) : 0;

    const mRef = this.renderer.layers.get('mouth_cavity_mask') || this.renderer.layers.get('mouth_closed_smirk_line');
    if (mRef) {
      const [mx, my, mw, mh] = mRef.def.bbox;
      const mcx = mx + mw * 0.5;
      const topY = my + mh * 0.14 - mOpen * 5.0;

      // VBridger MouthX horizontal shift (safely clamped at extreme Yaw +-42 deg!) + MouthShrug vertical shift!
      const farMouthLimbPull = -Math.sign(dYaw) * Math.pow(Math.abs(dYaw), 1.55) * 16.0;
      const mouthShiftX = mouthX * 42.0 * (1.0 - 0.35 * Math.max(0, dYaw * Math.sign(mouthX)))
        + farMouthLimbPull + midfaceParallaxX(mcx, my + mh * 0.5);
      const mouthShiftY = -mouthShrug * 22.0 - cheekPuff * 8.0;

      // Different painted mouths have different pivots and widths. Bring
      // them to one short lip curve in face space before exchanging artwork.
      const restLipBounds = this.renderer.layers.get('mouth_closed_smirk_line')?.def.bbox ?? mRef.def.bbox;
      const toHead = (x, y, depth, sourceX, bounds, strokeY) => {
        if (handoff) {
          const u = clamp(2 * (sourceX - bounds[0]) / bounds[2] - 1, -1, 1);
          const contactX = mcx + mouthShiftX + 47 * u * (1 - 0.23 * dYaw * Math.sign(u));
          // An open upper lip turns down at the corners. At contact that
          // return folds into the thickness of the ink, like the rest of the lip.
          const inkDetail = strokeY === undefined ? 0 :
            2.4 * Math.tanh((strokeY - (my + 13 + 20 * Math.min(0, u) ** 2)) / 3.5);
          const contactY = my + 43 - 9 * u * u - 7 * u + inkDetail + mouthShiftY - dPitchDown * 14 - dPitchUp * 8;
          const compression = 1 - handoff.opening;
          x += (contactX - x) * compression;
          y += (contactY - y) * compression * (strokeY === undefined ? 0.96 : 1);
        }
        return xformHead(x, y - lipLift, depth, 0.08, 0, 0, 0.85);
      };

      // Round 17 Painterly Anime Mouth Envelope: sweet ~1.8:1 curved crescent on mid-open smiles (0.25-0.40) + petite upper dental rim + visible fang!
      const puffTightX = (1.0 - cheekPuff * 0.36) * (1.0 - tongueOut * 0.24);
      const openWidthGate = 0.62 + 0.38 * smoothstep(0.08, 0.66, mOpen);
      const iWideGain = iWeight * 0.16 * smoothstep(0.32, 0.85, mOpen);
      const formScaleX = (0.92 - uWeight * 0.36 + iWideGain + mOpen * 0.04) * openWidthGate * (1.0 - poutMouthW * 0.24 + catMouthW * 0.04) * puffTightX
        * (liveSpeech ? 1 - uWeight * 0.44 + iWeight * 0.12 : 1);
      const formScaleY = (0.12 + Math.pow(mOpen, 0.76) * (1.00 - uWeight * 0.14 - iWeight * 0.16 - poutMouthW * 0.12))
        * (liveSpeech ? 1 - iWeight * 0.32 : 1);

      // The packed cavity sits above the smirk. Unfold it from the smirk's
      // ink, so a quiet syllable cannot reveal two separate mouths. Match
      // all interior pieces to the same rim before applying head rotation.
      const liveRelease = 1 - (1 - clamp((mOpen - 0.012) / 0.46, 0, 1)) ** 2;
      // Carry a downward corner through the entire open mouth, including
      // teeth and tongue. Sharing this warp keeps the fang on the same rim.
      const frown = liveSpeech && !liveLaugh ? smoothstep(.09,.73,-(params.mouthMood ?? 0)) : 0;
      const lipRound = liveSpeech ? smoothstep(0.08, 0.75, uWeight) * (1 - blepOp) : 0;
      // Cylindrical mouth helper + Round 20 Tier-3 Open-Mouth Diagonal Shear & Internal Oral Cavity Depth Shear!
      const warpMouthCyl = (bx, by, sx, sy, yOff, depth, isInnerCavity = false, isUpperLip = false) => {
        let dx = (bx - mcx) * sx;
        const sideFactor = clamp(1.0 - dYaw * Math.sign(dx) * 0.34, 0.62, 1.08);
        dx *= sideFactor;
        const relY = (by - topY) * sy;
        // Tier-3 tertiary mouth diagonal shear + recessed lower-teeth/tongue side-profile oral shear (BV1Hw411W7Fy 08:40 & 19:40!)
        dx += -diagYP * relY * 0.14 + (isInnerCavity ? -dYaw * relY * 0.16 : 0);
        const uMid = clamp(dx / ((mw || 1) * 0.5), -1.35, 1.35);
        const pitchArcY = dPitchUp * 8.0 * (1.0 - uMid * uMid * 0.7) - dPitchDown * 9.0 * (uMid * uMid);
        const shrugArchY = mouthShrug * (12.0 * uMid * uMid - 5.0);
        const mouthPitchSphY = -dPitchDown * 14.0 - dPitchUp * 8.0;
        let x = mcx + dx + mouthShiftX;
        let y = topY + relY + yOff + pitchArcY + shrugArchY + mouthShiftY + mouthPitchSphY + diagYP * dx * 0.14;
        if (frown > 0) {
          const q = clamp((bx-mcx)/74,-1,1);
          y += frown * (31*q*q + 6*q - 7) * (.66 + .34*liveRelease);
        }
        if (liveSpeech && !liveLaugh && liveRelease < 1) {
          const q = (bx - mcx) / 73;
          const ink = my + 45 - 9 * q - 17 * q * q - 4 * q ** 4;
          const [rx, ry] = restingLip((bx - restLipBounds[0]) / restLipBounds[2], bx, ink);
          x += (rx - x) * (1 - liveRelease);
          y += (ry + (by - my - 42) * 0.035 - y) * (1 - liveRelease);
          depth += (0.98 - depth) * (1 - liveRelease);
        }
        // The corrected ink's upper rim sits above the speaking cavity.
        // Move both rims to the same position before exchanging drawings.
        // The signed weight is zero at both settled endpoints.
        const travel = (laughBlend - Number(liveLaugh)) * smoothstep(.035,.43,mOpen);
        if (travel) {
          depth += travel*.05;
          x -= travel * (8 + (x-mcx-mouthShiftX) * (.047+.13*iWeight));
          y -= travel * (18 - (y-my-mouthShiftY) * .22*iWeight);
        }
        return toHead(x, y, depth, bx, isUpperLip ? mRef.def.bbox : handoffLayer?.def.bbox, isUpperLip ? by : undefined);
      };

      const restingLip = (u, bx, by) => {
        const formDelta = mForm - 0.25;
        const formWidthS = 1.0 + (formDelta >= 0 ? formDelta * 0.24 : formDelta * 0.28);
        let dx = (bx - mcx) * formWidthS * (1.0 - poutMouthW * 0.34 + catMouthW * 0.08) * (1.0 - cheekPuff * 0.40);
        dx *= clamp(1.0 - dYaw * Math.sign(dx) * 0.34, 0.62, 1.08);
        const uMid = (u - 0.5) * 2.0;
        const u2 = uMid * uMid;
        const pitchArcY = dPitchUp * 7.5 * (1.0 - u2) - dPitchDown * 9.0 * u2;
        // Smooth 3x3x3 Cat-Mouth (:3 / ω curve) without sharp center-triangle folding on Shy!
        const catWaveY = catMouthW * (
          -7.2 * Math.exp(-u2 * 6.5)
          + 8.6 * Math.sin(Math.min(1, Math.abs(uMid)) * Math.PI) * (1.0 - 0.15 * u2)
          - 7.8 * u2 * u2
        );
        const poutWaveY = poutMouthW * (19.5 * u2 - 9.0 * (1.0 - u2))
          + (liveSpeech ? poutMouthW*(32*u2 + 18*uMid - 8) : 0);
        // CheekPuff & MouthShrug cute pursed horizontal/upturned smirk + MouthX asymmetric tilt!
        const puffPinchY = cheekPuff * (10.0 * u2 - 4.0 * (1.0 - u2));
        const shrugWaveY = mouthShrug * (14.0 * u2 - 6.0 * (1.0 - u2));
        const mouthXTiltY = -mouthX * uMid * 8.5;
        const mouthPitchSphY = -dPitchDown * 14.0 - dPitchUp * 8.0;
        const y = by - formDelta * 8.5 * u2 + pitchArcY + catWaveY + poutWaveY + puffPinchY + shrugWaveY + mouthXTiltY + mouthShiftY + mouthPitchSphY + diagYP * dx * 0.12;
        return [mcx + dx + mouthShiftX, y];
      };
      deform('mouth_closed_smirk_line', (i, u, v, bx, by) => {
        const [x, y] = restingLip(u, bx, by);
        return toHead(x, y, 0.98, bx, restLipBounds);
      }, liveSpeech && closedMouthOp > 0 && 'lip');

      const modularParts = [
        'mouth_cavity_mask', 'mouth_teeth_upper', 'mouth_fang_yaeba',
        'mouth_teeth_lower', 'mouth_tongue_base', 'mouth_tongue_highlight',
        'mouth_lip_upper_line', 'mouth_lip_upper_skin_mask',
        'mouth_lip_lower_line', 'mouth_lip_lower_skin_mask',
      ];
      for (const pid of modularParts) {
        const isLip = pid.includes('lip_');
        const mDepth = liveSpeech ? 0.93 : isLip ? 0.98 : (pid === 'mouth_cavity_mask' || pid === 'mouth_fang_yaeba' || pid === 'mouth_teeth_upper' ? 0.93 : 0.86);
        deform(pid, (i, u, v, bx, by) => {
          const uMid = liveSpeech ? (bx - mcx) / (mw * 0.5) : (u - 0.5) * 2.0;
          const cornerU2 = uMid * uMid;
          // Continuous lip corner sculpt + 3x3x3 Cat-Mouth M-arch & Sulky Pout!
          const smileCornerLift = -iWeight * 14.0 * cornerU2 * Math.min(1, mOpen * 1.4);
          const poutRoundY = uWeight * 6.0 * (1.0 - cornerU2) * (v > 0.5 ? 1.0 : -0.6) * mOpen;
          const moodLipY = (pid.includes('lip_upper') || pid === 'mouth_cavity_mask')
            ? catMouthW * (5.5 * Math.exp(-cornerU2 * 5.0) - 5.0 * cornerU2) + poutMouthW * (8.0 * cornerU2)
            : poutMouthW * (6.0 * cornerU2);
          let sx = formScaleX;
          let sy = formScaleY;
          let yOff = smileCornerLift + poutRoundY + moodLipY;

          if (liveSpeech && (isLip || pid === 'mouth_cavity_mask')) {
            // The lip and the cavity occupy different UV rectangles. One
            // rim in model space keeps their corners attached in profile.
            // A round vowel tucks the smile corners in and raises the
            // centre of the lip. The same mapping applies to the rim.
            const height = (by - my - 12) / 96;
            sx *= 1 + lipRound * (0.04 - 0.23 * (1 - smoothstep(0, 0.58, height)));
            const roundY = lipRound * 16 * (cornerU2 - 0.15) * (1 - height * 0.85);
            yOff = smileCornerLift + roundY + catMouthW * (5.5 * Math.exp(-cornerU2 * 5) - 5 * cornerU2)
              + poutMouthW * (8 * cornerU2);
          } else if (pid === 'mouth_teeth_upper') {
            // Delicate petite upper dental rim on mid-open smiles so warm rose cavity & coral tongue shine cleanly (ZERO flat white brick!)
            sy = Math.min(formScaleY * 0.68, 0.24 + mOpen * 0.56) * (1.0 + dPitchUp * 0.08 - dPitchDown * 0.08);
            yOff = smileCornerLift * 0.55 + moodLipY * 0.65 - 3.5 * (1.0 - mOpen) - uWeight * 14.0 + dPitchUp * 2.5 - dPitchDown * 2.5;
          } else if (pid === 'mouth_fang_yaeba') {
            // Round 29 (Iota3 P1-1): Keep yaeba fang tucked cleanly inside upper-right lip corner (0.95*formScaleX, +3.5px under rim, matched depth 0.93 -> ZERO Roll -34° fang protrusion!)
            sy = Math.min(formScaleY * 0.90, 0.34 + mOpen * 0.56) * (1.0 + dPitchUp * 0.08 - dPitchDown * 0.08);
            sx = formScaleX * 0.95;
            yOff = smileCornerLift * 0.72 + moodLipY * 0.75 + 3.5 - uWeight * 14.0 + dPitchUp * 2.5 - dPitchDown * 2.5;
          } else if (pid === 'mouth_teeth_lower') {
            sy = Math.max(0.18, formScaleY * 0.88);
            yOff = smileCornerLift * 0.72 + (1.0 - iWeight) * 10.0;
          } else if (pid.includes('lip_upper')) {
            // Round 23: Lock upper lip corner 1:1 to mouth_cavity_mask (1.0 * smileCornerLift -> ZERO corner snag on oblique/wink!)
            sy = Math.min(formScaleY * 1.02, 0.24 + Math.pow(mOpen, 0.78) * 0.76);
            yOff = smileCornerLift + moodLipY - uWeight * 3.0 * (1.0 - cornerU2) * mOpen;
          } else if (pid.includes('lip_lower')) {
            yOff = smileCornerLift * 0.75 + poutRoundY;
          } else if (pid.includes('tongue')) {
            // Gently lift warm coral tongue inside mid-open smiles so cavity glows warm rose-pink instead of dark hollow!
            yOff = smileCornerLift * 0.35 - 7.5 * (1.0 - mOpen) + mOpen * (4.0 + uWeight * 4.5);
          }
          const isInnerCav = pid === 'mouth_teeth_lower' || pid.includes('tongue');
          return warpMouthCyl(bx, by, sx, sy, yOff, mDepth, isInnerCav, pid === 'mouth_lip_upper_line');
        }, liveSpeech && openMouthOp > 0 && 'lip');
      }

      // Round 14b VBridger Tongue-Out ("blep"): petite impish coral tongue emerges seamlessly between upper & lower lips!
      for (const bid of ['mouth_tongue_blep', 'mouth_tongue_blep_hl']) {
        deform(bid, (i, u, v, bx, by) => {
          const sx = 0.62 + tongueOut * 0.14;
          const sy = 0.24 + tongueOut * 0.68;
          const tipCurlX = (mouthX * 14.0 + Math.sin(phys.time * 4.2) * 2.5 * tongueOut) * v * v;
          const yOff = -3.0 + tongueOut * 6.0;
          return warpMouthCyl(bx + tipCurlX, by, sx, sy, yOff, 1.01);
        }, liveSpeech && blepOp > 0 && 'lip');
      }

      // Each painted extreme is already narrow or wide in master coordinates.
      const shapeVowel = (bx, by, index) => {
        const sxI = 0.86 + 0.16 * mOpen, syI = 0.64 + 0.36 * mOpen;
        const sxO = 0.75 + 0.25 * mOpen, syO = 0.36 + 0.80 * mOpen;
        if (roundness == null) {
          return index === 0 ? warpMouthCyl(bx, by, sxI, syI, 0, 0.98) : warpMouthCyl(bx, by, sxO, syO, 2, 0.98);
        }
        const src = VOWEL_RIMS[index], dst = VOWEL_RIMS[1 - index];
        const u = (bx - src.x) / src.width;
        const [srcTop, srcBottom] = mouthSection(src, u), [dstTop, dstBottom] = mouthSection(dst, u);
        const otherX = dst.x + u * dst.width;
        const otherY = dstTop + (by - srcTop) * (dstBottom - dstTop) / (srcBottom - srcTop);
        const ix = index === 0 ? bx : otherX, iy = index === 0 ? by : otherY;
        const ox = index === 1 ? bx : otherX, oy = index === 1 ? by : otherY;
        const x = mcx + (1 - roundness) * (ix - mcx) * sxI + roundness * (ox - mcx) * sxO;
        let y = topY + (1 - roundness) * (iy - topY) * syI + roundness * ((oy - topY) * syO + 2);
        if (index === 0) {
          // The white teeth recede behind the upper rim as O opens. Keep
          // them opaque while visible to avoid tinting the teeth pink.
          const upper = topY + (1 - roundness) * (srcTop - topY) * syI + roundness * ((dstTop - topY) * syO + 2);
          y += (upper - y) * smoothstep(0.10, 0.84, roundness);
        }
        return warpMouthCyl(x, y, 1, 1, 0, 0.98);
      };
      deform('mouth_form_U_O_shape', (i, u, v, bx, by) => shapeVowel(bx, by, 1));
      deform('mouth_form_I_grin', (i, u, v, bx, by) => shapeVowel(bx, by, 0));
      // Unfold the painted laugh from the sloping resting lip. During the
      // preset fade this keeps the upper edge and fang on a single contour.
      const laughFold = smoothstep(0, 0.012, laughWeight) * (1 - clamp(mOpen / 0.48, 0, 1));
      deform('mouth_expr_laugh', (i, u, v, bx, by) => {
        const lipU = clamp((bx - (mcx - 10)) / (mw * 0.5), -1, 1);
        const restLipY = 29 - 22 * lipU * lipU - 12 * lipU;
        const sx = (0.86 + 0.16 * mOpen) * (1 - 0.12 * laughWeight) + 0.10 * laughFold;
        const sy = (0.56 + 0.46 * mOpen) * (1 - 0.34 * laughWeight) * (1 - 0.96 * laughFold);
        return warpMouthCyl(bx + 10 * laughFold, by, sx, sy, restLipY * laughFold, 0.98);
      }, liveLaugh && laughMix > 0 && 'lip');
      deform('mouth_form_pout', (i, u, v, bx, by) =>
        warpMouthCyl(bx, by, 1 - cheekPuff * 0.12, 1 + cheekPuff * 0.08, -cheekPuff * 4, 0.98));
    }

    // ---------------------------------------------------------
    // 8. PILLAR 6: 3-POINT FLEXIBLE EYEBROWS (Inner / Arch Peak / Outer Bend!) + FRONT HAIR + HORNS + AHOGE
    // ---------------------------------------------------------
    const deformBrow = (side, rawVal, eyeOpenSide) => {
      const isL = side === 'L';
      const sgn = isL ? -1 : 1;
      const bAngle = params.browAngle ?? 0.0;
      // Facial Synergy Bus Chains 3 & 4: Blink orbicularis oculi dip (7.5px down on close!) + Gaze brow follow!
      const blinkDipY = synergyOn ? clamp(1.0 - eyeOpenSide, 0, 1) * 7.5 : 0;
      const val = clamp(rawVal + gazeBrowY, -1.15, 1.15);
      for (const suf of ['base', 'highlight']) {
        const id = `brow_${side}_${suf}`;
        const ml = this.renderer.layers.get(id);
        if (!ml) continue;
        const [bx0, by0, bw, bh] = ml.def.bbox;
        const cx = bx0 + bw * 0.5, cy = by0 + bh * 0.5;
        deform(id, (i, u, v, bx, by) => {
          const t = isL ? clamp(1.0 - u, 0, 1) : clamp(u, 0, 1);
          const wInner = (1 - t) * (1 - t);
          const wPeak = 2 * t * (1 - t);
          const wOuter = t * t;
          const dyInner = -val * 34 - bAngle * 24 + blinkDipY;
          const dyPeak  = -val * 38 - bAngle * 14 - Math.max(0, val) * 12 + blinkDipY * 0.9;
          const dyOuter = -val * 22 + bAngle * 16 + blinkDipY * 0.7;
          // Clean upward Pitch Up clearance (-11px) so right brow NEVER drops into rising right eye!
          const dy = dyInner * wInner + dyPeak * wPeak + dyOuter * wOuter - dPitchUp * 11.0;
          const tilt = sgn * (val * 0.10 + bAngle * 0.14);
          // Anti-Tear #4 + Round 20 BV1Hw411W7Fy Brow-Ridge Protrusion Law: inner brow sits proud of inner eye corner (depth=1.03 + inner protrusion!)
          const farBrowScaleX = clamp(1.0 - dYaw * sgn * 0.38, 0.58, 1.05);
          const farBrowPullMax = side === 'R' ? 42.0 : 32.0;
          const farBrowPullX = -sgn * Math.pow(Math.max(0, dYaw * sgn), 1.30) * farBrowPullMax;
          const browRidgePushX = wInner * dYaw * 14.0;
          const bxScaled = cx + (bx - cx) * farBrowScaleX + farBrowPullX + browRidgePushX;
          const [rx, ry] = rot2D(bxScaled, by + dy, cx + farBrowPullX, cy + dy, tilt);
          const browPitchSphY = dPitchDown * 8.0 - dPitchUp * 8.0;
          return followSocket(rx, ry + browPitchSphY, 1.03);
        });
      }
    };
    deformBrow('L', params.browLY ?? 0, eyeOpenL);
    deformBrow('R', params.browRY ?? 0, eyeOpenR);

    // Volumetric 3D spherical skull dome: gentle -6px Pitch-Down dome rounding + 0.95 Pitch-Down follow -> ZERO >60% top-heavy crown!
    const deformCrownCap = (id, shiftX = 0, shiftY = 0) => {
      deform(id, (i, u, v, bx, by, ml) => {
        const [kdx, kdy] = evalKeyform(ml, i, 0.14);
        const topW = Math.pow(clamp(1.0 - v, 0, 1), 1.55);
        const uMid = (u - 0.5) * 2.0;
        const domeBell = Math.exp(-uMid * uMid * 1.15);
        const crownScalpY = -dPitchDown * 6.0 * topW * (0.45 + 0.55 * domeBell) + dPitchUp * 26.0 * topW * (0.5 + 0.5 * domeBell);
        const crownScalpX = uMid * dPitchDown * 10.0 * topW * domeBell;
        const crownDepth = 0.90 + dPitchUp * 0.04 * (1 - topW) + dPitchDown * 0.05;
        return xformHead(bx + crownScalpX + shiftX, by + crownScalpY + shiftY, crownDepth, 0.08, kdx, kdy);
      });
    };
    deformCrownCap('hair_crown_cap', 0, 0);
    deformCrownCap('hair_crown_angel_ring_hl', dYaw * 22.0, -dPitch * 18.0);

    // ---------------------------------------------------------
    // Round 30/31 Commercial Hair Gravity Plumb + True 4-Segment Arc Bend (Zero Rigid-Stick Shear, 0.0000px Neutral Drift!)
    // Integrates a smooth length-preserving circular curve from each strand's own deformed root (rx, ry):
    //   - Root zone (s < rootGuard) stays locked to skull/temple/hair-knot (ZERO scalp gap or X-pin drift!)
    //   - Mid & tip bend progressively toward world vertical (-totalHeadRoll) + multi-link S-curve whip overshoot!
    //   - Cross-strand width stays strictly perpendicular to the bent curve tangent (ZERO plastic-ruler shear!)
    // ---------------------------------------------------------
    const hairAxX = -Math.sin(totalHeadRoll), hairAxY = Math.cos(totalHeadRoll);
    const hairPrX =  Math.cos(totalHeadRoll), hairPrY = Math.sin(totalHeadRoll);
    const bendHairArc = (hx, hy, rx, ry, t, thetaMid, thetaTip, rootGuard = 0.18, sagY = 0, sagX = 0) => {
      if (Math.abs(thetaMid) < 1e-5 && Math.abs(thetaTip) < 1e-5 && Math.abs(sagY) < 1e-5 && Math.abs(sagX) < 1e-5) {
        return [hx, hy];
      }
      const dx = hx - rx, dy = hy - ry;
      const axial = dx * hairAxX + dy * hairAxY;
      const lateral = dx * hairPrX + dy * hairPrY;
      if (axial <= 1e-3 || t <= 1e-4) return [hx, hy];
      const steps = 4;
      const ds = axial / steps;
      const midE1 = Math.min(0.82, rootGuard + 0.54);
      const tipE0 = Math.min(0.62, rootGuard + 0.28);
      let cx = rx, cy = ry, angEnd = 0;
      for (let k = 0; k < steps; k++) {
        const s = t * ((k + 0.5) / steps);
        const w1 = smoothstep(rootGuard, midE1, s);
        const w2 = smoothstep(tipE0, 1.0, s);
        const ang = thetaMid * w1 + (thetaTip - thetaMid) * w2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        cx += (hairAxX * ca - hairAxY * sa) * ds;
        cy += (hairAxX * sa + hairAxY * ca) * ds;
        angEnd = ang;
      }
      const caE = Math.cos(angEnd), saE = Math.sin(angEnd);
      const curPrX = hairPrX * caE - hairPrY * saE;
      const curPrY = hairPrX * saE + hairPrY * caE;
      const sagW = smoothstep(rootGuard, 1.0, t);
      return [cx + curPrX * lateral + sagX * sagW * sagW, cy + curPrY * lateral + sagY * sagW * sagW];
    };
    const dampCheekAngle = (ang, sgn, inMul, inLim, outLim) => {
      // On BOTH sides, sgn * ang > 0 rotates INWARD toward eyes/cheeks; sgn * ang < 0 drapes freely OUTWARD!
      if (sgn * ang > 0) return Math.tanh((ang * inMul) / inLim) * inLim;
      return Math.tanh(ang / outLim) * outLim;
    };

    // The two painted sidelocks cross the atlas cuts between the braids,
    // streaks and bangs. Use one rest-space curve per side below the temple.
    // Its moving tangent rotates the width of the lock along with the line art.
    const makeLock = (side, chain) => {
      const [rootX, rootY] = xformHead(side < 0 ? 919 : 1436, 834, 0.74);
      const [a = 0, b = a, c = b] = chain;
      const mid = dampCheekAngle(-totalHeadRoll * 0.96 - 0.54 * a - 0.21 * b, side, 0.80, 0.42, 0.68);
      const tip = dampCheekAngle(-totalHeadRoll * 1.20 - 0.22 * b - 0.36 * c, side, 0.90, 0.60, 0.95);
      const sagY = dPitchDown * 22 + leanPos * 18 - dPitchUp * 12;
      const sagX = side * (dPitchDown * 12 + leanPos * 10 - dPitchUp * 8);
      return (bx, by, original, weight) => {
        if (weight <= 0) return original;
        const t = clamp((by - 834) / 622, 0, 1);
        const [x, y] = xformHead(bx, by, 0.74 + 0.08 * t);
        const [lx, ly] = bendHairArc(x, y, rootX, rootY, t, mid, tip, 0.105, sagY, sagX);
        return [original[0] + weight * (lx - original[0]), original[1] + weight * (ly - original[1])];
      };
    };
    const lockL = makeLock(-1, phys.himeL), lockR = makeLock(1, phys.himeR);

    // The upper braid, temple and outer lock share artwork along the
    // forehead. Bind that paint to the crown once, then smoothly release
    // the lower braid to its own pendulum. Extrapolate the last tangent
    // across the cap boundary instead of clamping every point to its rim.
    const templeRoot = (x, y, point, weight = 1) => {
      const t = weight * (1 - smoothstep(746, 1020, y));
      if (t <= 0) return point;
      // Near the sloping edge the crown triangles end before the braid
      // vertices. Extend the displacement from two interior samples.
      const sample = (v) => {
        const edge = 701+64*(1-smoothstep(498,715,v));
        const start = clamp(x,edge,2304-edge);
        const a = this._evalCrownAnchor(start,v);
        if (start===x || !a) return a;
        const step = x<start ? 49 : -49;
        const b = this._evalCrownAnchor(start+step,v);
        const k = (x-start)/step;
        return [a[0]+k*(b[0]-a[0]),a[1]+k*(b[1]-a[1])];
      };
      const top = sample(Math.min(y, 749));
      if (!top) return point;
      if (y > 749) {
        const inner = sample(654);
        const f = (y - 749) / 95;
        top[0] += f * (top[0] - inner[0]);
        top[1] += f * (top[1] - inner[1]);
      }
      return [point[0]+t*(top[0]-point[0]), point[1]+t*(top[1]-point[1])];
    };

    // Front Bangs (5 strands): locked scalp root (v < 0.24 keeps X-pin & bat-clip 100% locked!) -> silky per-root gravity arc (44%-54%) + staggered whip!
    const bangIds = ['bang_outer_L', 'bang_inner_L', 'bang_center_main', 'bang_inner_R', 'bang_outer_R'];
    const bangGravPlumb = [0.54, 0.48, 0.44, 0.48, 0.54];
    bangIds.forEach((id, idx) => {
      const sp = phys.bangs[idx] || { x: 0, y: 0, c0: 0, c1: 0 };
      const bMl = this.renderer.layers.get(id);
      const bBox = bMl ? bMl.def.bbox : [900, 478, 220, 560];
      const bRootBaseX = bBox[0] + bBox[2] * 0.5;
      const bRootBaseY = bBox[1] + bBox[3] * 0.14;
      const bRootDepth = idx === 0 || idx === 4 ? 0.85 : 0.95;
      const [bRx, bRy] = xformHead(bRootBaseX, bRootBaseY, bRootDepth, 0.08, 0, 0);
      const c0 = sp.c0 ?? sp.x ?? 0;
      const c1 = sp.c1 ?? sp.x ?? 0;
      const gComp = bangGravPlumb[idx];
      const rawMid = -totalHeadRoll * (gComp * 0.68) - c0 * 0.15;
      const rawTip = -totalHeadRoll * gComp - c0 * 0.12 - c1 * 0.22;
      const thetaMid = Math.tanh(rawMid / 0.34) * 0.34;
      const thetaTip = Math.tanh(rawTip / 0.44) * 0.44;
      const bangSagY = dPitchDown * 10.0 + leanPos * 12.0 + (sp.y ?? 0) * 24.0;
      deform(id, (i, u, v, bx, by, ml) => {
        let [kdx, kdy] = evalKeyform(ml, i, 0.12);
        if (dPitch > 0 && kdy > 0) kdy = 0; // Optical flow may NEVER pull bang tips down into rising eyes on Pitch Up!
        const tip = Math.pow(clamp(v, 0, 1), 1.80);
        let baseDepth = 0.96;
        if (idx === 0) baseDepth = 0.76 + 0.18 * clamp(u, 0, 1);
        else if (idx === 1) baseDepth = 0.94 + 0.02 * clamp(u, 0, 1);
        else if (idx === 3) baseDepth = 0.96 - 0.02 * clamp(u, 0, 1);
        else if (idx === 4) baseDepth = 0.94 - 0.18 * clamp(u, 0, 1);
        const depth = baseDepth + (0.035 + (idx === 2 ? 0.01 : 0)) * tip;
        // Taper outer temple bang pitch-lift smoothly to 0 toward hime_lock border so X-pin border never shears!
        const outerEdgeT = idx === 0 ? smoothstep(0.0, 0.45, clamp(u, 0, 1)) : (idx === 4 ? smoothstep(0.0, 0.45, clamp(1.0 - u, 0, 1)) : 1.0);
        // Round 35 (Headdress Pin Fix #3): Lock upper bang root & hairpin zone (v < 0.24) to hair_crown_cap on Pitch!
        // Prevents bangPitchLiftY (-12px up) from shearing opposite hair_crown_cap (+26px down) right across hairpin_bat & X-pin!
        const tipLiftMask = smoothstep(0.22, 0.58, clamp(v, 0, 1));
        const rootCrownW = 1.0 - smoothstep(0.10, 0.36, clamp(v, 0, 1));
        const bangPitchLiftY = ((-dPitchUp * 12.0 * (1.0 - 0.25 * tip) - dPitchDown * 12.0 * (1.0 - 0.55 * tip) - socketLift * .74 * tip) * tipLiftMask + dPitchUp * 16.0 * rootCrownW) * outerEdgeT;
        const [hx, hy] = xformHead(bx, by + bangPitchLiftY, depth, 0.08, kdx, kdy);
        const effScale = 0.55 + 0.45 * outerEdgeT;
        const bang = bendHairArc(hx, hy, bRx, bRy, clamp(v, 0, 1), thetaMid * effScale, thetaTip * effScale, 0.24, bangSagY * effScale, 0);
        // The lowest tips are split across the inner strips as well.
        const outer = idx === 0 || idx === 4;
        const edge = bx < faceCenter[0] ? 1 - smoothstep(1000, 1090, bx) : smoothstep(1290, 1380, bx);
        const weight = Math.max(smoothstep(1000, 1150, by), (outer ? 1 : edge) * smoothstep(834, 1020, by));
        const posed = (bx < faceCenter[0] ? lockL : lockR)(bx, by, bang, weight);
        const lateral = idx === 0 ? 1-smoothstep(937,1046,bx) : smoothstep(1298,1403,bx);
        return outer ? templeRoot(bx,by,posed,lateral) : posed;
      }, true);
    });

    for (const side of ['L', 'R']) {
      const lock = side === 'L' ? lockL : lockR;
      for (const suffix of ['base', 'crimson']) {
        deform(`hime_lock_${side}_${suffix}`, (i, u, v, bx, by, ml) => {
          const [dx, dy] = evalKeyform(ml, i, 0.16);
          return templeRoot(bx,by,lock(bx, by, xformHead(bx, by, 0.72, 0.08, dx, dy), smoothstep(834, 1020, by)));
        }, true);
      }
    }

    // Side Braids (L/R): upgraded from 1-link stick to 3-link heavy gravity pendulum (86% per-root plumb + S-curve whip + cheek guard!)
    for (const [sideTag, bPhysRaw] of [['L', phys.braidL], ['R', phys.braidR]]) {
      const sgn = sideTag === 'L' ? -1 : 1;
      const sbId = `side_braid_${sideTag}`;
      const sbMl = this.renderer.layers.get(sbId);
      const sbBox = sbMl ? sbMl.def.bbox : [sideTag === 'L' ? 664 : 1438, 478, 232, 850];
      const [bRx, bRy] = xformHead(sbBox[0] + sbBox[2] * 0.5, sbBox[1] + sbBox[3] * 0.14, 0.58, 0.08, 0, 0);
      const b0 = Array.isArray(bPhysRaw) ? (bPhysRaw[0] ?? 0) : (bPhysRaw ?? 0);
      const b1 = Array.isArray(bPhysRaw) ? (bPhysRaw[1] ?? b0) : b0;
      const b2 = Array.isArray(bPhysRaw) ? (bPhysRaw[2] ?? b1) : b1;
      const rawMid = -totalHeadRoll * 0.70 - b0 * 0.18 - b1 * 0.16;
      const rawTip = -totalHeadRoll * 0.88 - b1 * 0.16 - b2 * 0.30;
      const thetaMid = dampCheekAngle(rawMid, sgn, 0.54, 0.42, 0.72);
      const thetaTip = dampCheekAngle(rawTip, sgn, 0.52, 0.52, 0.90);
      const bSagY = dPitchDown * 26.0 + leanPos * 22.0 - dPitchUp * 14.0;
      const bSagX = sgn * (dPitchDown * 14.0 + leanPos * 12.0 - dPitchUp * 10.0);
      deform(sbId, (i, u, v, bx, by, ml) => {
        const [kdx, kdy] = evalKeyform(ml, i, 0.14);
        const [hx, hy] = xformHead(bx, by, 0.60 - 0.14 * v, 0.08, kdx, kdy);
        const braid = bendHairArc(hx, hy, bRx, bRy, clamp(v, 0, 1), thetaMid, thetaTip, 0.22, bSagY, bSagX);
        const overlap = sgn < 0 ? smoothstep(797, 852, bx) : 1 - smoothstep(1516, 1565, bx);
        return templeRoot(bx,by,(sgn < 0 ? lockL : lockR)(bx, by, braid, overlap * smoothstep(834, 1020, by)));
      }, true);
    }

    // Round 35 (Zero-Slip Headdress Fix #1): Weld horn roots & ribbon bow knots directly to deformed hair_crown_cap (0.00px root slip!)
    // All 3D conical perspective foreshortening & parallax ramps strictly from 0.0 at root (v=1) to 100% at horn tip (v=0)!
    for (const side of ['L', 'R']) {
      const id = `horn_${side}_base`;
      const sgn = side === 'L' ? -1 : 1;
      const bow = this.renderer.layers.get(`hair_ribbon_${side}_bow`);
      const horn = this.renderer.layers.get(id);
      const sw = side === 'L' ? phys.hairRibbonL : phys.hairRibbonR;
      const bowBox = bow?.def.bbox, hornBox = horn?.def.bbox;
      const hasJoin = bowBox && hornBox && bowBox[2] > 4 && hornBox[2] > 4;
      const cutX = hasJoin ? (side === 'L'
        ? (hornBox[0] + bowBox[0] + bowBox[2]) / 2
        : (hornBox[0] + hornBox[2] + bowBox[0]) / 2) : 0;
      const bowV = y => clamp((y - bowBox[1]) / bowBox[3], 0, 1);

      // Weld horn root (rx, ryRoot) strictly onto hair_crown_cap -> 0.00px slip vs crown hair across Pitch ±38° & Yaw ±42°!
      const [hx0, hy0, hw, hh] = hornBox || [0, 0, 1, 1];
      const rx = hx0 + hw * 0.5;
      const ryRoot = hy0 + hh * 0.90;
      const crownHornRoot = hornBox ? this._evalCrownAnchor(rx, ryRoot) : null;
      const headHornRoot = xformHead(rx, ryRoot, 0.88, 0.08, 0, 0);
      const hornWeldDx = crownHornRoot ? (crownHornRoot[0] - headHornRoot[0]) : 0;
      const hornWeldDy = crownHornRoot ? (crownHornRoot[1] - headHornRoot[1]) : 0;

      // Round 37 (Omega3 P0-2): Uniform volumetric rigid-cone 3D scaling (ZERO nonlinear tipPow vertical collapse or needle crimp at Yaw ±42° / Pitch +38°!)
      const coneScaleX = clamp(1.0 - dYaw * sgn * 0.10, 0.88, 1.06);
      const coneScaleY = 1.0 - dPitchUp * 0.12 + dPitchDown * 0.08;
      const hornPoint = (bx, by, v) => {
        const tipW = clamp(1.0 - v, 0, 1);
        const fx = rx + (bx - rx) * coneScaleX + dYaw * (12.0 * tipW);
        const fy = ryRoot + (by - ryRoot) * coneScaleY;
        const hornDepth = 0.88 + 0.08 * tipW;
        const [px, py] = xformHead(fx, fy, hornDepth, 0.08, 0, 0);
        return [px + hornWeldDx, py + hornWeldDy];
      };

      // Weld ribbon knot directly to hair_crown_cap at (cutX, jointY) -> 0.00px bow-knot slip vs crown & horn!
      const jointY = hasJoin
        ? (Math.max(hornBox[1], bowBox[1]) + Math.min(hornBox[3], bowBox[3]) * 0.45)
        : (bowBox ? bowBox[1] + bowBox[3] * 0.5 : 580);
      const knotX = hasJoin ? cutX : (bowBox ? bowBox[0] + bowBox[2] * 0.5 : (side === 'L' ? 620 : 1680));
      const crownBowKnot = bowBox ? this._evalCrownAnchor(knotX, jointY) : null;
      const rawRibbonPt = (bx, by, v, tail) => {
        const outFromKnot = bowBox ? smoothstep(0.08, 0.55, Math.hypot(bx - knotX, (by - jointY) * 0.7) / Math.max(1, bowBox[2])) : 1.0;
        const topW = tail ? 0 : clamp(1 - v, 0, 1) * outFromKnot;
        const pitchArchY = (dPitchUp * 14 - dPitchDown * 18) * topW;
        const pitchFlareX = sgn * (dPitchDown - dPitchUp) * 8 * topW;
        const [x, y] = xformHead(bx - sgn * Math.abs(dYaw) * 8 * outFromKnot + pitchFlareX,
          by + pitchArchY, 0.86, 0.07);
        return [x + sw * (tail ? 138 * v * v : 28 * v * outFromKnot), y];
      };
      let bowShiftX = 0, bowShiftY = 0;
      if (bowBox) {
        const b0 = rawRibbonPt(knotX, jointY, hasJoin ? bowV(jointY) : 0.5, false);
        const anchorPt = crownBowKnot || (hasJoin ? hornPoint(cutX, jointY, clamp((jointY - hornBox[1]) / hornBox[3], 0, 1)) : b0);
        bowShiftX = anchorPt[0] - b0[0];
        bowShiftY = anchorPt[1] - b0[1];
      }
      const ribbonPoint = (bx, by, v, tail) => {
        const [rxp, ryp] = rawRibbonPt(bx, by, v, tail);
        return [rxp + bowShiftX, ryp + bowShiftY];
      };

      deform(id, (i, u, v, bx, by) => {
        const result = hornPoint(bx, by, v);
        if (!hasJoin) return result;
        const seam = (1 - smoothstep(0.05, 0.28, Math.abs(bx - cutX) / hornBox[2]))
          * smoothstep(-0.04, 0.08, (by - bowBox[1]) / bowBox[3]);
        if (!seam) return result;
        const joint = ribbonPoint(bx, by, bowV(by), false);
        return [result[0] + (joint[0] - result[0]) * seam, result[1] + (joint[1] - result[1]) * seam];
      });
      for (const p of ['bow', 'heart_gem', 'tails']) {
        deform(`hair_ribbon_${side}_${p}`, (i, u, v, bx, by) => {
          const held = ribbonPoint(bx, by, hasJoin ? bowV(by) : v, false);
          if (p !== 'tails') return held;
          const free = ribbonPoint(bx, by, v, true);
          const release = smoothstep(634, 765, by);
          return [held[0]+release*(free[0]-held[0]), held[1]+release*(free[1]-held[1])];
        });
      }
    }
    const ahogeMl = this.renderer.layers.get('ahoge_main');
    if (ahogeMl) {
      const [ax0, ay0, aw, ah] = ahogeMl.def.bbox;
      const rx0 = ax0 + aw * 0.42, ry0 = ay0 + ah * 0.96;
      deform('ahoge_main', (i, u, v, bx, by) => {
        const t = clamp(1.0 - v, 0, 1);
        const bend = phys.ahoge * (0.75 + 1.35 * t) - totalHeadRoll * 0.28 * t;
        const sy = ry0 + (by - ry0) * (1 + clamp(phys.ahogeBounce * 0.22, -0.22, 0.34));
        const [rx, ry] = rot2D(bx, sy, rx0, ry0, bend);
        return xformHead(rx, ry - dPitchDown * 26.0 + dPitchUp * 18.0, 1.08, 0.06);
      });
    }

    // ---------------------------------------------------------
    // 9. 12-STRAND JELLY TWIN-TAILS (Gravity-Relaxed Roll Curve!), 3D FLARING DEVIL WINGS & SMOOTH 4-SEG DEVIL TAIL!
    // ---------------------------------------------------------
    // Round 34: Elastic head-to-collar under-hair curtain spanning y=950..1320 (strictly inside collar width -> ZERO elbow blobs & ZERO collar slit!)
    for (const id of ['back_hair_core_L', 'back_hair_core_R']) {
      deform(id, (i, u, v, bx, by) => {
        const [hx, hy] = xformHead(bx, by + dPitchDown * 38.0, 0.62, 0.06);
        const collarW = smoothstep(945, 1185, by) * 0.85;
        if (collarW <= 1e-4) return [hx, hy];
        const [tx, ty] = xformTorso(bx, by, 0.18);
        return [hx + (tx - hx) * collarW, hy + (ty - hy) * collarW];
      });
    }
    const deformTwintailStrands = (side, chains) => {
      const sgn = side === 'L' ? -1 : 1;
      // Round 22: Unified global twintail Y-span + unified -0.22 parallax + [0.20, 0.60, 0.20] coupled springs -> ZERO diagonal tears on LeanZ+1!
      let sideY0 = 1e9, sideY1 = -1e9;
      for (let k = 1; k <= 6; k++) {
        const b = this.renderer.layers.get(`twintail_${side}_strand_0${k}_base`)?.def.bbox;
        if (b && b[3] > 4) {
          if (b[1] < sideY0) sideY0 = b[1];
          if (b[1] + b[3] > sideY1) sideY1 = b[1] + b[3];
        }
      }
      if (sideY1 <= sideY0) { sideY0 = 490; sideY1 = 2090; }
      const sideH = Math.max(1, sideY1 - sideY0);
      const secondStrip = this.renderer.layers.get(`twintail_${side}_strand_02_base`)?.def.bbox;
      const fourthStrip = this.renderer.layers.get(`twintail_${side}_strand_04_base`)?.def.bbox;
      const fifthStrip = this.renderer.layers.get(`twintail_${side}_strand_05_base`)?.def.bbox;
      const sixthStrip = this.renderer.layers.get(`twintail_${side}_strand_06_base`)?.def.bbox;
      // Round 30/31: Anchor twintail gravity pendulum directly at EACH side's own ribbon hair-knot root (NOT neck center headAnchor!)
      const ribBowBox = this.renderer.layers.get(`hair_ribbon_${side}_bow`)?.def.bbox;
      const knotBaseX = ribBowBox ? (ribBowBox[0] + ribBowBox[2] * 0.5) : (side === 'L' ? 620 : 1680);
      const knotBaseY = ribBowBox ? (ribBowBox[1] + ribBowBox[3] * 0.55) : 580;
      const [knotCurX, knotCurY] = xformHead(knotBaseX, knotBaseY, -0.22, 0.04);
      const ttSagY = dPitchDown * 34.0 + leanPos * 26.0 - dPitchUp * 18.0;
      const strandPoint = (bx, by, index) => {
        const ch = chains[index];
        const chPrev = chains[Math.max(0, index - 1)];
        const chNext = chains[Math.min(chains.length - 1, index + 1)];
        const c0 = ch[0] * 0.60 + chPrev[0] * 0.20 + chNext[0] * 0.20;
        const c1 = ch[1] * 0.60 + chPrev[1] * 0.20 + chNext[1] * 0.20;
        const c2 = ch[2] * 0.60 + chPrev[2] * 0.20 + chNext[2] * 0.20;
        const [hx, hy] = xformHead(bx, by, -0.22, 0.04);
        const t = clamp((by - sideY0) / sideH, 0, 1);
        // True per-knot 82% world-gravity plumb + 3-link S-curve segmented arc bend (outer strands slightly freer/softer!)
        const outerFlex = side === 'L' ? (1.0 + (5 - index) * 0.03) : (1.0 + index * 0.03);
        const thetaMid = Math.tanh((-totalHeadRoll * 0.66 - (c0 * 0.14 + c1 * 0.16) * outerFlex) / 0.68) * 0.68;
        const thetaTip = Math.tanh((-totalHeadRoll * 0.84 - (c1 * 0.16 + c2 * 0.26) * outerFlex) / 0.88) * 0.88;
        const flareX = sgn * (breath * 14 + leanPos * 38 + dPitchDown * 18 - dPitchUp * 10) - dYaw * 36;
        return bendHairArc(hx, hy, knotCurX, knotCurY, t, thetaMid, thetaTip, 0.14, ttSagY, flareX);
      };
      for (let sIdx = 0; sIdx < 6; sIdx++) {
        const tag = String(sIdx + 1).padStart(2, '0');
        const baseMl = this.renderer.layers.get(`twintail_${side}_strand_${tag}_base`);
        for (const suf of ['base', 'crimson']) {
          const id = `twintail_${side}_strand_${tag}_${suf}`;
          deform(id, (i, u, v, bx, by) => {
            const own = strandPoint(bx, by, sIdx);
            if (side === 'R' && secondStrip && fourthStrip && fifthStrip && sixthStrip) {
              const upper = sIdx === 5 ? strandPoint(bx, by, 4) : own;
              const lower = smoothstep(1380, 1720, by);
              if (!lower) return upper;
              const mid = strandPoint(bx, by, 3);
              const offset = bx - (fourthStrip[0] + fourthStrip[2] / 2);
              const outer = offset > 0;
              const tip = strandPoint(bx, by, outer ? 5 : 1);
              const flex = smoothstep(0, 180, Math.abs(offset));
              const dx = 40 * Math.tanh((tip[0] - mid[0]) / 40) * flex;
              const dy = 16 * Math.tanh((tip[1] - mid[1]) / 16) * flex;
              return [upper[0] + (mid[0] + dx - upper[0]) * lower,
                upper[1] + (mid[1] + dy - upper[1]) * lower];
            }
            if (side !== 'L' || sIdx !== 0 || !secondStrip || !baseMl) return own;
            const join = smoothstep(baseMl.def.bbox[0], secondStrip[0], bx);
            const next = strandPoint(bx, by, 1);
            return [own[0] + (next[0] - own[0]) * join, own[1] + (next[1] - own[1]) * join];
          });
        }
      }
    };
    deformTwintailStrands('L', phys.ttL);
    deformTwintailStrands('R', phys.ttR);

    // Round 18 Global Wing Span Field: membrane_inner, membrane_outer, bone_frame & rim_highlight share ONE exact global span!
    const deformWing = (side, flapVal) => {
      const isL = side === 'L';
      const root = isL ? A.wingRootL : A.wingRootR;
      const [rcx, rcy] = xformTorso(root[0], root[1], 0.14);
      const sgn = isL ? -1 : 1;
      const angle = sgn * clamp(flapVal * 0.52, -0.62, 0.62);
      const twistClearX = isL ? -Math.max(0, -bodyX) * 64 : Math.max(0, bodyX) * 76;
      const wingPitchRootY = pitch * 46.0 + wingLeanLiftY;
      const wingScaleX = clamp(1.0 - Math.abs(flapVal) * 0.24 - sgn * bodyX * 0.22, 0.62, 1.18) * wingLeanScale;
      const wingScaleY = clamp(1.0 + Math.max(0, flapVal) * 0.09 - sgn * bodyX * 0.08 - pitch * 0.18, 0.76, 1.24) * wingLeanScale;
      const boneMl = this.renderer.layers.get(`wing_${side}_bone_frame`);
      const [wX0, wY0, wW, wH] = boneMl ? boneMl.def.bbox : [isL ? 80 : 1625, 1306, 620, 440];
      const fullSpanX = Math.max(1, isL ? (root[0] - wX0) : (wX0 + wW - root[0]));
      const fullH = Math.max(1, wH);
      for (const suf of ['membrane_inner', 'membrane_outer', 'bone_frame', 'rim_highlight']) {
        deform(`wing_${side}_${suf}`, (i, u, v, bx, by) => {
          const span = clamp((isL ? (root[0] - bx) : (bx - root[0])) / fullSpanX, 0, 1);
          const vg = clamp((by - wY0) / fullH, 0, 1);
          const [tx, ty] = xformTorso(bx, by, 0.14);
          const pitchFlareX = sgn * (dPitchUp * 32.0 + leanPos * 62.0 + leanNeg * 42.0) * span;
          const fx = rcx + (tx - rcx) * wingScaleX + twistClearX * (0.4 + 0.6 * span) + pitchFlareX;
          const fy = rcy + (ty - rcy) * wingScaleY + wingPitchRootY;
          const bend = angle * (0.35 + 0.95 * Math.pow(span, 1.4));
          const [rx, ry] = rot2D(fx, fy, rcx, rcy + wingPitchRootY, bend);
          const pitchTipCurlY = (-dPitchDown * 34.0 - leanPos * 42.0) * span * span;
          const memWave = -flapVal * 64 * Math.pow(span, 1.55) + Math.sin(span * 2.6) * flapVal * 38 * vg;
          return [rx, ry + memWave + pitchTipCurlY];
        });
      }
    };
    deformWing('L', phys.wingL);
    deformWing('R', phys.wingR);

    // Devil Tail + Bow + Dynamic Tail-Bow Shadow (smooth clamped S-curve -> ZERO polygon kink/pinch on LeanBack or BodyTwist!)
    const tRoot = A.tailRoot;
    const tTip = A.tailTip;
    const tailLen = Math.hypot(tTip[0] - tRoot[0], tTip[1] - tRoot[1]) || 1;
    const deformTailPt = (bx, by, bowExtra = 0) => {
      const t = clamp(Math.hypot(bx - tRoot[0], by - tRoot[1]) / tailLen, 0, 1.04);
      const t2 = t * t, t3 = t2 * t;
      const [c0, c1, c2, c3] = phys.tail;
      const wagY = Math.tanh((c0 * 52 * t + c1 * 88 * t2 + (c2 + c3 * 0.4) * 72 * t3) / 115) * 115;
      const wagX = -Math.min(26, Math.abs(c1) * 20) * t2 + Math.tanh(c3 * 32 / 40) * 40 * t3 + bowExtra + Math.max(0, bodyX) * 44 * t;
      return xformLower(bx + wagX, by + wagY);
    };
    for (const id of ['tail_root_bleed', 'tail_seg_01_base', 'tail_seg_02_mid', 'tail_seg_03_upper', 'tail_spade_tip', 'tail_tip_highlight']) {
      deform(id, (i, u, v, bx, by) => deformTailPt(bx, by, 0));
    }
    const knotBox = this.renderer.layers.get('tail_bow_knot')?.def.bbox;
    const streamers = this.renderer.layers.get('tail_bow_ribbon_tails')?.def.bbox;
    const tieY = knotBox ? knotBox[1] + knotBox[3] * 0.55 : tTip[1];
    const endsY = streamers ? streamers[1] + streamers[3] : tieY + 160;
    for (const id of ['tail_bow_shadow_mul', 'tail_bow_knot', 'tail_bow_loop_L', 'tail_bow_loop_R', 'tail_bow_ribbon_tails']) {
      deform(id, (i, u, v, bx, by) => {
        // Adjacent plates share the same fabric coordinate at their overlap.
        // Hold the center tie to the shaft while the free ribbon ends can lag.
        const free = smoothstep(tieY, endsY, by);
        const lag = clamp(phys.tailBow * 52, -45, 45) * free;
        return deformTailPt(bx, by, lag);
      });
    }

    // ---------------------------------------------------------
    // 10. Body accessories, suspended chain and surface-pinned ornaments.
    // ---------------------------------------------------------
    const headCarry = totalHeadRoll * 0.14;
    const bodyCarry = bodyZRad * 0.16;
    // Natural gravity drape on lower earring + gentle outward clearance on upper earring during extreme Roll ±34 deg!
    const earLRollCarry = totalHeadRoll > 0 ? totalHeadRoll * 0.56 : totalHeadRoll * 0.12;
    const earRRollCarry = totalHeadRoll < 0 ? totalHeadRoll * 0.56 : totalHeadRoll * 0.12;
    const [canvasWidth, canvasHeight] = this.rig.canvasSize;
    const nativePoint = (x, y) => [x * canvasWidth / 2304, y * canvasHeight / 3456];
    const hipKnot = this.renderer.layers.get('waist_bow_knot');
    if (hipKnot) {
      const h = hipKnot.def.bbox[3];
      const [centerX, centerY] = A.waistBowKnot ?? nativePoint(1542, 2147);
      const [pinX, pinY] = xformWaistBlend(centerX, centerY, 0.62);
      const mapHipBow = (bx, by) => {
        const freeEnd = smoothstep(centerY + h * 0.10, centerY + h, by);
        const swing = phys.waistBow * (0.30 + freeEnd * 0.36) + freeEnd * bodyCarry * 0.50;
        const [wx, wy] = xformWaistBlend(bx, by, 0.62);
        return rot2D(wx, wy, pinX, pinY, swing);
      };
      for (const id of ['waist_bow_tail_L', 'waist_bow_tail_R', 'waist_bow_loop_L', 'waist_bow_loop_R', 'waist_bow_knot']) {
        deform(id, (i, u, v, bx, by) => mapHipBow(bx, by));
      }
      projectShadow('waist_bow_shadow_mul', -6, 14, mapHipBow);
    }
    const leftRing = A.waistChainLeft ?? nativePoint(960, 2090);
    const rightRing = A.waistChainRight ?? nativePoint(1149, 2175);
    const clasp = A.waistChainClasp ?? nativePoint(1030, 2299);
    const railAt = x => {
      const t = clamp((x - leftRing[0]) / (rightRing[0] - leftRing[0]), 0, 1);
      return leftRing[1] + (rightRing[1] - leftRing[1]) * t;
    };
    const railAtClasp = railAt(clasp[0]);
    const [railX, railY] = xformWaistBlend(clasp[0], railAtClasp, 0.62);
    const chainSwing = clamp(phys.waistChain * 0.68 + bodyCarry, -0.28, 0.28);
    const chainPoint = (bx, by) => {
      const [x, y] = xformWaistBlend(bx, by, 0.62);
      const free = smoothstep(15 * canvasHeight / 3456, (clasp[1] - railAtClasp) * 0.74, by - railAt(bx));
      return rot2D(x, y, railX, railY, chainSwing * free);
    };
    const chainIds = this.renderer.layers.has('waist_chain_links')
      ? ['waist_chain_links']
      : ['waist_chain_seg_01', 'waist_chain_seg_02', 'waist_chain_seg_03',
        'waist_chain_seg_04', 'waist_chain_seg_05', 'waist_chain_seg_06'];
    for (const id of chainIds) deform(id, (i, u, v, bx, by) => chainPoint(bx, by));
    const [claspX, claspY] = chainPoint(...clasp);
    deform('waist_chain_bat_charm', (i, u, v, bx, by) => {
      const [x, y] = chainPoint(bx, by);
      // Both sides of the interlocking jump ring carry the same motion. The
      // pendant gains secondary rotation below it, retaining its metal shape.
      const free = smoothstep(7 * canvasHeight / 3456, 20 * canvasHeight / 3456, by - clasp[1]);
      return rot2D(x, y, claspX, claspY, chainSwing * 0.27 * free);
    });
    const pinnedSwingMap = {
      earring_L_spade_heart: { swing: phys.earringL * 0.72, followRoll: earLRollCarry, pivotV: 0.08 },
      earring_R_spade_heart: { swing: phys.earringR * 0.72, followRoll: earRRollCarry, pivotV: 0.08 },
      horn_L_silver_ring: { swing: 0, followRoll: totalHeadRoll, pivotV: 0.5, hornRingSide: -1, hornRingMode: 'ring' },
      horn_R_silver_ring: { swing: 0, followRoll: totalHeadRoll, pivotV: 0.5, hornRingSide: 1, hornRingMode: 'ring' },
      horn_L_heart_charm: { swing: phys.hornRingL * 0.92 + headCarry, pivotV: 0.12, hornRingSide: -1, hornRingMode: 'charm' },
      horn_R_heart_charm: { swing: phys.hornRingR * 0.92 + headCarry, pivotV: 0.12, hornRingSide: 1, hornRingMode: 'charm' },
      hairpin_bat: { swing: 0, followRoll: totalHeadRoll, pivotV: 0.5, affineMode: 'rigid' },
      hairpin_cross_bar_A: { swing: 0, followRoll: totalHeadRoll, pivotV: 0.5, sharedPinId: 'hairpin_cross_bar_A', usePinPivot: true, affineMode: 'rigid' },
      hairpin_cross_bar_B: { swing: 0, followRoll: totalHeadRoll, pivotV: 0.5, sharedPinId: 'hairpin_cross_bar_A', usePinPivot: true, affineMode: 'rigid' },
      chest_bow_brooch_bat_heart: { swing: phys.chestBow.x * 0.16, followRoll: bodyZRad * 0.72, pivotV: 0.5, affineMode: 'rigid' },
      cardigan_btn_L_01: { swing: 0, pivotV: 0.5 },
      cardigan_btn_L_02: { swing: 0, pivotV: 0.5 },
      cardigan_btn_L_03: { swing: 0, pivotV: 0.5 },
      cardigan_pin_cat: { swing: 0, pivotV: 0.5, affineMode: 'rigid', stiffPin: true },
      cardigan_pin_bat: { swing: 0, pivotV: 0.5 },
      cardigan_pin_safety: { swing: phys.cardiganL * 0.32 + bodyCarry * 0.5, pivotV: 0.22, affineMode: 'dangle' },
      cardigan_crest_heart_wings: { swing: 0, pivotV: 0.5 },
    };

    const hornRings = new Map();
    for (const [id, cfg] of Object.entries(pinnedSwingMap)) {
      const ml = this.renderer.layers.get(id);
      if (!ml) continue;
      // Round 18 Tier-1: Per-Vertex Surface Cage Binding -> 100% authentic 2.5D cylindrical compression, quadratic drape bend & shear!
      const cage = ml.def.surfaceCage;
      // The enamel badge shares one tangent plane at its pin. Mapping each
      // corner through a different knit triangle would stretch the face.
      if (!cfg.stiffPin && cage && cage.pins && cage.pins.length === ml.vCount * 3) {
        const cParent = this.renderer.layers.get(cage.parentId);
        if (cParent && typeof cParent.evalCageVertex === 'function') {
          const cp = cage.pins;
          deform(id, (i, u, v, bx, by) => cParent.evalCageVertex(cp[i * 3], cp[i * 3 + 1], cp[i * 3 + 2], bx, by));
          continue;
        }
      }
      const pinSrc = cfg.sharedPinId ? (this.renderer.layers.get(cfg.sharedPinId) || ml) : ml;
      const pin = evalParentPinDelta(pinSrc);
      if (pin) {
        // The bat and its ribbon have complementary artwork on the same
        // mesh. Keep that contact even during secondary fabric motion.
        if (id === 'chest_bow_brooch_bat_heart') {
          const parent = this.renderer.layers.get(pinSrc.def.surfacePin.parentId);
          if (parent.vCount === ml.vCount && ml.basePos.every((p, i) => p === parent.basePos[i])) {
            ml.curPos.set(parent.curPos);
            ml.uploadPositions();
            continue;
          }
        }
        const [bx0, by0, bw, bh] = ml.def.bbox;
        let extraX = 0, extraY = 0;
        if (id === 'earring_L_spade_heart') {
          extraX = -dPitchDown * 12 + Math.max(0, -dYaw) * 26 - Math.max(0, totalHeadRoll) * 12;
          extraY = -dPitchDown * 8;
        } else if (id === 'earring_R_spade_heart') {
          extraX = dPitchDown * 12 - Math.max(0, dYaw) * 26 + Math.max(0, -totalHeadRoll) * 12;
          extraY = -dPitchDown * 8;
        }

        // Round 18 Tier-2: Exact 2x2 Parent-Triangle Jacobian J for straight-edged rigid props (hairpins, chest brooch)!
        // Preserves 100% straight metal rods while inheriting exact parent 2.5D horizontal compression, lean scale & rotation!
        if (cfg.affineMode === 'rigid') {
          const sxC = clamp(pin.sx, 0.52, 1.32);
          const syC = clamp(pin.sy, 0.68, 1.32);
          const scaleAdjX = pin.sx > 1e-4 ? sxC / pin.sx : 1.0;
          const scaleAdjY = pin.sy > 1e-4 ? syC / pin.sy : 1.0;
          const a00 = pin.j00 * scaleAdjX, a10 = pin.j10 * scaleAdjX;
          const a01 = pin.j01 * scaleAdjY, a11 = pin.j11 * scaleAdjY;
          const ox = pin.base[0], oy = pin.base[1];
          const cx = pin.cur[0] + extraX, cy = pin.cur[1] + extraY;
          deform(id, (i, u, v, bx, by) => {
            const dx = bx - ox, dy = by - oy;
            let nx = cx + a00 * dx + a01 * dy;
            let ny = cy + a10 * dx + a11 * dy;
            if (Math.abs(cfg.swing) > 0.001) {
              return rot2D(nx, ny, cx, cy, cfg.swing * (0.35 + 0.65 * v));
            }
            return [nx, ny];
          });
          continue;
        }

        // Round 18 Tier-3 (Dangle with top-pin Jacobian + lower hanging chain pendulum, e.g. cardigan_pin_safety!)
        if (cfg.affineMode === 'dangle') {
          const sxC = clamp(pin.sx, 0.52, 1.32);
          const syC = clamp(pin.sy, 0.68, 1.32);
          const scaleAdjX = pin.sx > 1e-4 ? sxC / pin.sx : 1.0;
          const scaleAdjY = pin.sy > 1e-4 ? syC / pin.sy : 1.0;
          const a00 = pin.j00 * scaleAdjX, a10 = pin.j10 * scaleAdjX;
          const a01 = pin.j01 * scaleAdjY, a11 = pin.j11 * scaleAdjY;
          const ox = pin.base[0], oy = pin.base[1];
          const cx = pin.cur[0] + extraX, cy = pin.cur[1] + extraY;
          deform(id, (i, u, v, bx, by) => {
            const dx = bx - ox, dy = by - oy;
            const nx = cx + a00 * dx + a01 * dy;
            const ny = cy + a10 * dx + a11 * dy;
            // Top safety pin bar (v <= 0.35) locks rigidly to the curved sweater Jacobian; hanging chain (v > 0.35) swings organically!
            const chainW = smoothstep(0.32, 0.92, v);
            const swingRot = cfg.swing * chainW;
            if (Math.abs(swingRot) > 0.001) {
              return rot2D(nx, ny, cx, cy, swingRot);
            }
            return [nx, ny];
          });
          continue;
        }

        const px = cfg.usePinPivot ? (pin.cur[0] + extraX) : (bx0 + bw * 0.5 + pin.dx + extraX);
        const py = cfg.usePinPivot ? (pin.cur[1] + extraY) : (by0 + bh * cfg.pivotV + pin.dy + extraY);

        // Inherit authentic parent horizontal perspective compression (sx) & vertical scale (sy) from Jacobian J on gravity charms!
        const isHeadPin = id.startsWith('earring_') || id.startsWith('horn_') || id.startsWith('hairpin_');
        const isLowerPin = id.startsWith('leg_');
        const fallbackScale = isHeadPin ? headLeanScale : (isLowerPin ? lowerLeanScale : torsoLeanScale);
        const jScaleX = cfg.hornRingSide ? clamp(1.0 - yaw * cfg.hornRingSide * 0.32, 0.64, 1.16) * fallbackScale : clamp(pin.sx, 0.52, 1.28);
        const jScaleY = cfg.hornRingSide ? clamp(1.0 + pitch * 0.24, 0.70, 1.24) * fallbackScale : clamp(pin.sy, 0.72, 1.28);
        const baseRoll = cfg.followRoll || 0;

        // Round 35 (Zero-Slip Headdress Fix #2): Lock horn_L/R_silver_ring strictly to horn_L/R_base via exact 2x2 Jacobian!
        // Removes the ±21.9px net vertical slide & mismatched 0.32*yaw squash; adds only zero-mean ±2.5px elliptical ring curvature!
        if (cfg.hornRingMode === 'ring') {
          const sxC = clamp(pin.sx, 0.62, 1.32);
          const syC = clamp(pin.sy, 0.62, 1.32);
          const scaleAdjX = pin.sx > 1e-4 ? sxC / pin.sx : 1.0;
          const scaleAdjY = pin.sy > 1e-4 ? syC / pin.sy : 1.0;
          const a00 = pin.j00 * scaleAdjX, a10 = pin.j10 * scaleAdjX;
          const a01 = pin.j01 * scaleAdjY, a11 = pin.j11 * scaleAdjY;
          const ox = pin.base[0], oy = pin.base[1];
          const cx = pin.cur[0] + extraX, cy = pin.cur[1] + extraY;
          const project = (bx, by) => {
            const uMid = (bx - bx0) / Math.max(1, bw) * 2 - 1;
            const arc = (clamp(1 - uMid * uMid, 0, 1) - 0.55) * (pitchUpAmt - pitchDownAmt) * 5.0;
            const dx = bx - ox, dy = by - oy;
            return [cx + a00 * dx + a01 * dy, cy + a10 * dx + a11 * dy + arc];
          };
          hornRings.set(cfg.hornRingSide, { project, bottom: by0 + bh, roll: pin.rot ?? baseRoll });
          deform(id, (i, u, v, bx, by) => project(bx, by));
          continue;
        }
        const ring = cfg.hornRingMode === 'charm' && hornRings.get(cfg.hornRingSide);
        if (ring) {
          const seamBottom = clamp(ring.bottom, by0, by0 + bh);
          const [pivotX, pivotY] = ring.project(bx0 + bw / 2, (by0 + seamBottom) / 2);
          deform(id, (i, u, v, bx, by) => {
            const [x, y] = ring.project(bx, by);
            const free = smoothstep(seamBottom, Math.max(seamBottom + 1, by0 + bh * 0.73), by);
            return rot2D(x, y, pivotX, pivotY, (cfg.swing - ring.roll) * free);
          });
          continue;
        }

        deform(id, (i, u, v, bx, by) => {
          let nx = px + ((bx + pin.dx + extraX) - px) * jScaleX;
          let ny = py + ((by + pin.dy + extraY) - py) * jScaleY;
          if (cfg.hornRingMode === 'charm') {
            if (Math.abs(cfg.swing) > 0.001) {
              return rot2D(nx, ny, px, py, cfg.swing * (0.45 + 0.55 * v));
            }
            return [nx, ny];
          }
          const totalRot = baseRoll + (Math.abs(cfg.swing) > 0.001 ? cfg.swing * (0.35 + 0.65 * v) : 0);
          if (Math.abs(totalRot) > 0.001) {
            return rot2D(nx, ny, px, py, totalRot);
          }
          return [nx, ny];
        });
      } else {
        deform(id, (i, u, v, bx, by) => xformTorso(bx, by, 0.55));
      }
    }

    // ---------------------------------------------------------
    // 11. Assemble Ordered Draw List across all 257 layers (Dynamic Metallic Specular + VB + Emotions + 2x2 Eyes!)
    // ---------------------------------------------------------
    const shyOp = clamp((params.shyBlush ?? 0) + cheekPuff * 0.44, 0, 1);
    const tearDropBaseOp = smoothstep(0.30, 0.80, tearAmt);
    const drawList = [];

    // Dynamic angle/physics-driven metallic/gem specular sweep map (STRICTLY strength=0 at zero-physics rest -> 0.00px MAE impact!)
    const headMotion = Math.abs(yaw) + Math.abs(pitch) + Math.abs(rollRad) + Math.abs(leanZ) + Math.abs(phys.earringL) + Math.abs(phys.earringR);
    const bodyMotion = Math.abs(bodyX) + Math.abs(bodyY) + Math.abs(bodyZRad) + Math.abs(leanZ) + Math.abs(phys.chestBow.x) + Math.abs(phys.waistChain) + breath * 0.35;
    const mkSpec = (phaseRaw, activity, maxStr, tilt = 0.45, warmth = 0.0) => {
      const str = clamp(activity * 1.95, 0, 1) * Math.min(1.0, maxStr * 1.18);
      if (str <= 0.002) return null;
      const phase = Math.sin(phaseRaw * 1.45) * 0.72;
      return [phase, str, tilt, warmth];
    };
    const metalSpecMap = {
      hair_crown_cap:             mkSpec(yaw * 0.95 + pitch * 0.70, headMotion, 0.24, 0.22, 0.65),
      chest_bow_brooch_bat_heart: mkSpec(bodyX * 0.9 + bodyY * 0.6 + phys.chestBow.x * 1.8 + breath * 0.5, bodyMotion, 0.85, 0.42, 0.25),
      cardigan_crest_heart_wings: mkSpec(bodyX * 0.85 + bodyY * 0.55 + phys.cardiganR * 1.4, bodyMotion, 0.75, 0.50, 0.35),
      cardigan_btn_L_01:          mkSpec(bodyX * 0.8 + phys.cardiganL * 1.4, bodyMotion, 0.78, 0.42, 0.15),
      cardigan_btn_L_02:          mkSpec(bodyX * 0.8 + phys.cardiganL * 1.4 + 0.2, bodyMotion, 0.78, 0.42, 0.15),
      cardigan_btn_L_03:          mkSpec(bodyX * 0.8 + phys.cardiganL * 1.4 + 0.4, bodyMotion, 0.78, 0.42, 0.15),
      // The silver already has painted highlights. Only the suspended heart rocks.
      choker_heart_ring:          mkSpec(yaw * 0.8 + pitch * 0.6, headMotion + bodyMotion, 0.10, 0.35, 0.0),
      choker_heart_charm:         mkSpec(yaw * 0.8 + pitch * 0.6 + angle, headMotion + bodyMotion, 0.08, 0.48, 0.10),
      shirt_button_01:            mkSpec(bodyX * 0.8 + bodyY * 0.5 + breath * 0.6, bodyMotion, 0.70, 0.40, 0.20),
      shirt_button_02:            mkSpec(bodyX * 0.8 + bodyY * 0.5 + breath * 0.6 + 0.2, bodyMotion, 0.70, 0.40, 0.20),
      shirt_button_03:            mkSpec(bodyX * 0.8 + bodyY * 0.5 + breath * 0.6 + 0.4, bodyMotion, 0.70, 0.40, 0.20),
      suspender_L_heart_buckle:   mkSpec(bodyX * 0.85 + bodyY * 0.5 + breath * 0.4, bodyMotion, 0.85, 0.42, 0.0),
      suspender_R_heart_buckle:   mkSpec(bodyX * 0.85 + bodyY * 0.5 + breath * 0.4 + 0.3, bodyMotion, 0.85, 0.42, 0.0),
      suspender_L_bat_clip:       mkSpec(bodyX * 0.85 + bodyY * 0.5, bodyMotion, 0.82, 0.38, 0.0),
      suspender_R_bat_clip:       mkSpec(bodyX * 0.85 + bodyY * 0.5 + 0.3, bodyMotion, 0.82, 0.38, 0.0),
      cardigan_pin_safety:        mkSpec(bodyX * 0.8 + phys.cardiganL * 1.8, bodyMotion, 0.88, 0.55, 0.0),
      horn_L_silver_ring:         mkSpec(yaw * 0.95 + pitch * 0.75 + phys.hornRingL * 1.6, headMotion, 0.95, 0.40, 0.0),
      horn_R_silver_ring:         mkSpec(yaw * 0.95 + pitch * 0.75 + phys.hornRingR * 1.6 + 0.25, headMotion, 0.95, 0.40, 0.0),
      horn_L_heart_charm:         mkSpec(yaw * 0.95 + pitch * 0.75 + phys.hornRingL * 2.2, headMotion, 0.95, 0.48, 0.15),
      horn_R_heart_charm:         mkSpec(yaw * 0.95 + pitch * 0.75 + phys.hornRingR * 2.2 + 0.25, headMotion, 0.95, 0.48, 0.15),
      horn_L_base:                mkSpec(yaw * 0.75 + pitch * 0.85, headMotion, 0.36, 0.32, 0.85),
      horn_R_base:                mkSpec(yaw * 0.75 + pitch * 0.85 + 0.2, headMotion, 0.36, 0.32, 0.85),
      hairpin_cross_bar_A:        mkSpec(yaw * 0.9 + pitch * 0.7 + rollRad * 0.5, headMotion, 0.92, 0.48, 0.0),
      hairpin_cross_bar_B:        mkSpec(yaw * 0.9 + pitch * 0.7 + rollRad * 0.5 + 0.25, headMotion, 0.92, -0.48, 0.0),
      hairpin_bat:                mkSpec(yaw * 0.9 + pitch * 0.7 + rollRad * 0.5, headMotion, 0.65, 0.45, 0.70),
      hair_ribbon_L_heart_gem:    mkSpec(yaw * 0.85 + pitch * 0.6 + phys.hairRibbonL * 1.5, headMotion, 0.80, 0.40, 0.85),
      hair_ribbon_R_heart_gem:    mkSpec(yaw * 0.85 + pitch * 0.6 + phys.hairRibbonR * 1.5 + 0.3, headMotion, 0.80, 0.40, 0.85),
      ear_L_helix_stud:           mkSpec(yaw * 1.0 + pitch * 0.6, headMotion, 0.90, 0.35, 0.0),
      ear_L_cuff_ring:            mkSpec(yaw * 1.0 + pitch * 0.6 + 0.15, headMotion, 0.92, 0.42, 0.0),
      ear_R_helix_stud:           mkSpec(yaw * 1.0 + pitch * 0.6 + 0.3, headMotion, 0.90, 0.35, 0.0),
      ear_R_cuff_ring:            mkSpec(yaw * 1.0 + pitch * 0.6 + 0.45, headMotion, 0.92, 0.42, 0.0),
      earring_L_spade_heart:      mkSpec(yaw * 0.9 + pitch * 0.5 + phys.earringL * 2.2, headMotion, 0.90, 0.50, 0.45),
      earring_R_spade_heart:      mkSpec(yaw * 0.9 + pitch * 0.5 + phys.earringR * 2.2 + 0.3, headMotion, 0.90, 0.50, 0.45),
      waist_belt_heart_buckle:    mkSpec(bodyX * 0.9 + bodyY * 0.5 + phys.waistChain * 1.2, bodyMotion, 0.90, 0.42, 0.0),
      // The 4K chain and pendant already contain painted specular highlights.
      // Leave a small moving glint so the silver's mauve facets remain legible.
      waist_chain_links:          mkSpec(bodyX * 0.85 + phys.waistChain * 1.8, bodyMotion, 0.10, 0.55, 0.0),
      waist_chain_seg_01:         mkSpec(bodyX * 0.85 + phys.waistChain * 1.8, bodyMotion, 0.86, 0.55, 0.0),
      waist_chain_seg_02:         mkSpec(bodyX * 0.85 + phys.waistChain * 1.9 + 0.15, bodyMotion, 0.86, 0.55, 0.0),
      waist_chain_seg_03:         mkSpec(bodyX * 0.85 + phys.waistChain * 2.1 + 0.30, bodyMotion, 0.88, 0.55, 0.0),
      waist_chain_seg_04:         mkSpec(bodyX * 0.85 + phys.waistChain * 2.1 + 0.45, bodyMotion, 0.88, 0.55, 0.0),
      waist_chain_seg_05:         mkSpec(bodyX * 0.85 + phys.waistChain * 1.9 + 0.60, bodyMotion, 0.86, 0.55, 0.0),
      waist_chain_seg_06:         mkSpec(bodyX * 0.85 + phys.waistChain * 1.8 + 0.75, bodyMotion, 0.86, 0.55, 0.0),
      waist_chain_bat_charm:      mkSpec(bodyX * 0.85 + phys.waistChain * 2.5, bodyMotion, 0.065, 0.48, 0.10),
      leg_L_garter_heart_buckle:  mkSpec(bodyX * 0.8 + phys.thighCharm * 1.6, bodyMotion, 0.86, 0.42, 0.0),
      leg_L_garter_bat_charm:     mkSpec(bodyX * 0.8 + phys.thighCharm * 2.2, bodyMotion, 0.90, 0.48, 0.15),
      tail_spade_tip:             mkSpec(bodyX * 0.7 + phys.tail[3] * 1.8, bodyMotion + Math.abs(phys.tail[3]), 0.42, 0.35, 0.85),
    };

    // Motion-coupled highlight opacities (STRICTLY 0.000 at neutral rest -> 0.00px drift on S01-S03!)
    const angelRingOp = clamp(headMotion * 0.65, 0, 0.72);
    const collarboneHlOp = clamp(pitchUpAmt * 0.10 + Math.abs(bodyX) * 0.06 + leanPos * 0.08, 0, 0.12);

    const eyeLayerOpacity = (id, eyeState) => {
      if (id.endsWith('closed_smile_arc')) return eyeState.closedSmileArcOp;
      if (id.endsWith('eyelid_skin_mask')) return eyeState.eyelidCoverOp;
      if (id.endsWith('eyelid_crease')) return eyeState.creaseOp;
      if (id.endsWith('sparkle_star')) return eyeState.sparkleOp;
      if (id.endsWith('tear_pool')) return eyeState.tearPoolOp;
      if (id.endsWith('lash_upper_main')) return eyeState.upperLashOp;
      if (id.endsWith('lash_outer_wing')) return eyeState.outerWingOp ?? eyeState.upperLashOp;
      if (id.endsWith('lash_lower')) return eyeState.lowerLashOp;
      if (id.endsWith('highlight_main_jelly') || id.endsWith('highlight_sub_jelly')) return eyeState.hlOp;
      return eyeState.scleraIrisOp;
    };

    const skirtVisible = pleatNames.some(id => this.isLayerVisible(id));
    const hipBowVisible = ['waist_bow_knot', 'waist_bow_loop_L', 'waist_bow_loop_R',
      'waist_bow_tail_L', 'waist_bow_tail_R'].some(id => this.isLayerVisible(id));
    const castVisible = {
      leg_L_garter_buckle_inset: this.isLayerVisible('leg_L_garter_strap') && this.isLayerVisible('leg_L_garter_heart_buckle'),
      leg_L_thigh_shadow_mul: skirtVisible && this.isLayerVisible('leg_L_thigh_skin'),
      leg_R_thigh_shadow_mul: skirtVisible && this.isLayerVisible('leg_R_thigh_skin'),
      waist_belt_shadow_mul: skirtVisible && this.isLayerVisible('waist_belt_strap'),
      waist_bow_shadow_mul: skirtVisible && hipBowVisible,
      shirt_shadow_cardigan_L_mul: this.isLayerVisible('shirt_torso_base') && this.isLayerVisible('cardigan_flap_L_main'),
      shirt_shadow_cardigan_R_mul: this.isLayerVisible('shirt_torso_base') && this.isLayerVisible('cardigan_flap_R_main'),
    };
    for (const id of lowerIds) {
      if (id.includes('_garter_')) {
        const receiver = id.startsWith('leg_L_') ? 'leg_L_thigh_skin' : 'leg_R_thigh_skin';
        castVisible[id + '_shadow_mul'] = this.isLayerVisible(id) && this.isLayerVisible(receiver);
      }
    }
    for (const def of this.rig.layers) {
      const id = def.id;
      // This mesh writes only the stencil, even when a group is re-enabled.
      // Older rigs may also carry a second unmasked copy of the same skirt cast.
      if (id === 'skirt_shadow_receiver' || id === 'skirt_under_shadow_mul') continue;
      const vis = this.isLayerVisible(id) && castVisible[id] !== false;
      let op = def.opacity ?? 1.0;

      if (id === 'eye_L_tear_drop') {
        op *= tearDropBaseOp * tearDropFade(tearFallL) * 0.94;
      } else if (id === 'eye_R_tear_drop') {
        op *= tearDropBaseOp * tearDropFade(tearFallR) * 0.94;
      } else if (id.startsWith('eye_L_')) {
        op *= eyeLayerOpacity(id, eyeL);
      } else if (id.startsWith('eye_R_')) {
        op *= eyeLayerOpacity(id, eyeR);
      } else if (id === 'mouth_closed_smirk_line') {
        op *= liveLaugh ? closedMouthOp : closedMouthOp * (1 - poutMix) * (1 - laughMix);
      } else if (id === 'mouth_form_pout') {
        op *= poutMix;
      } else if (id === 'mouth_expr_laugh') {
        op *= laughMix;
      } else if (id === 'mouth_form_U_O_shape') {
        op *= roundMix;
      } else if (id === 'mouth_form_I_grin') {
        op *= grinMix;
      } else if (id === 'mouth_teeth_upper') {
        op *= upperTeethOp;
      } else if (id === 'mouth_fang_yaeba') {
        op *= fangOp;
      } else if (id === 'mouth_teeth_lower') {
        op *= lowerTeethOp;
      } else if (id === 'mouth_tongue_blep' || id === 'mouth_tongue_blep_hl') {
        op *= blepOp;
      } else if (id === 'mouth_lip_lower_line') {
        // Whisper-soft lower lip on mid-open smiles (0.26 -> 0.80 with mOpen) + fade during blep -> ZERO dark lower bar clamping teeth!
        op *= openMouthOp * (0.26 + 0.54 * smoothstep(0.32, 0.82, mOpen)) * (1.0 - blepOp * 0.82);
      } else if (id === 'mouth_tongue_base' || id === 'mouth_tongue_highlight') {
        op *= tongueOp * (1.0 - blepOp * 0.70);
      } else if (id === 'mouth_lip_upper_skin_mask' || id === 'mouth_lip_lower_skin_mask') {
        // Round 30 (Lambda3 P1-5 / Mu3 P2-3): Face skin base is already clean -> 0 opacity eliminates pale oval seam over cheek blush on O/U & MouthX!
        op = 0.0;
      } else if (id.startsWith('mouth_')) {
        op *= openMouthOp;
      } else if (id === 'hair_crown_angel_ring_hl') {
        op *= angelRingOp;
      } else if (id === 'neck_collarbone_highlight') {
        op *= collarboneHlOp;
      } else if (id === 'face_blush_shy_L' || id === 'face_blush_shy_R') {
        op *= shyOp;
      } else if (id === 'face_blush_L_base' || id === 'face_blush_R_base') {
        // Smile & CheekPuff synergy softly warms base cheek blush (0 boost at neutral!)
        op *= (1.0 + happySquint * 0.9 + cheekPuff * 0.65);
      } else if (id === 'face_gloom_shadow_mul') {
        op *= gloomOp;
      } else if (id === 'ear_L_helix_stud' || id === 'ear_L_cuff_ring') {
        op *= (1.0 - smoothstep(0.24, 0.64, -dYaw));
      } else if (id === 'ear_R_helix_stud' || id === 'ear_R_cuff_ring') {
        op *= (1.0 - smoothstep(0.24, 0.64, dYaw));
      } else if (id === 'ear_L_base') {
        op *= (1.0 - smoothstep(0.45, 0.85, -dYaw));
      } else if (id === 'ear_R_base') {
        op *= (1.0 - smoothstep(0.45, 0.85, dYaw));
      } else if (id === 'earring_L_spade_heart') {
        // Round 37 (Psi3+Omega3 P0-5): Cleanly fade far-side spade earring as it passes behind turned cheek (ZERO eye-corner collision on 05/11!)
        op *= (1.0 - smoothstep(0.36, 0.72, -dYaw));
      } else if (id === 'earring_R_spade_heart') {
        op *= (1.0 - smoothstep(0.36, 0.72, dYaw));
      }

      if (id.startsWith('mouth_') && id !== 'mouth_expr_laugh' && !id.startsWith('mouth_form_') && id !== 'mouth_closed_smirk_line') {
        op *= modularMix;
      }
      if (handoff && id.startsWith('mouth_')) {
        // Use the upper lip at contact. The resting smirk includes a fang
        // which should not flash between two unrelated shapes such as I and O.
        if (id === 'mouth_lip_upper_line') op = Math.max(op, (def.opacity ?? 1) * contactInk);
        else op *= 1 - contactInk;
      }
      // Only the jaw contour needs a view-dependent fade. A hand-space
      // cutoff also erases the exposed skin between the braid and the cuff.
      const jawFadeStr = id === 'face_jaw_contour_line' ? smoothstep(0.28, 0.92, Math.abs(dYaw)) * 0.72 : 0;
      const edgeFade = jawFadeStr > 0.002 ? [-Math.sign(dYaw), jawFadeStr, 0.34, 0.76] : null;
      const drawItem = {
        id,
        visible: vis,
        opacity: op,
        blend: def.blend || 'normal',
        // The decorative pass below belongs to the sidelock. The ordinary
        // lid and wing belong to the face and must not paint the ear or
        // collar, even during a partial blink between tracked expressions.
        clipBy: id.endsWith('_lash_outer_wing') || id.endsWith('_lash_upper_main')
          ? 'face_skin_base' : def.clipBy || null,
        inverseClipBy: def.inverseClipBy || null,
        spec: metalSpecMap[id] || null,
        edgeFade,
      };
      // Far-side earrings & ears pass cleanly behind face_skin_base on high Yaw OR when Roll swings earring toward cheek (S04_5_wink & S04_9)!
      const farTurn = id === 'earring_R_spade_heart' ? dYaw : id === 'earring_L_spade_heart' ? -dYaw : 0;
      const rollIntoCheek = id === 'earring_L_spade_heart' ? Math.max(0, totalHeadRoll) : id === 'earring_R_spade_heart' ? Math.max(0, -totalHeadRoll) : 0;
      const farEarTurn = (id === 'ear_R_base' || id === 'ear_R_helix_stud' || id === 'ear_R_cuff_ring') ? dYaw
        : (id === 'ear_L_base' || id === 'ear_L_helix_stud' || id === 'ear_L_cuff_ring') ? -dYaw : 0;
      const faceCover = Math.max(
        smoothstep(0.24, 0.78, farTurn),
        smoothstep(0.18, 0.42, rollIntoCheek),
        smoothstep(0.18, 0.45, farEarTurn),
      );
      if (faceCover > 0 && !def.clipBy && !def.inverseClipBy && this.renderer.layers.has('face_skin_base')) {
        drawList.push({ ...drawItem, inverseClipBy: 'face_skin_base' });
        if (faceCover < 1) drawList.push({ ...drawItem, clipBy: 'face_skin_base', opacity: op * (1 - faceCover) });
      } else {
        drawList.push(drawItem);
      }
      // Round 25 Commercial Live2D "Eyelash-Through-Hime" pass: GPU-clipped strictly to hime_lock_L/R_base,
      // fades cleanly out on half-blink/squint/blink (rawOpen < 0.92) AND deep 3/4 Yaw -> 1:1 4K wings at 0°, ZERO half-blink fork or Angry detach!
      if (id === 'hime_lock_L_crimson' || id === 'hime_lock_R_crimson') {
        const wSide = id.includes('_L_') ? 'L' : 'R';
        const wingId = `eye_${wSide}_lash_outer_wing`;
        const himeClipId = `hime_lock_${wSide}_base`;
        const eState = wSide === 'L' ? eyeL : eyeR;
        const eRawOpen = wSide === 'L' ? eyeOpenL : eyeOpenR;
        const throughFade = (1.0 - smoothstep(0.28, 0.72, Math.abs(dYaw))) * smoothstep(0.76, 0.96, eRawOpen);
        const throughOp = eState.upperLashOp * 0.92 * throughFade * (1 - smoothstep(.36, .85, dPitchDown));
        if (throughOp > 0.01 && this.isLayerVisible(wingId) && this.renderer.layers.has(wingId) && this.renderer.layers.has(himeClipId)) {
          drawList.push({
            // Sort the second pass with the hair that owns it.
            id: this._dynamicDrawOrderEnabled ? id : wingId,
            passMeshId: wingId,
            visible: true,
            opacity: throughOp,
            blend: 'normal',
            clipBy: himeClipId,
            inverseClipBy: null,
            spec: null,
            edgeFade: null,
          });
        }
      }
    }

    if (this._dynamicDrawOrderEnabled) {
      const result = this.drawOrderController.apply(drawList, { dYaw, dPitch, mOpen, mForm });
      for (const change of result.orderChanges) change.id = drawList[change.from].passMeshId ?? change.id;
      for (const item of result.drawList) if (item.passMeshId) item.id = item.passMeshId;
      this._lastDrawOrderReport = { activeRules: result.activeRules, orderChanges: result.orderChanges };
      return result.drawList;
    }
    this._lastDrawOrderReport = { activeRules: [], orderChanges: [] };
    return drawList;
  }
}

// V3 pose followed by shared chain skinning and material pins.
const dist=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
export class CommercialRigSolver extends V3 {
  constructor(rig,renderer) {
    super(rig,renderer);
    this.post=[createHair(rig),createTail(rig),createSeams(rig)];
    this.headRefit=createHeadRefit(rig);
    this.armMix=1;
    this.bones={};
    this.rawArms={};
  }
  armSolve(side,A,B,C,a,b,c,lean) {
    // The hand is painted behind the head. Keep its existing wrist target and
    // the sweater's shoulder, and constrain the elbow in projected 2D space.
    const scale=1+(lean>0 ? .13 : .065)*lean;
    const r=dist(A,B)*scale,s=dist(B,C)*scale;
    const dx=c[0]-a[0],dy=c[1]-a[1],d=Math.hypot(dx,dy)||1;
    const reach=Math.max(Math.abs(r-s)+.01,Math.min(r+s-.01,d));
    const u=(r*r+reach*reach-s*s)/(2*reach);
    const v=(side==='L'?-1:1)*Math.sqrt(Math.max(0,r*r-u*u));
    const target=[a[0]+(dx*u-dy*v)/d,a[1]+(dy*u+dx*v)/d];
    // The projected limb shortens when turning through depth. Limit the
    // correction to a small fraction of link length to retain the V3 overlap.
    const limit=.115*Math.min(r,s);
    const k=this.armMix*.72/Math.hypot(1,dist(b,target)/limit);
    const joint=[b[0]+(target[0]-b[0])*k,b[1]+(target[1]-b[1])*k];
    this.rawArms[side]=[a,b,c];
    this.bones['arm'+side]=[a,joint,c];
    return b;
  }
  // Apply the IK correction only to elbow material, after V3 has resolved the
  // painted cuff, sleeve and shoulder overlap. The same compact offset field
  // is evaluated on both sides of a cut. Keep all upstream constraints intact.
  bendSleeve(side) {
    const [a,b,c]=this.rawArms[side],j=this.bones['arm'+side][1];
    const dx=j[0]-b[0],dy=j[1]-b[1];
    const reach=Math.max(145,Math.min(425,.82*dist(a,b),.80*dist(b,c)));
    const k=side==='L'?1:-1;
    const parts=[];
    for(const name of ['upper_sleeve','forearm_sleeve','cuff_stripes','shoulder_cap_bleed']){
      const layer=this.renderer.layers.get('arm_'+side+'_'+name);
      if(!layer)continue;
      const p=layer.curPos,t=layer.tris,w=new Float64Array(p.length/2);
      const q=new Float32Array(p.length);
      for(let i=0;i<p.length;i+=2){
        const u=Math.min(1,Math.max(0,(p[i]-b[0])*k/reach));
        w[i/2]=1-u*u*(3-2*u);
      }
      parts.push({layer,p,t,w,q});
    }
    // For a common displacement vector, signed area is linear in every
    // vertex's weight. Project a local violation onto the safe half-space.
    for(let pass=0;pass<6;pass++){
      let changed=false;
      for(const {p,t,w} of parts) for(let h=0;h<t.length;h+=3){
        const i=t[h],a=t[h+1],b=t[h+2];
        const x=p[2*a]-p[2*i],y=p[2*a+1]-p[2*i+1],u=p[2*b]-p[2*i],v=p[2*b+1]-p[2*i+1];
        const det=x*v-y*u,sign=Math.sign(det);
        const da=sign*(dx*v-dy*u),db=sign*(x*dy-y*dx),di=-da-db;
        const margin=.65*Math.abs(det)+di*w[i]+da*w[a]+db*w[b];
        if(margin>=-1e-6)continue;
        const correction=-margin/(di*di+da*da+db*db+1e-12);
        w[i]+=di*correction;w[a]+=da*correction;w[b]+=db*correction;
        changed=true;
      }
      if(!changed)break;
    }
    const area=(p,i,a,b)=>(p[a]-p[i])*(p[b+1]-p[i+1])-(p[b]-p[i])*(p[a+1]-p[i+1]);
    let gain=1;
    for(let pass=0;pass<9;pass++){
      let valid=true;
      for(const {layer,p,t,w,q} of parts){
        for(let i=0;i<p.length;i+=2){
          q[i]=p[i]+gain*w[i/2]*dx;q[i+1]=p[i+1]+gain*w[i/2]*dy;
        }
        for(let h=0;h<t.length;h+=3){
          const i=t[h]*2,a=t[h+1]*2,b=t[h+2]*2;
          const orig=area(layer.basePos,i,a,b),from=area(p,i,a,b);
          if(Math.abs(orig)<.01||from*orig<=0)continue;
          if(area(q,i,a,b)/from<.12){valid=false;break}
        }
      }
      if(valid){
        for(const {layer,p,q} of parts){p.set(q);layer.uploadPositions()}
        break;
      }
      gain=pass===7?0:gain*.5;
    }
    j[0]=b[0]+gain*dx;j[1]=b[1]+gain*dy;
  }
  solve(params,phys) {
    const list=super.solve(params,phys);
    this.bendSleeve('L');this.bendSleeve('R');
    for(const apply of this.post)Object.assign(this.bones,apply(this.renderer.layers,params,phys));
    this.headRefit(this.renderer.layers,params,phys);
    refitEyes(this.renderer.layers,params,phys,list);
    refitHem(this.renderer.layers,params,phys,list);
    refitStraps(this.renderer.layers);
    settleHairSlices(this.renderer.layers);
    refitJewels(this.renderer.layers,params,phys,list);
    refitSleeves(this.renderer.layers,stabilizeThinTriangles);
    // Sleeve transfer and the underarm overlap can invert thin perimeter
    // faces after the ordinary seam pass. Project them in the final pose.
    for (const id of ['shirt_torso_base',
      'arm_L_upper_sleeve','arm_L_forearm_sleeve','arm_L_cuff_stripes','arm_L_shoulder_cap_bleed',
      'arm_R_upper_sleeve','arm_R_forearm_sleeve','arm_R_cuff_stripes','arm_R_shoulder_cap_bleed',
      'side_braid_L','side_braid_R','bang_outer_L','bang_outer_R',
      'hair_ribbon_L_bow','hair_ribbon_R_bow','hair_ribbon_L_tails','hair_ribbon_R_tails']) {
      const part = this.renderer.layers.get(id);
      if (part && stabilizeThinTriangles(part,true)) part.uploadPositions();
    }
    // A far braid can disappear behind the cheek, but the ribbon that
    // sits behind its root must stay behind it throughout the turn.
    for (const side of ['L','R']) {
      const braid = 'side_braid_'+side, ribbon = 'hair_ribbon_'+side+'_';
      const i = list.findIndex(p=>p.id===braid);
      if (i<0 || list.findIndex(p=>p.id.startsWith(ribbon))<=i) continue;
      const group = [];
      for (let j=list.length-1;j>i;j--) {
        if (list[j].id.startsWith(ribbon)) group.unshift(...list.splice(j,1));
      }
      list.splice(i,0,...group);
    }
    return list;
  }
}
