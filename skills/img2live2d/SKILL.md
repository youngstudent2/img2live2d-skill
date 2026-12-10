---
name: img2live2d
description: >-
  End-to-end commercial Image-to-Live2D (img2live2d) production pipeline with a 6-tier pre-flight
  preset system (T1 Low-Cost through T6 Ultimate) converting a single anime illustration into a
  tailored 18–500 layer Cubism-ready 300-DPI grouped PSD and an interactive WebGL2 Live2D Studio rig
  (CDT ArtMeshes, V3 9-axis optical-flow keyforms, extreme ±42°/±38°/±38° motion + wide elliptical
  9-axis head-neck arcs & SO(3) triple diagonal Yaw×Pitch shear + proportional BodyLeanZ close-up
  lean, seamless blended garment joints, per-vertex surface cages & 2x2 Jacobian 2.5D accessories,
  4-corner oblique diagonal stability, near-side jawline dissolve & Pitch-Up forehead rollback,
  VBridger micro-expressions, true mid-socket 2x2 spherical eyelids & decoupled L/R EyeSmile winks,
  painterly 3x3x3 continuous mouth with internal cavity shear, 5-chain facial synergy, dynamic
  metallic sheen, ARKit 52 face tracking, formant lip-sync, 6-gate zero-render dynamic math gate,
  12-corner extreme boundary sweep, 10-plate blind-critic visual QA, and 14-preset dual-camera
  continuous video regression).
  Use whenever the user wants to split an anime illustration into Live2D layers, inpaint
  occluded parts with Nano Banana 3 or reference-preserving image editors, export a
  commercial Live2D Cubism PSD, or build, fix, or audit a browser-based Live2D VTuber rig
  from a still artwork.
---

# img2live2d — Commercial Image-to-Live2D Production Pipeline

Transform a single high-resolution 2D illustration (`<master_image>`, ideally `>= 2K–4K`) into:
1. A **200+ layer, 10-folder, 300-DPI RLE-compressed Live2D Cubism-ready `.psd`** with deep generative occlusion completion beneath moving & toggleable parts.
2. A **zero-dependency WebGL2 Commercial Live2D Studio** (`6` branchless shaders, CDT ArtMeshes, Barycentric Surface Pinning, V3 optical-flow 9-axis keyforms, 6 Pro VTuber 3D perspective pillars, `2×2` spherical eyelids, `3×3×3` continuous mouth, 5-chain facial synergy, ARKit 52 face tracking, and formant mic lip-sync).

> **Portability Contract**: Never hardcode user-specific absolute paths, fixed ports, or character-specific pixel numbers into scripts or configs. Derive every cut line, eye center, cheek apple, collar region, and joint pivot dynamically from normalized ROI/mask bounding boxes (`bbox_x0`, `bbox_w`, `bbox_y0`, `bbox_h`) and pass paths via CLI args or a portable `manifest.json`.

---

## Progressive Reference Map

Load ONLY the reference manual needed for your current stage to keep context lean:

