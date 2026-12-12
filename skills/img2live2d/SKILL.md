---
name: img2live2d
description: >-
  Build, repair or audit Live2D VTuber models from illustrations. Use for 立绘拆分与补全,
  Cubism-ready layered PSDs, WebGL2 Studio rigs, facial expressions, physics, ARKit and
  lip-sync, or native Cubism .moc3 and VTube Studio export. Diagnose moving seams,
  wrong layer ownership, hair matte fringes (发丝白边、抠图残底), reversed palms (拇指方向),
  stiff face-framing hair (鬓发僵硬、发梢缺少重力), springy hair in live VTS
  (VTS 实测、左右晃头、急停回弹),
  nose and mouth misalignment (鼓嘴偏移), jaw stretch (大笑脸长)
  and artifacts during expression changes. Includes tiered production, pixel inspection,
  fixed-clock motion regression and optional cook review.
---

# img2live2d — Commercial Image-to-Live2D Production Pipeline

> **制作新模型需要 Nano Banana 3。** 自动拆件和补画需要通过 Antigravity 或支持该模型的图像编辑 API 调用。使用现成示例无需接入。
>
> **New model production requires Nano Banana 3** through Antigravity or a connected image-editing API. The skill includes no API client, credentials or credits. Check access at Stage 0 for new artwork. Playback, inspection and rebuilding from the archived example do not require model access.

Transform a single high-resolution 2D illustration (`<master_image>`, ideally `>= 2K–4K`) into:
1. A **200–500 layer, 10-folder, 300-DPI RLE-compressed Live2D Cubism-ready `.psd`** with deep generative occlusion completion beneath moving & toggleable parts.
2. A **zero-dependency WebGL2 Commercial Live2D Studio** (`6` branchless shaders, CDT ArtMeshes, Cubism-5 reusable 3D/drawOrder/glue/physics primitives, 6 Pro VTuber 3D pillars, `2×2` spherical eyelids, `3×3×3` continuous mouth + reference-baked expressions, 5-chain facial synergy, ARKit 52 tracking, and `sampleRate`-aware formant lip-sync).
3. A **drop-in Native Cubism 5.0 (`.moc3` ABI v5) + VTube Studio 60-FPS Runtime Package** (`4096×4096` Straight-Alpha + RGB Color-Bleed atlases, sibling `D_Head_Roll` + `D_Body_Roll` RotationDeformers, tiered 60-FPS BlendShapes, `.physics3.json`, stackable `VTS_Add` `.exp3.json` hotkeys, dual coupled `mouse`/`face` `.vtube.json` presets, and 4-layer live VTS verification).

> **Portability Contract**: Never hardcode user-specific absolute paths, fixed ports, or character-specific pixel coordinates or layer names into scripts, profiles, or configs. Derive cut lines, landmarks, zones, and pivots from normalized ROI/mask bounding boxes or part-local UV/barycentric anchors, and pass paths via CLI flags or a portable `manifest.json` / `qa_profile.json`.

---

## Repairing an existing rig

