# Stage 0: 6-Tier Preset Matrix & Pre-Flight Specification Protocol

Before cropping a single ROI or calling Nano Banana 3, **always lock the production specification with the user** using this 6-tier preset system (`T1`–`T6`), then persist the agreed configuration to `<project_dir>/rig_spec.json`.

**Image editing prerequisite.** For new artwork, check whether Antigravity or an API connected to the assistant provides Nano Banana 3 image editing. Use the available tool configuration to check access without sending the artwork or spending credits on a test. If neither route is available, explain what is missing before generation and continue any independent preparation. Never request a key in chat or store credentials in the project. Skip this check for playback, inspections and rebuilds that use existing assets.

---

## 1. Six-Tier Production Preset Matrix (`T1` – `T6`)

Production cost scales primarily with three drivers: **(1) generative occlusion-completion calls**, **(2) layer decomposition & mesh density**, and **(3) QA gates & blind-critic polish rounds**.

| Parameter | **T1 Low-Cost**<br>*(低成本 · 极速原型)* | **T2 Low-Mid**<br>*(低中 · 轻量胸像)* | **T3 Mid-Cost**<br>*(中成本 · 标准主播)* | **T4 Mid-High**<br>*(中高 · 进阶精修)* | **T5 High-Cost**<br>*(高成本 · 商业旗舰)* | **T6 Ultimate**<br>*(极致 · 典藏展示)* |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Target Use Case** | Fast proof-of-concept, animated avatar / sticker test | Indie game portrait idle, personal hobby bust | Everyday VTuber streaming, standard Cubism starter PSD | Detailed outfits/twintails, high Cubism reuse | Commercial VTuber PSD + flagship 4K WebGL2 rig | Showcase flagship, macro close-up & continuous video zero-defect |
| **Master Artwork Quality**<br>*(User-provided or AI-generated)* | `>= 1K` (sketch or illustration) | `>= 1.5K–2K` clean lineart | `>= 2K–3K` illustration (bust or full) | `>= 3K` (4K recommended; complex hair/accessories OK) | **`4K Master`** (`>= 2048×3072`; supports hands-behind-head / SSR poses) | **`4K+` Audited Master** (pre-cleaned perspective/artifact check before split) |
| **Layer Budget & Folders** | `18–35` layers (`4–5` folders) | `45–80` layers (`6–7` folders) | `90–140` layers (`8` folders) | `150–210` layers (`9–10` folders) | **`220–350` layers** (`10` Cubism folders) | **`350–500` layers** (`10` folders + fine hair/lace/extreme phoneme plates) |
| **Generative Occlusion Completion**<br>*(Primary cost driver)* | `0–4` edits (coarse split + procedural edge bleed) | `6–10` edits (clean face, eyes/mouth, front/back hair) | `14–18` Tier-1 core plates (`5–7` ROIs + `1.0x` Sobel + 4K RGB lift) | `20–24` Tier-1 + `2–4` key Tier-2 plates (clean neck, extended ears, back hair) | **Full `24` Tier-1 + `6–9` Tier-2 Deep-Clean plates** (toggleable accessories with zero ghosts) | **T5 full set + `4` multi-view head keyforms + dedicated reference-baked expression / under-layer plates** |
| **Motion Scope** | **Head-Only** (head, blink, mouth, subtle breath) | **Bust** (head + neck + upper shoulders) | **Half-Body** (head, neck, torso, sleeves, main accessories) | **Full-Body** (head + torso + skirt/waist/legs/basic limbs) | **Full-Body + Closed-Loop Arm IK** (cross-domain armpit blend, wings, tail, continuous chains) | **T5 full scope + full secondary coupling** (inverse-projected `projectShadow` cast shadows everywhere) |
| **Head 9-Axis Range**<br>*(Yaw / Pitch / Roll)* | `±15° / ±12° / ±12°` | `±22° / ±18° / ±18°` | `±30° / ±25° / ±25°` | `±35° / ±30° / ±30°` | **`±42° / ±38° / ±34°`** | **`±42°–45° / ±38°–40° / ±38°`** |
| **Body Range & LeanZ** | Breath only (no body twist/lean) | `BodyX/Z ±6°`, no `BodyLeanZ` | `Body ±10°`, light `BodyLeanZ ±0.4` | `Body ±14°`, `BodyLeanZ ±0.7` | `Body ±18°`, proportional **`BodyLeanZ ±1.0`** | `T5` + zero-tear guarantee at pure-head `Body=0` hard slider limits |
| **3D Perspective & Rigging** | Flat 2D layer shifts | Basic depth parallax + `2–3` hair springs | `2×2` spherical eyelids, continuous single-cavity AEIOU, 3-chain synergy | 4-corner oblique stability, global fabric coords, barycentric pins, 5-chain synergy | Cubism-5.1 3D head deformer + dynamic `drawOrder` + Mesh Glue + Chain Physics, wide elliptical 9-axis arcs, SO(3) triple `Yaw×Pitch` shear, 3/4 cheek S-curve, Pitch-Up forehead rollback, near-side jawline dissolve, `surfaceCage` & `2×2` Jacobian 2.5D props | `T5` + **V3 dense optical-flow 9-axis keyforms** + calibrated dynamic metallic/gem specular sweep |
| **Expressions & Tracking** | Blink + mouth open + light cursor follow | Eye gaze + 4 basic emotions | Decoupled L/R Wink/EyeSmile + emotions + mic lip-sync | `3×3×3` cat-mouth/pout + ARKit 52 webcam + formant mic lip-sync | Full **VBridger** (`CheekPuff`, `MouthX`, `MouthShrug`, `TongueOut`, shocked pupil shrink, sparkle/tears) + reference-baked `大笑/呲牙/嘟嘴` + `10+` presets | `T5` + full directed expression-pair transitions (`N*(N-1)`) + 100% toggleable accessory proof |
| **Default Deliverables** | Lightweight WebGL2 preview + basic PSD | Grouped PSD + WebGL2 preview (with chroma green) | Validated 300-DPI RLE PSD + WebGL2 Studio + **VTS `.moc3` package** | Commercial 300-DPI PSD + full Studio + **VTS `.moc3` & share `.zip`** | Flagship 300-DPI Cubism PSD + full 4K Studio + **60-FPS VTS `.moc3` & share `.zip`** | `T5` + **14-preset × dual-camera 24fps continuous video regression pack** |
| **QA Gate & Critic Bar** | Syntax check + static alignment (`0` critics) | `0.00px` drift + `l2d inspect` + 4-corner check (`0` critics) | `l2d inspect/sweep` + Math gate + `6` plates + `1` blind critic | `l2d inspect/sweep` + **10-gate math gate** + 12-corner sweep + `8` plates + `1` blind critic | `l2d inspect/sweep` + **10-gate math gate** + Alpha/Halo CI + 12-corner sweep + `10` plates (`S01`–`S10`) + **2 blind critics unanimous (`0 P0/P1`)** | **2 blind critics `11/11` unanimous** (full-res boundary PNGs) + **dual-camera video regression & directed pair transitions (`0` blocking)** |
| **Optional `cook` Skill Mode**<br>*(Auto-detected at Stage 0)* | `off` (fast 1-pass; opt-in only) | `off` (opt-in only) | `optional` (surface toggle in Stage 0; default `off`) | **`auto_bounded`** (auto-activates Cook Loop for `3–5` rounds if `cook` is installed) | **`auto_full`** (auto-activates full Cook Loop with `cook/BRIEF.md` & `ROUNDS.md` until `11/11` unanimous ship) | **`auto_marathon`** (auto-activates long autonomous Cook Loop with compaction resume until `11/11 HD` + video regression `0` blocking) |
| **Relative Cost / Rounds** | `1×` (~1 pass) | `2–3×` (~1–2 rounds) | `5×` (~2–3 rounds) | `8–10×` (~3–5 rounds) | `15–20×` (~5–10 rounds) | `30×+` (autonomous Cook loop until unanimous ship) |