| Stage | Reference Manual | Load When |
| :--- | :--- | :--- |
| **Stage 0** | [00_presets_and_spec_matrix.md](./references/00_presets_and_spec_matrix.md) | **ALWAYS FIRST** — Confirming target tier (`T1 Low-Cost` → `T6 Ultimate`), master artwork source/resolution, layer budget, motion scope & range, deliverables, guardrails, and locking `rig_spec.json` |
| **Stage 1–2** | [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md) | Slicing 7-zone ROIs, prompting Nano Banana 3 / image-edit for 24 core + 6 Cubism deep-clean occlusion plates, `1.0x` Sobel alignment, and visible-only 4K RGB lift |
| **Stage 3** | [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md) | Compiling 200+ layers across 10 Cubism folders, 300-DPI RLE PSD export & validation, one-sided strip feathering, un-masked ear cuts, optical eye purity, and eye-free blush |
| **Stage 4–5** | [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md) | Writing the 6 branchless WebGL2 shaders (incl. near-side jawline dissolve), CDT ArtMesh + Per-Vertex Surface Cages + `2×2` Triangle Jacobian 2.5D accessories, seamless cross-domain armpit/garment blending & global fabric coordinates, wide elliptical 9-axis arcs + SO(3) triple `Yaw×Pitch` diagonal shear + 3/4 cheek S-curve + Pitch-Up forehead rollback, mid-socket `2×2` spherical eyelids + decoupled L/R `eyeSmile` winks + side-hair eyeliner scrub, painterly `3×3×3` mouth + internal cavity shear, 5-chain synergy, and ARKit 52 / formant lip-sync |
| **Stage 6** | [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md) | Running the `<1s` 6-gate zero-render dynamic math gate (`0.00px` neutral drift, seam slip, 2.5D Jacobian error, wink mid-socket & crossfade continuity, 360° chin-arc smoothness & forehead rollback) + 10-plate visual QA harness (`S01`–`S10`) + full multi-preset dual-camera continuous video regression, dual zero-context blind critic audits with neutral labels, and checking the **48 Fatal Pitfalls** |

---

## Stage 0 — Pre-Flight Spec Confirmation & 6-Tier Presets

**Mandatory Before Stage 1**: Never start splitting layers or calling image-edit models until you inspect `<master_image>` (if provided) and confirm the target implementation spec with the user (1 concise turn max), then save the locked choices to `<project_dir>/rig_spec.json`. Load [00_presets_and_spec_matrix.md](./references/00_presets_and_spec_matrix.md) for the complete parameter matrix, JSON schema, and per-stage pruning rules.

| Preset | Master Quality | Layers | Inpaint Plates | Motion Scope | Head / Body Range | QA Bar & Rel. Cost |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **T1 Low-Cost** *(低成本)* | `>= 1K` | `18–35` | `0–4` coarse | Head-Only | `±15°/±12°` · breath only | Static check · `1×` |
| **T2 Low-Mid** *(低中)* | `>= 1.5K–2K` | `45–80` | `6–10` core | Bust (Head + Shoulders) | `±22°/±18°` · `Body ±6°` | Drift + 4-corner · `2–3×` |
| **T3 Mid-Cost** *(中成本)* | `>= 2K–3K` | `90–140` | `14–18` Tier-1 | Half-Body | `±30°/±25°` · `Body ±10°`, `Lean ±0.4` | Math gate + 6P + 1 critic · `5×` |
| **T4 Mid-High** *(中高)* | `>= 3K` | `150–210` | `20–24` T1 + `2–4` T2 | Full-Body | `±35°/±30°` · `Body ±14°`, `Lean ±0.7` | 6-gate + 12B + 8P + 1 critic · `8–10×` |
| **T5 High-Cost** *(高成本 · Default)* | **`4K Master`** | `220–350` | `24` T1 + `6–9` T2 | Full-Body + Closed-Loop IK | `±42°/±38°/±34°` · `Body ±18°`, `Lean ±1.0` | 6-gate + 12B + 10P + **2 critics** · `15–20×` |
| **T6 Ultimate** *(极致)* | **`4K+` Audited** | `350–500` | T5 + 4 MV + Extreme Mouths | Full-Body + All Secondary | `±42°–45°/±38°–40°/±38°` + `Body=0` limits | **11/11 HD 2 critics** + 14×2 Video · `30×+` |

**Optional Override Knobs** (user may customize on top of any tier): (1) artwork source (`user_provided` vs `agent_generated`), (2) layer cap, (3) motion scope, (4) motion range, (5) deliverable mode (`psd_and_studio` / `cubism_psd_only` / `webgl_studio_only`) & explicit toggleable accessories.

