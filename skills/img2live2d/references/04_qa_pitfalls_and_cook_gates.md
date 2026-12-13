# Stage 6: 5-Layer Portable QA Architecture, Tool Runbook & 84 Forensic Pitfalls

Never judge a Live2D rig on static neutral composites or full-body thumbnails alone. A model with `0.00` neutral MAE can still harbor mask theft, underlayer residue, broken dual-Z-order crossings, or 2-frame mid-rebound splits that only appear during real motion.

Use `rig_spec.json → qaGate` to select checks for a moving model. T1 needs one basic math check, four corners and a sweep. T2 adds static Z-order inspection and raises coverage to ten math checks and twelve corners. T3–T6 also require alpha/halo checks and [video regression](07_motion_recording.md). Every Web build has its own [Studio checks](11_studio_delivery.md). The full examples below use a project-specific solver and tracking probes.

## 1. The 5-Layer Portable QA Architecture

| QA Layer | Tools / Entrypoint | What It Catches | Pass criteria for enabled checks |
| :--- | :--- | :--- | :--- |
| **Layer 0: Pre-Rig Asset & Seam Isolation** | `scripts/l2d.mjs inspect` (`--serve`, `--outliers`, `--ownership`) + `scripts/asset_tools.py` (`lint`, `detect-outline`, `zorder-audit`) | Mask theft, underlayer residue, floating specks, double-outline 4K lift stains, static 0° Z-order inversions, accidental deletion of natural hair/lace gaps | `0` ownership hits, `0` unintended outlier islands, `0` flagged Z-order inversions, clean 3-view (front-only / back-only / drag-shift) check on light/dark/chroma-green backdrops |
| **Layer 1: `<4s` 10-Gate Zero-Render Math Gate** | Example-project `dynamic_qa_gate.mjs` (runs real rig solver in Node against `rig_v3.json`) | (1) `0.0000px` visible rest drift, (2) peak-spring sibling & armpit seam slip, (3) 2.5D Jacobian perspective scale error, (4) rigid multi-bar hairpin crossing lock, (5) wink/smile mid-socket drop & crossfade jump, (6) 360° chin-arc smoothness, Pitch-Up forehead rollback & behind-head wrist-cuff lock at `Yaw ±42°`, (7) costume attachment & shadow visibility stations, (8) neck/collar/choker geometry stations, (9) headdress crown-weld slip (`<= 4px`), (10) Pitch-Down V-chin taper & face `det(J) > 0` | **T1 1/1, T2–T6 10/10 math gates `PASS`** (`0.0000px` neutral drift, Jacobian `<= 8.5%`, crown-weld `<= 4px`, `0` inverted face triangles across all 4 oblique corners) |
| **Layer 2: Portable `l2d sweep` + Alpha/Halo CI + 12-Corner Sweep** | `scripts/l2d.mjs sweep` (`--mode seams\|boundary\|transitions`) + 19-pose transparent alpha/halo CI + 12-corner boundary capture | Per-frame `must_cover` seam leaks (absolute + shifted-hole detection), `must_open` over-painting of natural hair/lace slits, `z_order` solid-ID crossing inversions, 2-frame mid-rebound `joints` splits, exterior dark-halo blobs, hard slider-limit boundary tears | `0` failing zones/joints across all frames, `0` newly opened interior holes or exterior halo regressions, all planned corners clean (`4/4` for T1, `12/12` for T2–T6) |
| **Layer 3: Studio visual QA and independent blind review** | Deterministic capture, neutral labels and the planned number of fresh critics | Compare the boards in §3 for this tier, including motion strips where specified | `0` console/HTTP errors, all required boards and applicable HUD checks approved, `0 P0 / 0 P1` |
| **Layer 4: 24fps Dual-Camera Continuous Video Regression (T3–T6) + Tool Self-Test** | Full preset timeline (`close-up` + `full-body overview`) + directed expression pair transitions `N*(N-1)` + `scripts/l2d.mjs selftest` | Velocity spikes, frame-1 preset teleports, expression-pair residual layers (e.g., closed-eye→shock, open-mouth→pout), overview edge-clipping (`切框`), mid-rebound material separation, tool regression | `0` edge-clipping, `0` invalid vertices, frozen neutral `RGB MAE <= 1.0/255`, all directed pairs & material stations clean, **`6/6` `l2d selftest` scenarios `PASS`** |

---

## 2. Portable QA CLI & Forensic Pixel-Attribution Runbook

### A. Why Absolute Per-Zone Checks Beat Baseline Pixel-Count Diffs
Never validate moving seams solely by comparing total transparent pixel counts against a previous build:
- An already-broken baseline lets inherited holes pass forever.
- Filling a 16 px hole on the left waist while opening a new 16 px hole on the right waist cancels out to `Δ = 0`!
- Painting over an intentional air gap between hair strands makes transparent counts drop while destroying the artwork.

Instead, define character-agnostic, **part-local** (`localUV` or `triIndex + bary` — automatically follows every posed mesh!) checks in `qa_profile.json` (validated against [qa_profile.schema.json](../scripts/qa_profile.schema.json)):
- **`zones[type="must_cover"]`**: Asserts zero 8-connected transparent gaps (`alpha < alphaMin`, `maxGapAreaPx`, `maxGapWidthPx`) inside covered seam zones AND tracks shifted/new component bboxes when `--baseline` is supplied.
- **`zones[type="must_open"]`**: Protects intentional hair gaps, lace eyelets, and outer silhouettes (`minOpenRatio`, `maxIntrusionPx`) so lazily over-painting past a seam or silhouette **fails immediately**!
- **`zones[type="z_order"]`**: Renders a per-layer solid-ID attribution map each frame to verify BOTH halves of dual-Z-order crossings (`front_over_back` / `back_hidden_by_front`), catching naive fixes that elevate an entire bow above/below a flap.
- **`joints`**: Tracks two opposing material anchors (`sideA`, `sideB`) across every forward, reverse, and spring-rebound frame (`maxSeparationPx`, optional `checkGap`), catching 2-frame mid-rebound tears missed by settled stills.
- **`ownershipChecks`**: Shifts `frontLayer` by `shiftPx` over `underLayers` to distinguish **mask theft** (`stolen` pixels carried away by the front layer) from **underlayer residue** (`residue` ghosts left behind on the under-layer), even when neutral rest RGBA MAE is `0.00`!

### B. Bundled CLI commands

Run from a full checkout or remove the `skills/img2live2d/` prefix inside an installed skill. Replace paths with project files. Use the actual running Studio URL if supplying pose inputs. After assembling a static rig, `zorder-audit --strict` returns 2 for no comparable pairs, 1 for flagged candidates and 0 for a clean audit.
```bash
# 1. Pre-rig interactive layer inspection (3 views: front-only, back-only, drag-shift + light/dark/chroma-green)
node skills/img2live2d/scripts/l2d.mjs inspect --layers-dir ./assets/aligned --master ./assets/master.png --serve

# 2. Instant pixel-stack attribution, outlier islands & ownership (mask theft / residue) checks
node skills/img2live2d/scripts/l2d.mjs inspect --rig ./assets/rig_v3.json --pixel 1152,1480
node skills/img2live2d/scripts/l2d.mjs inspect --rig ./assets/rig_v3.json --outliers --min-area 20 --max-ratio 0.05
node skills/img2live2d/scripts/l2d.mjs inspect --rig ./assets/rig_v3.json --profile ./qa_profile.json --ownership

# 3. Per-frame seam / boundary / expression-transition sweep (CPU ArtMesh raster or live WebGL2 Studio)
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./assets/rig_v3.json --profile ./qa_profile.json --trajectory ./trajectory.json --mode seams --out ./qa/sweep-seams
node skills/img2live2d/scripts/l2d.mjs sweep --rig ./assets/rig_v3.json --profile ./qa_profile.json --trajectory ./trajectory.json --renderer webgl --out ./qa/sweep-webgl

# 4. Asset hygiene, outline cleanup, seamless blending & static 0° Z-order audit
python skills/img2live2d/scripts/asset_tools.py zorder-audit --master ./assets/master.png --rig ./assets/rig_v3.json --out ./qa/zorder.json --strict
python skills/img2live2d/scripts/asset_tools.py strip-outline --base ./sleeve.png --foreground ./hand.png --out ./sleeve_clean.png
python skills/img2live2d/scripts/asset_tools.py guard --base ./collar.png --mask ./master_fg_fill.png --out ./collar_clean.png
python skills/img2live2d/scripts/asset_tools.py laplacian --base ./face_plump.png --patch ./master_4k.png --mask ./vis_skin.png --out ./face_final.png

# 5. Verify the portable QA toolkit itself against 6 synthetic fault scenarios (run from skill repo root)
node skills/img2live2d/scripts/l2d.mjs selftest
```

