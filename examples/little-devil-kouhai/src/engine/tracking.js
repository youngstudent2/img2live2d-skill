/**
 * V3 Commercial Tracking Drivers:
 * - Cursor Follow
 * - SSR High-Angle Autonomous Showcase (wink, wing flutter, A-I-U-O chuckle, look-up tease)
 * - MediaPipe FaceLandmarker Webcam Tracking (52 ARKit-compatible blendshapes)
 * - Web Audio API Formant-Aware Mic Lip-Sync (estimates both MouthOpen AND Vowel Form A/I/U-O!)
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export class VowelMicLipSync {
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
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.55;
    src.connect(this.analyser);
    this.data = new Uint8Array(this.analyser.frequencyBinCount);
    this.active = true;
  }

  stop() {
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

export class WebcamFaceTracker {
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
      videoEl.srcObject = this.stream;
      await videoEl.play();

      if (!this.landmarker) {
        onStatus?.('正在加载 MediaPipe ARKit 面捕…');
        const visionMod = await import(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs'
        );
        const { FaceLandmarker, FilesetResolver } = visionMod;
        const fileset = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
      }
      this.active = true;
      onStatus?.('ARKit 52 表情面捕运行中');
    } catch (err) {
      this.stop();
      throw err;
    } finally {
      this.loading = false;
    }
  }

  stop() {
    this.active = false;
    this.loading = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) this.video.srcObject = null;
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
    // BV1tjn66jEub cross-feature synergy: BrowY -> 3rd mouth dimension (raised brow -> :3 cat mouth, furrowed -> sulky pout!)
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

export class SSRIdleDriver {
  sample(t) {
    const cycle = t % 20.0;
    // Flagship VTuber lively showcase idle: wide BV1Hw411W7Fy 00:11 elliptical 9-axis arc, forward lean, wink+blep, puffed-cheek sulk, skyward stretch!
    let angleX = Math.sin(t * 0.72) * 32 + Math.sin(t * 1.45) * 6.5;
    let angleY = Math.cos(t * 0.72) * 20.0 + Math.sin(t * 0.42) * 6.0;
    let angleZ = -Math.sin(t * 0.72) * 18.0 + Math.sin(t * 1.44) * 6.0;
    let bodyLeanZ = Math.sin(t * 0.38) * 0.16;
    let eyeBallX = Math.sin(t * 0.85 + 0.25) * 0.68;
    let eyeBallY = Math.sin(t * 0.52) * 0.34;
    let eyeOpenL = 1.0, eyeOpenR = 1.0, eyeSmile = 0.0, eyeSmileL = null, eyeSmileR = null;
    let mouthOpen = 0.0, mouthForm = 0.28, mouthMood = 0.0;
    let mouthX = 0.0, cheekPuff = 0.0, tongueOut = 0.0, mouthShrug = 0.0;
    let browLY = 0.0, browRY = 0.0, shyBlush = 0.0, eyeSparkle = 0.0;

    if (cycle > 3.2 && cycle < 6.0) {
      // Beat 1: Close-Up Forward Lean + Big Tilt Wink + Impish Tongue-Out Blep!
      const p = Math.sin(((cycle - 3.2) / 2.8) * Math.PI);
      bodyLeanZ = p * 0.88;
      eyeOpenL = 1.0;
      eyeOpenR = 1.0 - p * 0.99;
      eyeSmileL = p * 0.16;
      eyeSmileR = p * 0.88;
      eyeSmile = 0.5 * (eyeSmileL + eyeSmileR);
      angleZ += p * 16;
      angleX -= p * 10;
      angleY -= p * 8;
      browLY += p * 0.34;
      browRY -= p * 0.08;
      tongueOut = p * 0.88;
      mouthX = p * 0.35;
      eyeSparkle = p * 0.65;
      shyBlush = p * 0.28;
    } else if (cycle > 8.2 && cycle < 11.0) {
      // Beat 2: Energetic AEIOU Chuckle + Big Head Toss (whips twintails & wings!)
      const env = Math.sin(((cycle - 8.2) / 2.8) * Math.PI);
      mouthOpen = env * (0.48 + 0.44 * (0.5 + 0.5 * Math.sin(t * 11.0)));
      mouthForm = Math.sin(t * 3.8) * 0.78;
      mouthMood = env * 0.55;
      angleY += env * 12;
      angleZ += Math.sin(t * 2.8) * 14 * env;
      eyeSmile = env * 0.55;
      browLY += env * 0.38;
      browRY += env * 0.38;
      eyeSparkle = env * 0.5;
    } else if (cycle > 12.6 && cycle < 15.6) {
      // Beat 3: VBridger Puffed-Cheek Sulky Pout + Shy Lean!
      const env = Math.sin(((cycle - 12.6) / 3.0) * Math.PI);
      cheekPuff = env * 0.92;
      mouthX = -env * 0.48;
      mouthShrug = env * 0.45;
      shyBlush = env * 0.90;
      bodyLeanZ = env * 0.42;
      angleY -= env * 16;
      angleX += env * 14;
      angleZ -= env * 12;
      browLY -= env * 0.28;
      browRY -= env * 0.28;
      mouthForm = -0.58 * env;
    } else if (cycle > 16.6 && cycle < 19.2) {
      // Beat 4: Skyward Look-Up & Back-Lean Stretch (shows off NB3 bare neck & collarbones!)
      const env = Math.sin(((cycle - 16.6) / 2.6) * Math.PI);
      angleY += env * 24;
      bodyLeanZ = -env * 0.52;
      mouthOpen = env * 0.28;
      mouthForm = 0.45;
      browLY += env * 0.32;
      browRY += env * 0.32;
    }

    return {
      angleX: clamp(angleX, -42, 42),
      angleY: clamp(angleY, -38, 38),
      angleZ: clamp(angleZ, -38, 38),
      bodyAngleX: clamp(angleX * 0.54, -28, 28),
      bodyAngleY: clamp(angleY * 0.50, -22, 22),
      bodyAngleZ: clamp(angleZ * 0.56, -24, 24),
      bodyLeanZ: clamp(bodyLeanZ, -1, 1),
      eyeOpenL, eyeOpenR, eyeSmile, eyeSmileL: eyeSmileL ?? eyeSmile, eyeSmileR: eyeSmileR ?? eyeSmile, eyeBallX, eyeBallY,
      browLY, browRY, mouthOpen, mouthForm, mouthMood,
      mouthX, cheekPuff, tongueOut, mouthShrug,
      shyBlush, eyeSparkle,
    };
  }
}