**Pre-Flight Mixing Guardrails**:
- `inpaint < 10` (`T1`/`T2`) cannot be paired with `yaw > ±25°` or `pitch > ±20°` (warn & lock range or upgrade inpaint to `T3+`).
- Master short side `< 1500px` with `T4`–`T6` → warn & recommend 2×–4× upscale first or downgrade to `T2`/`T3`.
- Any explicitly toggleable accessory/garment automatically adds its matching Tier-2 deep-clean plate regardless of base tier.
- Closed-loop occlusion poses (hands behind head, crossed arms) on `T1`/`T2` → warn & recommend `head_only` micro-motion or upgrading to `T4`/`T5` Dual-Anchor Arm IK.

### Non-Negotiable Engineering Invariants

1. **Zero-Drift Neutral Rest (`0.00px` drift)**: At neutral pose (`zeroPhysics=true`, all head/body angles `0`, `bodyLeanZ=0`, `eyeOpen=1`, `eyeSmile=0`, `mouthOpen=0`, `mouthForm=neutral`, `mouthMood=0`, `mouthX=0`, `cheekPuff=0`, `tongueOut=0`, `mouthShrug=0`, `pupilScale=1`), every facial synergy term, dynamic specular intensity (`uSpecParam.y`), pitch torso term, and emotion layer opacity MUST evaluate strictly to `0.000`. Rest pose must match `<master_image>` 1:1.
2. **Visible-Only 4K Master RGB Lift**: Never ship raw AI-edited RGB on visible unoccluded surfaces (AI editors introduce micro-blur and color drift). Always lift exact pixels from `<master_image>` on unoccluded visible regions (`lift_visible_4k_rgb`), while preserving AI-inpainted pixels strictly underneath occluders.
3. **Deep Generative Occlusion Completion (Not Just Cutouts)**: For commercial Cubism usability, do NOT stop at flat cutouts or edge smudges. Generate true clean underlying plates (choker-free neck, pin-free outerwear, accessory-free crown hair, independently completed hair strata, root-extended ears, chain-free skirt, bow-free tail) so moving or hiding foreground parts NEVER reveals holes or ghost imprints.
4. **Branchless WebGL2 Shaders**: Never use `uniform int` branching inside fragment shaders (causes silent invisible draw calls on Windows ANGLE/Chromium drivers). Compile dedicated branchless shader programs (`normal`, `metallic`, `multiply`, `add`, `mask`, `wire`).
5. **Forensic Probing Before Fixing**: Never guess which of 200+ layers causes a stray spot, seam leak, or kink. Run a 1-second pixel/layer-stack probe script to identify the exact owning layer ID and pixel coordinates before editing.
6. **Never Self-Grade (Dynamic Math Gate + Neutral Labels + Peak-Spring Macro Stress)**: Always run the `<1s` headless dynamic math gate (`0.00px` neutral drift, seam slip, Jacobian 2.5D perspective error) AND validate visual deliverables via `>= 2` fresh zero-context blind critics + quantitative MAE metrics across all **10 QA plates (`S01`–`S10`)** plus a live interactive HUD preset check. Always use **neutral, factual plate titles** (never hype labels like `"1.34x Big Lean"` that bias blind critics!).

---

## 6-Stage End-to-End Pipeline

### Stage 1 — Master Analysis & 7-Zone ROI Extraction
1. Inspect `<master_image>` dimensions (`W × H`), background color (`bg_med` sampled from four corners), and foreground silhouette (`master_fg`).
2. Classify pose geometry:
   - Standard standing / A-pose → standard shoulder-elbow-wrist FK chain.
   - Hands-behind-head / crossed arms / kneeling SSR pose → **Dual-Anchor Closed-Loop Arm IK** (shoulder locked to torso + wrist locked to cervical spine counter-lever with near-ear yaw clearance).
3. Crop **7 overlapping high-resolution ROIs** (`roi_full`, `roi_head`, `roi_eyes`, `roi_mouth`, `roi_chest_bow`, `roi_torso`, `roi_skirt_legs`) and write normalized crop boxes to `<project_dir>/assets/rois/roi_map.json`.
   - *Rule*: Never run AI layer splitting on the full canvas alone — faces, irises, eyelashes, jewelry, and micro-badges lose 60–75% of their sharpness without ROI crop-zoom.

