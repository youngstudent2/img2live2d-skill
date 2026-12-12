# Stage 7: Native Cubism 5.0 (`.moc3`) & VTube Studio Runtime Export + 4-Layer Verification

Convert a verified WebGL2 Studio rig into a Cubism 5.0 (`.moc3`, ABI v5) runtime package. The exporter runs offline checks. Report live VTube Studio behavior and measured FPS only after a separate client test.

> **Portability Contract**: Never hardcode local drive letters, Steam installation paths, MSVC build paths, user home paths, or character names into export scripts. Use the bundled one-command toolchain under `scripts/vts/` (`build_vts.mjs`), pass paths via CLI flags or `<project_dir>/vts_manifest.json`, and rely on automatic 3-tier evaluator detection (`Live2DCubismCore.dll` -> `purism_harness` -> pure-JS).

---

## Quickstart: One-Command VTS Package & Share ZIP Export (`scripts/vts/build_vts.mjs`)

For projects from `build-web`, specify `--rig web/rig.json` and keep the matching `web/binding.js` next to it. The [Studio export guide](13_skeleton.md) covers automatic rigging, sampled IK, physics and native Glue checks.

For any `img2live2d` project (`rig_v3.json` + atlases + solver), trigger **ONE command** to produce both a drop-in VTube Studio folder (`<out>/<model>/`) and a clean shareable `.zip` (`<out>/<model>_VTS_share.zip`):

```bash
node skills/img2live2d/scripts/vts/build_vts.mjs \
  --project <project_dir> \
  --model <model_name> \
  --master <path/to/master.png> \
  --pack-zip \
  --parity-check
```

### What `build_vts.mjs` Automates End-to-End (Zero Character Hardcoding)
1. **Atlas Prep (`vts_asset_prep.py`)**: Drops `<= 4×4` empty layers, repacks lossless `4096`/`2048` Straight-Alpha + 6-pass RGB Color-Bleed + EDT fill PNGs (`alpha0_nonblack > 95%`, SciPy-free fallback included), optionally performs exact 3-way jaw contour split and clipped metallic glints (respecting `<= 36` unique clip masks).
2. **Rigid-Frame Auto-Fitting & Tiered 60-FPS Baking (`solver_adapter.mjs`, `moc3_baker.mjs`, `bake_opacity_curves.mjs`, `bake_preset_correctives.mjs`)**: Automatically fits `D_Head_Roll` and `D_Body_Roll` via 2D least-squares similarity (zero duplicated solver formulas!), auto-prunes inactive `ParamPhys*` chains (`<= 0.5 px` motion), preserves solver dynamic `drawOrder`, and runs tiered pruning (`0.00 px` rest / `0.25 px` face / `0.55 px` body).
3. **3-Tier Cross-Platform Evaluator Fallback (`moc3_eval_bridge.py` + `evalBakedInJS`)**:
   - **Tier 1 (Windows with VTS installed)**: Auto-detects official `Live2DCubismCore.dll` via Steam registry/`libraryfolders.vdf` (zero hardcoded drive letters) for real `csmHasMocConsistency == 1`, exact PEVL evaluation, and `Idle` / `ALL_MOVING` CPU `ms/frame` benchmarking.
   - **Tier 2 (Optional `PurismCore`)**: Uses `--harness` / `PURISM_HARNESS` when provided.
   - **Tier 3 (no native evaluator)** checks `baked.json` and `pos.bin` in JavaScript. The output package remains unverified at the binary and client levels.
4. **Cubism 5.0 Binary & Dual-Preset Bundle (`moc3_writer.py`, `compile_moc3_from_baked.py`, `vts_bundle_exporter.py`)**: Enforces all 5 official Core 5.0 invariants, auto-scales `.vtube.json` tracking ranges to actual baked parameter bounds, computes framing `SavedModelPosition`, saves BOTH `face` and `mouse` presets to `<out>/_presets/`, and places **strictly ONE** active `<model>.vtube.json` in `<out>/<model>/` (eliminating duplicate entries in VTS!).
5. **Share ZIP & Report (`pack_vts_share.py`, `parity.mjs`)**: Auto-crops `512×512 icon.png` around `rig.anchors.faceCenter`, packages `<model>/` + sibling alternate-preset folder + bilingual `README_VTS_IMPORT.txt` (excluding `_qa/` and tokens), verifies ZIP CRC, and writes `<out>/_vts_build_report.json`.

