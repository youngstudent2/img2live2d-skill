/**
 * Commercial V3 Multi-Zone Live2D Physics System
 * Drives 200+ layers with staggered spring-damper chains:
 * - 6 independent twin-tail strands per side (12 staggered hair chains)
 * - 5 front bangs + hime side locks + side braids
 * - High-frequency jelly eye catchlights
 * - Earrings, horn heart rings, choker pendant, chest bow, waist bat chain, thigh garter charm
 * - Back devil wings breathing flutter + emotional flap
 * - 4-segment devil tail + secondary tail ribbon lag
 * - Cardigan front flaps & pleated skirt breeze
 */

export class Spring1D {
  constructor(k = 140, d = 10, init = 0) {
    this.k = k;
    this.d = d;
    this.x = init;
    this.v = 0;
  }
  step(target, dt, impulse = 0) {
    const h = Math.min(dt, 0.033);
    const a = (target - this.x) * this.k - this.v * this.d + impulse;
    this.v += a * h;
    this.x += this.v * h;
    return this.x;
  }
}

export class Spring2D {
  constructor(k = 140, d = 11) {
    this.sx = new Spring1D(k, d);
    this.sy = new Spring1D(k, d);
  }
  step(tx, ty, dt, ix = 0, iy = 0) {
    return { x: this.sx.step(tx, dt, ix), y: this.sy.step(ty, dt, iy) };
  }
}

export class PendulumChain {
  constructor(links = 3, k = 88, d = 6.2) {
    this.links = Array.from({ length: links }, (_, i) =>
      new Spring1D(k * Math.pow(0.84, i), d * Math.pow(0.88, i), 0)
    );
  }
  step(baseAccel, wind, dt) {
    const out = [];
    let prev = 0;
    for (let i = 0; i < this.links.length; i++) {
      const target = prev * 0.72 + wind * (1 + i * 0.34);
      const imp = baseAccel * (1.05 + i * 0.42);
      prev = this.links[i].step(target, dt, imp);
      out.push(prev);
    }
    return out;
  }
}

export class CommercialLive2DPhysics {
  constructor() {
    this.time = 0;
    this.breathPhase = 0;
    this.prev = { x: 0, y: 0, z: 0, bx: 0, by: 0, bz: 0, leanZ: 0, gx: 0, gy: 0, eoL: 1, eoR: 1 };

    // 6 staggered twin-tail strands per side (lush soft jelly damping 3.0-4.0 for silky VTuber S-curve overshoot!)
    this.ttStrandsL = Array.from({ length: 6 }, (_, i) =>
      new PendulumChain(3, 46 + i * 5, 3.0 + i * 0.20)
    );
    this.ttStrandsR = Array.from({ length: 6 }, (_, i) =>
      new PendulumChain(3, 45 + i * 5, 3.0 + i * 0.20)
    );

    // 5 front bangs (staggered softer frequencies + 2-link angular wave) + 3-link hime locks + 3-link heavy braids!
    const bangK = [62, 74, 86, 74, 62];
    const bangD = [3.2, 3.6, 4.0, 3.6, 3.2];
    this.bangs = Array.from({ length: 5 }, (_, i) =>
      new Spring2D(bangK[i], bangD[i])
    );
    this.bangChains = Array.from({ length: 5 }, (_, i) =>
      new PendulumChain(2, bangK[i] * 0.92, bangD[i] * 0.94)
    );
    // Quicker at the temples, progressively softer toward the loose ends.
    this.himeL = new PendulumChain(3, 138, 14);
    this.himeR = new PendulumChain(3, 130, 13.5);
    this.braidL = new PendulumChain(3, 56, 3.3);
    this.braidR = new PendulumChain(3, 54, 3.2);

    // Crown & jewelry micro-physics (expressive pendulum overshoot!)
    this.ahoge = new Spring1D(168, 3.6);
    this.ahogeBounce = new Spring1D(185, 4.2);
    this.earringL = new Spring1D(142, 3.4);
    this.earringR = new Spring1D(138, 3.4);
    this.hornRingL = new Spring1D(180, 3.6);
    this.hornRingR = new Spring1D(176, 3.6);
    this.hairRibbonL = new Spring1D(92, 4.4);
    this.hairRibbonR = new Spring1D(90, 4.4);
    this.chokerCharm = new Spring1D(160, 4.0);

    // Jelly optical eye highlights & blink-open micro-elastic rebound!
    this.eyeJellyL = new Spring2D(240, 5.8);
    this.eyeJellyR = new Spring2D(235, 5.8);
    this.blinkBounceL = new Spring1D(265, 6.8);
    this.blinkBounceR = new Spring1D(260, 6.8);
    this.gazeSmooth = new Spring2D(210, 17.5);

    // Body, costume, wings & tail physics (wide lively flutter & wag!)
    this.wingL = new Spring1D(72, 4.2);
    this.wingR = new Spring1D(72, 4.2);
    this.tail = new PendulumChain(4, 74, 4.0);
    this.tailBow = new Spring1D(125, 3.8);
    this.chestBow = new Spring2D(115, 4.8);
    this.cardiganL = new Spring1D(78, 4.8);
    this.cardiganR = new Spring1D(76, 4.8);
    this.waistChain = new Spring1D(132, 3.5);
    this.waistBow = new Spring1D(96, 4.6);
    this.thighCharm = new Spring1D(150, 3.8);
    this.skirtWave = new Spring1D(82, 4.8);

    // Autonomous natural blink & saccade
    this.blinkTimer = 2.2;
    this.blinkProgress = -1;
    this.blinkDuration = 0.14;
    this.autoBlink = 1.0;

    this.saccadeTimer = 1.4;
    this.saccadeX = 0;
    this.saccadeY = 0;
  }

