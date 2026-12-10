# Stage 4–5: Branchless WebGL2 Engine, 6 Pro 3D Pillars & 5-Chain Facial Synergy

## 1. Six Dedicated Branchless WebGL2 Shaders (ANGLE / Chromium Safety)

**CRITICAL GPU RULE**: On Windows Chromium / ANGLE (D3D11 backend), fragment shaders using `uniform int` mode branching (`if (uBlendMode == 1) ...`) can silently fail to emit fragments for high-index draw calls. Always compile **6 dedicated branchless WebGL2 programs**:

| Program | Blend State | Purpose |
| :--- | :--- | :--- |
| `normal` | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Standard premultiplied alpha ArtMesh layers |
| `metallic` (`FRAG_METALLIC`) | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Dynamic angle/physics-driven anisotropic specular sweep across 30+ hardware, gem, horn, chain, earring & crown-gloss layers (`aLocalUv` bound at attribute location `2`; `uSpecParam = [phase, strength, tilt, warmth]`). **MUST have `strength = 0.0` at neutral rest (`0.00px` drift)!** |
| `multiply` | `gl.blendFuncSeparate(DST_COLOR, ZERO, ZERO, ONE)` | Caster-coupled contact shadows, upper-sclera veil, forehead hair shadow, brooding gloom overlay (`mix(vec3(1.0), tex.rgb * uTint, a)`) |
| `add` | `gl.blendFuncSeparate(ONE, ONE, ZERO, ONE)` | Iris glow ring, lower iris crescent, star sparkles, rim glints |
| `mask` | Stencil write (`colorMask(false)` + `REPLACE 1`) | GPU stencil clipping for `clipBy` (iris inside sclera, blush/gloom/teardrops inside face skin, cast shadows inside dilated receiver) and `inverseClipBy` |
| `wire` | `gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA)` | Color-coded CDT ArtMesh wireframe inspection mode |

- **Orthographic Rest + Perspective 3D Inspector**: Use exact `1:1` orthographic projection (`orthoMat4`) whenever `explode == 0 && orbitYaw == 0 && orbitPitch == 0` so neutral renders match `<master_image>` pixel-for-pixel with zero perspective magnification. Seamlessly switch to `perspectiveMat4(fov=34°, dist=3.2709/zoom)` when orbiting or inspecting the 3D Exploded Layer Stack.
- **Empty-Mesh Filter**: Skip any layer whose `bbox` is `<= 4×4` before drawing triangles or wireframes (zero `(0,0)` orphan corner dots).

---

## 2. Structural Rig Architecture

- **Constrained Delaunay Triangulation (CDT) ArtMeshes**: Adaptively densify vertices on eyes, eyelids, mouth, and curved ribbons while keeping flat garments clean (`~25,000–45,000` triangles for 200–500 layers -> stable `60–160 FPS` in browser).
- **Barycentric Surface Pinning (32+ Pins)**: Pin badges, buttons, buckles, hairpins, horn rings, hanging heart charms, and ear piercings to `(tri, w0, w1, w2)` barycentric coordinates on their parent ArtMesh. Compute local deformed delta + tangent rotation so micro-hardware glides locked onto knitwear, straps, and horns without floating or sliding!
- **V3 Dense Optical Flow 9-Axis Keyforms**: Compute Farneback dense optical flow between neutral `<master_image>` and the 4 NB3 multi-view head plates (`yawL`, `yawR`, `pitchU`, `pitchD`), sample smooth per-vertex `(dx, dy)` fields onto head/face/hair meshes, and blend bilinearly by `(angleX, angleY) * keyformWeight`.
- **Dual-Anchor Closed-Loop Arm IK** (for hands-behind-head / crossed-arm poses):
  - Anchor 1 (shoulder): locked to upper torso (`zDepth = 0.72`).
  - Anchor 2 (wrist/palm): `88%` head cranium follow + `12%` torso follow + **cervical spine counter-lever (`-yaw * 16px`)** + **near-ear yaw clearance (`+dirSign * max(0, dirSign * yaw) * 28px`)** so ears and hanging earrings never crush into sleeve cuffs at `±28°` yaw!
  - Analytical 2-bone elbow flex cushions naturally with head turn, pitch, and breathing.

---

## 3. The 6 Pro VTuber 3D Perspective Pillars