### Optional `<project_dir>/vts_manifest.json` Contract & AI-Only Boundaries
The default solver is `src/engine/rig-solver.js`. With a custom rig, pass `--adapter <project-relative-file>` or configure the solver in [vts_manifest.json](../scripts/vts/vts_manifest.schema.json). Missing explicit files fail the build. The preflight rejects unmapped preset keys, duplicate bindings, invalid blend modes and absolute values outside their parameter ranges before packing atlases. Only use `--allow-static` for a deliberately solver-free static fixture. Such a fixture cannot use `--pack-zip` or `--parity-check`. If `--master` is omitted, the icon uses the rig composite. An explicit `--master` path is resolved from the working directory.

### Offline acceptance

Before packing atlases, the exporter checks the chosen presets against the Studio keys and Cubism IDs. A missing binding reports the key, observed value range and first affected preset. For example, if the solver uses `laughWeight` from 0 to 1, map it in the manifest as `"parameters": {"ParamLaughWeight": {"key": "laughWeight", "min": 0, "max": 1, "default": 0, "keys": [0, 0.5, 1]}}`. Use the solver's actual bounds and default. An observed range alone cannot determine them. Raw `.exp3.json` rows must use Cubism IDs. Verify the control visibly changes the rig before relying on a new mapping.

For a VTS deliverable, `rig_spec.json` can specify `expressions.count` and an optional list of preset IDs in `expressions.names`. Include a default pose if it is an actual preset. Exclude generated accessory switches and the neutral test frame. Every nonzero `motionRange` field requires a corresponding single-axis response. The body range covers X and Z. Without a project specification, declare any additional mandatory controls and expression count in the manifest.

```json
{
  "verification": {
    "requiredParameters": ["ParamAngleX", "ParamMouthOpenY"],
    "expectedExpressionCount": 16,
    "axisOpacity": 0.05,
    "expressionPx": 1.5,
    "expressionOpacity": 0.02,
    "mixedPx": 6,
    "mixedOpacity": 0.10
  }
}
```

The two required parameters and 16 presets above illustrate one character. The five tolerances shown are defaults in canvas pixels and absolute opacity units. Set project-specific budgets before testing. Preserve the original failure and justify any change to a tolerance.

- A dynamic export needs measurable motion. Each mandatory axis must move a visible vertex by more than `0.01 px` or change opacity by more than `0.002` relative to neutral. Check `parity.axisResponse` and `inactive` for dead bindings.
- All dynamic builds, including unpacked output, enforce neutral, single-axis, expression and mixed-pose checks. Each preset stays active while the checker cancels individual head or torso offsets, turns the character in opposite directions at half range, then recenters it. A separate turn, reverse and return sequence runs even without presets. The checker compares visible vertices and opacity to the source solver. These are discrete samples. Check interpolation, draw order and physics in motion separately.
- On failure the previous published model stays in place. Use a fresh `--work <dir>` to keep `<model>.failed.json` for failed numerical checks. Look for the failing gate and the `mixedPxWorst` or `mixedOpacityWorst` mesh, input values and step.
- Read `_vts_build_report.json`. `offlineEvaluation: native_moc3` means the binary was evaluated by the reported backend. `baked_data_only` and `verification.status: unverified_no_native_core` mean no native binary verification. `zip.valid` records archive integrity. The exporter always records `liveVTS: not_run`. Record client evidence separately.

**Where AI still participates (4 lightweight boundaries)**:
1. Authoring `<project_dir>/vts_manifest.json` in Stage 5 for brand-new character rigs with custom accessories/glints/physics.
2. Designing Cubism-native layer fallbacks if the WebGL2 rig introduced novel custom GLSL fragment shaders beyond jaw-dissolve & metallic glints.
3. One-glance visual check on `icon.png` / `SavedModelPosition` framing (for oversized wings, hats, or weapons) and offline/live render parity.
4. Subjective post-playtest tuning of Physics3 softness or mouse `Smoothing` when requested by the user.

