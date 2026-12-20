---
name: img2live2d
description: >-
  Build, repair or audit Live2D VTuber models from illustrations. Use for 立绘拆分与补全,
  自动骨骼绑定、蒙皮、接缝约束, two-link IK and native Cubism Glue,
  Cubism-ready layered PSDs, WebGL2 Studio rigs, facial expressions, physics, ARKit and
  lip-sync, or native Cubism .moc3 and VTube Studio export. Diagnose moving seams,
  wrong layer ownership, hair matte fringes (发丝白边、抠图残底), reversed palms (拇指方向),
  stiff face-framing hair (鬓发僵硬、发梢缺少重力), springy hair in live VTS
  (VTS 实测、左右晃头、急停回弹), live speech problems (麦克风口型、说话状态、摄像头面捕、开口脸变长、表情展示正常但开麦复现旧版大笑),
  nose and mouth misalignment (鼓嘴偏移), jaw stretch (大笑脸长)
  and artifacts during expression changes. Includes tiered production, pixel inspection,
  Nano Banana 3 plate caching, project setup, PSD export, fixed-clock motion regression and optional cook review.
---

# img2live2d — Commercial Image-to-Live2D Production Pipeline

> **原立绘和补图分开处理。** 立绘可来自任意工具。拆件、遮挡补全、侧脸与表情参考只用 Antigravity 内置 `image-generator` 或已配置的 Nano Banana 3 API。原图来源不决定补图工具。禁止改用 OpenAI Image、本机其他生图 CLI 或自行编写替代生图脚本。工具不可用就停在交接处，保留任务并说明原因。
>
> **New model production requires Nano Banana 3** through Antigravity or a connected image-editing API. The bundled Gemini adapter needs your own access. Credentials and credits are not included. Check access at Stage 0 for new artwork. Playback, inspection and rebuilding from the archived example do not require model access.

Start from one character illustration. Depending on scope, deliver a layered Cubism PSD, a rigged WebGL2 Studio project, a VTube Studio package, or a combination. The skill provides a production workflow, inspection and regression tools, runtime components and a VTS exporter. A new character still needs its own layer masks, mesh, solver and QA profile.

> **Portability Contract**: Never hardcode user-specific absolute paths, fixed ports, or character-specific pixel coordinates or layer names into scripts, profiles, or configs. Derive cut lines, landmarks, zones, and pivots from normalized ROI/mask bounding boxes or part-local UV/barycentric anchors, and pass paths via CLI flags or a portable `manifest.json` / `qa_profile.json`.

---

## Starting a new character

**新项目按六档 v2 制作。** 省额度选 T1，含 90–140 层、6 个表情、14–18 张计划补图、半身动作、PSD、Web 和 2048 贴图的 VTS 包。旧 T3–T6 对应新 T1–T4。未指定档位时 `init` 默认新 T3，保留原默认档的预算。旧工程继续用保存的 `rig_spec.json`，不要按新编号重新估算、重置次数或重做素材。所有档位共用原版 Studio 的工作台和操作。先读 [工程与绑定](./references/10_project_and_studio.md) 和 [交付检查](./references/11_studio_delivery.md)。