> **Reproduce the failing frame.** Record input hashes, predecessor, clock, seed, camera, viewport and frame index. Use `l2d inspect --pixel X,Y` for the rest stack. For motion, map the screen point through the actual camera and probe the solved draw list with `pixel-inspector.js`. Verify the final framebuffer if custom shaders, fades or masks can change the result.

### C. Chroma-Green vs. Opaque-Bleed Decision Tree
When inspecting a bright or white spot on a moving seam:
1. Toggle background from light to **Chroma Green** on the exact same frame:
   - **Spot turns green** → real transparent opening. Compare with `<master_image>`:
     - Matches an original air gap (e.g., between hair strands or lace eyelets) → **keep open** (mark as `must_open`!).
     - Absent in `<master_image>` → **illegal seam hole** (check under-layer coverage, `master_fg_fill`, or joint anchor slip).
   - **Spot stays white or tinted** → check the visible owner, including any backing layer. An opaque rear layer can hide lost coverage. Isolate the front and back pieces, shift them apart and inspect the source masks, atlas, solved vertices, clipping and final draw order.
2. If the wrong ink follows the moving piece, repair mask ownership or residue. If correct pieces separate, check their parent transforms, binding and backing coverage. If the geometry stays connected but the material vanishes, inspect opacity, shader fades and occlusion. Probe both sides of the seam through intermediate angles and rebound. Check that intentional openings survive.

### D. Existing expression repairs

**Reproduce the complaint.** Click the real Studio button from a known predecessor. Save its ID, resolved targets, active mouth layers and actual settled frame with the original head roll, lean and camera. Use the same preset source for the HUD, QA plates and inspector. Label exaggerated parameter sweeps separately. A hand-written pose can bypass easing, omit a layer switch or silently test an obsolete preset.

**Separate expression from perspective.** For each sampled head/body pose, render a neutral twin with the same angles, lean, gaze, camera, clock and physics history. Reset only the facial expression channels for the twin. Keep the original pose inputs even if the neutral button would reset them. Also capture a straight-on pair and a frozen rest image. Use the twin for facial proportions and the frozen rest for unintended changes.

| Symptom | Measure in the solved frame | First correction to try |
| --- | --- | --- |
| Skewed puff (鼓嘴), lip nearly touching nose | Mark nose tip, lip center, upper lip contour and chin. Compare the lip's signed sideways offset from the projected facial midline with the twin. Check the shortest visible nose-to-lip gap, including the raised corner. | Keep puff, roll, brows and blush fixed. Sweep lateral shift (`mouthX`) and lip shrug (`mouthShrug`) independently around rest, then combine the best candidates. Check whether shrug also moves the chin. Judge in the tilted pose first, then front, both turns and pitch down. Keep intentional asymmetry. |
| Long face on laughter (大笑), grin, rounded vowels or surprise | Measure eye-line midpoint to chin along the neutral twin's face axis. Use stable socket anchors even with eyes closed. Record the peak relative length change, chin displacement and mouth opening separately. | Reduce preset jaw follow independently of lip aperture. Retain the eye arcs, tooth silhouette and original shading. If intensity still overshoots, tune opening and brow lift separately. Keep ordinary speech and tracking ranges intact. |
| 大笑 looks correct on the expression button but reverts to the old shape with live input | At matched pose and intensity, compare the selected layer, applied expression weight, mouth width and height, and chin position. Check whether live takeover resets a correction while another path can still select the drawing. | Route every supported trigger through the corrected preset settings. Run [both regression checks](12_live_speech.md) with each input and during handoff. Count recurrences of the old shape separately from unintended expression changes. |
| Face lengthens only with the microphone or camera on | Replay the same utterance at the reported tilt. Compare live silence, soft speech, loud speech and the closing frames with a neutral twin. Count unintended laugh frames and check that syllables still open and close. | Follow the [live speech checks](12_live_speech.md). Separate saturation in the input from excessive jaw travel in the solver. Test each input alone, together and after face loss. |
| Floating teeth, double mouth or a flash of another expression | Step through entry and exit. Inspect the visible upper-lip edges, cavity, teeth, tongue, masks and draw order together. A red region behind teeth can be a single valid cavity. | Align outgoing and incoming art to one upper-lip seam. Collapse the old shape into that seam as the new one opens. Prevent the procedural speech mouth or an unrelated intermediate vowel from appearing during the handoff. When ordinary speech takes over, check the first syllable and the return to the selected expression. |

Use the neutral socket midpoint and chin to define a unit down axis. Project the change in lip center onto its perpendicular to measure lateral drift even under roll. For each frame with reliable anchors, compute `lengthChange = (heightExpr - heightNeutral) / heightNeutral` using the same projected axis and a positive neutral height. Normalize offsets and gaps by that height too. Compare candidate crops at identical scale with neutral labels. Preserve the master line weight, highlights and blush. Use any generated reference to judge intent and proportions only. Use this character's accepted poses to judge spacing and intentional exaggeration. Skip ambiguous or occluded landmarks and inspect their rendered crops. Never transfer another rig's slider values or pixel cutoffs.

**Exercise the real transitions.** Enumerate distinct expression buttons, excluding accessory toggles. For one isolated preset, test both directions with every other button (`2 × (N − 1)`). For shared logic or a full release, test all `N × (N − 1)` directed pairs. Compare the actual set of ordered IDs with the expected set. Let each predecessor settle, record the last held frame, click once and capture every step through settling. Separately interrupt an unfinished switch, take over with speech or tracking where supported, and return to rest.

**Review the motion.** Run the existing angle sweep with diagonal turns, roll, lean and rebound. Review a face close-up at playback speed and frame by frame, plus an overview for clipping and seams. Record the first and worst suspect frames with the source/target IDs, parameters, camera and contributing layers. Compare synchronized before/after clips, frozen neutral and speech controls. If an unrelated input changed during the run, recapture both sides with that input held constant. When using `cook`, link the clips and residual issues in `ROUNDS.md`.

**Check the result.** Reproduce the original defect on the old version. Verify it clears in the same pose and neighboring frames, and that contact, intentional asymmetry and unaffected controls survive. Flag new collisions, double contours, missing layers or jumps with their exact frames. Report missing coverage separately.

**Tool boundary.** `l2d sweep --mode transitions` evaluates supplied tracks against profile rules. It does not click buttons, enumerate pairs or measure facial appeal. Capture the Studio timeline separately. Supply solved per-layer frames for CPU playback, or use WebGL with `window.l2dSolveFrame(params,time,index)` for pose inputs. Check the trajectory, frame count and selected rules before interpreting `summary.json` and `report/index.html`.

```bash
# Run from the installed skill directory with paths to a solved trajectory and its profile.
node scripts/l2d.mjs sweep --rig "$RIG" --profile "$PROFILE" --trajectory "$TRACK" --mode transitions --out "$OUT"
```

