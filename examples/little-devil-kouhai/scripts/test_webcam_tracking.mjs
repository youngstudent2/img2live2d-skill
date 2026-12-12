// Offline. Exercise the actual camera driver with synthetic timestamps, scores and streams.
// node scripts/test_webcam_tracking.mjs
import assert from 'node:assert/strict';
import { WebcamFaceTracker } from '../src/engine/tracking.js';

const face = (scores, tz = -48) => ({
  faceBlendshapes: [{ categories: Object.entries(scores).map(([categoryName, score]) => ({ categoryName, score })) }],
  facialTransformationMatrixes: [{ data: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,tz,1] }],
});
const device = () => {
  const cam = new WebcamFaceTracker();
  cam.active = true;
  cam.video = { readyState: 4, currentTime: 0, videoWidth: 640, videoHeight: 480 };
  const calls = [];
  cam.landmarker = { detectForVideo(video, ms) {
    assert.equal(video, cam.video);
    assert(ms > (calls.at(-1) ?? -1));
    calls.push(ms);
    if (cam.input instanceof Error) throw cam.input;
    return cam.input;
  } };
  const frame = (ms, input) => {
    cam.video.currentTime += 1 / 30;
    cam.input = input;
    return cam.update(ms);
  };
  return { cam, frame, calls };
};

const { cam, frame, calls } = device();
const rest = { ...cam.result };
const wink = face({ jawOpen: 0.36, mouthPucker: 0.56, eyeBlinkLeft: 1, browOuterUpLeft: 0.8,
  eyeLookInLeft: 0.6, eyeLookOutRight: 0.5, mouthRight: 0.6 });
for (let i = 0; i <= 30; i++) frame(i * 1000 / 30, wink);
const held = { ...cam.result };
assert.equal(cam.tracked, true);
assert(Math.abs(held.mouthOpen - 0.34125) < 1e-5);
assert(Math.abs(held.mouthForm + 0.46) < 1e-5);
assert(held.eyeOpenL < 0.01 && held.eyeOpenR === 1 && held.browLY > 0.7 && held.browRY === 0);
assert(held.mouthX > 0 && held.eyeBallX > 0 && held.mouthMood === 0);
assert.deepEqual(cam.update(1020), held);
assert.equal(calls.length, 31);
assert.deepEqual(frame(1050, {}), held);
assert.deepEqual(frame(1100, face({ jawOpen: NaN })), held);
assert(cam.update(1130).mouthOpen < held.mouthOpen && !cam.tracked);
assert(cam.update(1300).mouthOpen < 0.01);
assert.deepEqual(cam.update(2050), rest);
assert.equal(cam.baseTz, null);
frame(2100, face({ jawOpen: 0.9 }, -30));
assert(cam.tracked && cam.result.bodyLeanZ === 0 && cam.result.mouthOpen > 0.25);
cam.video.readyState = 1;
assert.deepEqual(cam.update(3300), rest);
cam.video.readyState = 4;

// Closed inner lips win over jaw motion. Rotation and non-square pixels
// must not alter the measured opening.
const lip = (size, angle) => {
  const out = face({ jawOpen: 0.4 });
  const pts = [];
  for (const [i, x, y] of [[61,-50,0],[291,50,0],[13,0,-size/2],[14,0,size/2]]) {
    pts[i] = { x: 0.5 + (x * Math.cos(angle) - y * Math.sin(angle)) / 640,
      y: 0.5 + (y * Math.cos(angle) + x * Math.sin(angle)) / 480 };
  }
  out.faceLandmarks = [pts];
  return out;
};
function hold(input, fps = 30) {
  const { frame, cam } = device();
  for (let i = 0; i < fps; i++) frame(i * 1000 / fps, input);
  assert(Object.values(cam.result).every(Number.isFinite));
  return cam.result;
}
assert.equal(hold(lip(1, 0)).mouthOpen, 0);
assert.equal(hold(face({ jawOpen: 0.035 })).mouthOpen, 0);
assert.equal(hold(face({ jawOpen: 0.6, mouthClose: 1 })).mouthOpen, 0);
const open = hold(lip(35, 0)).mouthOpen;
assert(open > 0.30 && open < 0.40);
assert(Math.abs(hold(lip(35, 0.92)).mouthOpen - open) < 1e-6);
assert(Math.abs(hold(lip(35, 0), 15).mouthOpen - hold(lip(35, 0), 60).mouthOpen) < 1e-6);
const extremes = hold(face({ jawOpen: 2, mouthSmileLeft: 2, mouthSmileRight: 2, eyeWideRight: -4 }));
assert(extremes.mouthOpen > 0.54 && extremes.mouthOpen <= 0.56 && extremes.mouthForm <= 0.66);
const corrupt = lip(0, 0);
corrupt.faceLandmarks[0][14].x = NaN;
corrupt.facialTransformationMatrixes[0].data[2] = Infinity;
assert(hold(corrupt).mouthOpen > 0.3);
const turn = face({ jawOpen: 0.1 });
const a = Math.PI / 6;
turn.facialTransformationMatrixes[0].data = [
  Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,-48,1
];
assert(hold(turn).angleX < -41); // unmirrored camera yaw to mirrored preview