1. Use `init --tier T1` for a minimum-cost request. Keep the user's selected scope and use the tier matrix for other projects. Preserve earlier projects, ports and generated files. Start in a new directory and keep a reproducible separation script with the project.
2. Replace the initial reference layer with real cutouts. Name the character in `layers.json`. Annotate `role` and `side`, inspect isolated layers and check coverage over the master. Separate the clean face, each eye white, iris and lash, the closed mouth line and the backing surfaces. Hide the moving features together and check the bare skin for original eye colors and duplicate lips. Protect only the outer chin contour during fill. Use eyelid masks and a real opening, never squash an eyeball or stretch a closed line.
3. **Run `build-web`.** Serve the resulting `web/` over loopback HTTP. `build-web` now ships the **full-blooded V3 universal solver (`solver: "v3"` default; opt-in `"legacy"`)** together with all character-agnostic `studio-v3` engine primitives (`artmesh.js`, `deformer-3d.js`, `garment-volume.js`, `blendshape-order.js`, `mesh-glue.js`, `physics-core.js`, `chain-physics.js`): 3D ellipsoidal head projection (unified face/mouth/cavity surface), waist-anchored `GarmentVolume` body twist (legs stay planted), dynamic far-ear/braid Z-order occlusion, real expression layer switching (`showIn`/`hideIn`/`expressionLayers`), AIUEO vowels (`vowel`), `toggleGroup` accessory switches, `multiply`/`add`/`screen`/`metallic` blend modes, jelly eye highlight springs, `seeThrough` brow/eye passes, and positive-Jacobian guards. Keep the original Studio layout, default hover tracking, layer tree, expressions and export tools. Do not substitute a custom preview page or hand-edit generated files. For the archived character itself use `studio-original` with its matching assets.
4. **Run the [motion and delivery checks](./references/16_regression.md).** Start with `surface-plan`, confirm the moving interfaces and inspect hidden materials. Run `verify-studio` against a new take. This checks pointer motion, every expression at signed extremes, isolated facial changes, body response and the actual recorded sweep. Give each independent reviewer a fresh `review-pack`. A pending review, incomplete binding or failed check means **预览 / preview**. Report the local URL, evidence, actual edits and missing work. Check all requested formats with `delivery-gate --complete` after export.

## Repairing an existing rig

For a moving defect use [inspect-frame and retest](./references/16_regression.md) before changing the mesh. Identify the visible source, preserve a failing clip, then rerun just that case. If the same region fails again, compare pixel sources and the mask before repeating a rebuild.

