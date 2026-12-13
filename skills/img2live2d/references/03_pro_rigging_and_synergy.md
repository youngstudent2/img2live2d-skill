# Stage 4–5: Branchless WebGL2 Engine, 6 Pro 3D Pillars, Cubism-5 Primitives & Facial Synergy

Use the [tier plan](00_presets_and_spec_matrix.md) and `rig_spec.json` to select features and motion ranges. T1 starts with spherical eyelids. T2 adds the mouth grid, ARKit 52 and formant lip sync. T3 adds closed-loop IK, VBridger, Cubism 5 primitives, surface cages and metallic sheen. T4–T6 share angular limits. Higher detail comes from additional views, occlusion work and expression coordination. The full-body measurements below are examples.

## 1. Six Dedicated Branchless WebGL2 Shaders (ANGLE / Chromium Safety)

**CRITICAL GPU RULE**: On Windows Chromium / ANGLE (D3D11 backend), fragment shaders using `uniform int` mode branching (`if (uBlendMode == 1) ...`) can silently fail to emit fragments for high-index draw calls. Always compile **6 dedicated branchless WebGL2 programs**:

| Program | Blend State | Purpose |
| :--- | :--- | :--- |
| `normal` | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Standard premultiplied alpha ArtMesh layers + optional branchless `uEdgeFade` (`0.0` at rest) for local jawline softening on deep yaw |
| `metallic` (`FRAG_METALLIC`) | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Dynamic angle/physics-driven anisotropic specular sweep across hardware, gem, horn, chain, earring & crown-gloss layers (`aLocalUv` at location `2`; `uSpecParam = [phase, strength, tilt, warmth]`). **MUST have `strength = 0.0` at neutral rest (`0.00px` drift)**, and calibrate mid-tone bevel contrast so thin silver wings/chains preserve metallic facets instead of blowing out to flat white! |
| `multiply` | `gl.blendFuncSeparate(DST_COLOR, ZERO, ZERO, ONE)` | Inverse-projected dynamic cast shadows (`projectShadow`), upper-sclera veil, forehead hair shadow, brooding gloom overlay (`mix(vec3(1.0), tex.rgb * uTint, a)`) |
| `add` | `gl.blendFuncSeparate(ONE, ONE, ZERO, ONE)` | Iris glow ring, lower iris crescent, star sparkles, rim glints |
| `mask` | Stencil write (`colorMask(false)` + `REPLACE 1`) | GPU stencil clipping for `clipBy` (iris inside sclera, blush/gloom/teardrops inside face skin, cast shadows inside deformed receiver) and `inverseClipBy` |
| `wire` | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Color-coded CDT ArtMesh wireframe inspection mode |

- **Orthographic Rest + Perspective 3D Inspector**: Use exact `1:1` orthographic projection (`orthoMat4`) whenever `explode == 0 && orbitYaw == 0 && orbitPitch == 0` so neutral renders match `<master_image>` pixel-for-pixel. Switch seamlessly to `perspectiveMat4(fov=34°, dist=3.2709/zoom)` when orbiting or inspecting the 3D Exploded Layer Stack.
- **Empty-Mesh Filter**: Skip any layer whose `bbox` is `<= 4×4` before drawing triangles or wireframes (zero `(0,0)` orphan corner dots).

---

## 2. Structural Rig Architecture