### Stage 2 — Parallel Generative Split & Deep Occlusion Completion
Load [01_nb3_decomposition_and_inpaint.md](./references/01_nb3_decomposition_and_inpaint.md) before invoking the image editor (`image-generator` subagent / Nano Banana 3 / GPT-Image-Edit).
1. Run parallel batches to generate:
   - **24 Tier-1 Core Plates** (transparent PNGs strictly aligned to their ROI crop box).
   - **6 Tier-2 Cubism Deep-Clean Plates** (occluded under-layers with foreground accessories/chokers/badges/chains completely removed & artistically repainted in matching brushstroke style).
   - **4 Multi-View Head Reference Angles** (`yaw_left`, `yaw_right`, `pitch_up`, `pitch_down`) for V3 dense optical-flow 9-axis keyforms.
2. Record all generated plate paths in `<project_dir>/assets/manifest.json` using relative paths wherever possible.

### Stage 3 — Sub-Pixel Alignment, 200+ Layer Decomposition & Cubism PSD Compile
Load [02_cubism_layer_architecture.md](./references/02_cubism_layer_architecture.md).
1. Place every ROI plate back into native `W × H` canvas space using **`1.0x` full-resolution Sobel edge-correlation alignment** (never coarse `0.25x` snapping!).
2. Apply **Visible-Only 4K Master RGB Lift** (`lift_visible_4k_rgb`) and **Anti-Hallucination Foreground Trimming** (`master_fg` intersection).
3. Decompose into **200+ structured layers across 10 Cubism folders** enforcing:
   - One-sided `SRC_OVER` strip feathering (`opaque_only_overlap=True`, left-to-right Z-order).
   - Un-masked half-plane ear separation & anatomical ear height bounds.
   - High-blue magenta iris exclusion *before* crimson outer-eyeliner extraction + 360° oversized elliptical iris + visible-only 4K open-sclera/open-iris lift.
   - Hard orbital eye-socket exclusion on apple-cheek blush.
   - Dedicated commercial emotion layers (`face_gloom_shadow_mul`, `eye_L/R_sparkle_star`, `eye_L/R_tear_pool`, high-contrast cel-shaded `eye_L/R_tear_drop`).
4. Build Constrained Delaunay Triangulation (CDT) ArtMeshes, compute 32+ Barycentric Surface Pins for micro-accessories, pack native-resolution `2048×2048` WebGL2 texture atlases + `rig_v3.json`, and export the **300-DPI RLE-compressed grouped `.psd`**.
5. **Mandatory Gate Check**: Run the PSD structural validator (`valid: true`, folder count, art layer count, clipping/blend counts) and verify zero magenta bleed on `lash_upper_main` and compact bounding boxes on cheek stickers/accessories.

### Stage 4 — Branchless WebGL2 Studio & Shader Pipeline
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. Serve `<project_dir>` over a local HTTP server with `Cache-Control: no-cache` and a deterministic `/__cook_save` snapshot endpoint.
2. Implement `WebGLArtMeshRenderer` with **6 branchless WebGL2 programs** (`normal`, `metallic`, `multiply`, `add`, `mask`, `wire`), stencil clipping (`clipBy` / `inverseClipBy`), `aLocalUv` attribute binding (location `2`) for dynamic metallic/gem specular sweep, and empty `<= 4×4` bbox filtering.
3. Build interactive Studio controls: manual sliders, 10+ commercial emotion presets, 10-folder searchable Cubism layer tree, 3D Exploded Layer Inspector, CDT Wireframe mode, OBS Chroma Green backdrop, ARKit 52 Webcam tracking, and `sampleRate`-aware Formant Mic Lip-Sync.

