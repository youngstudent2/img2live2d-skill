# Stage 3: 200+ Layer Cubism Architecture, PSD Spec & Decomposition Invariants

## 1. Standard 10-Folder Cubism PSD Hierarchy (200–500 Layer Budget)

Organize every layer bottom-to-top in exact Live2D Cubism painter's order across **10 Photoshop folder groups**. Budget **200–300 layers** for standard commercial rigs and up to **300–500 layers** for Ultra-Commercial rigs with fully independent toggleable jewelry/badges, multi-stratum hair strands, micro-speculars, and deep emotion/physics sub-layers:

| Folder (Bottom → Top) | Typical Layer Count | Contents & Key Rules |
| :--- | :---: | :--- |
| `01_Twintails_Back` | 18–26 | Ambient shadow (`multiply`), back hair cores L/R, 6–12 overlapping back-hair/twin-tail strands (`base` + `crimson`/highlight sub-layers), inner collar back |
| `02_Back_Wings_Tail` | 16–24 | Wing membranes inner/outer, wing bones/ribs, caster-coupled arm-on-wing shadows (`multiply`, `clipBy` membrane), unbroken multi-segment tail (`tail_root_bleed` + 4 overlapping stem strips + spade tip + independent tail bow) |
| `03_Legs_Stockings_Garters` | 16–22 | Thigh skin L/R (+42px upward bleed under stockings), sheer stockings L/R, stocking lace trims, under-skirt cast shadow (`multiply`, `clipBy` thigh), thigh garter straps, heart buckles, bat charms, sock bows |
| `04_Skirt_Belt_Chain` | 20–28 | Under-skirt dark lining, 7 overlapping skirt pleats (`overlap_px=24`), 3 scalloped lace hem segments, waist belt strap + heart buckle, silver waist chain links L/R + bat charm (surface-pinned), waist ribbon bow (verify Z-order **above** cardigan flap if master art overlaps!) |
| `05_Torso_Shirt_Collar_Bow` | 16–22 | Clean neck cylinder (`neck_clean_no_choker` + chin cast shadow `multiply` + collarbone shade), choker band + heart ring + heart charm, clean white blouse base, 4 dynamic caster-coupled blouse contact shadows (`collar`, `bow`, `cardigan_L`, `cardigan_R`), blouse buttons, suspenders L/R + heart buckles + bat clips, sailor collar L/R + lace edge trims |
| `06_Chest_Bow_Cardigan_Arms` | 24–32 | Closed-loop arms L/R (shoulder cap bleed, upper sleeve, forearm sleeve, cuff stripes, behind-head palms), cardigan back lining (`clipBy` flaps), cardigan flaps L/R (from `cardigan_clean_no_pins`!), knit rib textures, cardigan buttons, surface-pinned badges (`cat`, `bat`, `safety_pin`, `crest`), plaid chest bow (knot, bat-heart brooch, loops L/R, tails L/R, highlight) |
| `07_Face_Ears_Accessories` | 18–24 | Side braids L/R, independent ears L/R (`ears_extended_clean` — placed **behind** `face_skin_base`!) + ear piercings, clean `face_skin_base` (`face_earless_clean` with heart/eye-corner inpainted out), jaw contour line, apple-cheek base blush & shy blush L/R (`clipBy: face_skin_base`), cheek highlights, compact cheek heart sticker, nose dot, dynamic caster-coupled forehead hair shadow (`multiply`), forehead gloom shadow (`multiply`, `opacity=0` at rest), dynamic cel-shaded teardrops L/R (`clipBy: face_skin_base`) |
| `08_Eyes_Optical_LR` | 28–34 | Per eye (14–17 layers): `sclera_base`, `iris_base` (360° oversized, `clipBy: sclera`), `pupil_core`, `iris_glow_ring_add` (`add`), `iris_bottom_crescent_add` (`add`), `sparkle_star` (`add`), `sclera_top_shadow_mul` (`multiply`), `tear_pool`, `highlight_main_jelly`, `highlight_sub_jelly`, `eyelid_skin_mask` (`op=0` at runtime), `lash_lower`, `lash_upper_main`, `lash_outer_wing`, `eyelid_crease`, `closed_smile_arc` |
| `09_Mouth_Modular_AEIOU` | 12–16 | `mouth_closed_smirk_line`, continuous single-cavity `mouth_cavity_mask`, `mouth_teeth_upper`, `mouth_fang_yaeba`, `mouth_teeth_lower`, `mouth_tongue_base`, `mouth_tongue_highlight`, upper/lower lip lineart & lip skin masks (+ PSD compatibility vowel shapes set `op=0` during continuous WebGL morph) |
| `10_Hair_Front_Crown_Horns` | 24–32 | Eyebrows L/R (`base` + `highlight`), `hair_crown_cap` (from `crown_clean_no_acc` with smooth `55px` bottom cosine feather!), cheek-hugging hime locks L/R (`base` + `crimson`), spade earrings L/R (placed **in front of** hime locks if unclipped in master!), 5 front bang strands (strictly Left-to-Right!), hairpins (`bat`, `X_silver`), ahoge curl, twin-tail ribbons L/R (`loops`, `tails`, `heart_gem`), devil horns L/R (`base`, `gloss`, `silver_ring`, `hanging_heart_charm`) |