### Pillar 1 — `EyeOpen × EyeSmile` 2×2 Spherical Eyelid Decoupling
- **Closure Mechanics**: `80%` upper lid presses down + `20%` lower lid lifts up, meeting at mid-low socket (`closeY = sclera_y0 + sclera_h * 0.68`).
- **Decoupled 2×2 Matrix**:
  - `EyeOpen=0, EyeSmile=0` (**Natural Flat Blink**): Real 4K `lash_upper_main` + `lash_outer_wing` descend smoothly with lush thickness (`flatComp = 0.85`), wrapping around the eyeball sphere (`sphereNeutralBow = 5.0 - pitch * 12.0` -> gently cupped downward on Pitch Down, flatter on Pitch Up!). `closed_smile_arc` opacity = `0.0`.
  - `EyeOpen=0, EyeSmile=1` (**Happy Smile Arc `^ ^`**): Smoothly crossfade to `closed_smile_arc` (`^ ^`) while hiding `lash_upper_main` & `lash_lower`.
  - **CRITICAL JS SPREAD TRAP**: Never put `eyeSmileL: 0, eyeSmileR: 0` inside a shared `neutral` preset object if downstream poses spread `{ ...neutral, eyeSmile: 1.0 }`! Otherwise `p.eyeSmileL` stays `0` instead of inheriting `eyeSmile: 1.0`.
- **Real-Skin Lid Reveal**: Keep `eyelidCoverOp = 0.0` so real 4K shaded `face_skin_base` + dynamic `face_forehead_shadow_mul` cleanly reveal behind the shrinking sclera.

### Pillar 2 — 3-Layer Spherical Intra-Eye Depth & `0.64x` Shocked Pupil Shrink
- Assign distinct head-parallax Z-depths inside each eye:
  - Outermost convex corneal specular highlights (`highlight_*_jelly`): **`depth = 1.09`** (plus damped spring jelly physics!)
  - Mid-depth iris (`iris_base`, `glow_ring`, `bottom_crescent`): **`depth = 1.01`** (+ horizontal spherical foreshortening `1 - |gazeX| * 0.14` at extreme gaze!)
  - Deeply recessed pupil (`pupil_core`): **`depth = 0.95`** (creates unmistakable liquid-glass 3D parallax!)
- **Shocked Pupil Shrink**: Drive `effPupilScale` down to `0.64x` (with `pupil_core` scaling `pow(0.64, 1.55)` and subtle high-frequency fear micro-tremor) whenever `pupilScale < 1` OR `eyeOpen > 1.04`, exposing spotless white inpainted sclera around the shrunken iris!

### Pillar 3 — Cylindrical 3D Mouth & `3×3×3` Continuous Single-Cavity Matrix
- **Depth Separation**: Lips (`depth = 1.06`) protrude ahead of recessed cavity, teeth, fang, and tongue (`depth = 0.84`), with far-side horizontal shortening on yaw and anti-perspective pitch curvature.
- **Continuous Single-Cavity Morphing** (Zero Discrete 4-Texture Jump-Cuts!): Morph ONE continuous cavity + modular upper teeth + iconic fang + lower teeth + tongue continuously across `MouthOpen (0..1)` × `MouthForm (-1 U/O ↔ 0 A ↔ +1 I/E)` × `MouthMood (-1 Pout ↔ 0 Neutral ↔ +1 Cat-Mouth :3)`.
- **Exact Screen-Y Sign Formula for `:3` (`ω`) Cat-Mouth vs Sulky `努努嘴` Pout** (remember screen `+y` is **DOWN**, `-y` is **UP**!):
  ```js
  // Neutral centered at neutralForm (e.g. 0.25) -> 0.00px drift at rest!
  const catWaveY = catMouthW * (
    -11.5 * Math.exp(-u2 * 9.5)                                  // center pinches UP (-y)
    + 13.0 * Math.sin(Math.min(1, Math.abs(uMid)) * Math.PI) * (1.0 - 0.15 * u2) // twin cheeks dip DOWN (+y)
    - 11.5 * u2 * u2                                             // outer cat corners curl UP (-y)
  );
  const poutWaveY = poutMouthW * (19.5 * u2 - 9.0 * (1.0 - u2)); // pinched center up, corners downturned!
  ```

### Pillar 4 — 4-Corner Oblique Sculpt & Cylindrical Forehead Bang Wrap
- Combine `yaw`, `pitch`, and `oblique = yaw * pitch` on `face_skin_base` (`depth = 0.45`) with true 3/4 far-cheek inward tuck (`-56px`) and near-cheek roundness (`+16px`).
- **Prevent Temple Wedges & Detached Hair Wisps at `Yaw ±24°..28°`**:
  1. Keep `hime_lock_L/R` at true **cheek-hugging cylindrical depth (`0.58 + 0.16 * tipW`)** (guarantees `50px+` overlap margin over `face_skin_base 0.45`!) instead of floating at `0.96`.
  2. Taper the 5 front bangs across a **3D cylindrical forehead wrap**:
     - `bang_outer_L`: `0.62 → 0.98` (left-to-right `u`)
     - `bang_inner_L/R`: `1.02`
     - `bang_center_main`: `1.12`
     - `bang_outer_R`: `0.98 → 0.62` (left-to-right `u`)
     - *Why*: Eliminates the `0.57` depth cliff between `bang_outer_R` (`1.15`) and `hime_lock_R` (`0.58`), completely preventing detached floating hair slivers next to the far eyebrow on `Yaw +24°`!
  3. Apply smooth far-side eyebrow horizontal foreshortening (`clamp(1 - yaw * sgn * 0.16, 0.80, 1.06)`) so the outer brow tail tucks cleanly without pinching.

