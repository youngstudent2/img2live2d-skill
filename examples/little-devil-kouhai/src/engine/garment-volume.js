import { Cubism3DHeadDeformer } from './deformer-3d.js';

const RAD = Math.PI / 180;
const saturate = v => Math.max(0, Math.min(1, v));
const ramp = x => { const t = saturate(x); return t*t*(3-2*t); };

// Use the same rest-compensated pinhole camera as the head, with a separate
// surface and pivot. No head settings or control points are shared.
export class GarmentVolume extends Cubism3DHeadDeformer {
  constructor({ anchors, canvasSize }) {
    const { shoulderL, shoulderR, waistPivot, headPivot } = anchors;
    const r = (shoulderR[0] - shoulderL[0]) * 0.5;
    const h = waistPivot[1] - headPivot[1];
    super({
      faceCenter: [waistPivot[0], headPivot[1] + 0.45 * h],
      // Keep the entire cloth above the head camera's lower-face easing band.
      faceBBox: [0, 0, canvasSize[0], 2 * canvasSize[1]],
      chinPitchTaper: 0, foreheadRollback: 0, pivotZ: 0,
      focalLength: 4.4 * r, perspectiveStrength: 0.47,
    });
    this.radius = r;
    this.neck = headPivot;
    this.height = h;
  }

  evalSurfaceZ(x, y, depth) {
    const t = (y - this.neck[1]) / this.height;
    const rib = Math.exp(-(((t - 0.43) / 0.42) ** 2));
    const r = this.radius;
    const u = (x - this.config.faceCenter[0]) / (r * (0.86 + 0.14 * rib));
    // Rounded cross-section, shallower at the belt. The smooth falloff
    // continues through both loose cardigan flaps past the shoulder line.
    const surface = (0.56 + 0.25 * rib) * Math.exp(-1.10 * u * u) - 0.29;
    return r * (surface + 0.20 * (depth - 0.36));
  }

  projectCloth(x, y, depth, bodyX, bodyY, panel = 'seam') {
    // The upper body leads the turn. The pelvis turns less and the loose
    // knit below the belt inherits that angle instead of twisting further.
    const t = saturate((y - this.neck[1]) / this.height);
    const twist = 1 - 0.35 * t * t * (3 - 2 * t);
    const delta = this.projectDelta(x, y, bodyX * 30 * RAD * twist, bodyY * 15 * RAD * twist, depth);
    const lateral = (x - this.neck[0]) / (this.radius * 0.58);
    // Keep the collar at the existing cervical attachment, then wrap its
    // outer lace and tips around the shoulders with the rest of the cloth.
    const release = saturate(t / 0.5);
    const core = 1 - (1 - release * release * (3 - 2 * release)) * Math.exp(-lateral * lateral);
    const shoulder = saturate((Math.abs(lateral) - 0.7) / 1.5);
    delta.weight = core * (1 - 0.58 * shoulder * shoulder * (3 - 2 * shoulder));
    if (panel === 'seam') return delta;
    const v = (y-this.neck[1])/this.height;
    const r = this.radius, u = (x-this.config.faceCenter[0])/r;
    if (panel === 'blouse' || panel === 'tie') {
      // Front relief fades before the placket enters the belt.
      const rib = ramp((v-.13)/.30) * ramp((.89-v)/.35);
      const front = rib * Math.exp(-.87*u*u);
      const yaw = bodyX * 30 * RAD;
      const z = r * front * (panel === 'tie' ? .108 : .074);
      delta.dx += z * Math.sin(yaw) * (1-.68*bodyX*bodyX);
      delta.dy -= z * Math.sin(bodyY * 15 * RAD);
      return delta;
    }
    // At the shoulder retain the seam's original pivot. Below the armhole
    // project the opening and side seam around the same flared cross section.
    // Opposite panels compress/expand instead of sliding backward together.
    // The short right panel meets the hip bow. Keep its inner underlap
    // in the shirt space, then let the outside edge turn with the knit.
    const right = (.23+.18*ramp((v-.74)/.43))*ramp((u-.40)/.44);
    const free = ramp((v-.10)/.67) * (u<0 ? .90 : right);
    if (!free) return delta;
    const flare = ramp((v-.60)/.86);
    const edge = 1.09 + (u<0 ? .65 : .25)*flare;
    const across = Math.min(1,Math.abs(u)/edge);
    const phase = ramp((across-.35)/.70);
    const relief = panel === 'lining' ? -.18*(1-phase) : .60*(1-phase);
    const z = r*(.06+relief+(u<0 ? .25*flare*ramp((bodyX+.50)/1.35) : 0));
    const turn = bodyX*(30-4*flare)*RAD;
    const tilt = bodyY*(12-6*flare)*RAD;
    const localX = u*r;
    const turnedX = localX*Math.cos(turn) + z*Math.sin(turn);
    const turnedZ = z*Math.cos(turn) - localX*Math.sin(turn);
    const focal = r*6.8;
    const s = (focal-z)/(focal-turnedZ);
    const dx = turnedX*s-localX;
    const dy = -Math.sin(tilt)*z + (s-1)*(y-this.config.faceCenter[1])*.74;
    // Combine depth weights before the upstream solver applies its fallback.
    const residual = (1-free)*delta.weight;
    delta.weight = residual+free;
    delta.dx = (residual*delta.dx+free*dx)/delta.weight;
    delta.dy = (residual*delta.dy+free*dy)/delta.weight;
    return delta;
  }
}