---

## 2. Pre-Flight Confirmation Workflow (1 Turn Max)

Whenever a user initiates a new `img2live2d` project without already specifying all parameters:

1. **Inspect Artwork & Detect Optional `cook` Skill First**: Check dimensions (`W × H`), framing, pose complexity, dual-Z-order overlaps, removable accessories, AND check whether the optional `cook` skill is installed in the agent's skill list or standard skill directories (`~/.gemini/config/skills/cook/SKILL.md`, `~/.codex/skills/cook/SKILL.md`, `<workspace>/.agents/skills/cook/SKILL.md`, `<workspace>/.claude/skills/cook/SKILL.md`).
2. **Confirm Baseline Preset (`T1`–`T6`) + Optional Overrides in ONE concise round** (use `ask_question` when interactive choices fit, or a single compact spec card):
   - **Q1 — Target Tier**: Choose `T1`–`T6` (recommend **`T3 Mid-Cost`** for everyday streaming/budget balance, **`T5 High-Cost`** for commercial VTuber delivery).
   - **Q2 — Master Artwork Source**: Use user-provided `<master_image>` (verify resolution against chosen tier) OR generate a new master illustration first (confirm style, framing, and target resolution).
   - **Q3 — Optional Overrides** (defaults inherited from chosen tier if omitted):
     - **Layer budget override** (e.g., cap at `120`, `250`, or `500` layers)
     - **Motion scope override** (`head_only` / `bust` / `half_body` / `full_body` / `full_body_closed_loop_ik`)
     - **Motion range override** (conservative `±15°–22°` / standard `±30°` / extreme `±42°/±38°`)
     - **Deliverable mode** (`psd_studio_and_vts` [default for `T3`–`T6`] / `psd_and_studio` / `cubism_psd_only` / `webgl_studio_only` / `vts_moc3_package`) & default VTS tracking preset (`face` [default in share ZIP] vs `mouse`)
     - **Explicit toggleable parts** (list any accessories/garments that must hide cleanly in Cubism, e.g., choker, hairpins, coat, wings, glasses)
     - **`cookMode` override** (`auto` [default: activates automatically on `T4`–`T6` when `cook` is detected] / `on` / `off`)
