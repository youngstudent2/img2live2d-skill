# Studio 交付检查 / Studio delivery checks

Use this workflow for **every new Web character, including T1**. All tiers default to PSD, Web Studio and VTS. Keep the shared Studio, real pointer input and two-camera review. PSD-only projects and the unmodified `studio-original` archive have separate checks.

## 先看动作 / Before collecting evidence

Use the [project workflow](10_project_and_studio.md). A minimum-cost request selects T1 with six expressions. Keep the original shape and linework. A one-line request should work without asking for a second description of the same scope.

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

## 自动检查 / Four checks for one build

Run these commands from the installed skill directory with Node, Python, `playwright-core` and Chrome or Chromium. Set `NODE_PATH` to an external tools directory’s `node_modules` and `CHROMIUM_PATH` to the browser executable if needed. The browser runs locally without camera or microphone permissions. When live lip-sync or face tracking is in scope, run the [speech and device checks](12_live_speech.md) separately and report which devices you tested.

After `build-web`, propose depth and ownership checks. Inspect the suggested layer pairs, rest overlaps and uncovered regions. Add confirmed moving `z_order` zones and static `ownershipChecks` to `qa_profile.json` alongside the two camera checks. The final gate requires both kinds of rule. The proposal leaves the profile untouched.

```sh
node scripts/l2d.mjs surface-plan --project ../character --out ../character/qa/surfaces01.json
```

Use a new take outside `web/`. The verifier runs saved regression cases first, stops on failure, then serves a build snapshot on a temporary loopback port. Append `--reference-url URL` for a layout comparison. Reserve `studio-parity --same-model` for identical model data.

```sh
node scripts/l2d.mjs verify-studio --project ../character --out ../character/qa/take01
```

| Report | What to inspect | Failure examples |
| --- | --- | --- |
| `studio-parity` | Pointer response, driver modes, timing and compact layouts | Drag-only movement, hidden controls |
| `rig-audit` | Eyelid transitions, bare face, gaze, mouth, mesh and depth | Second lash, colored iris in a closed eye, stretched smile |
| `motion-audit` | Both cameras at ≥24 fps with ≥15 seconds of pointer input each, ordered expression changes, plus the controlled pose matrix and locked expression comparisons | Missing reverse switch, one-frame tear, two presets with indistinguishable facial changes |
| `sweep-motion` | Compact WebGL replay of the captured trajectory through the generated `binding.js`, checking the profile across both cameras | Layer order flips, uncovered seams, stale trajectory |

Keep the entire take, including `snapshot/`, the four summaries and any `retest/` results. Each camera needs `N × (N − 1)` ordered switches for `N` presets. T1–T6 default to 30, 90, 240, 240, 380 and 552 per camera. Keep `motion-audit/trajectory.json` next to `frames.json`. Version 2 stores the angle inputs in degrees and the solved pose angles in normalized units. Older recordings and [offline motion checks](07_motion_recording.md) are useful for diagnosis. Collect fresh Studio evidence before sign-off.

## 看清闭眼和下巴 / Eyelids and jaw

Inspect `rig-audit/half.png`, `closing.png` and `blink.png` in sequence, then compare `winkL.png` and `winkR.png`. Watch both opening and closing at quarter speed. Look for an unbroken lash arc through the handoff, a natural smile curve, and an unaffected open eye during a wink. Check `eyelid-stroke-*` for shape and fading. For `lash-ghost-*`, inspect the reported point and owner if present. A second lash can be baked into the skin or a hair layer even when the moving lash is hidden.

Compare `upper.png` and `lower.png` with diagonal turns in motion. Hide the head and inspect the exposed neck, collar and back hair for a second chin contour or horizontal cut. Keep the jaw outline on the moving face and restore the material underneath. Check the overlap again through the return to center.

For a `clean-face-L`, `clean-face-R` or `clean-face-mouth` failure, inspect the named skin and feature layers in `summary.json`. Compare the moving feature with the isolated skin and what is visible when the eye shuts or the mouth layer is hidden. The check flags high-contrast pixels matching all three views. The check flags at least 4% of a feature overall or 0.75% in one connected patch. Both require at least six matching sampled pixels. Review the actual skin, `blink.png`, `upper.png` and `lower.png` before changing any paint. Similar makeup can look like an imprint and diffuse stains may escape the threshold. Fix the separation source and rebuild. Recheck older deliveries with fresh evidence.