### Standalone Self-Test
Run the 10-layer synthetic fixture from a full checkout. It tests the available evaluator, fallback, static opt-in, missing inputs, expression inventory, inactive controls, coupled tracking errors, jaw splitting and metallic overlays.
```bash
node tests/mini-rig/test_vts_export.mjs
```

---

## 1. Commercial VTube Studio Package Structure

Every exported VTS package lives in `<out_dir>/<model_name>/` and MUST follow VTube Studio `1.35+` resolution-folder and GUID conventions:

```text
<model_name>/
├── <model_name>.moc3                 # Native Cubism 5.0 ABI v5 binary (csmHasMocConsistency == 1)
├── <model_name>.model3.json          # Cubism 3/4/5 manifest (Moc, Textures, Physics, DisplayInfo, Expressions, Groups, HitAreas)
├── <model_name>.physics3.json        # Native 60 FPS multi-pendulum Physics3 chains
├── <model_name>.cdi3.json            # Bilingual Parameter / ParameterGroup / Part display labels
├── <model_name>.vtube.json           # VTS runtime config (32-hex ModelID & HotkeyIDs, SavedModelPosition, ParameterSettings, Hotkeys)
├── <model_name>.4096/                # Resolution-suffixed folder (.2048 or .4096) — eliminates VTS texture resolution warnings
│   ├── texture_00.png                # 4096×4096 Straight-Alpha RGBA PNG with RGB Color-Bleed (>98% non-black at alpha=0)
│   └── texture_01.png                # Additional atlas pages as needed (keep <= 3–4 pages)
└── expressions/
    ├── <expr_name>.exp3.json         # Studio facial presets (VTS_Add tracking offsets + Add facial offsets + discrete selector)
    ├── hide_head_acc.exp3.json       # Independent additive head-accessory toggle (VTS_Add +1)
    └── hide_body_acc.exp3.json       # Independent additive body-accessory toggle (VTS_Add +2)
```

---

## 2. Texture Atlas Prep: Straight Alpha + RGB Color-Bleed (CRITICAL!)

### Why Premultiplied Alpha Breaks Live VTube Studio
Official VTube Studio models (`hiyori_vts`, `akari_vts`, `hijiki_vts`) ship **Straight-Alpha (non-premultiplied)** PNGs with **edge RGB dilated into `alpha == 0` transparent pixels** (`98–99.9%` non-black transparent texels).

Unity Live2D Cubism SDK (used by VTube Studio) multiplies `rgb *= a` during texture/shader compositing. If you pack **Premultiplied Alpha (PMA)** PNGs with `(0, 0, 0, 0)` transparent backgrounds:
1. Semi-transparent sprite overlaps (e.g., skirt pleats, layered hair strips, soft shadows) get **double-premultiplied (`rgb * a²`)**, creating razor-sharp dark vertical stripes.
2. Hard `255 → 0` sprite crop edges bleed black `(0, 0, 0)` under Unity bilinear filtering & mipmaps, drawing dark rectangular bounding-box frames across cuffs, sleeves, and thighs.