### Pillar 5 — 3D Choker, Nonlinear Horn Pitch Volume & Caster-Coupled Shadows
- **3D Elliptical Choker**: Deep downward U-arc on Pitch Down (clean chin clearance!), flat straight band on Pitch Up.
- **Nonlinear Horn/Ring/Crown Pitch**: Horns tilt & foreshorten nonlinearly with tip/root Z-depth separation (`horn_ring` ellipses squash & tilt proportionally; hanging heart charms stay gravity-vertical via damped pendulum).
- **100% Caster-Coupled Dynamic Multiply Shadows**: Deform EVERY shadow layer (`face_forehead_shadow_mul`, `neck_shadow_chin_mul`, `shirt_shadow_*`, `wing_*_shadow_mul`, `thigh_shadow_skirt_mul`) using the **EXACT transform of its shadow caster** (e.g. per-bang sway stops on forehead shadow, `mapArmPt` on wing shadow, bow physics on shirt shadow), while GPU-clipping (`clipBy`) to the receiver mesh with a `28–30px` dilated shadow mask!

### Pillar 6 — Pitch-Coupled Cylindrical Torso & Posterior-Scapula Back Wings
- **Cylindrical Torso Z-Parallax**: Assign increasing Z-depth from inner to outer garments (`shirt 0.36 → collar/suspenders 0.60 → cardigan 0.86 → chest bow 1.20`) with Y-axis ribcage twist, Pitch Up chest expansion (`+2.6%`) / Pitch Down tuck (`-2.2%`), and waist lean.
- **Opposite Posterior-Scapula Back-Wing Perspective**: Wings attach *behind* the spine—so Pitch Up dips wing roots down & narrows span, while Pitch Down lifts wing tips high & widens spread, coupled with pitch-velocity spring inertia!

---

## 4. Unified 5-Chain Facial Synergy Bus (Zero-Drift at Neutral Rest!)

Inspired by commercial Live2D rigging craft (e.g. *BV1tjn66jEub*), wire all 5 cross-feature synergy chains so every facial movement feels alive—while mathematically guaranteeing **`0.000` offset at neutral rest**:

1. **Chain 1 — Brow → Mouth & Lid Tension**: `effMouthMood = clamp(mouthMood + browAvg * 0.92, -1, 1)` (raised brow organically shifts smirk into `:3` cat-mouth; furrowed brow pulls into sulky `努努嘴` pout) + subtle `browLidDelta` when eyes are open (`rawOpen > 0.25`).
2. **Chain 2 — Mouth Smile → Auto EyeSmile, Apple Cheek, Blush & Nose**: Excess positive `mouthForm` above neutral (`max(0, mForm - 0.30)`) + open smile lifts lower-lid cushion (`mouthAutoSmile`), puffs cheekbone apples upward (`squintY`), warms base blush opacity, and nudges the nose dot upward (`-2.5px`).
3. **Chain 3 — Blink → Brow Dip & Elastic Rebound**: Closing eyelids dips brows softly via orbicularis oculi (`+7.5px`), and rapid opening triggers a damped spring `blinkBounce` rebound on outer lash wings and corneal jelly highlights!
4. **Chain 4 — Gaze & Pitch → Brow Follow & `上目遣い`**: Vertical gaze moves brows (`+0.16` up / `+0.11` down) and upper lids (`+0.09` / `+0.22`); looking upward while pitching head down (`pitch < 0 && gazeY > 0.2`) amplifies coy `上目遣い` brow & lid lift.
5. **Chain 5 — Commercial Emotion Kit + Alive Tracking**:
   - **Emotions (`喜·怒·哀·乐` + Shocked + Shy)**: `eye_*_sparkle_star` (Joy), `face_gloom_shadow_mul` vertical anime streaks (Angry/Shock), `eye_*_tear_pool` + high-contrast cel-shaded `eye_*_tear_drop` (bold periwinkle outline `RGB(56,92,190)` + warm-plum cast shadow `RGB(152,90,118)` + pure white caustic + broad plateau fade curve `smoothstep(0,0.14,p)*(1-smoothstep(0.78,1,p))` so droplets stay unmistakably visible on pale cheek skin!), `0.64x` Shocked pupil shrink, Eye-Free Shy apple blush.
   - **Full ARKit 52 + VBridger Webcam Binding**: Bind independent L/R `eyeBlink`, `browInnerUp/Down/OuterUp`, `cheekSquint/eyeSquint + mouthSmile → eyeSmileL/R`, `jawOpen`, `mouthFunnel/Pucker/Smile`, `eyeWide → pupilScale` shock trigger, PLUS VBridger `mouthLeft/mouthRight → mouthX`, `cheekPuff`, `tongueOut`, `mouthShrugUpper/Lower → mouthShrug`, and facial transformation matrix Z translation `m[14]` → `bodyLeanZ`.
   - **`sampleRate`-Aware Formant Mic Lip-Sync**: Use `fftSize = 2048` and compute exact bin indices `Math.round(freqHz * fftSize / audioCtx.sampleRate)` (NEVER hardcode `44100 Hz` bin offsets!), separating F1 (`300–950 Hz`) and F2 (`950–2800 Hz`) bands with an RMS noise gate and sticky vowel release so speech transitions smoothly between `U/O ↔ A ↔ I/E`.