let ended = 0;
cam.onEnded = () => ended++;
frame(3400, new Error('temporary failure'));
assert(cam.active);
frame(3450, wink);
for (let i = 1; i <= 4; i++) frame(3450 + 50 * i, new Error('detector unavailable'));
assert.equal(ended, 1);
assert(!cam.active && !cam.tracked && cam.update(3800) === null);
assert.deepEqual(cam.result, rest);

// No device permission or network is used. Simulate delayed or failed
// permission, cancelled model initialisation, track ended and duplicated RAFs.
const stream = () => {
  const track = new EventTarget();
  track.stop = () => { track.stopped = true; };
  return { getTracks: () => [track], track };
};
const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let getStream;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  mediaDevices: { getUserMedia: options => { assert.equal(options.audio, false); return getStream(); } },
} });
try {
  const driver = new WebcamFaceTracker();
  let present, stopped = 0, closed = 0, detected = 0;
  const video = { readyState: 4, play: async () => {},
    requestVideoFrameCallback(fn) { present = fn; return 27; },
    cancelVideoFrameCallback(id) { assert.equal(id, 27); present = null; },
  };
  driver.onEnded = () => stopped++;
  const model = { close: () => closed++, detectForVideo() { detected++; return wink; } };
  getStream = async () => { throw new Error('denied'); };
  await assert.rejects(driver.start(video), /denied/);
  assert(!driver.loading && !driver.active);
  const old = stream(), late = stream(), live = stream();
  let permit, resolveModel;
  getStream = () => new Promise(resolve => { permit = resolve; });
  const delayed = driver.start(video);
  driver.stop();
  getStream = async () => late;
  driver.createLandmarker = () => new Promise(resolve => { resolveModel = resolve; });
  const loading = driver.start(video);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(video.srcObject, late);
  driver.stop();
  getStream = async () => live;
  driver.createLandmarker = async () => model;
  await driver.start(video);
  permit(old);
  resolveModel(model);
  await Promise.all([delayed, loading]);
  assert(old.track.stopped && late.track.stopped && !live.track.stopped);
  assert.equal(video.srcObject, live);
  assert.equal(closed, 1);
  assert(driver.active && !driver.loading);
  driver.update(0);
  driver.update(16);
  present();
  driver.update(32);
  assert.equal(detected, 2);
  assert(driver.tracked);
  live.track.muted = true;
  present();
  driver.update(260);
  assert(!driver.tracked && detected === 2);
  live.track.dispatchEvent(new Event('ended'));
  assert(live.track.stopped && !driver.active && !driver.loading && !driver.tracked);
  assert.equal(video.srcObject, null);
  assert.equal(present, null);
  assert.equal(stopped, 1);
  assert.equal(closed, 2);
} finally {
  if (original) Object.defineProperty(globalThis, 'navigator', original);
  else delete globalThis.navigator;
}
console.log(JSON.stringify({ passed: true, heldOpen: held.mouthOpen, openAt35px: open,
  maxOpen: extremes.mouthOpen, neutralAfterLoss: true, streamLifecycle: true }));