### Mandatory Atlas Export Rules
1. **Keep Straight Alpha on all `alpha > 0` pixels** (`premultipliedAlpha: false` in prepared metadata).
2. **Run 4–6 passes of 8-neighbor RGB dilation (`dilate_transparent_rgb`)** per sprite AND 4 page-level passes across the `10 px` shelf-packing gutter, writing dilated RGB strictly into `alpha == 0` pixels while keeping `alpha` unchanged (`0`). Verify `alpha0_nonblack > 95%` on every output PNG.
3. **Offline WebGL2 QA Parity**: Configure headless WebGL2 Cubism verification shaders with `gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)` so offline WebGL2 matches Unity/VTS Straight-Alpha upload 1:1.
4. **Cubism-Native Replacements for Custom WebGL Shaders**:
   - **Deep-Yaw Near-Side Jawline Dissolve (Zero Custom Shader)**: Algebraically split the jawline contour sprite into 3 native ArtMeshes (`chin`, `L`, `R`) using compensatory Porter-Duff Over alpha:
     $$A_{\text{base}} = A(1 - w_{\text{side}}), \qquad A_{\text{top}} = \frac{A - A_{\text{base}}}{\max(10^{-5},\, 1 - A_{\text{base}})}$$
     At neutral rest (`opacity = 1.0` on all 3), `over(chin, L, R)` is pixel-for-pixel identical (`0.00 px` drift); fading `L` or `R` opacity smoothly dissolves only the near-side jawline during deep `±42°` yaw.
   - **Dynamic Metallic / Gem Specular Sheen**: Generate clipped additive (`csmBlendMode_Additive`) diagonal glint quads over hero jewelry pieces, keeping neutral opacity strictly `0.0` (`0.00 px` rest drift) and sweeping quad position + opacity on yaw/body turn. Keep total unique clip masks safely under Cubism's `36`-mask soft recommendation (VTS supports up to `256` masks cleanly).
   - **Empty Dummy Layer Filter**: Drop placeholder meshes with `bbox <= 4×4 px` before atlas packing.

---

## 3. Native Cubism 5.0 (`.moc3` ABI v5) Binary Compiler Invariants

Open-source decoders (e.g., `PurismCore`) can be more permissive than official `Live2DCubismCore.dll` (`csmHasMocConsistency`). Every `.moc3` compiler MUST enforce all **5 strict official Cubism Core 5.0 invariants**:

| # | Binary Invariant | Failure Mode If Violated |
| :--- | :--- | :--- |
| **1** | **Header / Data Section Base `DATA_BASE = 0x7C0` (`1984` bytes)** | `csmHasMocConsistency: Data section is invalid.` (using `2048` fails official Core!) |
| **2** | **16-Float SIMD Alignment Padding per `keyform_pos` Block** | Buffer overrun / consistency rejection in official Core SIMD evaluators |
| **3** | **Contiguous Normal Keyforms Before BlendShape Deltas** | Official Core requires every normal keyform indexed contiguously before any BlendShape delta table begins |
| **4** | **Dedicated Sequential Color Rows (Multiply/Screen) for Every Base + Delta Keyform** | Cubism 4.2/5.0 color tables must allocate matching sequential rows for base and BlendShape keyforms |
| **5** | **`-1` Sentinel for Unused Parameter Normal Key-Table Offsets** | Leaving `0` instead of `-1` on BlendShape-only parameters causes Core to alias key table `0` |

Always validate compiled `.moc3` binaries against **both** `PurismCore` ABI v5 (`verify` + `eval`) AND official `Live2DCubismCore.dll` (`csmHasMocConsistency == 1` + cross-runtime vertex delta `< 0.001 px`).

---

## 4. Performance-First Hierarchical Baking (`D_Head_Roll` + `D_Body_Roll`)

### Sibling Rigid RotationDeformers
Baking body/head rotations solely as linear additive vertex BlendShapes bloats `.moc3` size, burns CPU L2/L3 cache, and introduces `15–30 px` chord-error on arms/sleeves during combined diagonal turns.
- **Root Hierarchy**:
  - `Part_Root → D_Head_Roll`: tracks head anchor `(ax, ay)` on `normalAxes = [ParamBodyAngleX, ParamBodyAngleY]` and absorbs `ParamAngleZ`, head-coupled `ParamBodyAngleZ`, `ParamBodyLeanZ` scale, and `ParamBreath` via BlendShapes.
  - `Part_Root → D_Body_Roll` *(sibling of `D_Head_Roll`)*: tracks deformed waist pivot `(waistX, waistY)` on `normalAxes = [ParamBodyAngleX, ParamBodyAngleY]` and absorbs upper-torso `ParamBodyAngleZ` (measured empirical roll weight `~0.85 × bodyZ`), `ParamBodyLeanZ` torso scale, and `ParamBreath`.
  - **Automatic Frame Assignment**: Keep head/face/hair/hat/ear/earring meshes under `D_Head_Roll`; assign each non-head mesh to `D_Body_Roll` whenever evaluating in `D_Body_Roll` local space strictly reduces its peak `ParamBodyAngleZ` + `ParamBodyLeanZ` displacement (leaving counter-tilting lower legs/knees in world frame `null`).
  - **Frame-Aligned Accessory Deformers**: Emit `D_HeadAccessories_{Head,Body,World}` and `D_BodyAccessories_{Head,Body,World}` (pruning empty ones) driving `opacity` via `ParamAccessoryHide` bitmask (`bit 0 = head`, `bit 1 = body`).

