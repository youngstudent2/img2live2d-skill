# Studio 交付检查 / Studio delivery checks

Use this workflow for **every new Web character, including T1**. A low-cost request reduces artwork and pose scope. Keep the shared Studio, real pointer input and two-camera review. PSD-only projects and the unmodified `studio-original` archive have separate checks.

## 先看动作 / Before collecting evidence

Use [the project workflow](10_project_and_studio.md). If the user has asked for the lowest cost, use the minimum tier and `--expressions neutral,smile,blink`. Keep the original shape and linework. A one-line request should work without asking for a second description of the same scope.

1. Rebuild from the project manifest. Resolve binding warnings. Check that the face layer has no baked iris or closed mouth. Visually check new materials, mesh and neutral rest against the supplied art. For visible seams use dark, light and checkerboard backdrops. Keep the role map, layer-generation script and plate history.
   **先关掉五官，看脸底。** Hide both eyes, mouth, nose and movable cheek marks together. Inspect the bare face at 2× on a checkerboard. Original pupils, mouth strokes and colored smudges can survive under perfectly aligned moving parts. If protecting the chin outline during fill, restrict the protection to a narrow band touching the outer silhouette. Intersect that mask with the moving eye and mouth masks and resolve overlaps before filling. Verify complete removal on the isolated skin, then recheck the composite with the eyes shut and the head turned diagonally. Keep the original feature cutouts.
2. Update `qa_profile.json` with real anchors. Both `close-up` and `full-body` need a measured `must_cover` polygon or a two-sided joint. Use narrow polygons inside material that must stay opaque. Sample the chin, collar, hair roots and garment overlaps that can separate. Respect intentionally open hair gaps. Check the [schema](../scripts/qa_profile.schema.json) and use actual IDs from `web/rig.json`. A whole-scene error average misses small holes.
3. Start the local server for the generated `web/` folder. Test the first load, without clicking or selecting a mode. Move the pointer across empty canvas from 21% to 71% width at 45% height. The eyes lead, the head turns, and movement stops over the controls. Dragging pans, wheel zooms and double-click resets the view. Verify manual controls stay locked. Inspect the character's neutral, blink and smile at both stops.
4. Never patch the generated page to pass a test. Preserve a failing shot, fix the manifest, source artwork, solver or template, then rebuild into a fresh candidate and rerun. Static placeholders and short pose montages remain previews.

Example coverage zone, to be fitted to the actual layer and repeated for each relevant join:

```json
{
  "id": "collar_overlap",
  "label": "领口内侧",
  "cameraId": "full-body",
  "type": "must_cover",
  "anchorLayerId": "shirt",
  "localPoly": [[0.44,0.15],[0.56,0.15],[0.56,0.18],[0.44,0.18]],
  "alphaMin": 224,
  "maxGapAreaPx": 0,
  "maxGapWidthPx": 0
}
```

## 自动检查 / Run all three browser audits

Use the same Node environment for every command. The browser tools use `playwright-core` plus Chrome or Chromium. Install `playwright-core` in a separate tools directory if missing, then set `NODE_PATH` to its `node_modules` and `CHROMIUM_PATH` to the browser executable when needed. The audits use isolated browser contexts and do not require camera or microphone permissions.

When live lip-sync or face tracking is in scope, run [separate speech and device checks](12_live_speech.md) on that build. Report the input sources tested. A silent preview demonstrates the mouth motion only.

Run all three checks from the installed skill directory. The command verifies the build, serves its snapshot on a temporary loopback port and automatically closes the server. Use a fresh output directory. Append `--reference-url URL` to check against another running Studio.

```sh
node scripts/l2d.mjs verify-studio --project ../character --out ../character/qa/take01
```

To run the checks individually instead, replace `URL` with the local Studio URL, including the final slash. Replace `../character` with the actual project path. Each `--out` is a new directory. Use one new parent folder per take, outside `web/`.