If a native package is in scope, also follow [native expression verification](05_cubism_moc3_and_vts_export.md#verifying-a-changed-expression).

### E. Hair motion regression

Freeze the current rig and capture a close-up of both [face-framing locks](03_pro_rigging_and_synergy.md#face-framing-hair), including the eyes, clips and collar. Match the starting pose, driver inputs, seed, physics clock and camera across versions. Track the visible painted tips and both sides of each shared seam. Use the resting length of each lock to normalize distances. Set acceptable ranges from the artwork and intended motion.

| Test | Measurement | Failure to investigate |
| --- | --- | --- |
| Tilt left and right, then hold with wind off | Undo the head's rigid translation and roll. Compare the signed lateral shift of each tip with its resting position. Check the direction against world down. | Tips rotate rigidly with the skull, pull uphill, or move a clip or short cheek curl with them. |
| Turn, stop, reverse and return to rest | Compare the moving tip with a settled control at the same destination pose and time. Record lag at the stop, peak rebound and residual distance after the hold. | The tip leads the turn, snaps, keeps oscillating or fails to settle. |
| Combine yaw, pitch, roll and lean through intermediate frames | Measure the largest separation of matching seam points and check for inverted triangles. Inspect the final composite at the first and worst frames. | Double tips, detached highlights, a spike near the eye, a new gap or a folded outline. |

Replay at playback speed and frame by frame. For frame-rate complaints, compare the same timed input at several rates, such as 30, 60 and 120 fps, at common timestamps. Keep a synchronized before/after clip, a frozen neutral pair and a regression check that catches the original defect. Record the side, layer IDs, pose and timestamp of any remaining issue. These measurements require solved mesh positions or tracked landmarks in the project.

**Tool coverage.** Record the solved frames and controls with [`record` and `replay`](./07_motion_recording.md). For seam separation, configure `joints` with probes on both sides. Use temporal thresholds for abnormal changes between ticks. Measure drape, lag and settling time with project-specific landmarks.

**Native delivery.** Use the [live VTS shake test](06_live_vts_motion.md#reproduce-the-shake) and [same-pose measurements](06_live_vts_motion.md#measure-the-result). Record the command stop and the actual head return separately. Replay the moving tip against the same pose with hair dynamics isolated. Report the second swing and seam slip as separate observations.

### F. Pale fringes on moving hair

1. **Attribute the rim.** Freeze the offending frame. Inspect the whole model, the isolated strand and its underlayers on the original background, a dark neutral and chroma green. Compare the source plate, packed texels at the mapped UV and the rendered crop at native size and reduced scale. A light pixel with high or full alpha can contain baked matte. A fringe that appears only on reduction or UV motion calls for a separate check of filtering, transparent RGB, padding and alpha convention.
2. **Recover the edge once.** Estimate the original backdrop `B` from clean nearby samples. Within the affected material, find low-chroma edge candidates next to transparency or the old backdrop. Include overshoot brighter than the backdrop. Take a nearby opaque ink sample `F` on the same connected strand. Never cross an open gap to another lock. Protect colored highlights, intentional rim light, metallic pieces and any hidden inpainted backing. Reject poor color fits and inspect ambiguous tips manually.
3. **Unmix and distribute coverage.** For source color `C`, estimate `a = clamp(dot(C-B, F-B) / dot(F-B, F-B), 0, 1)` in the space used for the original composite. Skip ill-conditioned fits. Recover straight color from `(C-(1-a)*B)/a` only where stable, blending toward the local ink at low coverage. Keep existing holes open. Reuse this solution in every matching base, dye and overlapping strip. Where multiple copies represent the same painted edge, normalized nonnegative weights summing to one give `a_i = 1 - (1-a)^w_i` for source-over. Verify effective coverage again after masks and quantization. Independent highlights and shadows need their own compositing.
4. **Pack and replay.** Filter coverage and RGB times coverage together during reduction, divide by filtered coverage for straight-alpha storage, then extend valid RGB into transparent gutters without growing alpha. Check the upload, shader and blending convention together. Avoid eroding the whole silhouette or keying the final video. Compare identical poses through a turn, reversal, rebound and hold. Count bright neutral rim samples within the hair mask, track total coverage, check tip continuity and ensure natural gaps and colored highlights remain. Report thresholds, scale and worst frame. A drop in bright pixels alone can hide a missing strand.
5. **Check moving geometry and exports.** Inspect inverted triangles against actual texture coverage. Bound long cells that bridge separated curls. Where base and dye move together, align their deformation samples in source space. Verify the installed model and each native texture layout independently. Re-export dependent media only when requested and active. Honor any pause.

### G. Palm direction behind the head

- Identify the palm side, wrist entry, thumb, index finger and intended grip on **each** hand. For a pose with elbows out and palms cupping the back of the head, check whether the thumb belongs below the finger group. Derive the sign from the pose and reference. Record anatomical side and screen side separately.
- Inspect the hand alone, then hand with cuff, then the complete head. A reversed thumb requires correcting the hand artwork or its local mapping. Draw order alone cannot correct anatomy. Preserve the wrist insertion and cuff overlap. If reflecting the hand locally, taper the correction from the wrist into the palm, keep gaps between fingers, and check nails, shading and fingertip coverage against the mesh.
- Hide the hand and inspect both the sleeve base and its stripe or trim overlays for the former palm outline. Remove only confirmed residue. Recheck wrist continuity, thumb position, ear and braid occlusion through opposite yaw, pitch, roll, a reversal and a hold. If a native build uses a different hand plate or UV hull, verify it separately and check the distributed archive against the installed textures.

---

## 3. Visual review boards by tier

Use `qaGate.cookPlates` and `qaGate.blindCritics` even when Cook is off. Start at S01 and stop at the board listed below. For T3–T6, add a live Studio HUD check outside the board count when Web is in scope.

| Tier | Last board | Independent blind reviewers |
| --- | --- | ---: |
| T1 | S06 | 1 |
| T2 | S08 | 1 |
| T3, T4 | S10 | 2 |
| T5 | S12 | 2 |
| T6 | S14 | 3 |

Use neutral labels. Use planned angle limits, parts and expressions in place of character-specific examples. For example, use T2’s actual lip-sync and accessory controls on S08. The archived ten-board capture used 45 lossless stills (`?cook=1&autorun=rNN`). Capture enough frames for the selected boards.

| Plate | Contents | Review target | Mandatory Checks |
| :--- | :--- | :--- | :--- |
| **`S01_sbs.jpg`** | Full figure `1:1` ortho: `REF \| LIVE \| 3.5× Diff Heatmap` | `comp>=98, light>=98, color>=98, mat>=98, detail>=97` (`full_mae <= 6.0`) | Zero halos, zero silhouette bulge, zero clipped ruffles/jewelry, `bright_delta ≈ 0.000` |
| **`S02_face_sbs.jpg`** | Tight face & eyes crop: `REF \| LIVE \| 3.5× Diff Heatmap` | `>= 98/98/98/98/97` | Exact sclera/iris shadow parity, zero bang double-seams, zero sleeve/collar slivers |
| **`S03_body_sbs.jpg`** | Tight torso/costume/legs crop: `REF \| LIVE \| 3.5× Diff Heatmap` | `>= 98/98/98/98/97` | Crisp knit/plaid/lace/chains/pins, intact straps, clean bow/collar/skirt cast shadows |
| **`S04_9grid.jpg`** | 3×3 Extreme Pose Stress Grid (`Yaw ±40°`, `Pitch ±36°`, `Roll ±34° Wink/Vowel A`, `I/U-O`, `BodyX +26° Z -22° Flap`) | **`>= 9.3 / 10.0`** | Zero blouse holes/shards, far eye/lash/heart inside cheek, rigid unbroken hairpins, gravity earrings off cheeks, smooth crown dome (`<= 56%`), unbroken tail |
| **`S05_explode_wire.jpg`** | Left: 3D Exploded Layer Stack (`explode=0.90`); Right: CDT Wireframe | **`PASS`** | Logical Z stratification, spotless under-layers behind exploded occluders, tight CDT mesh, zero orphan corner dots |
| **`S06_eye_2x2.jpg`** | 6-Tile 2×2 Spherical Eyelid Proof (`Open`, `Half-Blink`, `Flat Blink`, `Smile Arc ^ ^`, `Yaw+34° Flat Blink`, `Pitch-30° Flat Blink`) | **`>= 9.3 / 10.0`** | Zero iris/sclera bleed, zero bald forehead gap at `Yaw +34°`, zero grey crown halo & unbroken `X` pin at `Pitch -30°`, smooth far brow |
| **`S07_emotions_synergy.jpg`** | 6-Tile Commercial Emotions & Synergy (`Joy+Sparkle`, `Angry+Gloom+Pout`, `Sad+TearPool+Drop`, `Shock 0.64x`, `Cocked Brow → :3`, `Shy Eye-Free Blush`) | **`>= 9.3 / 10.0`** | Crisp CJK titles (zero tofu), zero blush on eyes/lids, master-faithful art style (not greasy!), painterly mid-open smile, crisp `:3` & tears, clean jawline |
| **`S08_extreme_lean_vb_toggle.jpg`** | 6-Tile Proof (`Forward Lean +1.0`, `Back Lean -0.85`, `Cheek Puff from the actual button`, `Tongue Out Blep`, `Head Accessories Hidden`, `Body Accessories Hidden`) | **`>= 9.3 / 10.0`** | Lip placement follows the tilted face with nose clearance, proportional head-to-shoulder ratio (intact neck/choker), symmetrical Back-Lean wings, tone-matched knit, **ZERO ghost accessories** on bare NB3 plates |
| **`S09_4corner_oblique.jpg`** | 6-Tile 4-Corner Diagonal + Macro Combo (`Top-Right`, `Top-Left`, `Bot-Right`, `Bot-Left`, `LeanZ+1 + Pitch-34° + MidSmile`, `1.92× Macro Smile + X-Pin`) | **`>= 9.3 / 10.0`** (`0 P0 / 0 P1`) | Balanced parallel eyes with bang/brow clearance, spotless under-eye skin, Pitch-Down V-chin taper + nose-to-lip clearance, clean jawline, anatomical behind-head hands (no "elf-ear" squish or ghost fade), rigid unbroken `X` pin |
| **`S10_dynamic_seams_macro.jpg`** | 6-Tile **Peak-Spring `2.3×–2.6×` Dynamic Macro Seam & 2.5D Proof** (`Left/Right Armpit Peak`, `Pins & Buttons 2.5D`, `Crest & Shoulder Peak`, `Wing Root & Skirt Pleats`, `4-Frame Sweep`) | **`>= 9.3 / 10.0`** (`0 P0 / 0 P1`) | Zero straight cardboard steps on armpits/elbows/chest, authentic 2.5D foreshortening & bend on props, zero detached skirt/collar cast-shadow lines, continuous waist chain & 4-frame motion |
| **S11** | Consecutive frames from both diagonal turns | **PASS** | Track eye–hair, jaw and neck–collar overlaps through each reveal. Flag gaps, doubled ink and abrupt changes in draw order. |
| **S12** | Matched crops of every preset at one pose, with gaze, breathing and physics held fixed | **PASS** | Compare brows, eyelids, cheeks and mouth. Flag identical expressions or changes explained only by head movement. |
| **S13** | Head views and expression references beside renders at matched angles and poses | **PASS** | Register each pair to stable landmarks. Check silhouette, eyes, jaw and lip alignment against the reference and linework against the master. |
| **S14** | Close-ups of accessories and linked parts before reversal, at peak lag and after settling | **PASS** | Track attachments, overlap order and secondary motion in both directions. Flag detachment, snaps and residual drift. |
| **Live Studio HUD Smoke** | Click bottom-dock `Lean` & expression presets in default `cursor` mode | **`PASS`** | Zero bottom-bar cursor pitch leakage, smooth first-frame transition easing (`presetRate`), proportional anatomy, `0` console errors |

---

## 4. Categorized Forensic Pitfalls Field Guide (84 Battle-Tested Pitfalls)

Every pitfall below was encountered, pixel-probed, and solved across commercial 200–500 layer builds. Original IDs (`#1–#84`) are preserved verbatim and grouped by subsystem for fast lookup (`#49–#60` cover native `.moc3` & VTube Studio in [05_cubism_moc3_and_vts_export.md](./05_cubism_moc3_and_vts_export.md) (Section 7)).

### Group A — Rendering, Alignment, Fonts & QA Tooling (`#1, #2, #19, #20, #35, #41, #48, #70–#72`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **1** | Layers after draw call ~165 silently vanish in Chrome/Edge | Windows ANGLE D3D11 miscompiles `uniform int` branching in fragment shaders | Split into **6 dedicated branchless WebGL2 programs** (`normal`, `metallic`, `multiply`, `add`, `mask`, `wire`) |
| **2** | 2–3px double border / offset on wings or collar ruffles | Coarse `0.25x` downsampled alignment quantizes shift to 4px steps | Always run **`1.0x` full-resolution Sobel edge correlation** + `INTER_LANCZOS4` warp |
| **19** | Orphan cyan dot at top-left `(0,0)` in CDT wireframe (`S05`) | Empty `4×4` placeholder layers emitted dummy triangles at origin | Extract real texture pixels (e.g. `face_nose_dot`) AND skip `bbox.w <= 4 && bbox.h <= 4` in renderer |
| **20** | Chinese/Japanese labels render as `□□□` tofu boxes on QA plates (`S07`) | Pillow `ImageFont.load_default()` bitmap font lacks CJK glyphs | Load system CJK TrueType font with cross-platform fallback (`msyh.ttc`, `simhei.ttf`, `PingFang.ttc`, `NotoSansCJK-Regular.ttc`) |
| **35** | Clicking bottom HUD preset buttons in `cursor` mode slams head to `-36°` Pitch Down + blind critics excuse distortion | Bottom dock hover leaked `cy = -0.85` into `angleY`, AND leading labels (`"1.34× Big Lean"`) anchored critics | Isolate pointer tracking on all HUD panels (`pointerenter/leave`) + clear `pointer.inside` on preset clicks; enforce **strictly neutral titles** on all QA plates |
| **41** | Static settled QA stills miss severe real-time motion seams | `settleTicks: 24` damped physics back near rest, while small thumbnails hid armpit & 2.5D flaws | Run `<4s` headless `dynamic_qa_gate.mjs` + freeze sinusoidal sweeps AT PEAK SPRING DEFLECTION in `2.3×–2.6×` macro plate `S10` + 4-frame strip |
| **48** | Subtle transition pops, edge-clipping (`切框`), or mid-sweep gaps slip past single-frame stills | Static pose snapshots miss velocity spikes, overview framing bounds, and preset transitions | Add Layer 4 deterministic 24fps dual-camera (`close-up + overview`) continuous video regression (`manifest` SHA-256 lock, `0` edge-clipping, neutral `MAE <= 1/255`) |
| **70** | Positive-Jacobian face mesh test falsely flags a microscopic collinear CDT boundary triangle (`< 0.5 px²`) as `-116x` inverted | Nearly collinear 3-point CDT rim triangles have near-zero rest area, blowing up `curArea / baseArea` | Skip rest-space collinear CDT rim slivers (`|2 * baseArea| < 1.0`, `< 0.5 px²`) in `checkMeshJacobian` / `guardPositiveJacobian`, enforcing `0` inversions on real tris |
| **71** | Broken seams pass baseline-diff checks, OR fixing a hole by over-painting erases natural hair gaps | Comparing total transparent pixel count lets inherited holes pass and left/right hole swaps cancel out; unchecked filling destroys natural air gaps | Use `l2d sweep` part-local **absolute** `must_cover` + `must_open` + `z_order` + `joints` rules (verified by `l2d selftest`!) |
| **72** | Clicking UI expression presets teleports abruptly on frame 1, OR closed-eye→shock / open-mouth→pout leave brief residual layers | Missing preset ease-in ramp, and regression only entered each preset from one fixed neutral predecessor | Ramp `presetRate` smoothly over opening frames AND test **all directed expression pairs (`N*(N-1)`)** in short transition sweeps |

### Group B — Layer Extraction, Foreground Hull & Seam Ownership (`#3, #10, #11, #13, #15, #21–#23, #33, #34, #37, #61, #65, #73–#76`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **3** | Rectangular peach/skin brick leaking beside ears or earrings | Oversized rectangular `bleed_zone` stamped onto behind-head hands/neck | Remove rectangular bleed blocks; restrict bleed strictly inside `occluder_mask & master_fg_fill` |
| **10** | Vertical dark double-alpha seam lines running down front bangs (`S02`) | Right-to-left strip Z-order mismatched left-to-right feathering, OR both edges feathered | Enforce one-sided `SRC_OVER` feathering (`opaque_only_overlap=True`, `alpha > 205`) AND strictly Left-to-Right Z-order |
| **11** | Cheek sticker swallows outer eyeliner or leaves red ghost on skin | Loose search box overlapped eye corner; insufficient lift exclusion left red rim on `face_skin_base` | Isolate sticker via single largest high-chroma connected component in tight lower-cheek bounds + `14px` dilated exclusion during face 4K lift |
| **13** | Stray vertical crimson/dark sliver peeking at sleeve-to-collar seam (`S01–S03`) | Outer collar ruffle repair stopped too high vertically, leaving a slit exposing dark/crimson back hair | Verify full vertical span of outer collar ruffles against `<master_image>`, seal `shirt_clean`, and trim dark outerwear overflow on white ruffles |
| **15** | Ribbon tails or earrings clipped 25–60% in neutral rest | Accessory Z-order sorted behind outerwear or sidelock contrary to `<master_image>` | Audit every foreground overlap directly against `<master_image>` + run `asset_tools.py zorder-audit` before locking registry |
| **21** | Jagged colored shards appear across white blouse when bow swings (`S04`/`S05`) | AI-split `shirt_clean` contained internal transparent holes (`alpha = 0`) hidden behind bow at rest | Run `ndimage.binary_fill_holes(binary_closing(sh_opaque))` + `inpaint_out_mask` on garment clean plates; verify in `S05` Exploded View |
| **22** | Semi-transparent white/dashed ghost ribbon bow remains floating on tail when accessories hide (`S08 Tile 6`) | Color-only bow mask (`R - G > 34`) left white inner-highlights & dark outline inside adjacent tail masks | Dilate bow footprint (`26px` halo), include border pixels in `bow_arr`, and hard-purge `(~m_bow_halo) | nb_clean_alpha` from both tail tip and stem |
| **23** | Phantom grey double-chin line floats across neck on tilted emotions (`S07`/`S08`) | NB3 bare neck retained faint chin-V outline, AND `lift_visible_4k_rgb` re-stamped master chin line onto `neck_cylinder_bleed` | Dilate `face_skin_raw` by `18px` before BOTH behind-chin ink purge AND `lift_visible_4k_rgb` on `neck_cylinder_bleed` |
| **33** | Silver `X` hairpin shatters into staggered dashes or splits into `> <` under Pitch/Roll (`S09`, `S06`) | Bare `R - G > 35` threshold stole pinkish-silver speculars into adjacent red clip; naive `(dx * dy)` split cut `X` into `> <` | Isolate red clip via single largest high-chroma connected component in its Y-band; split silver `X` along **2 Hough line axes (`>= 35°` apart)** and pin BOTH rods at exact line intersection |
| **34** | Earring floats off earlobe & pivots in mid-air (`S09 Tile 1`) | Tiny `83px` stray speck expanded earring bbox by `130px`, shifting pivot & `surfacePin` off earlobe | Purge micro-specks aggressively (`min_area >= 300`), anchor pin explicitly at earlobe ring `(cx, by + bh * 0.08)`, keep extraX `<= 16px` |
| **37** | Sharp horizontal knife-lines slice embroidered crest & blocky tabs poke off placket (`S10`) | Weak `R-G > 25` swallowed 85% plum knitwear into crest; vertical box over diagonal placket swallowed 98% fabric into buttons | Extract crests via strict high-chroma (`R-G > 50, S > 95`) + `2px` bezel outline; extract buttons via local `HoughCircles` with `2px` radial AA feather |
| **61** | Floating black wireframe hand outlines linger across completed behind-head palms | Skin-threshold left dark hand outline inside `arm_upper_sleeve` (drawn over `arm_hand_behind`), AND 4K lift re-stamped wrist ink | Run `asset_tools.py strip-outline` on host sleeve, NEVER run `lift_visible_4k_rgb` over newly completed palms, and verify with `detect-outline` |
| **65** | Outer sailor-collar white ruffle suffers black cutout scar OR off-white canvas triangles paste onto tips | Unbounded repair stamped canvas outside `master_fg`, while single-largest-component filter deleted real ruffle lobe separated by narrow crossing hair | Intersect outer ruffle recovery strictly with `master_fg_fill` (`asset_tools.py guard`), retaining genuine `>= 380px` lobes `> 90%` inside `master_fg_fill` |
| **73** | Dark back hair or crimson twintails poke straight through bright off-white sailor collars/blouses (`r40`) | Bright off-white fabrics (`RGB [251,241,250]`) sit only `5–14` levels from `#F0F2F8` canvas, so raw `master_fg` (`dist > 16`) punches holes right through white cloth | Always use **`master_fg_fill = ndimage.binary_fill_holes(master_fg)`** for interior cloth retention & outer ruffle recovery (with fast `cv2.dilate` ellipse kernels!) |
| **74** | Neutral rest looks 1:1 identical, yet moving a chain/bow tears black belt leather OR blurs dual-Z ribbon crossing (Codex S1) | Mask theft (front layer stole back-layer pixels) or underlayer residue (ghost outline baked on back layer), plus dual-Z-order prop kept on one Z plane | Run pre-rig `l2d inspect` (front-only, back-only, drag-shift + `--ownership`); split dual-Z-order props (short loops behind flap, long tails over flap) strictly along the real ink crease |
| **75** | Spade-shaped white/lavender holes open inside side hair on Pitch-Down+Yaw AND `side_braid` tips detach into floating dashes (`r41`) | Cookie-cutter carving `earring_vis` out of `hair_front_deep` left hidden caves inside `hime_lock` and severed narrow `side_braid` strands | NEVER cookie-cutter carve accessories out of front hair layers; preserve intact hair contours (natural Z overlap) and run `clean_specks(min_area=200)` |
| **76** | Occluded back hair, clean collar, or clean skirt suddenly shows dark knit/hair/earring ghost bands when revealed in motion (Codex S2) | Indiscriminately running `lift_visible_4k_rgb` onto hidden under-layers re-stamped adjacent foreground borders wherever masks shifted by `2–4px` | Explicitly keep occluded backing plates **unlifted (`lift_4k=False`)**: back hair behind collar, collar under sidelocks, skirt under waist belt/chain, legs under skirt lace, bare neck under choker |

### Group C — Eyes, Eyelids, Eyelashes, Blush & Tears (`#4–#6, #12, #14, #16, #18, #42–#44, #68`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **4** | Pale cream oval seam / cutoff patch on closed eyelids (`S06`) | Opaque flat-color `eyelid_skin_mask` drawn over shaded `face_skin_base` & bang shadows | Set runtime `eyelidCoverOp = 0.0` so real 4K shaded `face_skin_base` + dynamic `face_forehead_shadow_mul` reveal cleanly behind closing sclera |
| **5** | Floating magenta/crimson smudge beneath closed eyes (`S06`, `S04`) | Bright magenta iris pixels (`B = 146`) pass `R - B > 36` and bake onto `lash_upper_main` | Exclude `iris_interior` AND high-blue pixels (`B > 105` or `B - G > 24`) *before* extracting low-blue crimson liner (`B < 105 & R - B > 42`) |
| **6** | `Happy Smile Arc` (`EyeSmile = 1`) still renders flat blink lashes instead of `^ ^` | Shared `neutral` preset defines `eyeSmileL: 0, eyeSmileR: 0`, overriding `eyeSmile: 1.0` on object spread | Omit `eyeSmileL`/`eyeSmileR` from base `neutral` preset so `setPose` mirrors `eyeSmile` unless explicitly overridden |
| **12** | Lower eyelash layer extends down to swallow cheek stickers/marks | Unbounded `yy > y_mid_sclera` mask grabbed lower-cheek dark/red pixels | Clamp `lash_lower` vertically to `yy <= sclera_y_max + 14px` |
| **14** | Eyes light up bright yellow in 3.5× diff heatmap (`S02 light` miss) | `sclera_base` used flat median white + `iris_base` kept drifted AI RGB | Apply visible-only 4K RGB lift strictly on open sclera (`~dilate(iris, 5)`) and open iris (`~dilate(catchlights, 2)`), keeping behind-iris sclera spotless white for Shock |
| **16** | Shy blush stains lower eyelids or sclera (`S07 Tile 6`) | Blush oval centered too high (`~0.65` face height) without orbital exclusion | Center blush squarely on cheekbone apple (`~0.775` face height) and multiply alpha by inverted dilated orbital eye mask (`eye_keep_f`) |
| **18** | Falling cheek teardrops nearly invisible on porcelain skin (`S07 Tile 3`) | Pale white-cyan drop lacked cel outline/shadow AND `sin()` fade dimmed droplets | Paint periwinkle cel outline (`RGB(56,92,190)`) + warm-plum cast shadow + white caustic with a broad `1.00` plateau fade curve |
| **42** | Closed winking/laughing eyes hover too high at top lash ridge & teleport upward mid-blink | Generative `closed_smile_arc` was painted atop open upper lash AND solver failed to drop it to eye-socket midline | Drop `closed_smile_arc` into eye-socket midline along `outerT` + spherical pitch wrap, align `lash_upper_main` target within `<= 5px`, enforce Gate 5 |
| **43** | Disembodied crimson eyeliner triangles float on outer side-hair (`hime_lock_L/R`) during winks/blinks/turns | Stylized eyeliner wings crossed side hair in `<master_image>` and baked into `hime_lock_L/R` | Scrub baked eyeliner off `hime_lock_L/R` via edge-safe Telea inpainting (pre-fill transparent exterior with local median hair RGB!) and draw live wings above cleaned hair |
| **44** | On Wink/Blep, open eye looks half-asleep and winking eyebrow crashes angrily into closed eye | Presets set shared `eyeSmile: 0.78` (pushing open lower lid up!) and `browRY: -0.45` (stacking with blink dip) | Decouple `eyeSmileL` / `eyeSmileR` (`open: 0.14`, `wink: 0.88`) and keep winking brow softly relaxed (`browRY ≈ -0.08`) |
| **68** | Newly reference-baked `^ ^` smiling eyes overshoot below eye socket (`crossfadeJump > 20px`) | Hardcoded legacy `innerDrop/outerDrop` designed for top-pinned arcs double-dropped mid-socket baked arcs | Compute drop dynamically from actual geometry: `autoNeedDrop = max(0, sclMidY - arcCenterY)` so both legacy and baked arcs land identically on `sclMidY` (`< 8px`) |

### Group D — Mouth, Expressions & Reference-Baked BlendShapes (`#17, #28, #31, #45, #67, #77–#78`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **17** | `:3` (`ω`) cat-mouth looks shallow or inverted (`S07 Tile 5`) | Screen `+y` is DOWN—adding `+y` at center pushed the middle down instead of pinching up | Use `-11.5 * exp(-u2 * 9.5)` (center UP) `+ 13.0 * sin(|u|*pi)` (twin lobes DOWN) `- 11.5 * u2^2` (corners UP) |
| **28** | VBridger blep tongue looks pasted onto choker with hard dark lip line cutting across its root (`S08 Tile 4`) | Excessive downward `yOff` pushed tongue below lower lip while opaque `mouth_lip_lower_line` drew across top | Anchor compact rounded `mouth_tongue_blep` inside upper lip with soft throat fade, tighten `yOff`, and fade `mouth_lip_lower_line` (`1 - blepOp * 0.82`) |
| **31** | Mid-open smile (`mOpen 0.25–0.38`) becomes a wide flat dark-bordered slit clamping oversized teeth (`S09`, `S07`, `S04`) | Full `Vowel I` width applied at low `mOpen` while `mouth_teeth_upper` (`0.74×`) exceeded cavity height (`0.34×`) | Gate mouth width by `mOpen` (`0.62 → 1.00`), cap upper teeth (`<= 0.68 × formScaleY`) with proud fang (`0.96×`), warm cavity to rose-crimson, soften lip strokes |
| **45** | Open smile mouth turns into a flat boxy top bar whenever `mouthMood > 0` | `mouth_lip_upper_line` overwrote `yOff` and dropped `moodLipY`, desyncing from `:3` `mouth_cavity_mask` | Apply `moodLipY` consistently across `mouth_cavity_mask`, `mouth_lip_upper_line`, `mouth_lip_upper_skin_mask`, `mouth_teeth_upper`, and `mouth_fang_yaeba` |
| **67** | Procedural `大笑` / `呲牙` / `嘟嘴` enter uncanny valley, OR reference-baked mouth grabs dark neck/choker | Stretching one neutral line cannot mimic illustrator teeth/pout; mouth ROI past `chin_apex` let dark choker beat mouth diff | Bake `1:1` Sobel-aligned reference plates with mouth boxes clamped `>= 28px` above `chin_apex`, intersected with eroded `inside_face` mask (`100%` containment assertion) |
| **77** | On deep Pitch-Down (`-38°`) oblique corners, nose dot crowds or collides with upper lip / fang (`r42`) | Lifting `mouthPitchSphY` upward to protect V-chin clearance without matching upward travel on `face_nose_dot` shrank the philtrum gap | Lift `face_nose_dot` in tandem with `mouthPitchSphY` (`-dPitchDown * 16` + mild Pitch-Down yaw damping) so nose-to-lip spacing stays natural on all corners |
| **78** | Reference-driven expressions look greasy, plastic, or drift away from the VTuber's original art style (Codex S1) | Blindly copying AI-generated expression shading/blush intensity/specular gloss over the original 4K illustration | Use reference expression renders strictly to validate **expression intent & geometry**; lock lineart weight, eye highlight style, palette, and restrained cheek blush to `<master_image>` |

### Group E — Head 9-Axis, Hair, Ears, Horns & Behind-Head Hands (`#7–#9, #24–#27, #29, #32, #46, #47, #62–#64, #66, #69, #79–#80`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **7** | Flat-topped peach temple slab + frayed double-ear halo at `Yaw +24°/+28°` | `ear_L/R_base` cut started 100px above ear top + `GaussianBlur(fa & ear_mask)` left a 50% ghost ring | Clamp ears to anatomical height (`eye_mid_y..jaw_mid_y`), place ears **behind** `face_skin_base`, blur an **un-masked geometric half-plane** cut |
| **8** | Pale temple skin wedge exposed on `Yaw +24°/+28°` (`S04`, `S06`) | `hair_crown_cap` ended in a hard cut + `hime_lock_L/R` floated at `depth = 0.96` vs `face_skin_base 0.45` | Add `55px` cosine bottom feather on `hair_crown_cap`, widen `hime_lock` temple coverage, set cheek-hugging depth `0.58 + 0.16 * tipW` |
| **9** | Sharp inverted-V (`^`) kink on far eyebrow tail at `Yaw +24°` (`S06 Tile 5`) | `bang_outer_R` (`1.15`) separated `+41px` from `hime_lock_R` (`0.58`), tearing an outer hair wisp onto far brow | Apply **3D cylindrical forehead wrap** depth on bangs (`0.98 → 0.62` outer) so outer bang edges stay fused with `hime_lock` |
| **24** | Light-grey crown halo peeks above hair on `Pitch -30°/-36°` & dull grey wedge appears outside tilted jaw | Soft Gaussian `back_hair_core` (`alpha ≈ 86–131`) reached upper crown (`parallax = -0.18` moved UP on Pitch Down!) and spilled over collar | Trim `back_hair_core` below crown crest with top cosine fade, add Pitch-Down follow (`+pitchDownAmt * 95`), exclude collar, use opaque dark backing (`alpha = 248`) |
| **25** | Glaring triangular bald forehead gap tears open between bangs at `Yaw +34°..+40°` | Steep `0.10–0.40` depth jump between bangs outran `30px` strip overlap | Smooth all 5 bangs onto continuous cylindrical curve (`0.82 → 1.06 → 1.10 → 1.06 → 0.82`), boost overlap to `72px` (`feather 38px`), extend `crown_cap` bottom to `58%` |
| **26** | Upper earring hangs straight onto tilted cheek at `Roll +34°` & rigid pins fail to tilt | Surface-pinned `(bx + pin.dx)` vertices start world-vertical (`0 rad`) | Rotate rigid pins by `+totalHeadRoll` / `+bodyZRad * 0.65`; give gravity earrings `+0.12 * roll` on lower side and `+0.56 * roll` + outward clearance on upper side |
| **27** | Top ahoge crops against canvas top border under Forward Lean (`S08 Tile 1`) | Scaling head around neck pivot without vertical framing drop pushed ahoge above `y = 0` | Add proportional downward frame-centering drop on `leanPos` (`+0.032*H` torso, `+0.024*H` lower) |
| **29** | 4-corner diagonal (`Yaw ±38° + Pitch ±34°`) causes crooked eyes, bang burial, dropped ears, and "under-eye wrinkles" (`S09`) | Huge parallax split (`face 0.45` vs `eyes 1.02`), forehead vertical center, noisy asymmetric V3 optical flow on face, baked bang-tip seams | Move vertical perspective center to eye plane, converge parallax (`face 0.70`, `eyes 0.96`, `ears 0.62`), apply circular diagonal damping, zero optical flow on face/eyes/mouth/ears, Gaussian-harmonize occluded skin |
| **32** | Upper hair crown inflates to `>62%` of head height on `LeanZ + Pitch Down` (`S09 Tiles 3 & 5`) | Scaling `ly` around forehead midpoint stretched top crown `+46px` upward on Pitch Down | Anchor scaling at eye plane, cap upper-cranium Pitch-Down stretch (`vertK = 0.015`, `crownScalpY = -6px`), lift front bangs `-20px` clear of lashes |
| **46** | Extreme 4-corner diagonal turns feel stiff, forehead shoots up on Pitch Up, or near-side jawline looks like a sticker | Linear `Yaw + Pitch` lacks SO(3) `Yaw × Pitch` cross-shear & orbital arc; no Pitch-Up rollback; opaque near jawline | Add elliptical head-neck arc, 3-tier SO(3) `Yaw × Pitch` shear + oral cavity shear, Pitch-Up forehead rollback synced with `hair_crown_cap`, and branchless `uEdgeFade` near-side jawline dissolve |
| **47** | Behind-head hands detach `40+ px` from wrist cuffs at `Yaw ±42°` | Flat constant `palmYawTuckX` shifted whole hand uniformly away from `arm_cuff_stripes` | Taper `palmYawTuckX` via `smoothstep` from `0px` at cuff seam to `100%` at hidden inner fingertips; enforce wrist-cuff gap gate at `Yaw ±42°` |
| **62** | Behind-head palms detach from skull or stretch `+120–230px` during Head Roll `±34°`, Wink, or Forward Lean | Wrist IK counter-rotated `-0.46 * totalHeadRoll` AND inner palm vertices inherited `~50%` stationary elbow weight | Follow `100%` of head roll on stretched side + tight wrist weight `1/(dWr²+6500)`, keep cuff seam `0.00px` locked to `mapBlendedArmPt`, blend inner palm `~78%` toward `xformHead(bx, by, 0.48)` |
| **63** | Horns, horn rings & ribbons slide `20–55px` across scalp on Pitch `±38°`, OR horn tips crimp into needles | Independent `xformHead` parallax instead of crown welding; nonlinear `tipPow` squash collapsed top 30% of horn | Weld horn roots & ribbon knots via barycentric `_evalCrownAnchor` on `hair_crown_cap` (`[GATE 9] <= 4px`), drive rings via `evalPinJacobian`, deform horns with uniform volumetric rigid-cone scaling |
| **64** | Extreme-angle cheeks look hollow/notched, white nose glow duplicates, AND right-temple skin splits below hairpins | Concave `cut_planes` carved cheek bites; nose stayed baked on `face_skin_base`; plump cheeks covered `side_braid` below `face_skin_base` | Use earless plump-cheek base + 5-level `laplacian_pyramid_blend` (excluding dilated nose tip+highlight, trimming ONLY upper temple above ears), place `side_braid` above `face_skin_base` (dynamically tucked behind on far turns) |
| **66** | Chin stays static on Pitch Down across expressions, OR stacked `Yaw ±42° × Pitch -38°` pinches far mouth corner | Flat linear pitch shift lacks 3D jaw taper; stacking full `chinPitchTaper` + full `farCheekX` double-compresses corners | Drive head perspective & Pitch-Down V-chin taper through `Cubism3DHeadDeformer` (`scripts/deformer-3d.js`, `[GATE 10]`) and cross-dampen stacked `Yaw × Pitch-Down` compression |
| **69** | Far-side dangling earrings collide right beside outer corner of far eye on `Yaw ±40° + Pitch -34°` | Tighter Pitch-Down V-chin contour uncovered far-side gravity earring behind narrowed cheek | Tuck far-side earrings gently inward behind turned skull AND fade opacity smoothly (`1 - smoothstep(0.36, 0.72, farTurn)`) alongside `BlendShapeDrawOrderController` |
| **79** | Far-side palm becomes pointed or hair shows through an exposed wrist during yaw | Excessive compression flattens the hand. Even a narrow hand-space fade can erase the wrist while the cuff anchors still coincide. | Taper foreshortening from the cuff. Use foreground occlusion and preserve exposed skin opacity. At intermediate angles compare the isolated hand with the final pixel stack on both sides. |
| **80** | Thin stray floating wire-lines remain near the upper-outer wrist margin of completed behind-head palms (`r42`) | Standard contact-band outline stripping missed disconnected hair/cuff ink wisps sitting `10–30px` inward along the upper wrist | Apply targeted morphological opening (`15×15` ellipse + `7×7` finger-body guard) strictly inside the upper-outer wrist margin to scrub floating wire-lines without nicking fingers |

### Group F — Garments, Neckline, Chains, Cast Shadows & 2.5D Props (`#30, #36, #38–#40, #81–#84`)

| # | Symptom | Forensic Root Cause | Exact Engineering Fix |
| :---: | :--- | :--- | :--- |
| **30** | Forward Lean (`LeanZ +1.0`) produces a grotesque `1.60×` bobblehead crushing shoulders, arms & choker (`S08`, `S09`) | Enlarging head (`1.34×`) while shrinking torso (`0.84×`) shattered anime head-to-body ratio | Scale entire character proportionally forward (`lower 1.10× → torso 1.15× → head 1.19×`, relative lead `<= 1.04×–1.08×`) anchored at lower neck pivot |
| **36** | Huge rectangular knit blocks slide & detach across cardigan chest/shoulder when swaying (`S10`) | Sub-layers (`knit_rib`, `collar_edge`) were hard cutouts evaluating `drapeX * v²` in each sub-layer's own local `v ∈ [0,1]` | Replace rectangular cutouts with soft-feathered `clipBy` overlays, and drive ALL sibling fabric/wing/skirt/hair layers from ONE global parent coordinate frame |
| **38** | Hard straight cardboard seam slices across armpit & sharp elbow pokes out of sleeve during body twist (`S10`) | Sleeve sliced horizontally at elbow + vertically at shoulder (`0px` feather); disconnected `arm` vs `cardigan` deformation fields | Merge into ONE unbroken `18×18` sleeve (`shoulder_cap_bleed` strictly inside cardigan with `26px` feather); unify armpit via cross-domain blended skinning + `22px` knit-on-knit feather |
| **39** | Pins, badges, buttons & crests float like flat un-foreshortened stickers on curved clothes (`S10 Tile 3`) | Scalar 2D centroid `(dx, dy)` + guessed rotation ignored 2.5D cylindrical compression (`0.65×`) and `v²` cloth shear | Upgrade to 3-tier 2.5D engine: **Per-Vertex `surfaceCage`** (flat badges/buttons/crests), **2×2 Triangle Jacobian `J`** (rigid props), and **`J` scale + gravity pendulum** (chains/charms) |
| **40** | Wing membranes split from bones, hair crimson drifts off strands, or skirt pleats stair-step (`S10 Tile 5`) | Each sibling sub-layer computed `span` or `v` from its own local bbox (`362px` vs `655px`) | Force shared parent-frame global `span` / `v` across all wing, twintail, hime-lock, sailor-collar, and skirt layers; verify every pair in `dynamic_qa_gate.mjs` |
| **81** | Skirt cast shadow stays frozen on legs (`15–25px` slip), OR a razor-thin pale skin line detaches and floats alongside the moving skirt hem (Codex S2) | Shadow deformed with receiver instead of inverse-projected caster, AND shadow extraction accidentally sampled the bright leg-outline highlight | Deform every cast shadow via **`projectShadow(casterFn, bx, by, dx, dy)`** clipped (`clipBy`) to deformed receiver (`24.5px → 0.078px`), and exclude `~receiver_outline` during shadow extraction! |
| **82** | Multi-segment waist chain breaks apart mid-swing, metallic wing/chain specular blows out to white, OR hidden buckle holes lack rivets/leather (Codex S2) | Separate chain segments drifted out of sync; over-driven `FRAG_METALLIC` clipped thin silver facets; flat fill behind charms erased belt rivet reflections | Unify dangling chains into **ONE continuous mesh** with both endpoints locked to belt fasteners (`<= 0.40px`), tune metallic glint to preserve mid-tone bevels, and restore leather/rivet reflections inside buckle cutouts |
| **83** | Flat-colored slab peeks above collar on Pitch-Up, chin shadow truncates with a hard line, OR left-collar blouse reveals a horizontal step under rolled lace (Codex S2) | Oversized `back_collar_inner` covered real rear hair; chin shadow wasn't clipped to deformed neck; blouse pixels were misassigned to rolled lace layer | Trim `back_collar_inner` strictly to the true rolled fold so rear hair shows naturally above it; clip chin shadow strictly to deformed neck (`alpha jump 107 → 1`); separate rolled lace + its cast shadow cleanly from stationary blouse |
| **84** | Double-heart choker ring separates from its band or twists rigidly with the hanging lower charm (Codex S2) | Single combined choker mesh couldn't keep the top clasp ring flush on the leather band while letting the lower charm swing freely | Split into **3 layers**: (1) elliptical leather band, (2) locked upper ring pinned directly onto band, and (3) free-swinging lower charm driven by pendulum physics |

### Group G — Native Cubism 5.0 (`.moc3`) & VTube Studio Runtime (`#49–#60`)

All 12 native `.moc3` & VTube Studio pitfalls—covering official `Live2DCubismCore.dll` 5 binary consistency invariants (`#49`), Straight-Alpha + RGB Color-Bleed vs. Unity double-premultiplication seams (`#50`), coupled 9-axis Mouse-Follow (`#51`), inverted `FacePositionZ` & `ModelPositionMovement.Z = 0` (`#52`), tiered 60-FPS BlendShape pruning + `D_Body_Roll` (`#53`), `SavedModelPosition` framing (`#54`), raw RFC6455 without `permessage-deflate` (`#55`), Ping/Pong handling (`#56`), safe unload-wait-reload `.vtube.json` race prevention (`#57`), `.4096/` resolution folders & 32-hex GUIDs (`#58`), stackable `VTS_Add` hotkeys (`#59`), and DirectShow `VTubeStudioCam` capture (`#60`)—live in **[05_cubism_moc3_and_vts_export.md](./05_cubism_moc3_and_vts_export.md) (Section 7)**.

---

## 5. Independent blind review, optional `cook` loop and delivery checks

Give each fresh reviewer only the selected boards, the applicable live HUD screenshot and the rubric. Keep labels neutral and omit previous scores, round numbers and repair history. A Studio playback record alone cannot establish independent blind review.

### Optional `cook` integration (automatic for T2–T6 when installed)

T1 defaults to manual review. T2 uses the bounded loop, T3 uses the full loop and T4–T6 share the extended loop.

When `cookMode.enabled` is true, follow the installed companion instructions.
- **Single Intake, Zero Re-Asking**: Populate `cook/BRIEF.md`, `cook/SHOTS.md` (mapping the selected boards and `qaGate.boundaryCorners` to the tier's numeric bars), and `cook/ROUNDS.md` directly from Stage 0's `rig_spec.json` and read the installed `cook/SKILL.md` for loop pacing & compaction-resume discipline.
- **Unified Round Harness**: Each Cook round stores stills under `cook/stills/rNN/`, comparison plates under `cook/compare/rNN/`, and measured metrics (`dynamic_qa_gate.mjs`, `l2d sweep`, `cook_eval.py`, blind critic medians) in `cook/ROUNDS.md`.
- **Gate Before Final Packaging**: Hold the final Stage 7 `.moc3`/VTS share-ZIP release for user visual sign-off unless `cook/BRIEF.md` explicitly pre-authorized autonomous final packaging.

Without `cook`, retain every planned check and independent review.

Before claiming completion, apply the following checks to the planned tier and deliverables.
1. Run pre-rig isolation and ownership checks. Add `zorder-audit` when `qaGate.zOrderAudit` is set. Resolve every flag.
2. Verify zero visible neutral drift. Run the planned `qaGate.mathGates` checks with the project solver. The ten-check example in §1 applies from T2.
3. Run `l2d sweep` and the planned boundary checks. Include alpha/halo inspection and video regression when enabled.
4. For Web, complete the browser and playback checks. Validate the PSD separately when requested.
5. Require approval from each assigned blind reviewer on the boards in §3 and any required HUD check. Resolve all P0 and P1 findings.
6. Keep temporary diagnostics outside the delivery tree. For Stage 7 `.moc3`/VTS packages, verify all four [native checks](05_cubism_moc3_and_vts_export.md).
