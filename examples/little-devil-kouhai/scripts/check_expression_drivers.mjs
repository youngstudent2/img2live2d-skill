// Run via capture_laugh_review.mjs MODEL_ROOT NEW_DIRECTORY --face-drivers.
// Simulate only device input. Click the real controls and advance the real Studio clock.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function captureDriverHandoffs(page, out, sources, errors) {
  const result = await page.evaluate(async () => {
    const { VowelMicLipSync, WebcamFaceTracker } = await import('/src/engine/tracking.js');
    const studio = window.laughStudio;
    const spectra = { A: [0.10, 0.70, 0.05], I: [0.02, 0.12, 0.70], U: [0.75, 0.06, 0.02] };
    const bands = [[150, 520], [580, 1380], [1450, 3400]];
    let vowel = 'A', videoTick = 0;
    VowelMicLipSync.prototype.start = function () {
      this.active = true;
      this.ctx = { sampleRate: 48000, close: async () => {} };
      this.data = new Uint8Array(1024);
      this.analyser = { fftSize: 2048, getByteFrequencyData(data) {
        data.fill(0);
        bands.forEach(([lo, hi], i) => data.fill(Math.round(255 * spectra[vowel][i]),
          Math.floor(lo / 48000 * 2048), Math.ceil(hi / 48000 * 2048)));
      } };
    };
    WebcamFaceTracker.prototype.start = function () {
      this.active = true;
      this.video = { readyState: 4, get currentTime() { return ++videoTick / 60; } };
      this.landmarker = { detectForVideo: () => ({ faceBlendshapes: [{ categories: [
        { categoryName: 'jawOpen', score: 0.36 }, { categoryName: 'mouthPucker', score: 0.56 },
      ] }] }) };
    };
    let tick = 0;
    const step = () => studio.advanceFrame(++tick * 1000 / 60, 1 / 60);
    function settle() { for (let i = 0; i < 90; i++) step(); }
    const value = p => ({
      laughWeight: p.laughWeight ?? 0, jawDamping: p.jawDamping ?? 0,
      mouthOpen: p.mouthOpen, mouthForm: p.mouthForm, activeHandoff: Boolean(p.mouthHandoff),
    });
    const click = id => document.querySelector('button.expr-btn[data-expr="' + id + '"]').click();
    const capture = {};
    studio.setDriveMode('manual');
    for (const id of ['vowelUO', 'vowelA']) {
      click(id);
      settle();
      const target = value(studio.targetParams);
      const row = { preset: value(studio.params), target, mic: {} };
      document.querySelector('#btn-mic').click();
      await Promise.resolve();
      if (!document.querySelector('#btn-mic').classList.contains('active')) throw Error('Mic did not activate');
      for (vowel of Object.keys(spectra)) {
        settle();
        row.mic[vowel] = value(studio.params);
      }
      document.querySelector('#btn-mic').click();
      click(id);
      settle();
      row.afterMic = value(studio.params);
      document.querySelector('#btn-cam').click();
      await Promise.resolve();
      if (!document.querySelector('#btn-cam').classList.contains('active')) throw Error('Camera did not activate');
      click(id === 'vowelA' ? 'grin' : 'vowelI');
      step();
      row.cameraSuppressesPresetSwitch = !studio.params.mouthHandoff;
      settle();
      row.cam = value(studio.params);
      document.querySelector('#btn-cam').click();
      click(id);
      settle();
      row.afterCamera = value(studio.params);
      capture[id] = row;
    }
    const laughPairs = {};
    for (const id of Object.keys(studio.expressions).filter(key => key !== 'vowelA')) {
      for (const [from, to] of [['vowelA', id], [id, 'vowelA']]) {
        click(from);
        Object.assign(studio.params, studio.targetParams);
        for (let i = 0; i < 19; i++) step(); // Finish the preceding mouth handoff.
        click(to);
        let maxSum = 0, maxEffective = 0;
        for (let i = 0; i < 30; i++) {
          step();
          const {laughWeight, jawDamping} = value(studio.params);
          maxSum = Math.max(maxSum, laughWeight + jawDamping);
          maxEffective = Math.max(maxEffective, 0.8 * laughWeight + jawDamping);
        }
        laughPairs[from + '-to-' + to] = { maxSum, maxEffective };
      }
    }
    return { capture, laughPairs };
  });
  const tolerance = 0.0001;
  for (const item of Object.values(result.capture)) {
    for (const state of [item.cam, ...Object.values(item.mic)]) {
      assert(state.jawDamping < tolerance && state.laughWeight < tolerance && !state.activeHandoff,
        'Preset mouth control remained active during device tracking');
    }
    for (const state of [item.preset, item.afterMic, item.afterCamera]) {
      for (const key of ['jawDamping', 'laughWeight', 'mouthOpen', 'mouthForm']) {
        assert(Math.abs(state[key] - item.target[key]) < tolerance, 'Preset failed to reach target for ' + key);
      }
    }
    assert(item.mic.A.mouthOpen > 0.7 && item.mic.I.mouthForm > 0.5 && item.mic.U.mouthForm < -0.5);
    assert(Math.abs(item.cam.mouthOpen - 0.594) < tolerance && Math.abs(item.cam.mouthForm + 0.756) < tolerance);
    assert(item.cameraSuppressesPresetSwitch);
  }
  assert.equal(Object.keys(result.laughPairs).length, 30);
  assert(Object.values(result.laughPairs).every(p => p.maxSum <= 1 + tolerance && p.maxEffective <= 1 + tolerance));
  assert.deepEqual(errors, []);
  await writeFile(path.join(out, 'drivers.json'), JSON.stringify({ ...result, sources, errors }, null, 2) + '\n');
  console.log(out, 'Studio preset, mic A/I/U, camera pucker and preset restore passed');
}