```sh
node scripts/l2d.mjs studio-parity --studio-url URL --out ../character/qa/take01/studio-parity
node scripts/l2d.mjs rig-audit --studio-url URL --out ../character/qa/take01/rig-audit
node scripts/l2d.mjs motion-audit --studio-url URL --spec ../character/rig_spec.json --profile ../character/qa_profile.json --out ../character/qa/take01/motion-audit
```

| Report | Inspect | Failure examples |
| --- | --- | --- |
| `studio-parity` | Real input, visible changes, timing, driver modes and compact layouts. Supply `--reference-url URL` for layout comparisons. Use `--same-model` only when comparing identical model data. | Drag-only animation, sliders moving without visible reaction, hidden mobile controls |
| `rig-audit` | Open, half-closed and shut eyes, exposed face backing, gaze, mouth cavity, smile, mouth corners, local meshes and relative depth when turning | Colored iris in a shut eye, second mouth on a turn, stretched closed lip line, face translating as one piece |
| Browser `motion-audit` | Both cameras at ≥24 fps, ≥15 seconds of pointer input per camera, ordered expression switches, stops and diagonal extremes, sampled coverage regions and joint separation | Missing reverse switch, one-frame tear, slipping hair root, no return to center |

Keep the whole evidence directory. Check each `summary.json`, its failed check IDs and the associated files. Browser motion uses the live rendering path with a fixed simulation step. Review `motion-audit/frames.json` for the per-frame input and defect locations. When the failure concerns draw order or pixel ownership, run [the additional sweep and inspector checks](04_qa_pitfalls_and_cook_gates.md). A trajectory supplied via `--trajectory` selects the [offline workflow](07_motion_recording.md) and cannot replace this take.

For a `clean-face-L`, `clean-face-R` or `clean-face-mouth` failure, inspect the named skin and feature layers in `summary.json`. Compare the moving feature with the isolated skin and what is visible when the eye shuts or the mouth layer is hidden. The check flags high-contrast pixels matching all three views. The check flags at least 4% of a feature overall or 0.75% in one connected patch. Both require at least six matching sampled pixels. Review the actual skin, `blink.png`, `upper.png` and `lower.png` before changing any paint. Similar makeup can look like an imprint and diffuse stains may escape the threshold. Fix the separation source and rebuild. Recheck older deliveries with fresh evidence.

## 看完回放再交付 / Bind the visual review

```sh
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take01 --prepare-review
```

This verifies all generated files against `web/studio-build.json`, matches all three reports to the same build, verifies the spec, profile and captured frame hashes, and checks the directed switches again. Three presets require six ordered changes per camera. A completed draft command writes `review.json` with `passed: false` and `status: "review-pending"`. It never overwrites a prior review.

Open `motion-audit/review.html`. Review the two camera sequences at **1× and 0.25×** and look at the stills in `rig-audit/`. Compare normal pacing, gaze, face shape and expression readability with slow-motion eyelid, mouth, root and clothing continuity. Reproduce any suspicious frame in the live Studio. Fill these fields only after viewing the evidence.

- `reviewer` names the actual reviewer. Use `reviewerType` of `agent` for an AI review or `human` for a person. Agent review never implies user approval.
- Under `observations.close-up` and `observations.full-body` record a representative zero-based `frame` from each camera and distinct, concrete notes for `1x` and `0.25x`. Leave all hashes untouched.
- Set `decision` to `pass` only when the visual checks pass. Otherwise record the issue, keep the failed take and repair. When playback was not inspected, keep the draft pending. A file can document a review but cannot prove someone watched it.

Run the gate again without `--prepare-review`.

```sh
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take01
```

Only `passed: true` with `status: "studio-reviewed"` marks Studio review complete. If the gate fails, provide the runnable preview and identify the missing evidence. A new build or take needs a fresh review. Always state what was actually tested and who reviewed it. Report PSD validation, extended tier checks, user approval, publication and native VTS testing separately.
