import { Cubism3DHeadDeformer } from './deformer-3d.js';

const RAD = Math.PI / 180;
const saturate = v => Math.max(0, Math.min(1, v));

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

  projectCloth(x, y, depth, bodyX, bodyY) {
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
    return delta;
  }
}