---

## 2. Six Non-Negotiable Layer Decomposition Craft Rules

### Rule 1 — One-Sided `SRC_OVER` Strip Feathering (`opaque_only_overlap=True`)
When dividing bangs, twin-tails, or skirt pleats into vertical strips:
- **WRONG**: Feathering *both* edges of adjacent strips (`0.5` over `0.5` = `0.75` alpha in standard `SRC_OVER`, creating translucent vertical cracks or double-darkened seams!), or ordering strips Right-to-Left while feathering the left edge.
- **RIGHT**: Keep strip `i - 1`'s trailing edge **100% opaque (`1.0`)**, feather **ONLY** strip `i`'s leading overlap edge smoothly from `0.0 → 1.0`, restrict overlap strictly to opaque pixels (`alpha > 205`, so soft bang tips never double-darken!), and register strips in **exact Left-to-Right painter's order** matching the feathered side.

### Rule 2 — Un-Masked Half-Plane Ear Cut & Anatomical Height Bounds
- Extract `ear_L_base` / `ear_R_base` strictly inside **anatomical ear height** (measured from eye/cheek landmarks, e.g. `eye_mid_y` to `jaw_mid_y`, NEVER extending `100px` up into the forehead temple!).
- When removing outer ears from `face_skin_base`, **NEVER** apply `GaussianBlur(face_alpha & ear_region)` (leaves a 50% translucent frayed double-ear ghost halo along the outer silhouette!). Always blur an **un-masked geometric half-plane** (`xx < earL_cut` / `xx > earR_cut`) and multiply `face_skin_base`'s alpha by `1 - clamp(blur * 1.15, 0, 1)`.
- Place `ear_L/R_base` **BEHIND** `face_skin_base` in Z-order so the near cheek overlaps the ear root cleanly and the far ear tucks naturally behind the jaw on `Yaw ±28°`.

### Rule 3 — Optical Eye Purity (Zero Bleed, Zero Smudge, 1:1 4K Parity)
1. **Separate Deep Crimson Eyeliner vs Bright Magenta/Purple Iris**:
   - Compute `iris_interior = binary_dilation(iris_arr[:,:,3] > 45, iterations=2)`.
   - Flag magenta/purple iris glow: `is_magenta_iris = ((B - G > 24) & (R - G > 24) & (lum > 64)) | (iris_interior & (R > 110) & (B > 95) & (R - G > 35))`.
   - Extract true deep crimson outer liner **strictly excluding** `sclera_inner` AND `is_magenta_iris`, requiring **low Blue** (`B < 105 & R - B > 42 & R - G > 42`).
   - *Why*: Bright magenta iris pixels (`RGB ≈ (215, 64, 146)`) satisfy `R - B > 36` despite high Blue `B = 146`! Without the `B < 105 & ~is_magenta_iris` gate, hundreds of magenta pixels bake onto `lash_upper_main` and float awkwardly beneath closed eyes during flat blinks!