### Tiered BlendShape Pruning (60 FPS CPU Budget)
Do NOT prune all 250+ ArtMeshes at a uniform `0.08 px` threshold—on a `2304×3456` canvas, `0.08 px` equals `0.025` screen pixels at 1080p yet balloons `.moc3` to `25+ MB` / `28,000+` BlendShapes and causes `4.7 ms/frame` CPU stalls in `Live2DCubismCore.dll`.

Use **tiered visual significance tolerances**:
- **Neutral 0° Rest**: **Never pruned (`0.00 px` lossless rest pose)**, `<= 0.05 px` gate.
- **Facial Core (`^(?:face_|eye_|brow_|mouth_)`)**: **`0.25 px`** vertex tolerance, `0.003` opacity tolerance.
- **Body / Hair / Garments / Accessories / Shadows**: **`0.55 px`** vertex tolerance (`~0.17` screen px at 1080p—visually indistinguishable), `0.005` opacity tolerance.
- **Target Budgets**:
  - Official `Live2DCubismCore.dll` CPU: **`Idle <= 0.35 ms/frame`**, **`ALL_MOVING <= 1.25 ms/frame`** (locks VTS at **59–60 FPS** even with `3×4096` textures and `18` Physics3 chains).
  - Combined cursor corners (`TR/TL/BR/BL`) arm/torso drift: **`<= 1–6 px`** (down from `15–30 px` without `D_Body_Roll`).

### Stackable Expressions & Accessory Hotkeys (VTS `1.35+`)
In VTube Studio `1.35+`, legacy `Add` in `.exp3.json` sets an absolute target relative to the parameter's default value, whereas **`VTS_Add`** layers an additive delta on top of live tracking:
- Use `"Blend": "VTS_Add"` for head/body tracking offsets (`ParamAngle*`, `ParamBody*`) and independent accessory toggles (`hide_head_acc`: `+1`, `hide_body_acc`: `+2`).
- Use `"Blend": "Add"` for facial feature targets (`ParamEye*`, `ParamBrow*`, `ParamMouth*`, emotion flags).
- Use `"Blend": "Overwrite"` on `ParamAccessoryHide` with 4-value plateaus (`4*(idx+1)` + `FadeInTime: 0`, `FadeOutTime: 0`) so any Studio facial preset corrective coexists cleanly with independent `+1` / `+2` accessory toggle bits!

### Verifying a changed expression

1. Map the actual Studio button to its native hotkey. Check which source the exporter reads in `scripts/vts/options.mjs`. Explicit manifest presets take priority over `assets/expressions.json`, then Studio literals. Check for disabled export, web-only poses and independent accessory switches.
2. Compare the generated `.exp3.json` against the intended pose using parameter defaults, bounds and blend modes. Keep selector order and toggle bits stable. For a value-only change, verify that the released model supports that range and reproduces the pose. Re-bake affected correctives when the change depends on solver logic, geometry, opacity or selector-specific offsets.
3. Stage the bundle and compare unpacked member hashes and CRC integrity. Confirm that the packaged expression matches the loose file and explain changes outside the intended members. Replay the exported model with the hotkey on and off, including turns and stacked toggles. State separately what was checked in the web renderer, baked data, native Core and live VTube Studio.

---

## 5. VTube Studio `.vtube.json` Ergonomics (Dual Mouse & Face Presets)

Ship **both** a calibrated **Face-Tracking Preset** (Webcam / Android MediaPipe / iPhone ARKit) and a **Web-Studio-Exact Mouse-Follow Preset** (switchable via CLI, e.g. `python scripts/vts_api_client.py set-mode --model-dir <dir> --mode mouse|face`):