---

## 5. Extreme-Amplitude Motion, `BodyLeanZ` Close-Up Perspective, VBridger & The 8 Anti-Tear Defenses

To achieve flagship commercial VTuber liveliness (`AngleX ±42°`, `AngleY ±38°`, `AngleZ ±38°` at true `1.0×` rotation, `BodyX ±28°`, `BodyY ±22°`, `BodyZ ±24°` S-curve contrapposto, `BodyLeanZ` forward close-up lean, and `2.2×–2.8×` jelly spring physics) **without tearing, folding, or losing `0.00px` neutral rest parity**, enforce all **8 Anti-Tear Defenses**:

1. **Tier-2 Deep Generative Occlusion Plates + Hole Sealing**: Integrate clean bare under-layers beneath chokers, badges, buttons, belts, chains, waist bows, tail bows, horns, hairpins, and ears, AND run `ndimage.binary_fill_holes` on torso/blouse clean plates so large `BodyZ`/`Roll` shifts never expose transparent garment cutouts or ghost accessory outlines.
2. **Smooth `Math.tanh` Saturation Clamp on V3 Optical-Flow Keyforms**: Optical-flow fields computed from `±25°` multiviews will self-intersect if extrapolated linearly to `±42°`. Clamp `evalKeyform` inputs via `kfYaw = Math.tanh(yaw * 1.45) * 0.92`, `kfPitch = Math.tanh(pitch * 1.45) * 0.92`, letting analytical 3D spherical math carry `25° → 42°` cleanly.
3. **Dense High-Deformation CDT ArtMeshes**: Increase grid subdivisions on core flexing surfaces (`face_skin 22×22`, `cardigan 16×20`, `shirt 16×18`, `neck 14×16`, `crown 16×14`, `bangs/hime 10×16`, `twintails 8×18`, `wings 16×12`, `arms 16×16`, `eyes/mouth 14×10`) while keeping total budget ~`30k–45k` tris for smooth `60+ FPS`.
4. **Spherical-Limb Far-Feature Asymptotic Compression & Pull (`±42°` Yaw)**: On a 3D sphere of radius `R`, the far eye, far brow, far outer lash wing, and far cheek sticker approach the limb (`sin(θ0 + α)`) at less than half the nose's horizontal travel. Pair `0.50×` far-eye compression with an inward limb pull (`-sgn * pow(max(0, yaw * sgn), 1.35) * k`) so no eye, lash, brow, or sticker ever pokes outside the tucked `-96px` far-cheek silhouette!
5. **Proportional `BodyLeanZ` (`-1.0 Back ↔ +1.0 Forward Close-Up Lean`) — NEVER Create Bobblehead Distortion!**:
   - **CRITICAL RULE**: NEVER enlarge the head (`1.34×`) while simultaneously shrinking the torso (`0.84×`) — that yields a grotesque `1.60×` bobblehead ratio, crushes raised arms/shoulders, and buries the neck/choker!
   - Instead, advance the **entire body proportionally toward the camera** with only a gentle, realistic front-to-back perspective gradient: **`lowerLeanScale = 1.10×` → `torsoLeanScale = 1.15×` → `headLeanScale = 1.19×`** (head-to-torso relative lead strictly **`<= 1.04×–1.08×`**!).
   - Anchor head scaling around the **lower neck/collarbone base** (`headPivot.y + 0.005*H`), NOT above the chin, so neck & choker stay cleanly separated even when combining `LeanZ +1.0` with steep `Pitch Down`.
   - Use a modest downward headroom drop (`leanPos * 0.032*H` torso, `0.024*H` lower body) so top ahoge/horns stay cleanly inside frame without collapsing the waist/torso, and scale pinned accessories strictly by their owning tier (`headLeanScale` / `torsoLeanScale` / `lowerLeanScale`).