## 保存问题帧 / Save a regression case

Use the camera, zero-based frame and image coordinates from the failing take. This example assumes that the shirt should never own the sampled point on the neck. Replace the values with a measured point and actual layer ID. Use `--matrix` for a frame in `matrix.json`, or `--archive` to inspect the saved snapshot after rebuilding.

```sh
node scripts/l2d.mjs inspect-frame --project ../character --qa ../character/qa/take01 --camera close-up --frame 414 --point 280,210
node scripts/l2d.mjs inspect-frame --project ../character --qa ../character/qa/take01 --camera close-up --frame 414 --point 280,210 --save-case ../character/qa/regressions/neck --forbid shirt --padding 12 --assert-radius 2
```

Use exactly one of `--forbid` or `--expect` with a comma-separated list of owners. Padding saves adjacent frames for viewing. The rule applies to the center frame by default. Here it covers up to two frames on each side as well. Confirm the selected points remain meaningful at each asserted pose. After fixing the source and rebuilding, compare the case’s `clip.html` and `summary.json` results before another full capture.

```sh
node scripts/l2d.mjs retest --project ../character --cases ../character/qa/regressions --out ../character/qa/check02
node scripts/l2d.mjs verify-studio --project ../character --out ../character/qa/take02
```

Use the latest successful take below. This example continues with `take02`. See the [regression guide](16_regression.md) for the longer workflow.

## 主审与独立盲审 / Review the candidate

```sh
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take02 --prepare-review
```

The command cross-checks the build, profile, captured frames, matrix, sweep and saved cases. A new `review.json` draft returns `review-pending`, `passed: false` and exit code 1. Check `issues` before proceeding. Existing drafts are preserved.

Open `motion-audit/review.html`. Watch both cameras at **1× and 0.25×**. Inspect the separately recorded shots listed in `matrix.json` and the rig stills. In the draft, leave the hashes intact.

- Enter the actual `reviewer` and `reviewerType` (`agent` or `human`). Under `observations.close-up` and `observations.full-body`, cite a zero-based main-track `frame` per camera and distinct concrete notes for `1x` and `0.25x`.
- Investigate each `surfaceCandidates` entry. Record `intentional` under the matching `surfaceDecisions` key only for verified design details. Cite a listed `track`, a flagged `frame` and a distinct `reason` of at least eight characters. Save real defects as cases, repair them and capture a fresh take.
- Set `decision` to `pass` only after viewing and resolving all findings. Keep incomplete reviews pending.

Create a separate playback packet per independent reviewer. Follow `rig_spec.json → qaGate.blindCritics`, with at least one required. The T1 example uses one. Repeat `review-pack` with a fresh output directory for each additional reviewer.

```sh
node scripts/l2d.mjs review-pack --project ../character --qa ../character/qa/take02 --out ../character/qa/packet-a
```

Give each reviewer only their packet, without issue hints or other reviews. Keep `review-tickets/` with the take. Each reviewer uses a distinct identity and session, opens `index.html`, watches both cameras at both speeds in the foreground, and exports a JSON receipt. Each camera sequence includes the main track followed by the matrix. Cite a frame and a distinct observation of at least eight characters per playback. Record any open findings. The gate checks ticket, timing, observations and outcome. It cannot establish attention or user approval.

## 验收范围 / Delivery status

Replace `critic-a.json` with the exported receipt path. Repeat `--critic FILE` for every independent record. Use the same take throughout.

```sh
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take02 --critic ../character/qa/critic-a.json
node scripts/l2d.mjs delivery-bundle --project ../character --qa ../character/qa/take02 --out ../character/qa/bundle02.json
node scripts/l2d.mjs delivery-gate --project ../character --qa ../character/qa/take02 --critic ../character/qa/critic-a.json --complete
```

- `studio-reviewed` with `passed: true` covers Web review.
- `delivery-bundle` audits existing files against the saved plan, including layer budgets, generation evidence and the declared outputs. For VTS it checks the offline native evaluation, atlas sizes and ZIP contents. Export the files first.
- `--complete` repeats the bundle checks alongside Studio and review checks. Require `delivery-reviewed` and `passed: true` for this combined result. Report warnings, live VTube Studio testing, user approval and publication separately. A changed build needs fresh evidence and reviews.
