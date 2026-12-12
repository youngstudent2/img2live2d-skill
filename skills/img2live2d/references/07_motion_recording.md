# Record and replay the motion that exposed a defect

The commands here operate on an existing trajectory. For [Studio delivery](11_studio_delivery.md), run a separate browser `motion-audit --studio-url …` without `--trajectory` to exercise the live controls and capture both cameras. Offline playback alone omits the input path.

Run commands from the installed skill directory. The bundled test requires only the Python QA dependencies and Node.js. Use a fresh output folder on every run.

```sh
node scripts/l2d.mjs record --rig fixtures/mini-rig/rig_v3.json --profile fixtures/mini-rig/qa_profile.json --trajectory fixtures/mini-rig/trajectory.json --out qa/tail
node scripts/l2d.mjs replay --recording qa/tail --out qa/replayed
```

Open `qa/replayed/report/index.html` locally. Choose a camera, scrub to the frame, slow down playback and inspect the isolated layers. A failed recording can replay exactly. In that case `matchesRecording` is true and `passed` stays false.

## Record actual Studio controls

Load [motion_capture.js](../scripts/motion_capture.js) into a local development build. Create a recorder once for a fixed-clock take. Use the project's real solved draw list and renderer. For the bundled WebGL renderer, `layers` is a Map and `curPos` holds flat model-space vertex coordinates.

```js
const take = L2DMotion.create(renderer, {fps: 24, maxFrames: 720});
take.reset({seed, warmupTicks});

// Call after the solver and physics step on every recorded tick, starting at 0.
function onSolvedTick(drawList, activePreset, applied, tick) {
  take.push(drawList, {
    expression: activePreset,
    angleX: applied.angleX,
    angleY: applied.angleY,
    angleZ: applied.angleZ
  }, tick);
}

// Call take.save() from a user action at the end to download trajectory.json.
```

Use the applied head angles in degrees. Log any extra controls needed to reproduce pointer movement, lean or tracking. Retain the same seed, warm-up and timing. Keep private camera, microphone and credential data out of the record. Missing draw items are treated as hidden. Each live layer ID must appear once. Flatten multiple draw passes in a project-specific adapter first. Check custom shading, masking, clipping and physical settling in the production renderer too.

For an existing trajectory use `{fps, frameCount, frames, inputs}` with one input object per tick. Optional frame `index` starts at zero and `time` is `index / fps` in seconds. CPU accepts solved `layers` with absolute `verts` or offsets, optional `order`, visibility and opacity. For pose-only frames use `--renderer webgl --studio-url <local-url>` with the project's `window.l2dSolveFrame(params,time,index)`. If pose and input repeat a control, their values must agree. WebGL requires Playwright Core and a Chromium executable accessible to the project or Node environment. For replay after moving the project, make Playwright Core resolvable from the recording or set `NODE_PATH`.

## Test both sides of a seam

Start with the [fixture profile](../fixtures/mini-rig/qa_profile.json) and [profile schema](../scripts/qa_profile.schema.json). Bind both sides in local UV or triangle coordinates. Inspect the seam at rest and at the largest planned rotation, including immediately after reversal.

- A joint checks each layer in isolation. Defaults require at least one pixel with alpha ≥26 within two camera pixels. Tune `minSidePixels`, `minSideAlpha` and `probeRadiusPx` to the artwork.
- Use `maxStepPx` for a one-tick jump in model space, `maxScaleChange` for fractional local scale change, and `maxAlphaChange` for peak alpha change on a 0–255 scale. Calibrate these optional limits from clean motion at the same fps. Static separation and gap checks still apply.
- For an intentional disappearance specify, for example, `"allowHidden":[{"side":"B","frames":[6],"reason":"Hand closes over ribbon"}]` on this joint. Frame 6 means the seventh frame. Review the reason and indices for each take. Do not mask a real seam opening.
- Preserve deliberate hair gaps with `must_open`, required coverage with `must_cover` and crossings with `z_order`. Probe the tail, neckline, garment hem and accessories separately when present.

## Audit the plan

Name the actual selectable presets with `plan --expressions neutral,laugh,pout` or the full project list. Use matching camera IDs in the profile. Record both directions of each switch, held extremes on all three head axes, diagonal motion, starts, stops and rebound. Allow enough frames to see the complete transition, especially with springs.

```sh
node scripts/l2d.mjs motion-audit --mode transitions --rig ../my_rig/assets/rig_v3.json --profile ../my_rig/qa_profile.json --trajectory ../my_rig/trajectory.json --spec ../my_rig/rig_spec.json --out ../my_rig/qa/full
node scripts/l2d.mjs coverage --spec ../my_rig/rig_spec.json --summary ../my_rig/qa/take1 --summary ../my_rig/qa/take2 --out ../my_rig/qa/coverage.json
```

For long runs use several `record` calls with the same rig, renderer, profile and fps. For a single complete run `motion-audit` also requires the spec. Inspect `coverage.json` for missing frames, missing named presets, ordered pairs and achieved angle ranges per camera. Partial clips can complete each other. A QA failure in one clip still fails the set. Endpoints of separate takes never count as a switch.

- Two cameras × 16 × 15 gives 480 directed switches. `qaGate.minHoldFrames` defaults to two consecutive ticks per preset. A pair needs changed solved geometry or state **and** changed pixels in the camera. Both signed angle extremes need distinct output within 5% of target, with tolerance capped at one degree.
- The measurements rely on the logged controls. Moving hair alone can change a camera hash. Verify the **intended** expression at the mouth, eyes and jaw with local probes and side-by-side review. Coverage does not certify smoothness, likeness, correct angle calibration or the native VTS runtime.
- Recordings include artwork, rig, profile, original controls, solved meshes, hashes and summary. Copy the entire folder for offline replay. Share only when authorized. `recording.json` checks for accidental changes to the data files. It is written last. Treat only complete recordings as evidence.
- `replay` checks frozen frames. To test a repair, rerun the recorded controls through the **new solver**, record its new solved output and supply `--baseline <old-recording>`. A different clock, profile, renderer or control sequence cannot serve as an equivalent baseline.

Exit code **0** means the requested checks passed. **1** means findings, incomplete coverage or replay mismatch. **2** means a malformed input, missing tool or incompatible evidence. Check `summary.json` and `replay.json` alongside the offline report. A replay of a defective frame must remain red until the repaired build is tested.