- **Constrained Delaunay Triangulation (CDT) ArtMeshes**: Adaptively densify vertices on eyes, eyelids, mouth, and curved ribbons while keeping flat garments clean (`~25,000–45,000` triangles for 200–500 layers -> stable `60–160 FPS` in browser).
- **Barycentric Surface Pinning (32+ Pins)**: Pin badges, buttons, buckles, hairpins, horn rings, hanging charms, and ear piercings to `(tri, w0, w1, w2)` barycentric coordinates on their parent ArtMesh. Compute local deformed delta + tangent rotation so micro-hardware glides locked onto clothing, straps, and horns without floating or sliding.
- **V3 Dense Optical Flow 9-Axis Keyforms** (T4–T6): Compute Farneback dense optical flow from neutral `<master_image>` to the planned head views (4, 6 or 8). Use `yawL`, `yawR`, `pitchU`, `pitchD` as axial anchors and the extra views to refine diagonal turns. Sample smooth per-vertex `(dx, dy)` fields onto volumetric hair/horns and saturate with `Math.tanh` before blending.
- **Dual-Anchor Closed-Loop Arm IK & Behind-Head Hands** (for hands-behind-head / crossed-arm poses):
  - **Anchor 1 (shoulder)**: locked to upper torso (`evalCardiganBasePt`).
  - **Anchor 2 (wrist/palm)**: follow `100%` of head Roll on the stretched side + tight wrist weight `1 / (dWr² + 6500)` + cervical spine counter-lever (`-yaw * 16px`) + near-ear yaw clearance (`+dirSign * max(0, dirSign * yaw) * 28px`) so ears/earrings never crush into cuffs AND Roll never stretches palms by `100+ px`!
  - **Far-side hand occlusion.** Keep the wrist pinned to its cuff and taper foreshortening toward the fingers without flattening the palm. Let the face, hair and cuff occlude the hand through draw order and their painted silhouettes. A hand-local fade can erase an exposed wrist even when the geometry stays connected. Check both turns at intermediate angles and extremes. Probe the visible palm's alpha and the foreground layer at each overlap in the final render.

---

## 3. The 6 Pro VTuber 3D Perspective Pillars

### Pillar 1 — `EyeOpen × EyeSmile` 2×2 Spherical Eyelid Decoupling
- **Closure Mechanics**: `80%` upper lid presses down + `20%` lower lid lifts up, meeting at mid-low socket (`closeY = sclera_y0 + sclera_h * 0.68`).
- **Decoupled 2×2 Matrix**:
  - `EyeOpen=0, EyeSmile=0` (**Natural Flat Blink**): Real 4K `lash_upper_main` + `lash_outer_wing` descend smoothly with lush thickness (`flatComp = 0.85`), wrapping around the eyeball sphere (`sphereNeutralBow = 5.0 - pitch * 12.0`). `closed_smile_arc` opacity = `0.0`.
  - `EyeOpen=0, EyeSmile=1` (**Happy Smile Arc `^ ^`**): Smoothly crossfade to `closed_smile_arc` while hiding `lash_upper_main` & `lash_lower`.
  - **CRITICAL JS SPREAD TRAP**: Never put `eyeSmileL: 0, eyeSmileR: 0` inside a shared `neutral` preset object if downstream poses spread `{ ...neutral, eyeSmile: 1.0 }`! Otherwise `p.eyeSmileL` stays `0` instead of inheriting `eyeSmile: 1.0`.
- **Real-Skin Lid Reveal**: Keep `eyelidCoverOp = 0.0` so real 4K shaded `face_skin_base` + dynamic `face_forehead_shadow_mul` reveal cleanly behind shrinking sclera.

### Pillar 2 — 3-Layer Spherical Intra-Eye Depth & `0.64x` Shocked Pupil Shrink
- Assign distinct head-parallax Z-depths inside each eye:
  - Outermost corneal specular highlights (`highlight_*_jelly`): **`depth = 1.09`** (+ damped spring jelly physics)
  - Mid-depth iris (`iris_base`, `glow_ring`, `bottom_crescent`): **`depth = 1.01`** (+ horizontal spherical foreshortening `1 - |gazeX| * 0.14` at extreme gaze)
  - Deeply recessed pupil (`pupil_core`): **`depth = 0.95`** (unmistakable liquid-glass 3D depth parallax)
- **Shocked Pupil Shrink**: Drive `effPupilScale` down to `0.64x` (`pupil_core` scales `pow(0.64, 1.55)` + subtle fear micro-tremor) whenever `pupilScale < 1` OR `eyeOpen > 1.04`, exposing spotless white inpainted sclera around the shrunken iris.

