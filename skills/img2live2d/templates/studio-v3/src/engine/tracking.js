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
    this.active = this.loading = false;
    this.session = 0;
    this.onEnded = null;
    this.gainDb = 0;
    this.reset();
  }

  reset() {
    this.open = 0;
    this.form = 0.25;
    this.levelDb = -100;
    this.floorDb = -62;
    this.lastMs = null;
    this.lastVoice = -Infinity;
    this.speaking = false;
  }

  // Kept separate so the offline driver test uses the exact Web Audio graph.
  attachAnalyser(source) {
    const a = this.analyser = this.ctx.createAnalyser();
    a.fftSize = 2 ** Math.round(Math.log2(this.ctx.sampleRate * 0.040));
    a.smoothingTimeConstant = 0;
    source.connect(a); // Never route a live microphone to the speakers.
    this.spectrum = new Float32Array(a.frequencyBinCount);
    this.samples = new Float32Array(a.fftSize);
  }

  async start() {
    if (this.active || this.loading) return;
    const session = ++this.session;
    this.loading = true;
    this.reset();
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      const ctx = this.ctx = new Context({ latencyHint: 'interactive' });
      // Keep resume inside the original user gesture even if the permission
      // dialog stays up. Do not leave a late permission grant recording.
      const ready = ctx.resume().catch(error => error);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false },
        video: false,
      });
      if (session !== this.session) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      this.track = stream.getAudioTracks()[0];
      if (!this.track || this.track.readyState === 'ended') throw Error('麦克风不可用');
      this.track.addEventListener('ended', () => {
        if (session !== this.session) return;
        this.stop();
        this.onEnded?.(new Error('麦克风已断开，请重新开启'));
      }, { once: true });
      const error = await ready;
      if (session !== this.session) return;
      if (error) throw error;
      this.attachAnalyser(ctx.createMediaStreamSource(stream));
      this.active = true;
    } catch (error) {
      if (session !== this.session) return;
      this.stop();
      throw error;
    } finally {
      if (session === this.session) this.loading = false;
    }
  }

  stop() {
    this.session++;
    this.active = this.loading = false;
    this.stream?.getTracks().forEach(t => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = this.track = this.ctx = this.analyser = this.samples = this.spectrum = null;
    this.reset();
  }

  sample(now = performance.now()) {
    const a = this.analyser;
    if (!this.active || !a) return { open: 0, form: 0.25, speaking: false };
    const dt = this.lastMs == null ? 1000 / 60 : clamp(now - this.lastMs, 0, 80);
    this.lastMs = now;
    const valid = !this.track || (!this.track.muted && this.track.readyState !== 'ended' && this.ctx.state === 'running');
    let db = -100, voiced = false, shape = 0.25;
    if (valid) {
      // Byte FFT levels are logarithmic display values. Measure actual PCM
      // amplitude, then use linear band powers only for voice and vowel cues.
      a.getFloatTimeDomainData(this.samples);
      let sum = 0, energy = 0, peak = 0;
      for (let i = 0; i < this.samples.length; i++) {
        const x = this.samples[i];
        sum += x; energy += x * x; peak = Math.max(peak, Math.abs(x));
      }
      const n = this.samples.length;
      const rms = Math.sqrt(Math.max(0, energy / n - (sum / n) ** 2));
      db = Number.isFinite(rms) ? 20 * Math.log10(Math.max(1e-5, rms)) : -100;
      if (db > -70 && peak < 10 * rms) {
        a.getFloatFrequencyData(this.spectrum);
        const hz = this.ctx.sampleRate / a.fftSize;
        let low = 0, u = 0, mid = 0, high = 0, hiss = 0, max = 0;
        for (let i = 1; i < this.spectrum.length && i * hz < 8000; i++) {
          const f = i * hz, power = 10 ** (this.spectrum[i] / 10);
          if (f < 155) low += power;
          else if (f < 530) u += power;
          else if (f < 1440) mid += power;
          else if (f < 3550) high += power;
          else hiss += power;
          if (f >= 155 && f < 3550) max = Math.max(max, power);
        }
        const speech = u + mid + high;
        // Reject broadband transients and the tail of a low-frequency hum
        // at the edge of the FFT window. Keep /i/ as well as low /u/ voiced.
        voiced = speech > 0.12 * low && speech > 1.3 * hiss && max > 0.050 * speech
          && speech > rms * rms * 0.006;
        // Keep the smile small. Rounded and wide vowels change lip width,
        // never the selected emotion or the length of the face.
        const round = Math.sqrt(u), center = Math.sqrt(mid), bright = Math.sqrt(high) * 1.95;
        shape = clamp(0.12 + 0.50 * (bright - 0.70 * round) /
          (center + 0.58 * round + 0.45 * bright + 1e-8), -0.53, 0.61);
      }
    }
    this.levelDb = db;
    // Learn a bounded room floor only outside speech. A loud syllable must
    // not raise the threshold for the following quiet one.
    if (!voiced && db > -90) {
      const floor = clamp(db, -68, -51);
      this.floorDb = lerp(this.floorDb, floor, 1 - Math.exp(-dt / (floor > this.floorDb ? 420 : 900)));
    }
    const gate = Math.max(-54 - this.gainDb, this.floorDb + 6 - this.gainDb * 0.35);
    const active = voiced && db > gate - (this.speaking ? 3 : 0);
    if (active) this.lastVoice = now;
    // Keep expression ownership through short consonants, but let the lips
    // close between syllables. The hangover never holds the mouth open.
    this.speaking = now - this.lastVoice < 145;
    const strength = clamp((db - gate + 2) / 10, 0, 1);
    const volume = clamp((db + this.gainDb + 56) / 52, 0, 1);
    const raw = active ? strength * (0.07 + 0.42 * volume) : 0;
    const tau = raw > this.open ? 27 : 36;
    this.open = lerp(this.open, raw, 1 - Math.exp(-dt / tau));
    if (this.open < 0.008) this.open = 0;
    if (active || !this.speaking) {
      this.form = lerp(this.form, active ? shape : 0.25, 1 - Math.exp(-dt / (active ? 52 : 86)));
    }
    return { open: this.open, form: this.form, speaking: this.speaking };
  }
}