  getNeutralState() {
    const z3 = [0, 0, 0];
    return {
      time: 0,
      breath: 0,
      gaze: { x: 0, y: 0 },
      autoBlink: 1.0,
      ttL: [z3, z3, z3, z3, z3, z3],
      ttR: [z3, z3, z3, z3, z3, z3],
      bangs: Array.from({ length: 5 }, () => ({ x: 0, y: 0, c0: 0, c1: 0 })),
      himeL: [0, 0, 0], himeR: [0, 0, 0], braidL: [0, 0, 0], braidR: [0, 0, 0],
      ahoge: 0, ahogeBounce: 0, earringL: 0, earringR: 0,
      hornRingL: 0, hornRingR: 0, hairRibbonL: 0, hairRibbonR: 0, chokerCharm: 0,
      eyeJellyL: { x: 0, y: 0 }, eyeJellyR: { x: 0, y: 0 },
      blinkBounceL: 0, blinkBounceR: 0,
      wingL: 0, wingR: 0, tail: [0, 0, 0, 0], tailBow: 0,
      chestBow: { x: 0, y: 0 }, cardiganL: 0, cardiganR: 0,
      waistChain: 0, waistBow: 0, thighCharm: 0, skirtWave: 0,
    };
  }

  resetNeutral() {
    this.time = 0;
    this.breathPhase = -Math.PI * 0.5;
    this.prev = { x: 0, y: 0, z: 0, bx: 0, by: 0, bz: 0, leanZ: 0, gx: 0, gy: 0, eoL: 1, eoR: 1 };
    this.saccadeX = 0;
    this.saccadeY = 0;
    this.autoBlink = 1.0;
    this.blinkProgress = -1;
    const z1 = (s) => { s.x = 0; s.v = 0; };
    const z2 = (s) => { z1(s.sx); z1(s.sy); };
    const zc = (c) => c.links.forEach(z1);
    this.ttStrandsL.forEach(zc);
    this.ttStrandsR.forEach(zc);
    this.bangs.forEach(z2);
    this.bangChains.forEach(zc);
    zc(this.himeL); zc(this.himeR); zc(this.braidL); zc(this.braidR);
    z1(this.ahoge); z1(this.ahogeBounce); z1(this.earringL); z1(this.earringR);
    z1(this.hornRingL); z1(this.hornRingR); z1(this.hairRibbonL); z1(this.hairRibbonR); z1(this.chokerCharm);
    z2(this.eyeJellyL); z2(this.eyeJellyR); z1(this.blinkBounceL); z1(this.blinkBounceR); z2(this.gazeSmooth);
    z1(this.wingL); z1(this.wingR); zc(this.tail); z1(this.tailBow);
    z2(this.chestBow); z1(this.cardiganL); z1(this.cardiganR);
    z1(this.waistChain); z1(this.waistBow); z1(this.thighCharm); z1(this.skirtWave);
  }