### Pillar 3 — Cylindrical 3D Mouth, `3×3×3` Continuous Matrix & Pitch-Down Nose Clearance
- **Depth Separation**: Lips (`depth = 1.06`) protrude ahead of recessed cavity, teeth, fang, and tongue (`depth = 0.84`), with far-side horizontal shortening on yaw and anti-perspective pitch curvature.
- **Continuous Single-Cavity Morphing**: Morph ONE continuous cavity + modular upper teeth + fang + lower teeth + tongue smoothly across `MouthOpen (0..1)` × `MouthForm (-1 U/O ↔ 0 A ↔ +1 I/E)` × `MouthMood (-1 Pout ↔ 0 Neutral ↔ +1 Cat-Mouth :3)`.
- **Exact Screen-Y Sign Formula for `:3` (`ω`) Cat-Mouth vs. Sulky `努努嘴` Pout** (screen `+y` is **DOWN**, `-y` is **UP**!):
  ```js
  // Neutral centered at neutralForm (e.g. 0.25) -> 0.00px drift at rest!
  const catWaveY = catMouthW * (
    -11.5 * Math.exp(-u2 * 9.5)                                  // center pinches UP (-y)
    + 13.0 * Math.sin(Math.min(1, Math.abs(uMid)) * Math.PI) * (1.0 - 0.15 * u2) // twin cheeks dip DOWN (+y)
    - 11.5 * u2 * u2                                             // outer cat corners curl UP (-y)
  );
  const poutWaveY = poutMouthW * (19.5 * u2 - 9.0 * (1.0 - u2)); // pinched center up, corners downturned!
  ```
- **Synchronized Pitch-Down Nose + Mouth Clearance**: Whenever lifting `mouthPitchSphY` upward on deep Pitch-Down (`-38°`) to preserve V-chin margin, lift `face_nose_dot` in lockstep (`-dPitchDown * 16` + mild Pitch-Down yaw damping) so the nose tick never collides with the upper lip or fang on oblique corners!

- **Preset calibration.** Separate lip placement, cavity opening and jaw travel. Check whether puff and shrug already lift the lips or move the chin before adding offsets. Apply each expression’s calibrated mouth scale, offsets and jaw response in one shared step after selection. Check that [live inputs](12_live_speech.md) cannot select the same art while bypassing that step. See [same-pose measurements and switching tests](04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs).

### Pillar 4 — 4-Corner Oblique Sculpt & Cylindrical Forehead Bang Wrap
- Combine `yaw`, `pitch`, and `oblique = yaw * pitch` on `face_skin_base` with 3/4 far-cheek inward tuck and generous near-cheek roundness.
- **Prevent Temple Wedges & Detached Hair Wisps**:
  1. Keep `hime_lock_L/R` at true cheek-hugging cylindrical depth (`0.58 + 0.16 * tipW`) for `50px+` overlap over `face_skin_base`.
  2. Smooth all 5 front bangs onto a continuous **3D cylindrical forehead wrap** (`outer: 0.82..1.06`, `inner: 1.06..1.10`, `center: 1.10`) with generous `72px` strip overlap and `crown_cap` extending down to `58%` behind bang roots -> zero bald forehead tear even at `Yaw ±42°`.
  3. Foreshorten far-side eyebrows smoothly (`clamp(1 - yaw * sgn * 0.16, 0.80, 1.06)`).

#### Face-framing hair