6. **Roll-Aligned Rigid Surface Pins vs. Cheek-Clear Gravity Charms (`Roll ±38°`)**:
   - Because surface-pinned child meshes `(bx + pin.dx, by + pin.dy)` start world-vertical (`0 rad`), **rigid** pins (`hairpins`, `horn_silver_rings`, `cardigan_pins`, `buttons`, `crest`) MUST rotate by the parent's full roll (`+totalHeadRoll` or `+bodyZRad * 0.6..0.72`).
   - **Gravity charms** (`earrings`, `horn_heart_charms`, `waist_chain` 6-segment catenary) stay near-vertical (`+0.12 * roll + springSwing`), EXCEPT on extreme `Roll ±34°` give the **upper-side** earring moderate outward carry (`0.56 * roll` + outward X clearance) so it never hangs inward across the tilted cheek!
7. **Continuous Forehead Bang Depth & Deep `+58px` 3D Choker U-Arc**:
   - Keep adjacent front bangs within `<= 0.06` depth delta (`outer: 0.82..1.06`, `inner: 1.06..1.10`, `center: 1.10`) with generous `72px` strip overlap and `crown_cap` extending down to `58%` behind bang roots -> zero bald forehead tear even at `Yaw +40°`.
   - Drop `choker_band` in a deep elliptical U-arc (`+58px` center drop on Pitch Down + Forward Lean) while purging any behind-chin dark outline from `neck_cylinder_bleed` (dilate face occlusion `>= 18px` before 4K RGB lift!).
8. **VBridger Micro-Expressions (`mouthX`, `cheekPuff`, `tongueOut`, `mouthShrug`) — Strictly `0.000` at Rest**:
   - **`mouthX (-1..1)`**: Horizontal cylindrical mouth shift (damped near far cheek at high yaw) + subtle lower-cheek dimple follow.
   - **`cheekPuff (0..1)`**: Smooth spherical lower-cheek inflation (`+54px` radial Gaussian swell around `fv ≈ 0.77`), pursed narrower closed mouth, and warm blush boost.
   - **`tongueOut (0..1)`**: Dedicated unclipped `mouth_tongue_blep` + wet `add` highlight anchored cleanly inside the upper mouth with a soft root fade (`root_fade`), auto-parting the lips (`effMOpen = max(mOpen, tongueOut * 0.44)`), and softening `mouth_lip_lower_line` opacity (`1 - blepOp * 0.82`) so the petite coral tongue emerges seamlessly over the lower lip well above the chin/choker!
   - **`mouthShrug (-1..1)`**: Vertical lip/chin shrug & arch modulation.
   - **Jelly Secondary Physics (`2.2×–2.8×`)**: Soften spring damping (`d = 3.4–4.6`) with `Math.tanh` impulse capping + smooth gravity relaxation (`-totalHeadRoll * 0.42 * v`) along long twintails so dramatic snaps drape fluidly without rigid horizontal shelves.

---

## 6. 4-Corner Diagonal Oblique Stability, Painterly Mid-Open Mouth & HUD Cursor Isolation

Single-axis `Yaw` or `Pitch` tests routinely hide bugs that explode when a user drags the cursor into a **4-corner diagonal (`Yaw ±38° + Pitch ±34° + Roll ∓20°`)** or combines **`BodyLeanZ + Pitch Down + Mid-Open Smile`**:

1. **Optical Eye-Plane Center (NOT Bald Forehead Bbox Center!)**:
   - `face_skin_base` extends high above the bangs (`0%–100%`), so its naive bbox vertical midpoint sits way up on the forehead! Vertical perspective scaling (`ly * (1 + pitch * vertSign * k)`) around a forehead midpoint stretches the chin downward on Pitch Up and inflates the upper crown to `>60%` of total head height on Pitch Down.
   - Always anchor `xformHead` vertical scaling at the **true eye/nose optical plane** (`optCenterY ≈ mid(eye_L.cy, eye_R.cy)`), and cap upper-cranium Pitch-Down stretch (`vertK <= 0.015` when `pitch < 0 && ly < 0`, `crownScalpY <= -6px`) so crown height stays balanced at `~50–55%` even under `LeanZ +1.0 + Pitch -34°`.