### Stage 5 — Commercial 3D Rigging Solver & 5-Chain Facial Synergy
Load [03_pro_rigging_and_synergy.md](./references/03_pro_rigging_and_synergy.md).
1. Implement all **6 Pro VTuber 3D Perspective Pillars** (`EyeOpen × EyeSmile` `2×2` spherical eyelids, 3-layer eye depth, cylindrical `3×3×3` continuous mouth, `4`-corner oblique head sculpt + cylindrical forehead bang wrap, 3D choker/horns/caster-coupled shadows, Pitch-coupled cylindrical torso & posterior-scapula back wings).
2. Wire the **Unified 5-Chain Facial Synergy Bus** (Brow→Mouth/Lids, Mouth→EyeSmile/Cheek/Blush/Nose, Blink→BrowDip & Elastic Rebound, Gaze/Pitch→Lids/Brows/`上目遣い`, Alive Cursor/ARKit) with strict `0.00` neutral rest guarantee.
3. Verify `node --check` passes on all JS modules and `python -m py_compile` passes on all compiler/QA scripts.

### Stage 6 — Zero-Render Dynamic Math Gate, 10-Plate Visual QA & Dual Blind Critics
Load [04_qa_pitfalls_and_cook_gates.md](./references/04_qa_pitfalls_and_cook_gates.md).
1. **Run the `<1s` Headless Dynamic Math Gate (`dynamic_qa_gate.mjs`)** directly against the real rig solver + compiled `rig_v3.json` BEFORE opening the browser: assert `0.00px` visible neutral rest drift, sibling & armpit seam slip within bounds at peak spring deflection, 2.5D accessory Jacobian perspective error `<= 8.5%`, and rigid multi-bar hairpin crossing lock.
2. Run deterministic browser capture (`?cook=1&autorun=rNN&v=NN`) saving all **45 lossless stills** across **10 QA plates** (`S01`–`S03` 1:1 SBS, `S04` 9-Grid Extreme Poses, `S05` 3D Exploded & CDT Wireframe, `S06` 2×2 Spherical Eyelids, `S07` Commercial Emotions & Synergy, `S08` Proportional LeanZ + VBridger + NB3 Toggle Proof, `S09` 4-Corner Diagonal Oblique + `1.92×` Macro Smile/Hairpin, and **`S10` Dynamic Peak-Spring `2.3×–2.6×` Seam & 2.5D Accessory Perspective Macro Sweep + 4-Frame Motion Sequence Strip**), plus a live interactive HUD preset click check confirming zero bottom-bar cursor pitch leakage.
3. Confirm `0` console errors, `0` failed HTTP requests, and compute quantitative metrics (`full_mae`, `char_mae`, `seam_err_pct_gt35`, `bright_delta`) via `cook_eval.py` (using a system CJK font and **strictly neutral, non-anchoring labels**!).
4. Dispatch **`>= 2` fresh zero-context blind critics** (e.g. standard + pro models) on all 10 comparison sheets + live Studio screenshot (`11` items).
5. Commercial ship bars (2-critic median, `0 P0 / 0 P1`):
   - `S01`, `S02`, `S03`: `composition >= 98`, `light >= 98`, `color >= 98`, `materials >= 98`, `detail >= 97`
   - `S04`, `S06`, `S07`, `S08`, `S09`, **`S10` (Dynamic Peak-Spring Macro Seams & 2.5D Perspective)**: **`>= 9.3 / 10.0` (`SHIP-READY`)**
   - `S05` (Exploded & CDT Wireframe) & Live Studio Preset Check: **`PASS / SHIP-READY`**
6. On ANY miss, run a forensic pixel/layer probe to isolate the exact layer & root cause, fix surgically, recompile, re-run the dynamic math gate, re-capture, and re-audit with fresh blind critics until ALL 11 items clear unanimously (`11/11 SHIP-READY`). Present final stills to the user for gate approval before declaring final ship.