3. **Lock & Persist `<project_dir>/rig_spec.json`** (and when `cookMode.enabled == true`, immediately read `cook/SKILL.md` and write `cook/BRIEF.md`, `cook/SHOTS.md`, and `cook/ROUNDS.md` directly from this single intake without asking a duplicate round of questions!).

---

## 3. Portable `rig_spec.json` Schema

```json
{
  "preset": "T5_high_cost",
  "masterImage": {
    "source": "user_provided",
    "path": "./assets/master.png",
    "minResolution": [2048, 3072],
    "framing": "full_body"
  },
  "layerBudget": {
    "min": 220,
    "max": 350,
    "folders": 10
  },
  "inpaintDepth": {
    "roiZones": 7,
    "tier1CorePlates": 24,
    "tier2DeepCleanPlates": 6,
    "multiViewHeadAngles": 0,
    "referenceExpressions": ["laugh", "grin", "pout", "smile_arcs"],
    "toggleableParts": ["choker", "hairpins", "horns", "badges", "waist_chain"]
  },
  "motionScope": "full_body_closed_loop_ik",
  "motionRange": {
    "yawDeg": 42,
    "pitchDeg": 38,
    "rollDeg": 34,
    "bodyDeg": 18,
    "bodyLeanZ": 1.0,
    "headOnlyBoundarySafe": true
  },
  "features": {
    "sphericalEyes2x2": true,
    "mouth3x3x3": true,
    "synergyChains": 5,
    "vbridger": true,
    "cubism5Primitives": true,
    "surfaceCageAndJacobian25D": true,
    "metallicSheen": true,
    "opticalFlowKeyformsV3": false,
    "arkit52": true,
    "formantLipSync": true
  },
  "deliverables": {
    "mode": "psd_studio_and_vts",
    "cubismPsd300Dpi": true,
    "webglStudio": true,
    "vtsMoc3Package": true,
    "vtsTrackingMode": "mouse",
    "vtsAtlasSize": 4096,
    "videoRegression": false
  },
  "qaGate": {
    "preRigInspect": true,
    "l2dSweep": true,
    "mathGates": 10,
    "alphaHaloCi": true,
    "boundarySweep12": true,
    "cookPlates": 10,
    "blindCritics": 2,
    "videoRegressionPresets": 0,
    "directedPairTransitions": false
  },
  "cookMode": {
    "detected": true,
    "enabled": true,
    "profile": "auto_full",
    "maxRounds": 10,
    "holdFinalExportForApproval": true
  }
}
```

---

## 4. Five Cross-Tier Mixing Guardrails (Auto-Check Before Execution)

When a user overrides individual knobs on top of a tier preset, enforce these 5 physical/engineering consistency checks BEFORE generating assets:

1. **Inpaint Depth vs. Motion Range Lock**:
   - If `inpaintDepth.tier1CorePlates < 10` (`T1`/`T2`) AND requested `yawDeg > 25°` or `pitchDeg > 20°` → **STOP & WARN**: turning past `±25°` without deep behind-ear/neck/hair occlusion plates guarantees background tears. Ask the user to either **clamp motion range to `±22°/±18°`** OR **upgrade occlusion completion to `T3+`**.
2. **Master Resolution vs. High-Tier / Macro QA Lock**:
   - If `<master_image>` short side `< 1500px` AND tier is `T4`–`T6` → **WARN**: 7-zone ROI crop-zoom cannot recover sub-pixel eye/jewelry detail, and `S02`/`S10` macro gates will fail sharpness parity. Recommend either **high-fidelity 2×–4× upscale/re-master first** OR **downgrading to `T2`/`T3`**.