  update(params, dt, strength = 1.0) {
    const h = Math.max(0.001, Math.min(dt, 0.04));
    this.time += h;
    this.breathPhase += h * 1.9;

    const vx = (params.angleX - this.prev.x) / h;
    const vy = (params.angleY - this.prev.y) / h;
    const vz = (params.angleZ - this.prev.z) / h;
    const vbx = (params.bodyAngleX - this.prev.bx) / h;
    const vby = ((params.bodyAngleY ?? 0) - this.prev.by) / h;
    const vbz = (params.bodyAngleZ - this.prev.bz) / h;
    const leanZ = params.bodyLeanZ ?? 0;
    const vlean = (leanZ - (this.prev.leanZ ?? 0)) / h;
    const curEoL = params.eyeOpenL * (params.autoBlink ? this.autoBlink : 1.0);
    const curEoR = params.eyeOpenR * (params.autoBlink ? this.autoBlink : 1.0);
    const veoL = (curEoL - this.prev.eoL) / h;
    const veoR = (curEoR - this.prev.eoR) / h;

    // Gaze velocity feeds jelly catchlight micro-bounce!
    const gaze = this.gazeSmooth.step(
      params.eyeBallX + this.saccadeX,
      params.eyeBallY + this.saccadeY,
      h
    );
    const vgx = (gaze.x - this.prev.gx) / h;
    const vgy = (gaze.y - this.prev.gy) / h;

    this.prev = {
      x: params.angleX, y: params.angleY, z: params.angleZ,
      bx: params.bodyAngleX, by: params.bodyAngleY ?? 0, bz: params.bodyAngleZ,
      leanZ,
      gx: gaze.x, gy: gaze.y,
      eoL: curEoL, eoR: curEoR,
    };

    const s = strength;
    const softClamp = (v, lim) => Math.tanh(v / lim) * lim;
    // 2.2x-2.6x expressive jelly excitation with smooth tanh saturation so extreme snaps stay silky!
    const headImp = softClamp((-vx * 0.145 - vz * 0.185) * s, 26);
    const vertImp = softClamp((-vy * 0.125 - vlean * 8.5) * s, 22);
    const bodyImp = softClamp((-vbx * 0.165 - vbz * 0.22) * s, 26);
    const breeze = (Math.sin(this.time * 1.35) * 0.085 + Math.sin(this.time * 2.85) * 0.036) * s;
    const breath = 0.5 + 0.5 * Math.sin(this.breathPhase);

    // True world head-tilt angular velocity (includes BOTH angleZ AND bodyAngleZ!) so hair whips organically around gravity plumb!
    const deg = Math.PI / 180;
    const worldTilt = Math.max(-38, Math.min(38, params.angleZ)) * deg
      + Math.max(-24, Math.min(24, (params.bodyAngleZ ?? 0) * 0.72)) * deg * 0.42;
    const worldTiltVel = (vz + vbz * 0.30) * deg;
    const hairGravImp = softClamp((-vx * 0.145 - vz * 0.24 - vbz * 0.085 - worldTiltVel * 6.5) * s, 28);
    const pitchDropTarget = Math.sin(Math.max(-38, Math.min(38, params.angleY)) * deg);

    // Twin-tail 12 strands: silky S-curve whip lag + subtle independent strand phase (exact gravity plumb lives in rig-solver around hair-knot roots!)
    const ttL = this.ttStrandsL.map((ch, i) =>
      ch.step(
        hairGravImp * (0.92 + i * 0.10),
        breeze * (0.95 + i * 0.15) - Math.sin(worldTilt) * 0.14 + Math.sin(this.time * 1.75 + i * 0.78) * 0.052 * s,
        h
      )
    );
    const ttR = this.ttStrandsR.map((ch, i) =>
      ch.step(
        hairGravImp * (0.92 + i * 0.10),
        breeze * (0.90 + i * 0.15) - Math.sin(worldTilt) * 0.14 + Math.cos(this.time * 1.70 + i * 0.84) * 0.052 * s,
        h
      )
    );

    // Front bangs (5 staggered softer 2-link strands) + 3-link hime side locks + 3-link heavy braids!
    const bangs = this.bangs.map((sp, i) => {
      const phase = Math.sin(this.time * (1.9 + i * 0.28) + i * 1.1) * 0.032 * s;
      const xy = sp.step(
        -Math.sin(worldTilt) * 0.10 + breeze * (0.42 + (i % 3) * 0.12) + phase,
        -pitchDropTarget * 0.18 + leanZ * 0.14,
        h,
        hairGravImp * (0.48 + (i === 0 || i === 4 ? 0.22 : (i === 2 ? 0.06 : 0.14))),
        vertImp * 0.56
      );
      const ch = this.bangChains[i].step(
        hairGravImp * (0.56 + (i === 0 || i === 4 ? 0.24 : 0.10)),
        breeze * (0.45 + (i % 3) * 0.14) + phase,
        h
      );
      return { x: xy.x, y: xy.y, c0: ch[0], c1: ch[1] };
    });
    // The solver bends both locks toward world down. Only drive their lag
    // here: a second tilt target in these springs would cancel that bend.
    const templeDrive = -vx * 0.094 - vbx * 0.11 - (vz + vbz * 0.95 * 0.42) * 0.105;
    const spread = -vy * 0.038 + vlean * 1.6;
    const steps = Math.ceil(h * 120);
    const swingLock = (chain, side) => {
      const impulse = softClamp((templeDrive + side * spread) * s, 27);
      const air = breeze * 0.19 + Math.sin(this.time * 1.65 + side * 0.45) * 0.008 * s;
      let angles;
      for (let i = 0; i < steps; i++) angles = chain.step(impulse, air, h / steps);
      return angles;
    };
    const himeL = swingLock(this.himeL, -1);
    const himeR = swingLock(this.himeR, 1);
    const braidL = this.braidL.step(hairGravImp * 1.18, -Math.sin(worldTilt) * 0.16 + breeze * 0.70 + Math.sin(this.time * 1.45 + 0.5) * 0.040 * s, h);
    const braidR = this.braidR.step(hairGravImp * 1.18, -Math.sin(worldTilt) * 0.16 + breeze * 0.66 + Math.cos(this.time * 1.40 + 0.5) * 0.040 * s, h);

    // Accessories & crown (ahoge perks & shivers on shocked wide-eye!)
    const isShocked = (params.pupilScale ?? 1.0) < 0.85 || Math.max(params.eyeOpenL, params.eyeOpenR) > 1.07;
    const shockAhoge = isShocked ? Math.sin(this.time * 48) * 0.20 * s : 0;
    const ahoge = this.ahoge.step(-params.angleZ * 0.026 + Math.sin(this.time * 2.6) * 0.065 * s + shockAhoge, h, headImp * 1.75);
    const ahogeBounce = this.ahogeBounce.step(isShocked ? 0.45 : Math.max(0, leanZ) * 0.22, h, vertImp * 1.75);
    const earringL = this.earringL.step(-params.angleZ * 0.026, h, headImp * 1.65);
    const earringR = this.earringR.step(-params.angleZ * 0.026, h, headImp * 1.62);
    const hornRingL = this.hornRingL.step(-params.angleZ * 0.024, h, headImp * 1.55);
    const hornRingR = this.hornRingR.step(-params.angleZ * 0.024, h, headImp * 1.55);
    const hairRibbonL = this.hairRibbonL.step(-params.angleZ * 0.020 + breeze * 0.48, h, headImp * 1.10);
    const hairRibbonR = this.hairRibbonR.step(-params.angleZ * 0.020 + breeze * 0.48, h, headImp * 1.10);
    const chokerCharm = this.chokerCharm.step(-params.bodyAngleZ * 0.022, h, (bodyImp + headImp * 0.45) * 1.45);

    // Jelly optical highlights react to gaze snaps & blink-open rebound!
    const blinkBounceL = this.blinkBounceL.step(0, h, Math.max(-7, Math.min(7, veoL * 2.0)) * s);
    const blinkBounceR = this.blinkBounceR.step(0, h, Math.max(-7, Math.min(7, veoR * 2.0)) * s);
    const jellyImpX = (vgx * 1.75 - vx * 0.045) * s;
    const jellyImpY = (vgy * 1.75 - vy * 0.045) * s;
    const eyeJellyL = this.eyeJellyL.step(0, blinkBounceL * 0.18, h, jellyImpX, jellyImpY + veoL * 1.45 * s);
    const eyeJellyR = this.eyeJellyR.step(0, blinkBounceR * 0.18, h, jellyImpX, jellyImpY + veoR * 1.45 * s);

    // Devil wings wide breathing flutter + forward-lean perk-up + pitch inertia + emotional flap!
    const pitchWingImp = (-vy * 0.058 - vby * 0.068 + vlean * 5.0) * s;
    const angryTuck = (params.gloom ?? 0) > 0.3 ? -0.26 * (params.gloom ?? 0) : 0;
    const leanWingPerk = Math.max(0, leanZ) * 0.55 - Math.max(0, -leanZ) * 0.18;
    const wingWave = (Math.sin(this.breathPhase - 0.5) * 0.36 + Math.sin(this.time * 4.4) * 0.08 + params.mouthOpen * 0.38 + leanWingPerk + angryTuck) * s;
    const wingL = this.wingL.step(wingWave + params.bodyAngleZ * 0.018, h, bodyImp * 0.72 + pitchWingImp);
    const wingR = this.wingR.step(wingWave - params.bodyAngleZ * 0.018, h, -bodyImp * 0.72 + pitchWingImp);

    // Mischievous 4-segment devil tail + secondary bow lag (2.3x lively wag!)
    const wagFreq = 2.65 + params.mouthOpen * 1.9 + Math.abs(params.angleX) * 0.025 + Math.max(0, leanZ) * 0.85;
    const wagAmp = (0.48 + params.mouthOpen * 0.30 + Math.abs(params.angleZ) * 0.008 + Math.max(0, leanZ) * 0.28) * s;
    const wagWave = Math.sin(this.time * wagFreq) * wagAmp + Math.sin(this.time * wagFreq * 2.0 + 0.7) * wagAmp * 0.26;
    const tail = this.tail.step(bodyImp * 0.68, wagWave, h);
    const tailBow = this.tailBow.step(tail[3] * 1.25, h, (tail[3] - tail[2]) * 24);

    // Costume secondary motion (lush cardigan drape, catenary waist chain & pleated skirt!)
    const chestBow = this.chestBow.step(-params.bodyAngleZ * 0.022, breath * 0.24 + leanZ * 0.18, h, bodyImp * 1.45, vertImp * 0.50);
    const cardiganL = this.cardiganL.step(-params.bodyAngleZ * 0.020 + breeze * 0.45, h, bodyImp * 1.15);
    const cardiganR = this.cardiganR.step(-params.bodyAngleZ * 0.020 + breeze * 0.45, h, bodyImp * 1.15);
    const waistChain = this.waistChain.step(-params.bodyAngleZ * 0.032, h, bodyImp * 1.95);
    const waistBow = this.waistBow.step(-params.bodyAngleZ * 0.022 + breeze * 0.55, h, bodyImp * 1.35);
    const thighCharm = this.thighCharm.step(-params.bodyAngleZ * 0.026, h, bodyImp * 1.50);
    const skirtWave = this.skirtWave.step(-params.bodyAngleZ * 0.018 + breeze * 0.48, h, bodyImp * 0.98);

    // Autonomous natural blink
    if (this.blinkProgress >= 0) {
      this.blinkProgress += h / this.blinkDuration;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
        this.autoBlink = 1.0;
        this.blinkTimer = Math.random() < 0.17 ? 0.22 : 2.1 + Math.random() * 3.3;
      } else {
        const p = this.blinkProgress;
        this.autoBlink = p < 0.34 ? 1.0 - p / 0.34 : Math.pow((p - 0.34) / 0.66, 0.72);
      }
    } else {
      this.autoBlink = 1.0;
      this.blinkTimer -= h;
      if (this.blinkTimer <= 0) {
        this.blinkProgress = 0;
        this.blinkDuration = 0.125 + Math.random() * 0.045;
      }
    }

    // Natural eye micro-saccades
    this.saccadeTimer -= h;
    if (this.saccadeTimer <= 0) {
      this.saccadeTimer = 1.0 + Math.random() * 2.1;
      this.saccadeX = (Math.random() - 0.5) * 0.10;
      this.saccadeY = (Math.random() - 0.5) * 0.07;
    }

    return {
      time: this.time,
      breath,
      gaze,
      autoBlink: this.autoBlink,
      ttL, ttR, bangs, himeL, himeR, braidL, braidR,
      ahoge, ahogeBounce, earringL, earringR, hornRingL, hornRingR,
      hairRibbonL, hairRibbonR, chokerCharm,
      eyeJellyL, eyeJellyR, blinkBounceL, blinkBounceR,
      wingL, wingR, tail, tailBow,
      chestBow, cardiganL, cardiganR, waistChain, waistBow, thighCharm, skirtWave,
    };
  }
}