**[T1 实例 · Q版 Gemini娘](https://youngstudent2.github.io/img2live2d-skill/t1/)** 使用 103 层和 6 个表情。对照普通闭眼、笑眼和左右单眨，检查半闭时是否出现双睫毛。抬头并侧转，移开下巴，逐层检查脸底、颈部、领片与头发里的旧轮廓。见[闭眼与下巴的动态检查](./references/16_regression.md)。

For missing ornaments, leftover silhouettes, doubled seams or an automatic showcase that revives a corrected face, follow [layer isolation and playback checks](./references/15_layer_ownership_and_showcase.md). Preserve the failed baseline and exercise the actual mode controls.

For a narrated test, loose prop, split limb, exposed background, duplicated ink, flat clothing or a regression specific to one export, use [moving contact checks](./references/14_motion_contacts.md). Record each timestamp, model, input and view. Diagnose the first faulty stage, then add a check there. Preserve the old pose and inspect the same motion again on the assembled release.

Reuse the current spec and reproduce the reported shot before changing artwork. For [expression repairs](./references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs), capture the real preset and a neutral face under identical head and body motion. Separate mouth placement, jaw travel and switching artifacts. For [moving seams](./references/04_qa_pitfalls_and_cook_gates.md#c-chroma-green-vs-opaque-bleed-decision-tree), check visible layer ownership as well as transparency. Keep a focused repair distinct from full release certification.

For [live speech and expression mismatches across inputs](./references/12_live_speech.md), compare the corrected preset with the result at the same head angle. Trace how each input selects the expression and applies its mouth shape and jaw settings. Verify natural speech separately from deliberate laughter. Every path that displays a laugh must reproduce the corrected version. For narrated tests, [align the recording with the tracker preview](./references/12_live_speech.md#review-a-narrated-tracking-test) and [check automatic triggers on held-out clips](./references/12_live_speech.md#verify-automatic-expressions).

For [stiff or separating sidelocks](./references/03_pro_rigging_and_synergy.md#face-framing-hair), trace each visible curl across the painted layers. Keep the roots and clips attached, share one bend along each continuous lock, and tune gravity separately from spring lag. [Replay a tilt, reversal and hold](./references/04_qa_pitfalls_and_cook_gates.md#e-hair-motion-regression) to check drape, seam slip and settling.

For [live VTS tests and springy hair](./references/06_live_vts_motion.md), identify the running build and tracking profile, reproduce the motion in the client and compare actual parameter readings with rendered frames. Separate baked drape, layer slip and dynamic recoil. Verify Studio and native output independently.

For [white hair fringes on dark backgrounds](./references/04_qa_pitfalls_and_cook_gates.md#f-pale-fringes-on-moving-hair), isolate the edge on three backgrounds. Check for baked matte in opaque pixels, recover local color and coverage once across overlapping layers, then test the packed result in motion.

For [reversed palms or thumbs](./references/04_qa_pitfalls_and_cook_gates.md#g-palm-direction-behind-the-head), verify each thumb against the grip with the hand isolated. Keep the cuff anchored and inspect the old silhouette in both the sleeve and its trim.

## Progressive Reference Map

Load **only** the reference manual needed for your current stage to keep context lean:

| Stage | Reference Manual | Load When |
| :--- | :--- | :--- |
| **New project** | [10_project_and_studio.md](./references/10_project_and_studio.md) | Start from art, aligned PNGs or the offline fixture, then build and record a Web preview |
| **Stages 3–7** | [16_regression.md](./references/16_regression.md) | Moving pixel attribution, matrix, replay, blind playback receipts, saved failures and final package checks |
| **Stage 1–2** | [08_plate_generation.md](./references/08_plate_generation.md) | Check access, prepare, cache, review, retry or resume individual edits |
| **Stage 3** | [09_psd.md](./references/09_psd.md) | Build and verify a layered PSD from a shared manifest |
| **Stage 0** | [00_presets_and_spec_matrix.md](./references/00_presets_and_spec_matrix.md) | **ALWAYS FIRST** — Locking tier (`T1`–`T6`), artwork source/resolution, layer budget, motion scope & range, deliverables, cross-tier guardrails, and `rig_spec.json` |
| **Stage 1–2** | [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md) | Pre-Split Interface & Dual-Z-Order Map, planned ROI crops, core and deep-clean plates, art-style anchoring, `1.0x` Sobel alignment, lifted vs. unlifted 4K RGB lift, and interior-filled `master_fg` |
| **Stage 3** | [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md) | Layer ownership, occlusion, texture packing and PSD structure |
| **Stage 4–5** | [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md) | 6 branchless WebGL2 shaders (`metallic` mid-tone glint + `uEdgeFade`), 6 Pro 3D Pillars, `projectShadow` inverse-projected cast shadows, seamless armpit/garment joints, 2.5D cages & Jacobians, Cubism-5 reusable engine primitives, mid-socket winks, planned motion chains, and ARKit 52 / formant lip-sync |
| **Stage 4–6** | [12_live_speech.md](./references/12_live_speech.md) | Build and test natural speech, consistent expressions across inputs, microphone gain, camera lip closure, mixed input and recovery |
| **Stages 1–7** | [14_motion_contacts.md](./references/14_motion_contacts.md) | Plan seams, bind hardware and cloth, measure moving contacts and verify each packaged version |
| **Stages 2–7** | [15_layer_ownership_and_showcase.md](./references/15_layer_ownership_and_showcase.md) | Check missing or duplicate ink and compare automatic playback with approved expressions |
| **Stage 6** | [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md) | Identify failures and choose inspections |
| **Stage 6** | [07_motion_recording.md](./references/07_motion_recording.md) | Record, replay and check camera, angle and expression coverage |
| **All Web projects** | [11_studio_delivery.md](./references/11_studio_delivery.md) | Browser checks, two-speed review and evidence tied to the delivered build |
| **Stage 7** | [05_cubism_moc3_and_vts_export.md](./references/05_cubism_moc3_and_vts_export.md) | Native Cubism 5.0 (`.moc3` ABI v5) + VTube Studio export, Straight-Alpha color-bleed atlases, `D_Head_Roll` + `D_Body_Roll`, 60-FPS BlendShape pruning, dual `mouse`/`face` presets, 4-layer VTS verification, and **VTS Pitfalls (#49–#60)** |

---

## Stage 0 — Check the installation and scope

The examples here run from the installed `img2live2d` directory. Replace `../my_rig` with the project path. Use Node.js 22+ and a Python 3.10 virtual environment. Set `L2D_PYTHON` and `PYTHON` to the same interpreter if needed.

```sh
python -m pip install -r requirements.txt
node scripts/l2d.mjs doctor
node scripts/l2d.mjs selftest
node scripts/l2d.mjs init --image ../portrait.png --tier T3 --project ../my_rig
node scripts/l2d.mjs check-access --project ../my_rig
```

1. `doctor` checks the local QA runtime. Add required capabilities with `--require assets,psd,studio,webgl,vts,video,cook`. After init, `--require handoff` checks local Antigravity configuration and `--require generation` checks API configuration and key presence. Neither proves permission or quota. In Antigravity, confirm the built-in `image-generator` is available to `invoke_subagent`. Use `check-access --probe` only for an intended metadata request to a trusted API host. `selftest` runs six offline fault cases.
2. Inspect the artwork and agree on scope before making new artwork. For a preview use `plan --image ../portrait.png --tier T3`. The `init` command writes the plan and starter files. Use `--route api` to configure Gemini or keep the default Antigravity handoff. For repairs reuse the project's existing plan. Avoid `--force` unless replacing it deliberately. Use `--expressions neutral,laugh,pout` to name presets explicitly and `--deliverable psd|web|vts|all` to change scope.
3. [presets/tiers.json](./presets/tiers.json) defines T1–T6. Use the [planning guide](./references/00_presets_and_spec_matrix.md) and generated `rig_spec.json` for layer ranges, ROI counts, generation estimates, tracking limits, enabled stages, deliverables and QA. A plan records intentions only. Run the enabled stages and checks. Larger production examples below apply only where selected.
4. `--cook auto` uses the companion Cook skill when available and enabled for the tier. Override with `--cook on` or `--cook off`. Follow `cookMode` for review rounds and approval. Keep the planned QA checks when Cook is unavailable, and identify any missing review evidence.

For an offline smoke test use `node scripts/l2d.mjs init --fixture --project ../practice`. For all commands see `node scripts/l2d.mjs --help`. Use `scripts/asset_tools.py` for mask and layer processing and `scripts/vts/build_vts.mjs` for native export.

---

## Production checks for the selected scope

1. **Zero-Drift Neutral Rest (`0.00px` drift)**: At neutral rest (`zeroPhysics=true`, all angles/lean/mood/VBridger `0`, `eyeOpen=1`, `eyeSmile=0`, `mouthOpen=0`, `mouthForm=neutral`, `pupilScale=1`), every synergy term, specular strength (`uSpecParam.y`), dynamic `drawOrder` offset, mesh glue delta, and emotion opacity MUST equal `0.000`. Rest pose must match `<master_image>` 1:1.
2. **Visible-Only 4K RGB Lift — Never Pollute Unlifted Clean Plates**: Lift exact `<master_image>` pixels onto unoccluded visible surfaces (`lift_visible_4k_rgb`), while keeping occluded backing plates (bare neck under choker, clean collar under hair, clean skirt under belt/chain, completed behind-head palms) **strictly unlifted (`lift_4k=False`)** so dark foreground outlines never stamp back onto hidden surfaces.
3. **Deep Generative Occlusion Completion (Not Flat Cutouts)**: Repaint real hidden surfaces beneath every moving or toggleable layer (choker-free neck, pin-free knitwear, accessory-free crown hair, independent hair strata, root-extended ears, chain-free skirt, bow-free tail) so motion or Cubism toggles never expose holes or ghost imprints.
4. **Pre-Rig Seam Isolation & Character-Agnostic Verification**: A rest composite matching `<master_image>` (`MAE ≈ 0`) can STILL harbor mask theft, underlayer residue, or broken dual-Z-order crossings. Before rigging, inspect every moving seam isolated (front-only, back-only, drag-shifted) via `l2d inspect` on light / dark / chroma-green backdrops; during motion, verify absolute per-zone rules (`must_cover`, `must_open`, `z_order`, `joints`) via `l2d sweep` rather than fragile pixel-count diffs.
5. **Art-Style Faithfulness Over AI Gloss**: Reference-generated expression images verify **expression intent & geometry only**. Always lock lineart weight, eye sheen, palette, and cheek blush restraint strictly to `<master_image>` — never let AI edits turn the VTuber greasy or drift art style.
6. **Branchless WebGL2 Shaders**: Never branch on `uniform int` inside WebGL2 fragment shaders (causes silent missing layers on Windows ANGLE/Chromium). Compile 6 dedicated branchless programs (`normal`, `metallic`, `multiply`, `add`, `mask`, `wire`).
7. **Collect evidence.** Locate the offending layer in the actual failed pose with `pixel-inspector.js`. Use `l2d inspect --pixel` for the rest stack. Run the checks, plates and independent reviews required by `qaGate`. Report any skipped check explicitly.

---

## 7-Stage End-to-End Pipeline

### Stage 1 — Master analysis, moving interfaces and ROI extraction
1. Inspect `<master_image>` (`W × H`), corner `bg_med`, raw foreground `master_fg`, and **interior-filled foreground hull** `master_fg_fill = binary_fill_holes(master_fg)` (prevents punching holes through bright off-white fabrics!).
2. Classify pose topology: open standing/A-pose (standard FK) vs. closed-loop hands-behind-head / crossed arms / kneeling pose (**Dual-Anchor Closed-Loop Arm IK**).
3. Draft a **Pre-Split Interface Map** listing every adjacent boundary that moves relatively (front part, back part, attachment pivot, expected reveal, and any **dual-Z-order crossings** where one prop passes both behind and in front of a neighbor).
   On each moving boundary, [assign the ink, backing and shadow](./references/14_motion_contacts.md#before-splitting) and record how the joint can move. Reserve material for diagonal turns, delayed cloth and opposite limb motion.
4. Slice the overlapping ROIs specified by `inpaintDepth.roiRange`. Prioritize moving interfaces. Save the crop transforms in `<project_dir>/assets/rois/roi_map.json`.

### Stage 2 — Parallel Generative Split & Deep Occlusion Completion
Load [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md).
Follow [08_plate_generation.md](./references/08_plate_generation.md). Replace the starter `plates.json` task with the planned surfaces. Use `generate` for an Antigravity handoff or API dry run. Inspect the host, prompt, artwork and scope before using `--execute`. It submits image edits and may incur charges. Never print credentials or send them in chat.
1. Prepare the selected core and clean plates, optional head views and expression references from `inpaintDepth`. Preserve the original face shape, line weight, palette and highlights. Reference plates guide expression geometry.
2. For `route: antigravity`, call `invoke_subagent` with `TypeName: "image-generator"`. Give it the job prompt and the absolute path to that exact `input.png` as its image reference. Ask for one attempt and the original artifact path. Run `import-plate --id ID --artifact PATH` on each returned image. Never fill `result.png` yourself, switch providers, or bypass a missing receipt. Stop if the tool is unavailable. Count retries against the planned maximum.
3. Inspect lines, occlusions, color and registration before `validate-plate --id ID --accept`. Use `retry` for failed parts within budget. Check the provider first for an interrupted attempt with unknown outcome.
4. Use the accepted paths in the reported manifest. Prepare transparent cutouts and enter their original offsets in `layers.json`. Do not include a duplicate flattened master underneath the moving layers.

### Stage 3 — Alignment, layer inspection, static rig and PSD
Load [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md).
1. Align every ROI plate at **`1.0x` native resolution via Sobel edge correlation** (`INTER_LANCZOS4`), apply visible-only 4K RGB lift ONLY where unoccluded (keeping clean under-plates unlifted), and guard silhouettes with `master_fg_fill` / `asset_tools.py guard`.
2. Decompose into the planned Cubism folders enforcing all **9 craft rules** (one-sided `SRC_OVER` strip feathering, un-masked half-plane ear cut, high-blue magenta-iris exclusion, eye-free cheek blush, real-skin lid reveal, dual-Z-order ink-crease splits, zero cookie-cutter hair carves, morphological wrist wire-line scrubbing + cast-shadow outline exclusion, and compact sticker/empty-layer guards).
3. Isolate seams before binding. `node scripts/l2d.mjs inspect --layers-dir ../my_rig/layers --master ../my_rig/assets/master.png --serve` supports front, back and drag-shift inspection. Run `--outliers` and `--ownership --profile <profile>` where applicable.
4. Pack the project's static meshes and atlases first. For the starter run `node scripts/l2d.mjs build-web --project ../my_rig` and inspect `web/rig.json`. With a custom production rig use its path instead. Run `python scripts/asset_tools.py zorder-audit --master ../my_rig/assets/master.png --rig ../my_rig/web/rig.json --out ../my_rig/qa/zorder.json --strict` when specified. Review flagged pairs. No comparable overlap means no coverage.
5. For PSD delivery use [the portable PSD exporter](./references/09_psd.md). Run `node scripts/l2d.mjs psd --project ../my_rig` and check the file with `validate-psd --file ../my_rig/export/model.psd --project ../my_rig`. Stop here for PSD-only plans.

### Stage 4 — Branchless WebGL2 Studio & Shader Pipeline
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. Set layer roles and drives in `layers.json` and run `node scripts/l2d.mjs build-web --project ../my_rig` for the [shared Studio](./references/10_project_and_studio.md). Serve only `../my_rig/web` over loopback HTTP. The following advanced work depends on the chosen features and custom solver.
2. For full custom rendering, compile **6 branchless WebGL2 programs** (`normal` with branchless `uEdgeFade`, `metallic` calibrated to preserve mid-tone bevels with `0.00px` rest drift, `multiply`, `add`, `mask`, `wire`) + orthographic rest / perspective 3D inspector + empty `<= 4×4` bbox filter.
3. Wire Studio controls for the planned presets, easing, layer inspection, camera framing and selected tracking features. Integrate [fixed-step capture](./references/07_motion_recording.md) after physics and before rendering for repeatable regression.

### Stage 5 — Solver, facial coordination and selected physics

For generated Studio projects, follow [automatic chains, skinning, IK and seams](./references/13_skeleton.md). Check `boneSegments` and `bindingWarnings` after `build-web`. Place seam pins only inside true overlaps, specify joint points for bent arms and run `skeleton-audit --project DIR` when the rig has chains or pins. Inspect the same turns on both sides and at a sudden stop.
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. When the plan enables these features, compose the bundled Cubism-5 engine primitives (`deformer-3d.js`, `blendshape-order.js`, `mesh-glue.js`, `chain-physics.js`) with all **6 Pro VTuber 3D Pillars**, `projectShadow` inverse-projected dynamic cast shadows, unified global garment coordinates, cross-domain blended armpits, 3-tier 2.5D surface-perspective accessories, continuous multi-segment chains, split rigid+swinging chokers, and natural behind-head hand foreshortening with opaque wrists and foreground occlusion.
2. Where planned, use `features.synergyChains` for the number of coordinated movements. Check independent winks, nose-to-mouth clearance when looking down and transitions against reference expressions. Return exactly to rest.
3. For projects with custom accessories, metallic glints, custom physics chains, or non-default expressions, write a concise `<project_dir>/vts_manifest.json` matching [vts_manifest.schema.json](./scripts/vts/vts_manifest.schema.json) so Stage 7 exports cleanly with zero manual script edits.
4. Verify `node --check` on all `.js`/`.mjs` and `python -m py_compile` on all `.py`.

### Stage 6 — Motion regression and visual review

For every generated Web project, including T1, complete the [Studio checks](./references/11_studio_delivery.md). Keep the additional high-tier review and native requirements in `qaGate`. A repeatable CPU recording or a mouse-down drag test alone cannot certify a Studio build.

Load [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md) and [07_motion_recording.md](./references/07_motion_recording.md).
1. Check mesh limits, physics and stationary alignment with project-specific solver probes. `dynamic_qa_gate.mjs` is an example-project tool. Adapt it to the character if needed.
2. Configure the actual moving outlines on both sides of each joint. Run `surface-plan` and review the proposed hidden surfaces and depth order. Use the [recorded sweep](./references/16_regression.md) in `verify-studio`; extra pose tracks only add the distinct inputs they exercise. Check alpha, halo and framing on the final renderer.
   Use [verify_motion_contacts.py](./scripts/verify_motion_contacts.py) with [matched measurements](./references/14_motion_contacts.md#trace-format) for pins, soft contacts, coverage and depth. Inspect the worst frame and the adjacent frames. Repeat on the combined model at the shipped texture sizes, including crossed axes and real input ranges.
3. Record real preset transitions, diagonal turns, lean, sudden stops and rebound. Use `motion-audit` for a complete take or `coverage` across compatible recordings. A 16-preset, two-camera plan requests 240 ordered switches per camera at 24 fps. Inspect the flagged frames and repeat the same motion after each repair.
4. Match `qaGate.cookPlates` and `blindCritics` even with Cook off. Generate a [separate playback packet](./references/16_regression.md) for each critic. Give them the same rubric, without the round, fixes or suspected defects. Save independent receipts and unresolved findings. A second pass with known failing frames is a targeted retest. If the host can only view contact sheets, leave playback pending. Never sign on a critic's behalf.
   Check the full turn and its mirror, including combined downward yaw/roll and straight pitch-up. Inspect the iris edge, jaw outline, neck and collar on moving frames even if coverage passes. Freeze head motion, physics and breathing when comparing expressions. Replace duplicate poses and artistically tune the starter controls before sign-off.
5. For split details, run [verify_layer_ownership.py](./scripts/verify_layer_ownership.py) on registered layers and independent masks. For automatic demos, check every entry and exit, compare rendered peaks with the approved pose and cross the loop boundary at two frame rates. See [examples and limits](./references/15_layer_ownership_and_showcase.md).
6. Trace suspect pixels in the failing pose and check the active driver. Use the [expression repair workflow](./references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs) for facial defects. Repeat the failing motion and show matched stills and a synchronized clip for motion-dependent changes.

### Stage 7 — Cubism and VTube Studio export

For a generated Studio, use [the Web rig export path](./references/13_skeleton.md) with `--rig web/rig.json`. The exporter samples the shared skinning solver and writes native Glue. Check the reported solver, pin count, lag poses and native seam distance.
Use [05_cubism_moc3_and_vts_export.md](./references/05_cubism_moc3_and_vts_export.md) for VTS deliverables only. Provide the project's real solver and all preset mappings.

```sh
node scripts/vts/build_vts.mjs --project ../my_rig --model my_char --master ../my_rig/assets/master.png --work ../my_rig/qa/vts --pack-zip --parity-check
```

Check the reported backend, native validation status, movement response, expression count, mixed poses and return to rest. Review `<model>.failed.json` in the work folder for failed parity checks. A JS-only check cannot establish native compatibility. Reserve `--allow-static` for test fixtures.

**Check these project-specific details before delivery**

   - Authoring `<project_dir>/vts_manifest.json` in Stage 5 when a character uses non-default accessories, metallic glints (`<= 36` total clip masks), or custom solver adapters.
   - Translating novel non-standard GLSL fragment shaders (beyond built-in 3-way jaw dissolve & additive metallic glints) into Cubism-native layered opacity splits.
   - One-glance visual audit of auto-cropped `icon.png`, `SavedModelPosition` framing (for giant wings/hats/weapons), and live/offline render parity.
   - Optional subjective live VTS feel tuning (Physics3 softness or mouse `Smoothing`) after user playtesting.

Run `delivery-bundle` against the saved plan and actual ZIP. For an approved Web review rerun `delivery-gate --complete` with the same independent receipts. Report offline Core results separately from live VTS and user approval.

**Live VTS verification.** For a client test, follow the [live motion procedure](./references/06_live_vts_motion.md). The bundled `verify` command reloads and reframes the model. Reserve `--deploy` for an intended installation after preserving local settings.