Reuse the current spec and reproduce the reported shot before changing artwork. For [expression repairs](./references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs), capture the real preset and a neutral face under identical head and body motion. Separate mouth placement, jaw travel and switching artifacts. For [moving seams](./references/04_qa_pitfalls_and_cook_gates.md#c-chroma-green-vs-opaque-bleed-decision-tree), check visible layer ownership as well as transparency. Keep a focused repair distinct from full release certification.

For [stiff or separating sidelocks](./references/03_pro_rigging_and_synergy.md#face-framing-hair), trace each visible curl across the painted layers. Keep the roots and clips attached, share one bend along each continuous lock, and tune gravity separately from spring lag. [Replay a tilt, reversal and hold](./references/04_qa_pitfalls_and_cook_gates.md#e-hair-motion-regression) to check drape, seam slip and settling.

For [live VTS tests and springy hair](./references/06_live_vts_motion.md), identify the running build and tracking profile, reproduce the motion in the client and compare actual parameter readings with rendered frames. Separate baked drape, layer slip and dynamic recoil. Verify Studio and native output independently.

For [white hair fringes on dark backgrounds](./references/04_qa_pitfalls_and_cook_gates.md#f-pale-fringes-on-moving-hair), isolate the edge on three backgrounds. Check for baked matte in opaque pixels, recover local color and coverage once across overlapping layers, then test the packed result in motion.

For [reversed palms or thumbs](./references/04_qa_pitfalls_and_cook_gates.md#g-palm-direction-behind-the-head), verify each thumb against the grip with the hand isolated. Keep the cuff anchored and inspect the old silhouette in both the sleeve and its trim.

## Progressive Reference Map

Load **only** the reference manual needed for your current stage to keep context lean:

| Stage | Reference Manual | Load When |
| :--- | :--- | :--- |
| **Stage 0** | [00_presets_and_spec_matrix.md](./references/00_presets_and_spec_matrix.md) | **ALWAYS FIRST** — Locking tier (`T1`–`T6`), artwork source/resolution, layer budget, motion scope & range, deliverables, cross-tier guardrails, and `rig_spec.json` |
| **Stage 1–2** | [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md) | Pre-Split Interface & Dual-Z-Order Map, 7-Zone ROI Crop-Zoom, 24 Tier-1 + 6 Tier-2 Deep-Clean plates, art-style anchoring, `1.0x` Sobel alignment, lifted vs. unlifted 4K RGB lift, and interior-filled `master_fg` |
| **Stage 3** | [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md) | 200–500 layer 10-folder Cubism PSD hierarchy, 9 decomposition craft rules (dual-Z-order ink-crease splits, zero cookie-cutter hair carves, cast-shadow outline exclusion, pre-rig `l2d inspect` gate), and 300-DPI RLE PSD validator |
| **Stage 4–5** | [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md) | 6 branchless WebGL2 shaders (`metallic` mid-tone glint + `uEdgeFade`), 6 Pro 3D Pillars, `projectShadow` inverse-projected cast shadows, seamless armpit/garment joints, 2.5D cages & Jacobians, Cubism-5 reusable engine primitives, mid-socket winks, 5-chain synergy, and ARKit 52 / formant lip-sync |
| **Stage 6** | [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md) | 5-Layer Portable QA Architecture (`l2d inspect/sweep/selftest`, 10-gate math check, `asset_tools.py zorder-audit`, `pixel-inspector.js`, transparent alpha/halo CI, 10-plate dual blind critics, dual-camera 24fps continuous video regression) & **Categorized Forensic Pitfalls (#1–#84)** |
| **Stage 7** | [05_cubism_moc3_and_vts_export.md](./references/05_cubism_moc3_and_vts_export.md) | Native Cubism 5.0 (`.moc3` ABI v5) + VTube Studio export, Straight-Alpha color-bleed atlases, `D_Head_Roll` + `D_Body_Roll`, 60-FPS BlendShape pruning, dual `mouse`/`face` presets, 4-layer VTS verification, and **VTS Pitfalls (#49–#60)** |

---

## Bundled Portable Tools (`scripts/`)

Every tool below is zero-hardcoded-path and character-agnostic:

| Suite | Files | Purpose & Quick Invocation |
| :--- | :--- | :--- |
| **A. Portable Seam & Motion QA CLI** | `l2d.mjs`, `qa_cli.py`, `qa_profile.schema.json`, `profile_validator.mjs`, `inspect_layers.py`, `inspect_server.py`, `inspect-ui.html`, `sweep.py`, `sweep_browser.js`, `artmesh.py`, `webgl_driver.mjs`, `report.html` | Pre-rig isolation & drag-shift (`node scripts/l2d.mjs inspect --layers-dir <dir> --serve`), pixel stack (`--pixel X,Y`), outlier islands (`--outliers`), ownership mask-theft/residue checks (`--ownership --profile qa_profile.json`), per-frame absolute seam/boundary/transition sweeps (`node scripts/l2d.mjs sweep --rig rig_v3.json --profile qa_profile.json --out <dir>`), and 6-scenario synthetic fault self-test (`node scripts/l2d.mjs selftest` from repo root). |
| **B. Cubism-5 Engine & Asset/Pixel Modules** | `deformer-3d.js`, `blendshape-order.js`, `mesh-glue.js`, `chain-physics.js`, `pixel-inspector.js`, `asset_tools.py` | Drop-in WebGL2 runtime primitives (SO(3) 3D head projection + `WarpDeformer2D` + Jacobian guard; dynamic `0..1000` `drawOrder` & BlendShape router; declarative Mesh Glue; arc-length Chain Physics + capsule colliders; `<0.5s` Pixel-to-Layer Attribution) plus `python scripts/asset_tools.py {strip-outline,guard,detect-outline,lint,laplacian,poisson,zorder-audit}`. |
| **C. One-Command Native Cubism 5.0 (`.moc3`) & VTS Export Suite** | `vts/build_vts.mjs` (+ 15 modules incl. `vts_manifest.schema.json`, `vts_asset_prep.py`, `solver_adapter.mjs`, `moc3_baker.mjs`, `moc3_writer.py`, `moc3_eval_bridge.py`, `vts_bundle_exporter.py`, `pack_vts_share.py`), `vts_api_client.py` | One-command drop-in VTS folder + share `.zip` (`node scripts/vts/build_vts.mjs --project <dir> --model <name> --master <master.png> --pack-zip --parity-check`) with 3-tier evaluator fallback (`Live2DCubismCore.dll` -> `purism_harness` -> pure-JS), standalone mini-rig test (`node tests/mini-rig/test_vts_export.mjs`), plus live VTS API verifier (`python scripts/vts_api_client.py {check-alpha,set-mode,verify,capture-cam}`). |

---

## Optional Companion Skill: `cook` (Auto-Activated on `T4`–`T6`)

`img2live2d` works completely standalone, and pairs natively with the optional **`cook`** skill (autonomous multi-round reference-matching loop with `cook/BRIEF.md`, `cook/SHOTS.md`, `cook/ROUNDS.md` ledgering, and compaction-safe resume).

- **Auto-Detection at Stage 0**: Check whether `cook` is available in the current agent's loaded skill list or standard skill directories (`~/.gemini/config/skills/cook/SKILL.md`, `~/.codex/skills/cook/SKILL.md`, `<workspace>/.agents/skills/cook/SKILL.md`, `<workspace>/.claude/skills/cook/SKILL.md`, `<workspace>/.codex/skills/cook/SKILL.md`).
- **Tier-Driven Auto-Activation** (persisted to `rig_spec.json` → `cookMode`, overridable by user):
  - **`T1` / `T2`**: `off` by default (fast single/short passes; activate only if the user explicitly requests `/cook` or `$cook`).
  - **`T3`**: `optional` (surface as a Stage 0 toggle; `off` by default unless user asks for multi-round Cook polish).
  - **`T4` (`auto_bounded`)**: **Auto-enables Cook Mode** (bounded `3–5` rounds) when `cook` is detected.
  - **`T5` (`auto_full`) / `T6` (`auto_marathon`)**: **Auto-enables full Cook Mode** when `cook` is detected—read the installed `cook/SKILL.md`, reuse Stage 0's `rig_spec.json` as Cook's single intake (never double-ask!), write `cook/BRIEF.md`, `cook/SHOTS.md`, and `cook/ROUNDS.md`, run Stage 6 plates (`S01`–`S10`) & dual blind critics as Cook's round loop until unanimous ship, and auto-resume from `cook/ROUNDS.md` across context resets.
  - **Graceful Fallback (when `cook` is NOT installed)**: Run the full built-in Stage 6 5-Layer QA & dual blind-critic gates directly without blocking; optionally note that installing `cook` enables autonomous multi-round ledgering on `T4`–`T6`.

---

## Stage 0 — Pre-Flight Spec Confirmation & 6-Tier Presets

**Mandatory Before Stage 1**: Inspect `<master_image>` (if provided), auto-detect whether the optional `cook` skill is installed, confirm the target tier and overrides with the user in **1 concise turn**, and persist the locked choices (including `cookMode`) to `<project_dir>/rig_spec.json`. If `<project_dir>/cook/BRIEF.md` already exists for an unshipped run, resume from `cook/ROUNDS.md` instead of restarting Stage 0. Load [00_presets_and_spec_matrix.md](./references/00_presets_and_spec_matrix.md) for the full matrix, JSON schema, and cross-tier mixing guardrails.

| Preset | Master Quality | Layers | Inpaint Plates | Motion Scope | Head / Body Range | QA Bar, `cook` Auto-Mode & Rel. Cost |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T1 Low-Cost** *(低成本)* | `>= 1K` | `18–35` | `0–4` coarse | Head-Only | `±15°/±12°` · breath only | Static check · `cook: off` · `1×` |
| **T2 Low-Mid** *(低中)* | `>= 1.5K–2K` | `45–80` | `6–10` core | Bust | `±22°/±18°` · `Body ±6°` | Drift + `l2d inspect` + 4C · `cook: off` · `2–3×` |
| **T3 Mid-Cost** *(中成本)* | `>= 2K–3K` | `90–140` | `14–18` Tier-1 | Half-Body | `±30°/±25°` · `Body ±10°`, `Lean ±0.4` | `l2d` + Math + 6P + 1C · `cook: optional` · `5×` |
| **T4 Mid-High** *(中高)* | `>= 3K` | `150–210` | `20–24` T1 + `2–4` T2 | Full-Body | `±35°/±30°` · `Body ±14°`, `Lean ±0.7` | `l2d` + 10-gate + 12B + 8P + 1C · **`cook: auto (3–5r)`** · `8–10×` |
| **T5 High-Cost** *(高成本 · Default)* | **`4K Master`** | `220–350` | `24` T1 + `6–9` T2 | Full-Body + Closed-Loop IK | `±42°/±38°/±34°` · `Body ±18°`, `Lean ±1.0` | `l2d` + 10-gate + 12B + 10P + **2C** · **`cook: auto (full)`** · `15–20×` |
| **T6 Ultimate** *(极致)* | **`4K+` Audited** | `350–500` | T5 + 4 MV + Extreme Mouths | Full-Body + All Secondary | `±42°–45°/±38°–40°/±38°` + `Body=0` limits | **11/11 HD 2C** + 14×2 Video · **`cook: auto (marathon)`** · `30×+` |

**Optional Override Knobs**: (1) artwork source (`user_provided` vs `agent_generated`), (2) layer cap, (3) motion scope, (4) motion range, (5) deliverable mode (`psd_studio_and_vts` [default for `T3`–`T6`] / `psd_and_studio` / `cubism_psd_only` / `webgl_studio_only` / `vts_moc3_package`) & VTS tracking preset (`face` [default in share ZIP] vs `mouse`), (6) explicit toggleable accessories, and (7) `cookMode` override (`auto` / `on` / `off`).

---

## Seven Non-Negotiable Engineering Invariants

1. **Zero-Drift Neutral Rest (`0.00px` drift)**: At neutral rest (`zeroPhysics=true`, all angles/lean/mood/VBridger `0`, `eyeOpen=1`, `eyeSmile=0`, `mouthOpen=0`, `mouthForm=neutral`, `pupilScale=1`), every synergy term, specular strength (`uSpecParam.y`), dynamic `drawOrder` offset, mesh glue delta, and emotion opacity MUST equal `0.000`. Rest pose must match `<master_image>` 1:1.
2. **Visible-Only 4K RGB Lift — Never Pollute Unlifted Clean Plates**: Lift exact `<master_image>` pixels onto unoccluded visible surfaces (`lift_visible_4k_rgb`), while keeping occluded backing plates (bare neck under choker, clean collar under hair, clean skirt under belt/chain, completed behind-head palms) **strictly unlifted (`lift_4k=False`)** so dark foreground outlines never stamp back onto hidden surfaces.
3. **Deep Generative Occlusion Completion (Not Flat Cutouts)**: Repaint real hidden surfaces beneath every moving or toggleable layer (choker-free neck, pin-free knitwear, accessory-free crown hair, independent hair strata, root-extended ears, chain-free skirt, bow-free tail) so motion or Cubism toggles never expose holes or ghost imprints.
4. **Pre-Rig Seam Isolation & Character-Agnostic Verification**: A rest composite matching `<master_image>` (`MAE ≈ 0`) can STILL harbor mask theft, underlayer residue, or broken dual-Z-order crossings. Before rigging, inspect every moving seam isolated (front-only, back-only, drag-shifted) via `l2d inspect` on light / dark / chroma-green backdrops; during motion, verify absolute per-zone rules (`must_cover`, `must_open`, `z_order`, `joints`) via `l2d sweep` rather than fragile pixel-count diffs.
5. **Art-Style Faithfulness Over AI Gloss**: Reference-generated expression images verify **expression intent & geometry only**. Always lock lineart weight, eye sheen, palette, and cheek blush restraint strictly to `<master_image>` — never let AI edits turn the VTuber greasy or drift art style.
6. **Branchless WebGL2 Shaders**: Never branch on `uniform int` inside WebGL2 fragment shaders (causes silent missing layers on Windows ANGLE/Chromium). Compile 6 dedicated branchless programs (`normal`, `metallic`, `multiply`, `add`, `mask`, `wire`).
7. **Forensic Probing & Zero-Context Critics (Never Guess, Never Self-Grade)**: Identify the exact culprit layer via `pixel-inspector.js` / `l2d inspect --pixel` before fixing, pass the `<4s` 10-gate dynamic math gate + `asset_tools.py zorder-audit` + alpha/halo CI, and validate all **10 neutral-labeled QA plates (`S01`–`S10`)** + live HUD preset check with `>= 2` fresh zero-context blind critics.

---

## 7-Stage End-to-End Pipeline

### Stage 1 — Master Analysis, Pre-Split Interface Map & 7-Zone ROI Extraction
1. Inspect `<master_image>` (`W × H`), corner `bg_med`, raw foreground `master_fg`, and **interior-filled foreground hull** `master_fg_fill = binary_fill_holes(master_fg)` (prevents punching holes through bright off-white fabrics!).
2. Classify pose topology: open standing/A-pose (standard FK) vs. closed-loop hands-behind-head / crossed arms / kneeling pose (**Dual-Anchor Closed-Loop Arm IK**).
3. Draft a **Pre-Split Interface Map** listing every adjacent boundary that moves relatively (front part, back part, attachment pivot, expected reveal, and any **dual-Z-order crossings** where one prop passes both behind and in front of a neighbor).
4. Slice **7 overlapping high-res ROIs** (`roi_full`, `roi_head`, `roi_eyes`, `roi_mouth`, `roi_chest_bow`, `roi_torso`, `roi_skirt_legs`) into `<project_dir>/assets/rois/roi_map.json`.

### Stage 2 — Parallel Generative Split & Deep Occlusion Completion
Load [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md).
Use the Nano Banana 3 image editing connection identified in Stage 0 for automatic layer separation and inpainting.
1. Generate in parallel (scaled by Stage 0 tier): **24 Tier-1 Core Plates**, **6+ Tier-2 Cubism Deep-Clean Plates**, optional **4 Multi-View Head Keyforms**, and optional **1:1 Reference Expression Plates** (`laugh`, `grin`, `pout`, `^ ^` smile arcs) strictly anchored to `<master_image>` art style.
2. Save relative asset paths in `<project_dir>/assets/manifest.json`.

### Stage 3 — Sub-Pixel Alignment, 200–500 Layer Decomposition, Pre-Rig `l2d inspect` & Cubism PSD Compile
Load [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md).
1. Align every ROI plate at **`1.0x` native resolution via Sobel edge correlation** (`INTER_LANCZOS4`), apply visible-only 4K RGB lift ONLY where unoccluded (keeping clean under-plates unlifted), and guard silhouettes with `master_fg_fill` / `asset_tools.py guard`.
2. Decompose into **10 Cubism folders** enforcing all **9 craft rules** (one-sided `SRC_OVER` strip feathering, un-masked half-plane ear cut, high-blue magenta-iris exclusion, eye-free cheek blush, real-skin lid reveal, dual-Z-order ink-crease splits, zero cookie-cutter hair carves, morphological wrist wire-line scrubbing + cast-shadow outline exclusion, and compact sticker/empty-layer guards).
3. **Mandatory Pre-Rig Gate**: Run `node scripts/l2d.mjs inspect` (`--serve` / `--outliers` / `--ownership`) + `python scripts/asset_tools.py zorder-audit` to confirm zero mask theft, zero underlayer residue, zero static Z-order inversions, and preserved natural hair gaps BEFORE rigging.
4. Build CDT ArtMeshes, Barycentric Surface Pins & Per-Vertex Surface Cages, pack WebGL2 atlases + `rig_v3.json`, export the **300-DPI RLE grouped `.psd`**, and pass the PSD structural validator (`valid: true`).

### Stage 4 — Branchless WebGL2 Studio & Shader Pipeline
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. Serve `<project_dir>` over local HTTP (`Cache-Control: no-cache`, `/__cook_save`).
2. Compile **6 branchless WebGL2 programs** (`normal` with branchless `uEdgeFade`, `metallic` calibrated to preserve mid-tone bevels with `0.00px` rest drift, `multiply`, `add`, `mask`, `wire`) + orthographic rest / perspective 3D inspector + empty `<= 4×4` bbox filter.
3. Wire Studio UI: sliders, 10+ emotion presets with smooth first-frame transition easing (`presetRate`) and HUD cursor isolation, 10-folder layer tree, 3D Exploded & CDT Wireframe views, OBS Chroma Green, live Dev Inspector (closed by default, hidden in `?cook=1`), ARKit 52 webcam, and `sampleRate`-aware Formant Mic Lip-Sync.

### Stage 5 — Commercial 3D Rigging Solver, Cubism-5 Primitives & 5-Chain Synergy
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. Compose the bundled Cubism-5 engine primitives (`deformer-3d.js`, `blendshape-order.js`, `mesh-glue.js`, `chain-physics.js`) with all **6 Pro VTuber 3D Pillars**, `projectShadow` inverse-projected dynamic cast shadows, unified global garment coordinates, cross-domain blended armpits, 3-tier 2.5D surface-perspective accessories, continuous multi-segment chains, split rigid+swinging chokers, and natural behind-head hand foreshortening with opaque wrists and foreground occlusion.
2. Wire the **Unified 5-Chain Facial Synergy Bus** + decoupled L/R `eyeSmile` mid-socket winks + coupled Pitch-Down nose/mouth clearance + reference-baked expression crossfades, with exact `0.000` neutral rest identity.
3. For projects with custom accessories, metallic glints, custom physics chains, or non-default expressions, write a concise `<project_dir>/vts_manifest.json` matching [vts_manifest.schema.json](./scripts/vts/vts_manifest.schema.json) so Stage 7 exports cleanly with zero manual script edits.
4. Verify `node --check` on all `.js`/`.mjs` and `python -m py_compile` on all `.py`.

### Stage 6 — 5-Layer Automated QA, `l2d sweep`, 10-Plate Dual Blind Critics & Video Regression
Load [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md).
1. **Layer 0 & 1 (Pre-Render & `<4s` Math Gate)**: Confirm `l2d inspect` (`--outliers`/`--ownership`), `asset_tools.py zorder-audit`, and all **10 gates** in `dynamic_qa_gate.mjs` pass (`0.0000px` rest drift, peak seam slip, 2.5D Jacobian `<= 8.5%`, hairpin crossing, mid-socket wink, 360° chin arc + wrist-cuff lock, costume/shadow stations, neck/collar geometry, crown-weld slip `<= 4px`, Pitch-Down V-chin taper + `0` inverted face tris).
2. **Layer 2 (`l2d sweep` + Transparent Alpha/Halo CI + 12-Corner Sweep)**: Run `node scripts/l2d.mjs sweep --rig rig_v3.json --profile qa_profile.json --out <dir>` verifying absolute per-zone rules (`must_cover`, `must_open`, `z_order`, `joints`), run the 19-pose transparent alpha-hole/outer-halo scanner, and capture the 12-corner hard-boundary sweep.
3. **Layer 3 (10-Plate `S01`–`S10` + Live HUD + `>= 2` Blind Critics)**: Capture all 45 stills (`?cook=1&autorun=rNN`), confirm `0` console/HTTP errors, composite strictly neutral-labeled sheets (`S01`–`S10`), and pass `>= 2` fresh zero-context blind critics unanimously (`S01`–`S03` `>= 98/98/98/98/97`; `S04`, `S06`–`S10` `>= 9.3/10`; `S05` & Live HUD `PASS`; `0 P0 / 0 P1`).
4. **Layer 4 (24fps Dual-Camera Continuous Video Regression — `T5/T6`)**: Run all Studio presets + directed expression pair transitions (`N*(N-1)`) across close-up & full-body overview cameras (`0` edge-clipping, neutral `RGB MAE <= 1.0/255`, continuous material-station probes), and verify tool health via `node scripts/l2d.mjs selftest` (from repo root).
5. Trace suspect pixels in the failing pose and check the active driver. Use the [expression repair workflow](./references/04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs) for facial defects. Repeat the failing motion and show matched stills and a synchronized clip for motion-dependent changes.

### Stage 7 — One-Command Native Cubism 5.0 (`.moc3`), VTube Studio Package & Share ZIP Export
Load [05_cubism_moc3_and_vts_export.md](./references/05_cubism_moc3_and_vts_export.md) (enabled by default for `T3`–`T6` deliverables so every finished rig ships with a drop-in VTube Studio package).
1. **Single-Command Build (AI Triggers Script Directly)**:
   ```bash
   node scripts/vts/build_vts.mjs --project <project_dir> --model <model_name> --master <master_image> --pack-zip --parity-check
   ```
   Automatically executes: Straight-Alpha + RGB Color-Bleed 4K/2K atlas repacking (`vts_asset_prep.py`) -> empirical rigid-frame fitting (`D_Head_Roll` + `D_Body_Roll`) & tiered 60-FPS baking (`moc3_baker.mjs` + `bake_preset_correctives.mjs` with 3-tier evaluator fallback: official `Live2DCubismCore.dll` -> `purism_harness` -> pure-JS) -> Cubism 5.0 ABI v5 `.moc3` compile (`compile_moc3_from_baked.py`) -> dual `face`/`mouse` runtime bundle (`vts_bundle_exporter.py`, keeping strictly ONE `.vtube.json` in model root) -> `512×512 icon.png` & clean `<model>_VTS_share.zip` (`pack_vts_share.py`) -> `_vts_build_report.json` (`csmHasMocConsistency`, CPU `ms/frame`, Neutral/single-axis parity, Straight-Alpha %).
2. **When AI Review / Micro-Tuning Is Still Needed** (4 explicit boundaries):
   - Authoring `<project_dir>/vts_manifest.json` in Stage 5 when a character uses non-default accessories, metallic glints (`<= 36` total clip masks), or custom solver adapters.
   - Translating novel non-standard GLSL fragment shaders (beyond built-in 3-way jaw dissolve & additive metallic glints) into Cubism-native layered opacity splits.
   - One-glance visual audit of auto-cropped `icon.png`, `SavedModelPosition` framing (for giant wings/hats/weapons), and live/offline render parity.
   - Optional subjective live VTS feel tuning (Physics3 softness or mouse `Smoothing`) after user playtesting.
3. **Live VTS verification.** For a client test, follow the [live motion procedure](./references/06_live_vts_motion.md). The bundled `verify` command reloads and reframes the model. Reserve `--deploy` for an intended installation after preserving local settings.
