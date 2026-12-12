import fs from 'node:fs';
import { CommercialLive2DPhysics } from '../src/engine/physics.js';
import { CommercialRigSolver } from '../src/engine/rig-solver.js';

const rig = JSON.parse(fs.readFileSync('./assets/rig_v3.json', 'utf8'));
const layers = new Map();
for (const def of rig.layers) {
  const m = def.mesh;
  const vCount = m.verts.length / 2;
  const basePos = new Float32Array(m.verts);
  const curPos = new Float32Array(m.verts);
  const [bx, by, bw, bh] = def.bbox;
  const localUV = new Float32Array(vCount * 2);
  for (let i = 0; i < vCount; i++) {
    localUV[i * 2] = bw > 0 ? (basePos[i * 2] - bx) / bw : 0;
    localUV[i * 2 + 1] = bh > 0 ? (basePos[i * 2 + 1] - by) / bh : 0;
  }
  layers.set(def.id, {
    def, vCount, basePos, curPos, localUV,
    tris: new Uint16Array(m.tris),
    kf: def.keyforms ? {
      yawL: new Float32Array(def.keyforms.yawL),
      yawR: new Float32Array(def.keyforms.yawR),
      pitchU: new Float32Array(def.keyforms.pitchU),
      pitchD: new Float32Array(def.keyforms.pitchD),
    } : null,
    uploadPositions() {},
    evalPin(pin) {
      const i0 = this.tris[pin.tri * 3], i1 = this.tris[pin.tri * 3 + 1], i2 = this.tris[pin.tri * 3 + 2];
      return [
        this.curPos[i0*2]*pin.w0 + this.curPos[i1*2]*pin.w1 + this.curPos[i2*2]*pin.w2,
        this.curPos[i0*2+1]*pin.w0 + this.curPos[i1*2+1]*pin.w1 + this.curPos[i2*2+1]*pin.w2,
      ];
    },
    evalBasePin(pin) {
      const i0 = this.tris[pin.tri * 3], i1 = this.tris[pin.tri * 3 + 1], i2 = this.tris[pin.tri * 3 + 2];
      return [
        this.basePos[i0*2]*pin.w0 + this.basePos[i1*2]*pin.w1 + this.basePos[i2*2]*pin.w2,
        this.basePos[i0*2+1]*pin.w0 + this.basePos[i1*2+1]*pin.w1 + this.basePos[i2*2+1]*pin.w2,
      ];
    },
  });
}

const phys = new CommercialLive2DPhysics();
const solver = new CommercialRigSolver(rig, { layers });
const params = {
  angleX: 0, angleY: 0, angleZ: 0, bodyAngleX: 0, bodyAngleZ: 0,
  eyeOpenL: 1, eyeOpenR: 1, eyeBallX: 0, eyeBallY: 0,
  browLY: 0, browRY: 0, mouthOpen: 0, mouthForm: 0.25, shyBlush: 0,
  keyformWeight: 1.0, autoBlink: false,
};
const p = phys.update(params, 0.016, 0.0);
const dl = solver.solve(params, p);

let nanLayers = [];
for (const item of dl) {
  const ml = layers.get(item.id);
  let hasNaN = false;
  for (let i = 0; i < ml.curPos.length; i++) {
    if (!Number.isFinite(ml.curPos[i])) { hasNaN = true; break; }
  }
  if (hasNaN) nanLayers.push(item.id);
}
console.log('NaN layers:', nanLayers.length, nanLayers.slice(0, 15));
for (const id of ['face_skin_base', 'eye_L_sclera_base', 'eye_L_iris_base', 'eye_L_lash_upper_main', 'mouth_closed_smirk_line', 'hair_crown_cap', 'bang_center_main', 'horn_L_base', 'ahoge_main']) {
  const item = dl.find(x => x.id === id);
  const ml = layers.get(id);
  console.log(id.padEnd(26), 'vis=', item.visible, 'op=', item.opacity.toFixed(2), 'blend=', item.blend, 'clip=', item.clipBy, 'pos0=', [ml.curPos[0].toFixed(1), ml.curPos[1].toFixed(1)]);
}