### A. Mouse-Follow Mode (1:1 Web Studio 9-Axis Coupled Feel)
**Never bind only `ParamAngleX/Y` to `MousePositionX/Y`!** Leaving `BodyAngleX/Y/Z`, `AngleZ`, and `EyeBallX/Y` unbound freezes the torso/shoulders at `0°` while twisting the head `±42°`, visibly tearing neck/collar/behind-head-arm joins.

Bind all coupled axes together with snappy low-lag smoothing:
| Live2D Output | VTS Input | Input Range | Output Range | Smoothing | Flags |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `ParamAngleX` | `MousePositionX` | `[-1, 1]` | `[-40, +40]` | `6` | `UseBlinking: false` |
| `ParamAngleY` | `MousePositionY` | `[-1, 1]` | `[-34, +34]` | `6` | `UseBlinking: false` |
| `ParamAngleZ` | `MousePositionX` | `[-1, 1]` | **`[+18, -18]`** *(inverted counter-roll!)* | `8` | — |
| `ParamBodyAngleX` | `MousePositionX` | `[-1, 1]` | `[-24, +24]` | `10` | — |
| `ParamBodyAngleY` | `MousePositionY` | `[-1, 1]` | `[-16, +16]` | `10` | — |
| `ParamBodyAngleZ` | `MousePositionX` | `[-1, 1]` | **`[+16, -16]`** *(inverted counter-roll!)* | `11` | — |
| `ParamEyeBallX` / `Y` | `MousePositionX` / `Y` | `[-1, 1]` | `[-0.95, +0.95]` / `[-0.85, +0.85]` | `4` | — |
| `ParamBrowLY` / `RY` | `MousePositionY` | `[-1, 1]` | `[-0.22, +0.28]` | `8` | — |
| `ParamEyeLOpen` / `ROpen` | `EyeOpenLeft` / `Right` | `[0, 1]` | `[0, 1]` | `7` | **`UseBlinking: true`** |
| `ParamBreath` | `""` | `[0, 1]` | `[0, 1]` | `0` | **`UseBreathing: true`** |

### B. Face-Tracking Mode & Critical VTS Config Fixes
1. **Invert `FacePositionZ` & Disable `ModelPositionMovement.Z`**: In VTube Studio, moving your face *closer* to the camera makes `FacePositionZ` **more negative**. Map `FacePositionZ: [+10, -10] → ParamBodyLeanZ: [-0.8, +1.0]` AND set **`ModelPositionMovement.Z = 0`**—otherwise VTS shrinks the root model to half size whenever `ParamBodyLeanZ` leans forward!
2. **Auto-Blink Fallback**: Always enable `UseBlinking: true` on `ParamEyeLOpen` / `ParamEyeROpen` (never on head angles!) so models blink naturally even when no face tracker is connected.
3. **Framing Calibration (`SavedModelPosition`)**: Official full-body VTS models use `ppu = width` (`spanY ≈ 1.4` Cubism units). Portrait/kneeling rigs with `ppu = height/2` (`spanY = 2.0`) open `~2.2×` too large at `Scale = 1.0` (`size = -45`). Calibrate `SavedModelPosition.Scale` (`~0.72` / VTS `size ≈ -81.5`) and verify via live frame capture that the entire silhouette from ahoge tip to bottom hem fits inside 16:9.
4. **GUIDs & Physics FPS**: Generate deterministic 32-hex GUIDs (`uuid5(...).hex`) for `ModelID` and every `HotkeyID`; set `PhysicsSettings.Live2DPhysicsFPS = 3` (60 FPS) and `UseLegacyPhysics = false`.

---

## 6. Mandatory 4-Layer Cubism & VTube Studio Verification Gate

Do **not** declare a `.moc3` / VTS export ship-ready until all 4 layers pass with machine-readable evidence:

| Layer | What It Verifies | Pass Bar |
| :--- | :--- | :--- |
| **Layer 1: Binary & Schema** | `PurismCore` ABI v5 (`verify`) + official `Live2DCubismCore.dll` (`csmHasMocConsistency`) + full JSON cross-ref (`.model3`, `.physics3`, `.cdi3`, `.exp3`, `.vtube`) | `valid=true`, `mocVersion=5`, `nanVerts=0`, `csmHasMocConsistency=1`, `0` cross-ref errors |
| **Layer 2: Solver Parity & CPU** | Offline vertex and opacity samples across neutral, single axes, exported presets, toggles, reverse turns and returns to center. Check stacked toggles and cursor corners separately. | Neutral ≤ 0.05 px and 0.002 opacity, single-axis face ≤ 1 px and body ≤ 1.5 px, native/JS displacement < 0.01 px where available. See offline acceptance for preset and mixed-pose thresholds. Official DLL CPU benchmarks are diagnostic. |
| **Layer 3: Offline Cubism Render** | Headless WebGL2 render fed strictly by Cubism C API outputs (`UNPACK_PREMULTIPLY_ALPHA_WEBGL = true`) + zero-context blind visual QA on `V01_neutral_sbs.png` & `V02_moc3_poses_sheet.png` | Neutral native RGB MAE vs Studio WebGL2 `≤ 0.25 / 255`; blind critic `≥ 9.0 / 10`, zero dark seams / mask leaks |
| **Layer 4: Live VTube Studio Runtime** | Live VTS Public API (`ws://127.0.0.1:8001`) using zero-dep raw RFC6455 client (`scripts/vts_api_client.py`) + `Player.log` check + live FPS + optional `VTubeStudioCam` visual inspection | `[CubismMoc] .moc3 consistency check passed.`; exact ArtMesh/param/mask/Physics3 counts; all expressions & stacked toggles activate; moving FPS steady at target (`~59–60 FPS` on 60Hz VTS) |

### Live VTS verification

For a focused test, use [live client motion and hair gravity](06_live_vts_motion.md). Check the installed assets and active mapping first. The bundled `verify` command performs a short load and input check. Test individual expressions, stacked toggles and motion recovery separately when reporting that coverage.