3. **Toggleable Part vs. Mandatory Tier-2 Clean Plate Lock**:
   - Any item listed in `inpaintDepth.toggleableParts` (choker, coat, glasses, badges, hairpins, horns, waist chain) **automatically requires its matching Tier-2 deep-clean under-layer plate**, regardless of whether the base tier is `T2`, `T3`, or `T4` — otherwise toggling it off leaves ghost imprints.
4. **Closed-Loop Pose Topology Lock**:
   - If Stage 1 detects hands-behind-head, crossed arms, chin-rest, or dense hair-over-shoulder closed-loop occlusions while the user picked `T1`/`T2` → **WARN** that standard open-limb FK will tear shoulders/wrists; offer either **`head_only` small-range motion** OR upgrading torso/arm rigging to `T4`/`T5` Dual-Anchor Closed-Loop Arm IK.
5. **Deliverable-Mode Stage Pruning**:
   - `cubism_psd_only`: Run Stages 0–3 + `l2d inspect` + PSD binary validator + flat/toggle visual sanity check; skip WebGL2 Studio UI, ARKit 52, video regression, and Stage 7 `.moc3` export.
   - `webgl_studio_only`: Skip 300-DPI RLE `.psd` export in Stage 3 (cuts compile time by ~50–65% during rapid iteration) while keeping full `rig_v3.json` + atlases + WebGL2 QA gates.
   - `vts_moc3_package` / `psd_studio_and_vts`: Run Stage 7 (`.moc3` ABI v5 + Straight-Alpha color-bleed atlases + 4-layer verification). On `T1`/`T2` rigs with minimal inpaint, clamp `.vtube.json` head tracking outputs to `±22°/±18°` so live VTS tracking cannot expose un-inpainted gaps.
6. **Optional `cook` Skill Auto-Activation & Graceful Fallback**:
   - On `T4` (`auto_bounded`, `3–5` rounds), `T5` (`auto_full`), and `T6` (`auto_marathon`), automatically activate Cook Mode whenever `cook` is detected—unless the user explicitly sets `cookMode: "off"` OR selects `cubism_psd_only`.
   - If `cook` is NOT installed on the machine, never fail or block: set `cookMode: { detected: false, enabled: false, profile: "off" }` and run Stage 6's built-in 5-Layer QA + dual blind critics directly.

---

## 5. Per-Stage Execution Scaling by Tier

| Pipeline Stage | `T1` | `T2` | `T3` | `T4` | `T5` | `T6` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Stage 1: Interface Map & ROIs** | 1–2 ROIs | 3–4 ROIs + Map | 5–7 ROIs + Map | 7 ROIs + Full Map | 7 ROIs + Full Map | 7 ROIs + Master Pre-Audit |
| **Stage 2: Nano Banana 3** | 0–4 coarse | 6–10 core | 14–18 Tier-1 | 20–24 T1 + 2–4 T2 | 24 T1 + 6–9 T2 + Ref Exprs | T5 + 4 Multi-View + Extreme Plates |
| **Stage 3: Compile, `l2d inspect` & PSD** | Basic split | Grouped PSD + `inspect` | 300-DPI RLE + 4K Lift + `inspect` | + Extended ears/neck + `zorder-audit` | Full 10-folder PSD + `inspect` + `zorder-audit` | + Max mesh/strip density (350–500L) |
| **Stage 4: WebGL2 Studio** | Minimal viewer | Viewer + Chroma | Standard Studio | Full Studio | Full 4K Studio + Sheen + Dev Inspector | Full 4K Studio + All Toggles |
| **Stage 5: 3D Rig Solver** | 2D shifts | Depth + basic springs | 2×2 eyes + AEIOU | Global fabric + 5-chain | Full 6 pillars + Cubism-5 primitives + 2.5D + VB | + V3 optical-flow + full `projectShadow` |
| **Stage 6: QA & Critics** | Static check | Drift + `inspect` + 4C | `l2d` + Math + 6P + 1C | `l2d` + 10-gate + 12B + 8P + 1C | `l2d` + 10-gate + Alpha CI + 12B + 10P + 2C | T5 + 11/11 HD + 14×2 Video + Pair Transitions |
| **Stage 7: One-Command `.moc3` & VTS** | Optional (`2048`) | Optional (`2048` clamped) | **Default** (`2048/4096` + `build_vts.mjs`) | **Default** (`+ D_Body_Roll` + share `.zip`) | **Default** (**`4096` Straight-Alpha + `D_Body_Roll` + 60-FPS `.zip`**) | T5 + full parity & live VTS Cam QA |