2. **Coherent Rigid-Cranium Parallax + Soft Diagonal Radius Regularization + Zero Optical-Flow Shear on Facial Features**:
   - Keep `face_skin_base` parallax high (`0.70`) relative to `eyes` (`0.96`), `mouth` (`0.98`), `nose` (`1.03`), `brows` (`0.99`), `bangs` (`0.86..0.96`), and `ears` (`0.62`), so the whole skull sweeps dramatically while relative eye-to-face displacement stays strictly within realistic `~25–35px` anatomical bounds (never `75–85px`!).
   - Apply circular diagonal damping when `r = hypot(yaw, pitch) > 1.0` (`diagScale = 1 / pow(r, 0.44)`), remove parallelogram `yaw * pitch` Y-shear on `xformHead` & `evalFaceSculpt`, and **set noisy V3 optical-flow `evalKeyform` to `0.0` on symmetric face/eyes/brows/mouth/ears** (keep gentle diagonally-normalized `0.12–0.18` flow only on volumetric hair/horns, clamping bang `kdy <= 0` during Pitch Up so bangs never drop onto rising eyes!).
   - Lift bangs smoothly on both Pitch Up (`-14px`) and Pitch Down (`-20px`) for clear eye lashes, tuck the near ear gently *inward* (`-4px`, never outward!), carve baked inner-ear stubs along true cheek curves with `+50px` hidden inner ear roots, and harmonize occluded bang-tip/eye-socket skin on `face_skin_base` via multi-scale Gaussian diffusion so Pitch Up never reveals baked "under-eye wrinkle" seams.
3. **Painterly Mid-Open Smile Envelope (`mOpen = 0.20–0.45`)**:
   - Gate mouth width smoothly by aperture (`openWidthGate = 0.62 + 0.38 * smoothstep(0.08, 0.66, mOpen)`) so slight smiles stay petite (`~1.8:1` curved crescent) instead of stretching to full `Vowel I` width.
   - Strictly couple `mouth_teeth_upper` height (`<= formScaleY * 0.68`) & `mouth_lip_upper_line` (`<= formScaleY * 1.04`) to the same cavity envelope while letting the signature fang (`0.96×`) & lifted warm coral tongue shine inside a warm rose-crimson cavity (`RGB ≈ 145, 56, 74`, NEVER black-maroon!) with a whisper-soft rosy lower lip (`alpha <= 125`, faded by `0.26 → 0.80` with `mOpen`).
4. **Zero-Theft Multi-Piece Hairpin Extraction (Connected Component + Hough Rod Axes + Shared Pivot)**:
   - Never separate a red accessory from an adjacent silver accessory with bare color thresholding (`R - G > 35`): silver metallic bevels reflect pink/warm ambient light and get stolen into the red layer! Always isolate colored clips via the **single largest high-chroma connected component** inside their strict spatial zone first.
   - Never split an `X` hairpin with naive `(dx * dy)` quadrants (which slices it into `> <`!). Detect the **two primary angle-separated Hough line axes (`>= 35°` apart)**, assign pixels by perpendicular distance to Rod 1 vs Rod 2 (`+3px` hub overlap), compute their exact line intersection `(ix, iy)`, pin **BOTH** rods to the same nearest bang mesh at `(ix, iy)`, and rotate/scale both around the shared `pin.cur` pivot (`0.00px` relative drift at all angles!).
5. **Interactive Studio HUD Cursor Isolation**:
   - In `cursor` drive mode, track `pointerenter` / `pointerleave` on all HUD overlays (bottom expression bar, top toolbar, side inspector) so hovering or clicking UI controls stops driving `pointer.nx / ny`, and clear `pointer.inside = false` on preset clicks so clicking a bottom preset button (e.g. Forward Lean) NEVER stacks `-29°` bottom-edge cursor pitch onto the preset!

---

## 7. Seamless Garment Joints & True 2.5D Surface-Perspective Accessory Engine

Static neutral renders hide two fatal motion defects: **(A) continuous fabric sliced into sliding rectangular cardboard panels**, and **(B) pinned badges/buttons translating rigidly like flat stickers instead of foreshortening in 2.5D with curved clothing**. Enforce these 4 architectural laws:

1. **Never Slice Continuous Garments into Sub-Layer Rectangles — Use Unified Global Parent Coordinates**:
   - Never slice a continuous cardigan flap, sleeve, wing, or hair strand into unfeathered rectangular cutouts driven by each sub-layer's own local `u / v ∈ [0, 1]`! When `flap_main` (`H=1472`) and `collar_edge` (`H=479`) both evaluate `drapeX * v²`, the same physical pixel has `v=0.32` vs `v=1.00` — ripping open a `90px` rectangular step mid-sway!
   - Keep continuous garments whole (`18×18` unbroken full sleeve; continuous cardigan flaps; convert rib/fold sub-layers into soft-feathered `add`/`multiply` overlays with `clipBy: parent`), and force ALL multi-part sibling groups to evaluate deformation from **ONE shared global parent coordinate frame**:
     - Cardigan sub-layers: `vCard = clamp((by - flapY0) / flapH, 0, 1)`
     - Wings (membrane inner/outer + bone frame + rim): `span = |bx - wingRootX| / fullWingSpanX`
     - Skirt (base core + all pleats + lace hems): `vSkirt = clamp((by - skirtY0) / skirtH, 0, 1)` (with idle micro-wave multiplied by `phys.time > 0.001 ? 1 : 0` for `0.0000px` neutral rest!)
     - Hair crimson highlights (`hime_lock_*_crimson`, `twintail_*_crimson`): share owning `_base` strand `(y0, h)`!
     - Sailor collar lace: share owning `sailor_collar` `(y0, h)`!
2. **Cross-Domain Blended Armpit/Shoulder Skinning Field (Zero Cardboard Armpit Step)**:
   - Anchor the arm shoulder joint directly on the cardigan's own deformation function `evalCardiganBasePt(shBase)` (identical `zDepth` & shoulder sway!).
   - Smoothly blend `arm_upper_sleeve` vertices across the inner shoulder overlap band (`~225px`) into `evalCardiganBasePt` (`joinW: 0 → 1`), AND softly blend `~42%` of the arm displacement into the outer upper armpit corner of `cardigan_flap_main` — plus apply a subtle `22px` knit-on-knit alpha feather strictly where the sleeve solidly backs the cardigan armpit border (`0.00px` neutral change) and keep `arm_shoulder_cap_bleed` strictly inside cardigan occlusion with a `26px` Euclidean distance-transform feather!
3. **Pure Zero-Contamination Accessory Extraction + NB3 Local Knit Tone Harmonization**:
   - Never extract embroidered crests with weak `R - G > 25` thresholds (dark plum knitwear has `R - G ≈ 28` -> `85%` sweater slab!) or buttons with vertical bounding boxes over diagonal plackets (`98%` placket fabric!). Extract emblems via high-chroma color + local bezel dilation (`2px` outline), extract circular buttons via local `HoughCircles` disks with `2px` radial AA feather, and harmonize NB3-inpainted pocket patches' mean RGB to the immediately surrounding `8..28px` 4K fabric ring so hidden-accessory views (`S08` Tile 6) show zero tonal patch shifts.
4. **3-Tier True 2.5D Surface-Perspective Accessory Engine (`surfaceCage` + `evalPinJacobian`)**:
   - **Tier 1 — Per-Vertex Surface Cage (`surfaceCage`)** *(flat fabric badges, embroidered crests, placket buttons, thigh garters)*: At compile time (`build_surface_cage`), map **every vertex** of the child mesh to its enclosing (or nearest non-degenerate extrapolated, `|denom| >= 25`) parent triangle `(tri, w0, w1)`. At runtime, evaluate exact delta `bx + (cur(tri,w0,w1) - base(tri,w0,w1))` — guarantees **`0.0000px` neutral drift** AND **`< 0.1%` 2.5D cylindrical compression, quadratic bend & shear error**!
   - **Tier 2 — Exact 2×2 Parent-Triangle Jacobian `J`** *(straight-edged rigid props: crossed hairpins, bat clip, chest brooch)*: Solve `J = [P1'-P0', P2'-P0'] * [P1-P0, P2-P0]^-1` on the parent triangle (`evalPinJacobian(pin)`), clamp `(sx, sy)` gently for stability, and map `q' = cur + J * (q - base)` (sharing ONE exact intersection pin across multi-rod `X` hairpins) — preserves razor-straight metal rods while 100% inheriting 2.5D foreshortening & rotation!
   - **Tier 3 — Jacobian Perspective + Gravity Pendulum** *(dangling safety-pin chains, earrings, horn charms, waist chains)*: Lock upper attachment (`v <= 0.35`) to `J` or inherit parent horizontal perspective scale `sx` & vertical scale `sy` from `J`, while adding organic gravity pendulum swing along the dangling lower length!

---

## 8. Mid-Socket Wink / Smile Closure & Smooth Spherical 9-Axis Craft