2. **Clamp Lower Lash Vertically**: Restrict `lash_lower` strictly to `yy <= sclera_y_max + 14px` so it never reaches down to swallow cheek heart stickers or beauty marks.
3. **Selective Catchlight Extraction**: Only extract small, low-chroma neutral-white circular catchlights (`lum > 234 & chroma < 42 & area <= 950`) before inpainting `iris_clean`—never chew jagged holes out of glowing lower-iris neon crescents!
4. **360° Oversized Elliptical Iris (`+28%` vertical)**: Extend `iris_base` past the cropped lash aperture using sampled upper-dome & lower-crescent colors + a dark limbal rim, clipped by WebGL stencil `clipBy: eye_*_sclera_base`. Guarantees zero flat chopped iris edges at extreme gaze `±1.0`.
5. **Tight Ink Lash Ramp**: Use `lash_w = clip((164 - lum) / 40, 0, 1)` so dark lashes stay rich ink-black without translucent peach bleed-through.

### Rule 4 — Cheekbone-Apple Blush & Hard Orbital Eye Exclusion
- Center blush squarely on the **cheekbone apple** (`blush_cy ≈ face_y0 + face_h * 0.775`), strictly below the lower eyelash line—NEVER centered near eye mid-height (`~0.65`)!
- Build a hard orbital exclusion mask from `binary_dilation(sclera | iris, iterations=12)` unioned with the entire upper orbital span above the `86th` percentile Y of the eyes, soften with `sigma=7.0`, and multiply every blush layer's alpha by `1 - excl`. Guarantees **0.00% blush contamination** on sclera, iris, or eyelids even at `shyBlush = 1.0`.

### Rule 5 — Real-Skin Closed Eyelid Reveal (Zero Pale Patch Seams)
- Keep `eyelid_skin_mask` compact inside sclera bounds for PSD/Cubism compatibility, but set runtime `eyelidCoverOp = 0.0` in WebGL2.
- As the sclera shrinks (`80%` upper down + `20%` lower up), the **real 4K-shaded `face_skin_base` + dynamic `face_forehead_shadow_mul`** naturally reveals behind the descending upper lash—100% eliminating flat-cream oval luminance seams!

### Rule 6 — Compact Sticker Isolation, Collar Ruffle Sealing & Empty-Layer Guard
- **Cheek Stickers/Tattoos**: Isolate strictly via the **single largest high-chroma connected component** inside a tight lower-cheek window, inpaint it out of `face_skin_base`, and exclude a `14px` dilated margin during `face_skin_base` 4K lift (`0` ghosting, `0` eyeliner capture).
- **Outer Collar Ruffles & Lapel Seams**: Verify full vertical span of outer white collar ruffles (`sailor_collar`) against `<master_image>` so no un-repaired vertical slit exposes dark/crimson back hair behind sleeves, and trim any dark cardigan/arm overflow invading bright-white collar tips or inner blouse edges.
- **Empty-Layer Guard**: Never leave `4×4` empty placeholder layers active in WebGL rendering—either extract real pixels (e.g. `face_nose_dot`) or skip `bbox.w <= 4 && bbox.h <= 4` in the renderer so CDT wireframe has zero orphan `(0,0)` corner dots.

---

## 3. 300-DPI RLE-Compressed Grouped PSD Writer & Mandatory Validator

When exporting `<project_dir>/assets/<character>_commercial_200layers_4k.psd`:
1. Write valid PSD v1 header (`8BPS`, 4 channels RGBA, 8-bit depth, RGB color mode) + Resolution Info Resource (`0x03ED`, `300 DPI` fixed-point `300 << 16`).
2. Emit Photoshop folder records bottom-to-top using `lsct` additional layer info blocks (`type=3` hidden bounding divider at folder bottom, `type=1/2` open/closed folder header at folder top).
3. Encode every channel with **PackBits RLE** (`compression = 1`) for compact `~40–70 MB` 4K files (vs `>1.5 GB` raw uncompressed).
4. Map blend modes (`normal → b'norm'`, `multiply → b'mul '`, `add → b'lddg'`) and set clipping byte (`1`) on every layer with `clipBy != None`.
5. **Mandatory Self-Validation**: Immediately parse the exported `.psd` byte stream with a standalone verifier confirming:
   - `valid: true`, exact `[W, H]` dimensions, `art_layers >= 200`, `folders == 10`, balanced open/close `lsct` markers, non-zero `clipped_layers`, `multiply_layers`, `add_layers`, and clean EOF alignment.