1. **Trace the painted lock.** Isolate the temple, cheek and tip at rest and in the failing pose. A single curl can span a sidelock base, highlights, inner and outer bangs, and part of a braid. Mark matching points in the original drawing and bind them to each contributing mesh with barycentric coordinates. Separate the short cheek curl and the independent braid from the long strand.
2. **Share the bend.** Use distance along the same resting centerline from root to tip for every overlapping piece. Each cropped layer has a different local UV range. Pin the roots and hair clips to the head. Ease into the bend below the temple, rotate the width with the curve tangent and preserve the painted curl at the end. Blend only the portion of a neighboring strip that belongs to this strand. Limit inward swing near the eyes and cheek while allowing the outer side to hang freely.
3. **Separate drape from lag.** Hold a tilt with wind and impulses off. Apply world gravity once, using the actual combined head and body rotation. A second tilt target in the spring can cancel the bend. If the solver already supplies the full static bend, configure that chain with `gravityScale: 0` in `chain-physics.js` and pass `gravityMix: 0` to `skinPolyline`. If the chain supplies gravity, retain its tilt input. Then drive a damped chain from motion, with a responsive root and softer tip. Cap abrupt inputs, substep long frames and tune recovery on a turn followed by a hold. Keep frozen neutral identical.
4. **Check the mesh at reversals.** Inspect the worst triangles with `checkMeshJacobian` from `deformer-3d.js`. Long triangles across empty space can pull a tip back toward its root during fold repair. Subdivide painted spans where needed. Only prune a triangle if its entire atlas footprint, including the texture filter's sampling area, is transparent. Rebind affected pins if indices change. Check the neutral render and [repeat the motion](04_qa_pitfalls_and_cook_gates.md#e-hair-motion-regression).
5. **Trace the native export.** If the same turn looks different in VTS, inspect the baked roll keyforms and the physics destination of each overlapping mesh. Use the [native hair diagnosis](06_live_vts_motion.md#diagnose-and-repair) to distinguish a missing bend from excessive angular recoil.

### Pillar 5 — Split 3-Part Choker, Rigid-Cone Horns & Inverse-Projected Dynamic Cast Shadows (`projectShadow`)
- **Split 3-Part Choker**: Separate necklaces/chokers into **(1) elliptical leather band** (deep `+58px` U-arc on Pitch Down for clean chin clearance, flat on Pitch Up), **(2) locked upper ring** pinned directly onto the band, and **(3) free-swinging lower charm** driven by gravity pendulum—zero ring-to-charm tearing!
- **Volumetric Rigid-Cone Horns**: Weld horn roots & hair-ribbon knots strictly via barycentric `_evalCrownAnchor` on `hair_crown_cap` (`<= 4px` slip), drive horn rings via `evalPinJacobian`, and deform horns with **uniform volumetric rigid-cone scaling** (`coneScaleY = 1 - 0.12*up + 0.08*down`, zero nonlinear `tipPow` needle-collapse!).
- **Inverse-Projected Dynamic Cast Shadows (`projectShadow`)**:
  - A cast shadow texel at `(bx, by)` sits offset by `(dx, dy)` from its caster edge in atlas space. Deforming `(bx, by)` directly with the receiver's transform leaves a ghost shadow frozen on the leg/neck; deforming `(bx, by)` directly with the caster's transform still drifts because `(bx, by)` is NOT on the caster!
  - **Exact Formula**: Evaluate the **caster's** deformer at the inverse-projected caster point `(bx - dx, by - dy)`, then add `(dx, dy)` back (`projectShadow(casterFn, bx, by, dx, dy) = casterFn(bx - dx, by - dy) + (dx, dy)`), and GPU-clip (`clipBy`) strictly to the deformed **receiver** mesh (e.g., skirt cast shadow -> deformed thighs: cuts slip from `24.5px -> 0.078px`; chin cast shadow -> deformed neck: eliminates hard truncated shadow steps, slashing alpha edge jump `107 -> 1`!).

### Pillar 6 — Pitch-Coupled Cylindrical Torso & Posterior-Scapula Back Wings
- **Cylindrical Torso Z-Parallax**: Increasing Z-depth from inner to outer garments (`shirt 0.36 → collar/suspenders 0.60 → cardigan 0.86 → chest bow 1.20`) with Y-axis ribcage twist, Pitch Up chest expansion (`+2.6%`) / Pitch Down tuck (`-2.2%`), and waist lean.
- **Opposite Posterior-Scapula Back-Wing Perspective**: Wings attach *behind* the spine—Pitch Up dips roots & narrows span; Pitch Down lifts tips & widens spread, coupled symmetrically across L/R during `Back Lean` with pitch-velocity spring inertia.

---

## 4. Facial and motion synergy by tier

Follow `features.synergyChains`. T1 uses the first three chains, T2–T4 use five, T5 uses six and T6 uses all seven. Use only the tracking inputs enabled for this tier. Every chain must have **`0.000` offset at neutral rest**.

1. **Chain 1 — Brow → Mouth & Lid Tension**: `effMouthMood = clamp(mouthMood + browAvg * 0.92, -1, 1)` (raised brow shifts smirk toward `:3`; furrowed brow pulls toward `努努嘴` pout) + subtle `browLidDelta` when open (`rawOpen > 0.25`).
2. **Chain 2 — Mouth Smile → Auto EyeSmile, Apple Cheek, Blush & Nose**: Excess positive `mouthForm` above neutral + open smile lifts lower-lid cushion (`mouthAutoSmile`), puffs cheekbone apples (`squintY`), warms base blush gently (anchored to master restraint!), and nudges the nose dot upward (`-2.5px`).
3. **Chain 3 — Blink → Brow Dip & Elastic Rebound**: Closing eyelids dips brows softly (`+7.5px`); rapid opening triggers a damped spring `blinkBounce` on outer lash wings and corneal jelly highlights.
4. **Chain 4 — Gaze & Pitch → Brow Follow & `上目遣い`**: Vertical gaze drives brows (`+0.16` up / `+0.11` down) and upper lids (`+0.09` / `+0.22`); looking upward while pitching down amplifies coy `上目遣い`.
5. **Chain 5 — Commercial Emotion Kit + Alive Tracking**:
   - **Emotions (`喜·怒·哀·乐` + Shocked + Shy)**: `eye_*_sparkle_star`, `face_gloom_shadow_mul`, `eye_*_tear_pool` + high-contrast cel-shaded `eye_*_tear_drop` (periwinkle outline `RGB(56,92,190)` + warm-plum shadow + white caustic + broad `1.00` plateau fade), `0.64x` Shocked pupil shrink, Eye-Free Shy blush.
   - **ARKit 52 (T2–T6) and VBridger (T3–T6)**: Independent L/R `eyeBlink`, `browInnerUp/Down/OuterUp`, `cheekSquint/eyeSquint + mouthSmile → eyeSmileL/R`, `jawOpen`, `mouthFunnel/Pucker/Smile`, `eyeWide → pupilScale`, plus VBridger `mouthLeft/Right → mouthX`, `cheekPuff`, `tongueOut`, `mouthShrugUpper/Lower → mouthShrug`, and facial matrix `m[14]` → `bodyLeanZ`.
   - **[Live speech](12_live_speech.md)**. Use PCM RMS for opening and linear spectral power for vowel shape. Choose an FFT window for the current sample rate and compute bins with `Math.round(freqHz * fftSize / audioCtx.sampleRate)`. Check inner-lip closure against jaw motion. Blend concurrent inputs once.
6. **Chain 6 — Diagonal turns and occlusion (T5–T6)**. Coordinate eyelids, hair depth, jaw and collar coverage under combined yaw and pitch. Check consecutive frames on S11 for gaps, doubled ink or sudden changes in overlap.
7. **Chain 7 — Accessory follow-through (T6)**. Couple hair ornaments and garment attachments to their moving anchors. Let free ends lag and settle after a reversal. Check peak lag and recovery on S14.

---

## 5. Extreme-Amplitude Motion, Proportional `BodyLeanZ`, VBridger & Anti-Tear Defenses

To reproduce the archived example’s amplitude (`AngleX ±42°`, `AngleY ±38°`, `AngleZ ±38°`, `BodyX ±28°`, `BodyY ±22°`, `BodyZ ±24°`, `BodyLeanZ ±1.0`, `2.2×–2.8×` jelly springs) with **`0.00px` rest drift**:

1. **Tier-2 Clean Plates + `binary_fill_holes`**: Seal internal holes on clean torso/collar/garment plates so large `BodyZ`/`Roll` shifts never reveal colored hair shards through clothes.
2. **Smooth `Math.tanh` Saturation Clamp on Optical Flow**: Clamp `evalKeyform` inputs via `Math.tanh(yaw * 1.45) * 0.92` so `±25°` optical-flow fields never self-intersect at `±42°`.
3. **Dense High-Deformation CDT ArtMeshes**: Subdivide flexing surfaces (`face_skin 22×22`, `cardigan 16×20`, `shirt 16×18`, `neck 14×16`, `crown 16×14`, `bangs/hime 10×16`, `twintails 8×18`, `wings 16×12`, `arms 18×18`, `eyes/mouth 14×10`) within a `30k–45k` triangle budget (`60+ FPS`).
4. **Spherical-Limb Far-Feature Asymptotic Pull (`±42°` Yaw)**: Pair `0.50×` far-eye compression with inward limb pull (`-sgn * pow(max(0, yaw * sgn), 1.35) * k`) so no eye, lash, brow, or cheek sticker ever pokes outside the tucked far-cheek silhouette; tuck & fade far-side dangling earrings smoothly (`1 - smoothstep(0.36, 0.72, farTurn)`).
5. **Proportional `BodyLeanZ` (`-1.0 Back ↔ +1.0 Forward Close-Up`) — NEVER Create Bobblehead Distortion!**:
   - Never enlarge the head (`1.34×`) while shrinking the torso (`0.84×`). Advance the entire body proportionally: **`lowerLeanScale = 1.10×` → `torsoLeanScale = 1.15×` → `headLeanScale = 1.19×`** (head-to-torso relative lead **`<= 1.04×–1.08×`**).
   - Anchor head scaling at the **lower neck/collarbone base** (`headPivot.y + 0.005*H`) with modest downward headroom drop (`+0.032*H` torso, `+0.024*H` lower) so top ahoge stays framed without burying the neck/choker.
6. **Roll-Aligned Rigid Pins vs. Cheek-Clear Gravity Charms (`Roll ±38°`)**:
   - Rotate rigid pins (`hairpins`, `horn_rings`, `cardigan_pins`, `buttons`, `crest`) by full parent roll (`+totalHeadRoll` / `+bodyZRad * 0.65`).
   - Keep gravity charms near-vertical (`+0.12 * roll + swing`), giving the **upper-side** earring moderate outward carry (`+0.56 * roll` + outward X clearance) so it never hangs across the tilted cheek!
7. **Continuous Multi-Segment Chains & VBridger Micro-Expressions (`0.000` at Rest)**:
   - Unify dangling chains (e.g., 6-segment waist chain) into **ONE continuous mesh** with both endpoints locked to real belt/leather fasteners (`<= 0.40px` slip) and the catenary belly driven by pendulum physics!
   - `mouthX (-1..1)`: horizontal cylindrical shift + dimple follow; `cheekPuff (0..1)`: spherical lower-cheek swell (`fv ≈ 0.77`) + pursed mouth; `tongueOut (0..1)`: compact unclipped `mouth_tongue_blep` with soft root fade, auto-parted lips, and softened `mouth_lip_lower_line` (`1 - blepOp * 0.82`); `mouthShrug (-1..1)`: vertical lip/chin modulation.
   - For long hair, check [static drape and dynamic lag](#face-framing-hair) separately before changing damping.

---

## 6. 4-Corner Diagonal Oblique Stability, Painterly Smile & Studio HUD Ergonomics

1. **Optical Eye-Plane Center (NOT Bald Forehead Bbox Center!)**: Anchor vertical perspective scaling at `optCenterY ≈ mid(eye_L.cy, eye_R.cy)`, and cap upper-cranium Pitch-Down stretch (`vertK <= 0.015`, `crownScalpY <= -6px`) so crown height stays balanced (`<= 55%`) even under `LeanZ +1.0 + Pitch -38°`.
2. **Coherent Rigid-Cranium Parallax + Soft Diagonal Regularization**: Keep `face_skin_base` parallax high (`0.70`) relative to `eyes` (`0.96`), `mouth` (`0.98`), `nose` (`1.03`), `brows` (`0.99`), `bangs` (`0.86..0.96`), and `ears` (`0.62`); dampen stacked diagonal radius `r = hypot(yaw, pitch) > 1.0` via `diagScale = 1 / pow(r, 0.44)`; keep noisy V3 optical flow at `0.0` on symmetric face/eyes/brows/mouth/ears; lift bangs clear of rising lashes on both Pitch Up (`-14px`) and Pitch Down (`-20px`).
3. **Painterly Mid-Open Smile Envelope (`mOpen = 0.20–0.45`)**: Gate mouth width by `openWidthGate = 0.62 + 0.38 * smoothstep(0.08, 0.66, mOpen)`, cap `mouth_teeth_upper` height (`<= formScaleY * 0.68`) with proud fang (`0.96×`), keep cavity warm rose-crimson (`RGB ≈ 145, 56, 74`), and soften lower lip (`alpha <= 125`).
4. **Zero-Theft Multi-Piece Hairpin Extraction**: Isolate colored clips via single largest high-chroma connected component in strict spatial bounds; split `X` hairpins along **two angle-separated Hough line axes (`>= 35°` apart)**, pin BOTH rods to the exact line intersection `(ix, iy)` on the nearest bang mesh, and transform around shared `pin.cur`.
5. **Interactive Studio HUD Cursor Isolation & Smooth Preset Start Pacing**:
   - Track `pointerenter`/`pointerleave` on all HUD panels and clear `pointer.inside = false` on preset clicks so clicking bottom dock buttons NEVER injects `-29°` bottom-edge cursor pitch onto presets!
   - Ramp preset-click interpolation smoothly over the opening frames (`presetRate` ease-in) so clicking any Studio expression button glides organically instead of teleporting on frame 1.

---

## 7. Seamless Garment Joints & 3-Tier 2.5D Surface-Perspective Accessory Engine

1. **Unified Global Parent Coordinates (Never Slice Continuous Garments into Sub-Layer Rectangles!)**:
   - Keep continuous sleeves (`18×18`), outerwear flaps, wings, and hair strands unbroken; convert rib/fold sub-layers into soft-feathered `clipBy` overlays; drive ALL sibling groups from ONE shared parent coordinate frame (`vCard` on flaps, `span` on wings, `vSkirt` on skirt/pleats/lace with idle wave gated by `phys.time > 0.001`, shared `_base` `(y0, h)` on hair highlights & collar lace).
2. **Cross-Domain Blended Armpit/Shoulder Skinning Field**: Anchor shoulder joints directly on `evalCardiganBasePt(shBase)`, blend `arm_upper_sleeve` across the inner shoulder overlap band (`~225px`) into `evalCardiganBasePt` (`joinW: 0 → 1`), blend `~42%` of arm motion into the outer armpit corner of `cardigan_flap_main`, add a `22px` knit-on-knit alpha feather where sleeve solidly backs cardigan, and keep `arm_shoulder_cap_bleed` strictly inside cardigan occlusion with a `26px` distance-transform feather.
3. **Pure Zero-Contamination Accessory Extraction + Local Tone Harmonization**: Extract crests via strict high-chroma + `2px` bezel outline, buttons via local `HoughCircles` disks with `2px` radial AA feather, and tone-match NB3 pocket patches to the surrounding `8..28px` 4K fabric ring.
4. **3-Tier True 2.5D Surface-Perspective Accessory Engine (`surfaceCage` + `evalPinJacobian`)**:
   - **Tier 1 — Per-Vertex Surface Cage (`surfaceCage`)** *(badges, crests, buttons, thigh garters)*: Map every child vertex to its parent triangle `(tri, w0, w1)` (`|denom| >= 25`) at compile time; evaluate exact `bx + (cur - base)` at runtime (`0.0000px` neutral drift, `< 0.1%` 2.5D bend/foreshortening error!).
   - **Tier 2 — Exact 2×2 Parent-Triangle Jacobian `J`** *(straight rigid props: `X` hairpins, bat clip, brooch, horn rings)*: Solve `J = [P1'-P0', P2'-P0'] * [P1-P0, P2-P0]^-1` (`evalPinJacobian`), gently clamp `(sx, sy)`, and map `q' = cur + J * (q - base)` — preserves straight metal bars while inheriting full 2.5D perspective!
   - **Tier 3 — Jacobian Perspective + Gravity Pendulum** *(chains, earrings, hanging charms)*: Lock upper attachment (`v <= 0.35`) to `J` or inherit `(sx, sy)` from `J` while driving dangling lower segments with gravity pendulum physics.

---

## 8. Mid-Socket Wink / Smile Closure & Smooth Spherical 9-Axis Craft

1. **Dynamic Mid-Socket Smile Arcs (`0px` Crossfade Teleport + Decoupled L/R `eyeSmile`)**:
   - Compute drop dynamically from actual geometry (`autoNeedDrop = max(0, sclMidY - arcCenterY)`) so BOTH top-pinned generative arcs and naturally placed reference-baked arcs land identically on the eye-socket midline (`crossfadeJump < 8px`)!
   - Decouple `eyeSmileL` and `eyeSmileR` independently in presets (`wink`, `blep`) so the open eye stays wide (`eyeSmile ≈ 0.14`) while only the winking eye curves (`eyeSmile ≈ 0.88`) with a relaxed brow (`browY ≈ -0.08`).
   - Scrub stylized eyeliner wings baked onto `hime_lock_L/R` via edge-safe Telea inpainting (pre-fill transparent exterior with local median hair RGB first!) and draw live `lash_outer_wing` & `closed_smile_arc` above cleaned side hair and behind front bangs.
   - Keep `moodLipY` synchronized across `mouth_cavity_mask`, `mouth_lip_upper_line`, `mouth_lip_upper_skin_mask`, `mouth_teeth_upper`, and `mouth_fang_yaeba`.
2. **Smooth Spherical 9-Axis Feel (Elliptical Head-Neck Arc + SO(3) Triple Diagonal Shear + 3/4 Anatomy)**:
   - **Elliptical Head-Neck Arc**: Couple `(dYaw, dPitch)` into a parabolic orbital arc (`headArcX`, `headArcY` with `+dYaw²` dip) shared smoothly across skull, hidden upper neck, choker (`~22%`), and behind-head wrists.
   - **SO(3) Triple Diagonal Shear (`diagYP = dYaw * dPitch`)**: Strictly `0` on pure X, pure Y, and rest; applied across **Tier 1** head shell, **Tier 2** facial features, and **Tier 3** open-mouth frame + recessed oral cavity (lower teeth & tongue).
   - **3/4 Profile S-Curve & Pitch Anatomy**: Sculpt far cheek with soft anime S-curve; compress far eye `~0.56–0.60×` with subtle inward tilt (`~0.055 rad`); project brow ridge proud of inner eye corner; lead nose toward far inner eye corner; compress/roll upper forehead (`fv < 0.44`) backward on Pitch Up synced with `hair_crown_cap`; move ears strictly opposite facial features on Pitch; dissolve ONLY the near-side ear-to-neck jawline segment (`v ∈ [0.34..0.84]`) via branchless `uEdgeFade` in `FRAG_NORMAL`.

---

## 9. Cubism-5 Reusable Engine Primitives & Reference-Baked Expressions

Compose the **5 portable, zero-drift (`0.000000px` at rest) engine primitives** bundled under `scripts/`:

1. **Cubism-5.1 3D Surface Projection Deformer + `WarpDeformer2D` + Positive-Jacobian Guard (`scripts/deformer-3d.js`)**:
   - Models a smooth $C^1$ bilaterally symmetric 3D anime cranial + plump-cheek + sloping V-chin heightfield `evalSurfaceZ(px, py, layerDepth)` rotated via real SO(3) $R_y(\text{yaw}) R_x(\text{pitch})$ and projected with normalized perspective `s = (D - z0) / (D - zRot)` (`0.000000px` identity at rest).
   - Automatically drives **Pitch-Down V-chin tapering across ALL expressions** (cross-dampened on extreme stacked `Yaw × Pitch` corners!) and **Pitch-Up forehead rollback** (`foreheadRollback`), plus `WarpDeformer2D`, `synthesizeCorners(...)`, and `checkMeshJacobian` / `guardPositiveJacobian` (skipping rest-space collinear CDT rim slivers `< 0.5 px²` while repairing any real inverted triangle `det(J) <= 0`).
2. **Cubism-5.0 BlendShape + Dynamic `drawOrder` Controller (`scripts/blendshape-order.js`)**:
   - Maps deterministic `baseOrder` onto `[0, 1000]`, evaluates declarative `drawOrder` & `blendshape` rules per frame, and stable-sorts `drawList` (`0`-change identity at rest).
   - Drives 3/4 dynamic occlusion flips (far ears, piercings, earrings, `side_braid` tucking behind `face_skin_base` as `|dYaw|` rises) and routes reference-baked expressions. During preset playback, mute the modular mouth when painted mouth art takes over. Use one continuous mouth for ordinary speech. Aperture alone cannot distinguish speech from laughter. When a supported control requests a laugh, use the same calibration as the expression button.
3. **Declarative Cubism Mesh Glue (`scripts/mesh-glue.js`)**:
   - Declarative `glue({ layerA, layerB, seamBandPx, weightCurve, mode, strength })` precomputing rest-space closest-triangle barycentric correspondences and applying symmetric Jacobi displacement blending (`0.000000px` rest drift, `> 90%` seam-slip reduction).
4. **Declarative Chain Physics & Capsule Colliders (`scripts/chain-physics.js`)**:
   - Multi-link pendulum chains (`DeclarativeChainPhysics`) with exact pre-collision arc-length preservation (`< 1e-14 px` drift) and $C^1$ `CapsuleCollider2D` cheek/shoulder repulsion.
5. **Reference-to-BlendShape Expression Baking + Multi-Band Laplacian/Poisson Blending (`scripts/asset_tools.py`)**:
   - Generate `1:1` head-ROI expression plates + earless plump-cheek base strictly anchored to `<master_image>` style, Sobel-align at `1.0x`, extract mouths **strictly inside an eroded inside-face mask clamped `>= 28px` above `chin_apex`** (zero neck/choker bleed!), transfer visible 4K master skin via **5-level Burt-Adelson Laplacian pyramid blending** (`asset_tools.py laplacian`) protecting extracted nose tip+highlight, and expose Studio **Dev Inspector** controls (closed by default & hidden in `?cook=1` / `cleanHud`) with live click-to-inspect **Pixel Attribution (`scripts/pixel-inspector.js`)**.