1. **Never use Node `undici` WebSocket with VTube Studio**: Node's built-in `WebSocket` negotiates `permessage-deflate`, which breaks VTS's `websocket-sharp` server on payloads `> 256` bytes. Always use a raw RFC6455 Python socket client **omitting `Sec-WebSocket-Extensions`** and replying to server Ping (`opcode 9`) frames with masked Pong (`opcode 10`).
2. **Preserve the running profile.** VTS can save the active profile on unload. For an intended update, [back up and reload selectively](06_live_vts_motion.md#reload-and-hand-back). Allow for the model-load cooldown, e.g. 2.3 seconds after unloading for a 2-second cooldown. Recheck the model ID and installed hashes.
3. **Capture a usable frame.** If authorized virtual output is already active, the helper `capture-cam` grabs only two frames. If those are black, let the stream warm up. For example, with FFmpeg 4.4 on Windows, use a fresh output path and confirm the final image contains the intended model. For motion comparisons retain a timestamped sequence.
   ```bash
   ffmpeg -nostdin -hide_banner -loglevel error -rtbufsize 256M -f dshow -i video="VTubeStudioCam" -vsync 0 -frames:v 16 -update 1 frame.png
   ```
   Preserve the original virtual output state. A VTS composite can come from a simulated tracking input.

---

## 7. Twelve VTS & `.moc3` Forensic Pitfalls (Pitfalls #49–#60)

| # | Symptom | Root Cause | Exact Fix |
| :---: | :--- | :--- | :--- |
| **49** | `csmHasMocConsistency: Data section is invalid.` in VTS while PurismCore passes | Violated official Core 5.0 header/padding/table layout (`DATA_BASE != 0x7C0`, unpadded `keyform_pos`, interleaved base/BS keyforms, missing color rows, or `0` instead of `-1` key-table offset) | Enforce all 5 binary invariants in Section 3 and verify directly with `Live2DCubismCore.dll` |
| **50** | Dark rectangular boxes around cuffs/sleeves and black vertical stripes on skirt pleats ONLY in live VTS | Exported Premultiplied Alpha (PMA) PNGs with black `(0,0,0,0)` transparent background; Unity Cubism SDK expects Straight Alpha + RGB bleed and double-premultiplies PMA | Export Straight Alpha (`premultipliedAlpha: false`) + 6-pass RGB dilation into `alpha == 0` pixels + `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true` in offline QA |
| **51** | Model loads fine in VTS, then moving mouse rips head off neck or snaps head randomly to `0°` | Bound only `ParamAngleX/Y` to `MousePositionX/Y` (body/roll frozen at `0°`) and/or ticked `UseBlinking: true` on head angles | Bind full coupled 9-axis Mouse-Follow preset (`Head + Body + Counter-Roll + Gaze + Brow`) and restrict `UseBlinking: true` strictly to `ParamEyeLOpen/ROpen` |
| **52** | Model shrinks to half size when leaning toward the camera in VTS | `ModelPositionMovement.Z > 0` fights `ParamBodyLeanZ`, and `FacePositionZ` sign is inverted (closer = more negative in VTS) | Set `ModelPositionMovement.Z = 0` and invert input range `[+10, -10] → [-0.8, +1.0]` |
| **53** | Model feels sluggish / laggy or drops to 23–40 FPS in VTS | Two stacked causes: (a) uniform `0.08 px` BlendShape pruning bloated `.moc3` to `25 MB` / `4.7 ms` CPU cache misses, and (b) `Smoothing: 14–22` created rubber-band mouse lag | Add native `D_Body_Roll`, apply tiered pruning (`0.25 px` face / `0.55 px` body → `~1.0 ms` CPU), lower mouse `Smoothing` to `4–11`, and restore the original virtual output state after QA |
| **54** | Model opens zoomed 2.2× into torso with head cropped off | Portrait `ppu = height/2` (`spanY = 2.0`) vs VTS full-body default `spanY = 1.4` | Calibrate `SavedModelPosition.Scale` (`~0.72` / VTS `size ≈ -81.5`) and verify with a live capture |
| **55** | Node `WebSocket` receives empty/corrupted frames from VTS `ws://127.0.0.1:8001` | Node `undici` negotiates `permessage-deflate`, incompatible with VTS `websocket-sharp` on payloads `>256 B` | Use zero-dep raw RFC6455 Python client (`scripts/vts_api_client.py`) without `permessage-deflate` |
| **56** | VTS drops WebSocket connection mid-test (`EOFError`) | Server sent WebSocket Ping (`opcode 9`) and client failed to reply with masked Pong (`opcode 10`) | Handle `opcode == 9` inside `_recv_text()` by immediately sending masked `opcode == 10` |
| **57** | Overwritten `.vtube.json` mysteriously reverts after reloading model | VTS auto-saves in-memory `.vtube.json` when unloading the active model | Unload (`modelID: ""`), sleep `2.3s` (respecting `APIError 153` cooldown), write files, then reload |
| **58** | VTS logs texture-resolution or hotkey-ID warnings on load | Textures placed in `textures/` instead of `<model>.4096/`, or non-GUID `ModelID`/`HotkeyID` strings | Use `<model>.2048/` or `<model>.4096/` folder and 32-hex `uuid5` GUIDs for `ModelID` and all `HotkeyID`s |
| **59** | Turning on a facial expression wipes out accessory hide toggles | Expression `.exp3.json` overwrote `ParamAccessoryHide` while accessory toggle also used `Overwrite`, or non-zero fade stepped across discrete selector blocks | Use `FadeInTime: 0` 4-value plateaus (`Overwrite`) for presets and `"Blend": "VTS_Add"` (`+1`/`+2`) for accessory toggles |
| **60** | Win32 `PrintWindow` / `gdigrab` fails with `error 5` when capturing VTS on second monitor | Non-interactive/sandboxed desktop session cannot BitBlt interactive desktop surface | Capture live 1080p frames through DirectShow `VTubeStudioCam` (`ffmpeg -rtbufsize 256M -f dshow -i video="VTubeStudioCam"`) |