1. **True Mid-Socket Smiling / Wink Closure (`0px` Crossfade Teleport + Decoupled L/R `eyeSmile`)**:
   - Generative closed-smile plates are almost always painted right over the *open upper eyelash ridge* (`~5–10px` higher than open upper lashes!), causing smiling/winking eyes to look like the lower lid flew up into the eyebrow AND teleporting `40+ px` upward during `EyeOpen 1 → 0` crossfades.
   - Anchor `closed_smile_arc` dynamically down into the **eye-socket vertical midline** using normalized horizontal progress `outerT ∈ [0, 1]` from inner canthus (`innerDrop ≈ 0.30..0.35 * scleraH`) to outer tip (`outerDrop ≈ 0.44..0.54 * scleraH`), subtract smile arch lift `(smileVal - 0.28) * archBell`, add spherical pitch wrap (`sphereNeutralBow * 0.65 * archBell`), and match `lash_upper_main`'s `targetClosedY` at `smileVal = 1` within `<= 5px`!
   - Always decouple `eyeSmileL` and `eyeSmileR` independently in expression presets (`wink`, `blep`) and idle drivers so the **open eye stays wide, luminous, and un-squashed (`eyeSmile ≈ 0.14`)** while only the winking eye curves (`eyeSmile ≈ 0.88`), and keep the winking brow relaxed (`browY ≈ -0.08`, never `-0.45` crashing into the lash!).
   - Whenever stylized anime feline eyeliner wings overlap outer side-hair locks (`hime_lock_L/R`) in `<master_image>`, **scrub the baked eyeliner pixels off the side hair** via edge-safe Telea inpainting (pre-filling transparent exterior with local median hair RGB before inpainting so black never bleeds in!), and place live `lash_outer_wing` & `closed_smile_arc` **above cleaned side hair and strictly behind front bangs** -> exact neutral 1:1 parity with ZERO disembodied eyeliner triangles lingering on hair during winks, blinks, or head turns!
   - Always preserve `moodLipY` (`:3` cat-mouth / pout wave) on `mouth_lip_upper_line`, `mouth_teeth_upper`, and `mouth_fang_yaeba` in lockstep with `mouth_cavity_mask` so open smiles never flatten into a stiff boxy top bar.
2. **Smooth Spherical 9-Axis Feel (Elliptical Head-Neck Arc + SO(3) Triple Diagonal Shear + 3/4 Cheek & Pitch Anatomy)**:
   - **Wide Elliptical Head-Neck Arc**: Couple `(dYaw, dPitch)` into a coherent parabolic orbital arc (`headArcX`, `headArcY` with `+dYaw²` dip) shared smoothly across skull, hidden upper neck (`skullWeight → 0.76..0.95` behind jaw), choker (`~22%` arc follow), and behind-head wrists (`taper palmYawTuckX` from `0px` at the wrist-cuff seam to `100%` at hidden inner fingertips so extreme `Yaw ±42°` NEVER tears a wrist-cuff gap!).
   - **SO(3) Triple Diagonal Shear (`Yaw × Pitch`)**: Linearly stacking pure `Yaw` + `Pitch` yields stiff, flat synthesized corners. Inject exact 3D spherical cross-coupling `diagYP = dYaw * dPitch` (strictly `0` on pure X, pure Y, and neutral rest!) across 3 progressive tiers: **Tier 1** head shell (`lx += -diagYP * ly * 0.14 * shearMul`, `ly += diagYP * lx * 0.15 * shearMul`), **Tier 2** facial features (higher `featShear` on eyes/brows/nose/blush/cheek-sticker), and **Tier 3** open-mouth frame shear + recessed internal oral cavity yaw shear on lower teeth & tongue.
   - **3/4 Profile "Far-Compress / Near-Expand" + Soft Cheek S-Curve & Feature Relief**: Sculpt the far cheek with a soft anime S-curve (deeper tuck near eye socket, gentle outward roundness at lower apple-cheek `fv ≈ 0.72`, generous near-cheek breadth); compress the far eye to `~0.56–0.60×` with subtle inward spherical tilt (`~0.055 rad`); project the brow ridge proud of the inner eye corner (`browDepth > eyeDepth` + inner-brow push); and lead the nose cleanly toward the far inner eye corner with two-stage tip projection.
   - **Pitch-Up Forehead Rollback + Strict Spherical Ear Inverse Y-Parallax**: On `Pitch Up`, compress/roll the upper forehead (`fv < 0.44`) backward/downward synced with `hair_crown_cap` (preventing cone/mega-forehead), softly round the chin tip, expand under-chin shadow thickness, and move ears strictly opposite to facial features (`ears drop on Pitch Up, lift on Pitch Down`, far ear tucked cleanly behind far cheek).
   - **Branchless Near-Side Jawline Dissolve**: Add a branchless `uEdgeFade` uniform to `FRAG_NORMAL` (`0.0` at neutral rest and on all other layers) that softly dissolves ONLY the near-side ear-to-neck jawline segment (`v ∈ [0.34..0.84]`) at high `|dYaw|`, eliminating hard sticker outlines on the near cheek while preserving a razor-crisp far-cheek silhouette!