export class WebcamFaceTracker {
  constructor() {
    this.active = false;
    this.loading = false;
    this.video = this.stream = this.landmarker = null;
    this.session = 0;
    this.onEnded = null;
    this.neutral = {
      angleX: 0, angleY: 0, angleZ: 0, bodyAngleY: 0, bodyLeanZ: 0,
      eyeOpenL: 1, eyeOpenR: 1, eyeSmileL: 0, eyeSmileR: 0, eyeSmile: 0,
      eyeBallX: 0, eyeBallY: 0, browLY: 0, browRY: 0, browAngle: 0,
      mouthOpen: 0, mouthForm: 0.25, mouthMood: 0, mouthX: 0,
      cheekPuff: 0, tongueOut: 0, mouthShrug: 0, pupilScale: 1,
    };
    this.resetPose();
  }

  resetPose() {
    this.tracked = false;
    this.baseTz = this.lastFace = this.lastUpdate = this.lastSample = null;
    this.lastTime = this.lastDetect = -1;
    this.frameCount = this.failures = 0;
    this.result = { ...this.neutral };
  }

  async createLandmarker(current) {
    const { FaceLandmarker, FilesetResolver } = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs');
    const fileset = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
    if (!current()) return null;
    // Older Studio servers serve WASM as octet-stream. Hand the runtime
    // typed bytes once instead of fetching it again on compile or GPU retry.
    const binary = await fetch(fileset.wasmBinaryPath);
    if (!binary.ok) throw Error('面捕组件加载失败，HTTP ' + binary.status);
    const url = URL.createObjectURL(new Blob([await binary.blob()], { type: 'application/wasm' }));
    try {
      for (const delegate of ['GPU', 'CPU']) {
        if (!current()) return null;
        try {
          return await FaceLandmarker.createFromOptions({ ...fileset, wasmBinaryPath: url }, {
            baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', delegate },
            runningMode: 'VIDEO', numFaces: 1,
            outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
          });
        } catch (error) {
          if (delegate === 'CPU') throw error;
          if (current()) this.status?.('面捕正在切换到 CPU…');
        }
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async start(videoEl, onStatus) {
    if (this.active || this.loading) return;
    const ticket = ++this.session;
    const current = () => this.session === ticket;
    this.resetPose();
    this.loading = true;
    this.status = onStatus;
    this.video = videoEl;
    try {
      onStatus?.('正在请求摄像头权限…');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' }, audio: false,
      });
      if (!current()) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      for (const track of stream.getTracks()) {
        track.addEventListener?.('ended', () => {
          if (current()) this.interrupted(new Error('摄像头已断开，请重新开启'));
        }, { once: true });
      }
      videoEl.srcObject = stream;
      await videoEl.play();
      if (!current()) return;
      onStatus?.('正在加载本地面捕模型…');
      const model = await this.createLandmarker(current);
      if (!current()) {
        model?.close?.();
        return;
      }
      this.landmarker = model;
      // currentTime can advance every display tick even for a 15 FPS webcam.
      // Only run inference once per presented frame where the API is available.
      if (videoEl.requestVideoFrameCallback) {
        const presented = () => {
          if (!current()) return;
          this.frameCount++;
          this.callback = videoEl.requestVideoFrameCallback(presented);
        };
        this.callback = videoEl.requestVideoFrameCallback(presented);
      }
      this.active = true;
      onStatus?.('面捕已开启，等待人脸');
    } catch (err) {
      if (!current()) return;
      this.stop();
      throw err;
    } finally {
      if (current()) this.loading = false;
    }
  }

  interrupted(error) {
    this.stop();
    this.onEnded?.(error);
  }

  stop() {
    this.session++;
    this.active = this.loading = false;
    if (this.callback != null) this.video?.cancelVideoFrameCallback?.(this.callback);
    this.callback = null;
    this.stream?.getTracks().forEach(track => track.stop());
    if (this.video) this.video.srcObject = null;
    try { this.landmarker?.close?.(); } catch { /* The GPU context may already be lost. */ }
    this.video = this.stream = this.landmarker = this.status = null;
    this.resetPose();
  }

  update(nowMs) {
    if (!this.active || !this.landmarker || !this.video) return null;
    if (!Number.isFinite(nowMs)) return this.result;
    const dt = this.lastUpdate == null ? 0 : Math.max(0, nowMs - this.lastUpdate);
    this.lastUpdate = nowMs;
    const frame = this.callback != null ? this.frameCount : this.video.currentTime;
    if (this.video.readyState >= 2 && Number.isFinite(frame) && frame !== this.lastTime &&
        !this.stream?.getTracks().some(track => track.muted)) {
      this.lastTime = frame;
      this.lastDetect = Math.max(Math.floor(nowMs), this.lastDetect + 1);
      let out;
      try {
        out = this.landmarker.detectForVideo(this.video, this.lastDetect);
        this.failures = 0;
      } catch (error) {
        // Keep the render loop alive through a bad camera frame.
        if (++this.failures >= 4) {
          this.interrupted(error);
          return null;
        }
      }
      const categories = out?.faceBlendshapes?.[0]?.categories;
      if (Array.isArray(categories) && categories.length) {
        const scores = Object.create(null);
        for (const c of categories) {
          if (c?.categoryName && Number.isFinite(c.score)) scores[c.categoryName] = clamp(c.score, 0, 1);
        }
        if (Object.keys(scores).length) {
          const interval = this.lastSample == null ? 1000 / 30 : clamp(nowMs - this.lastSample, 1, 66);
          this.lastSample = this.lastFace = nowMs;
          this.solve(scores, out.facialTransformationMatrixes?.[0]?.data, out.faceLandmarks?.[0], interval);
          if (!this.tracked) this.status?.('面捕跟踪中');
          this.tracked = true;
          return this.result;
        }
      }
    }

    // Debounce very short dropouts, then release even if video.currentTime
    // stopped changing. Never leave a blink or an open jaw stuck on screen.
    if (this.lastFace != null && nowMs - this.lastFace >= 120) {
      if (this.tracked) this.status?.('等待人脸，已回正');
      this.tracked = false;
      this.baseTz = this.lastSample = null;
      const elapsed = Math.min(dt, nowMs - this.lastFace - 120);
      for (const [key, rest] of Object.entries(this.neutral)) {
        const delta = (this.result[key] - rest) * Math.exp(-elapsed / (key === 'mouthOpen' ? 45 : 105));
        this.result[key] = Math.abs(delta) < 0.001 ? rest : rest + delta;
      }
    }
    return this.result;
  }

  solve(bs, m, points, dt) {
    const r = this.result;
    const blend = (key, value, ms) => {
      r[key] = lerp(r[key], value, 1 - Math.exp(-dt / ms));
    };
    let yaw = 0, pitch = 0, roll = 0, lean = 0;
    if (m?.length === 16 && [0,1,2,6,10].every(i => Number.isFinite(m[i]))) {
      const degrees = 180 / Math.PI;
      pitch = Math.atan2(m[6], m[10]) * degrees;
      yaw = Math.atan2(-m[2], Math.hypot(m[0], m[1])) * degrees;
      roll = Math.atan2(m[1], m[0]) * degrees;
      const tz = m[14];
      if (Number.isFinite(tz) && Math.abs(tz) > 1e-3) {
        this.baseTz ??= tz;
        lean = clamp((tz - this.baseTz) / 14, -1, 1);
      }
    }
    blend('angleX', clamp(-yaw * 1.45, -42, 42), 46);
    blend('angleY', clamp(-pitch * 1.38, -38, 38), 46);
    blend('angleZ', clamp(roll * 1.25, -38, 38), 46);
    r.bodyAngleY = r.angleY * 0.45;
    blend('bodyLeanZ', lean, 92);

    // The input is unmirrored. The preview mirrors it, and the rig's L is
    // drawn at screen left, matching the performer's anatomical left.
    const score = name => bs[name] ?? 0;
    for (const side of ['Left', 'Right']) {
      const id = side[0];
      const eye = 1 - score('eyeBlink' + side) * 1.38 + score('eyeWide' + side) * 0.22;
      blend('eyeOpen' + id, clamp(eye, 0, 1.15), 21);
      const squint = score('cheekSquint' + side) * 0.65 + score('eyeSquint' + side) * 0.35 +
        score('mouthSmile' + side) * 0.55;
      blend('eyeSmile' + id, clamp((squint - 0.22) * 1.65, 0, 1), 40);
      const brow = score('browOuterUp' + side) * 0.8 + score('browInnerUp') * 0.45 - score('browDown' + side);
      blend('brow' + id + 'Y', clamp(brow * 1.35, -1, 1), 50);
    }
    const mean = name => (score(name + 'Left') + score(name + 'Right')) / 2;
    r.eyeSmile = (r.eyeSmileL + r.eyeSmileR) / 2;
    blend('pupilScale', 1 - clamp((mean('eyeWide') - 0.38) * 1.8, 0, 1) * 0.36, 50);
    const lookX = score('eyeLookOutRight') - score('eyeLookInRight') +
      score('eyeLookInLeft') - score('eyeLookOutLeft');
    blend('eyeBallX', clamp(lookX * 0.8, -1, 1), 34);
    blend('eyeBallY', clamp((mean('eyeLookUp') - mean('eyeLookDown')) * 1.7, -1, 1), 34);
    blend('browAngle', clamp((score('browInnerUp') - mean('browDown')) * 1.2, -0.8, 0.8), 50);

    // A lowered jaw can still have sealed lips. Use the inner lip gap
    // normal to the mouth corners, in image pixels to account for aspect.
    const close = score('mouthClose');
    let opening = Math.max(0, score('jawOpen') - 0.035) * 1.05 * (1 - close);
    if (points?.[291] && points[61] && points[13] && points[14]) {
      const w = this.video.videoWidth || 640, h = this.video.videoHeight || 480;
      const dx = (points[291].x - points[61].x) * w, dy = (points[291].y - points[61].y) * h;
      const lipX = (points[14].x - points[13].x) * w, lipY = (points[14].y - points[13].y) * h;
      const span2 = dx * dx + dy * dy;
      const gap = Math.abs(dx * lipY - dy * lipX) / span2;
      if (span2 > 16 && Number.isFinite(gap)) {
        const measured = Math.max(0, gap - 0.022);
        opening = (opening * 0.6 + measured * 0.4) * clamp(measured / 0.045, 0, 1);
      }
    }
    const target = opening < 0.40 ? opening : 0.40 + 0.16 * Math.tanh((opening - 0.40) / 0.16);
    blend('mouthOpen', target, target > r.mouthOpen ? 24 : 30);
    const round = score('mouthPucker') + score('mouthFunnel') * 0.60;
    const form = 0.25 - Math.min(0.15, target * 0.6) + mean('mouthSmile') * 0.76 - round;
    blend('mouthForm', clamp(form, -0.60, 0.66), 41);
    // Brow-to-mouth synergy is already applied once by the rig solver.
    blend('mouthMood', -mean('mouthFrown') * 0.45, 54);
    blend('mouthX', (score('mouthRight') - score('mouthLeft')) * 0.72, 42);
    blend('cheekPuff', clamp((score('cheekPuff') - 0.08) * 1.15, 0, 1), 55);
    blend('tongueOut', clamp((score('tongueOut') - 0.1) * 1.1, 0, 1), 40);
    const shrug = (score('mouthShrugUpper') + score('mouthShrugLower')) * 0.45 - mean('mouthLowerDown') * 0.42;
    blend('mouthShrug', clamp(shrug, -0.42, 0.5), 50);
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
