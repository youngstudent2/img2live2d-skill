# Stage 3 — Layer architecture, PSD export and pre-rig inspection

To write a PSD from approved layers see [PSD export](09_psd.md). The same `layers.json` drives the [starter Web preview](10_project_and_studio.md).

## 1. Adapt the layer hierarchy to the plan

Follow `rig_spec.json` and the [tier plan](00_presets_and_spec_matrix.md) for layers, folders and deliverables. Preserve bottom-to-top painter’s order. Merge adjacent groups for T1’s eight folders. The ten-folder example illustrates a T3–T4 character. For T5 (500–650 layers) and T6 (650–800), split additional occluded surfaces, expression shapes and independently moving details where the artwork supports them. Omit parts absent from the illustration.

| Folder (Bottom → Top) | Typical Layer Count | Contents & Key Rules |
| :--- | :---: | :--- |
| `01_Twintails_Back` | 18–26 | Ambient shadow (`multiply`), back hair cores L/R (trimmed below crown crest!), 6–12 overlapping back-hair/twin-tail strands (`base` + highlight sub-layers), clean collar back-lining (`back_collar_inner`, trimmed strictly to real rolled fold!) |
| `02_Back_Wings_Tail` | 16–24 | Wing membranes inner/outer, wing bones/ribs, caster-coupled arm-on-wing shadows (`multiply`, `clipBy` membrane), unbroken multi-segment tail (`tail_root_bleed` + 4 overlapping stem strips + spade tip + independent tail bow) |
| `03_Legs_Stockings_Garters` | 16–22 | Thigh skin L/R (+42px upward bleed under stockings), sheer stockings L/R, stocking lace trims, inverse-projected under-skirt cast shadow (`multiply`, `clipBy` thigh, excluding leg outline highlights!), thigh garters + contact shadows + heart buckles (restoring hidden buckle-hole rivets/reflections!) + bat charms + sock bows |
| `04_Skirt_Belt_Chain` | 20–28 | Under-skirt dark lining, 7 overlapping skirt pleats (`overlap_px=24`), 3 scalloped lace hem segments, continuous waist belt strap + heart buckle, unified continuous 6-segment silver waist chain + bat charm (endpoints locked to real belt fasteners), dual-Z-order waist ribbon bow (short loops behind outerwear flap; long tails in front of flap, split along real knot ink crease!) |
| `05_Torso_Shirt_Collar_Bow` | 16–22 | Clean neck cylinder (`neck_clean_no_choker` + chin cast shadow `multiply` strictly clipped to deformed neck + collarbone shade), **split 3-part choker** (leather band + locked upper ring + free-swinging lower charm), clean white blouse base (`binary_fill_holes` sealed!), 4 dynamic caster-coupled blouse contact shadows (`collar`, `bow`, `cardigan_L`, `cardigan_R`), blouse buttons, suspenders L/R + buckles + clips, sailor collar L/R + rolled lace separated cleanly from exposed blouse |
| `06_Chest_Bow_Cardigan_Arms` | 24–32 | Closed-loop arms L/R (shoulder cap bleed hidden behind cardigan with 26px feather, unbroken `18×18` full sleeve, cuff stripes, wire-line-scrubbed behind-head palms), cardigan back lining (`clipBy` flaps), cardigan flaps L/R (`cardigan_clean_no_pins`), knit rib overlays (`clipBy`), circular Hough buttons, surface-pinned badges (`cat`, `bat`, `safety_pin`, `crest`), plaid chest bow (knot, brooch, loops L/R, tails L/R, highlight) |
| `07_Face_Ears_Accessories` | 18–24 | Independent ears L/R (`ears_extended_clean` — placed **behind** `face_skin_base`!) + ear piercings, clean full-convex `face_skin_base` (earless plump-cheek base + 5-level Laplacian visible-4K skin blend, nose excluded!), jaw contour line (or 3-way alpha split for `.moc3`), side braids L/R (placed **above** `face_skin_base`, dynamically tucked behind on far turns via `BlendShapeDrawOrderController`), apple-cheek base & shy blush L/R (`clipBy: face_skin_base`), cheek highlights, compact cheek sticker, extracted nose tip+highlight, dynamic caster-coupled forehead hair shadow (`multiply`), gloom shadow (`multiply`, `op=0` at rest), cel-shaded teardrops L/R (`clipBy: face_skin_base`) |
| `08_Eyes_Optical_LR` | 28–34 | Per eye (14–17 layers): `sclera_base`, `iris_base` (360° oversized, `clipBy: sclera`), `pupil_core`, `iris_glow_ring_add` (`add`), `iris_bottom_crescent_add` (`add`), `sparkle_star` (`add`), `sclera_top_shadow_mul` (`multiply`), `tear_pool`, `highlight_main_jelly`, `highlight_sub_jelly`, `eyelid_skin_mask` (`op=0` at runtime), `lash_lower`, `lash_upper_main`, `lash_outer_wing`, `eyelid_crease`, `closed_smile_arc` |
| `09_Mouth_Modular_AEIOU` | 12–18 | `mouth_closed_smirk_line`, continuous single-cavity `mouth_cavity_mask`, `mouth_teeth_upper`, `mouth_fang_yaeba`, `mouth_teeth_lower`, `mouth_tongue_base`, `mouth_tongue_highlight`, `mouth_tongue_blep`, upper/lower lip lineart & lip skin masks, plus optional reference-baked BlendShape expressions (`mouth_expr_laugh`, `mouth_form_I_grin`, `mouth_form_pout`) |
| `10_Hair_Front_Crown_Horns` | 24–32 | Eyebrows L/R (`base` + `highlight`), `hair_crown_cap` (`crown_clean_no_acc` with smooth `55px` bottom cosine feather), cheek-hugging hime locks L/R (`base` + highlight, eyeliner wings scrubbed via edge-safe Telea!), earrings L/R (positioned cleanly relative to hime locks — NEVER cookie-cutter carved out of front hair!), 5 front bang strands (strictly Left-to-Right!), hairpins (`bat`, Hough-split `X_silver` rods), ahoge curl, twin-tail ribbons L/R, horns L/R (`base`, `gloss`, `silver_ring`, `hanging_heart_charm`) |

---

## 2. Nine Non-Negotiable Layer Decomposition Craft Rules

### Rule 1 — One-Sided `SRC_OVER` Strip Feathering (`opaque_only_overlap=True`)
When dividing bangs, twin-tails, or skirt pleats into vertical strips:
- **WRONG**: Feathering *both* edges of adjacent strips (`0.5` over `0.5` = `0.75` alpha, creating translucent vertical cracks or double-darkened seams!), or ordering strips Right-to-Left while feathering the left edge.
- **RIGHT**: Keep strip `i - 1`'s trailing edge **100% opaque (`1.0`)**, feather **ONLY** strip `i`'s leading overlap edge smoothly `0.0 → 1.0`, restrict overlap strictly to opaque pixels (`alpha > 205`), and register strips in **exact Left-to-Right painter's order** matching the feathered side.

### Rule 2 — Un-Masked Half-Plane Ear Cut & Anatomical Height Bounds
- Extract `ear_L_base` / `ear_R_base` strictly inside **anatomical ear height** (`eye_mid_y..jaw_mid_y`, never extending up into the forehead temple!).
- When separating outer ears from `face_skin_base`, **NEVER** apply `GaussianBlur(face_alpha & ear_region)` (leaves a 50% translucent frayed double-ear halo!). Blur an **un-masked geometric half-plane** (`xx < earL_cut` / `xx > earR_cut`) and multiply `face_skin_base` alpha by `1 - clamp(blur * 1.15, 0, 1)`.
- Place `ear_L/R_base` **BEHIND** `face_skin_base` so near cheeks overlap the ear root cleanly and far ears tuck behind the jaw on `Yaw ±42°`.

### Rule 3 — Optical Eye Purity (Zero Bleed, Zero Smudge, 1:1 4K Parity)
1. **Separate Deep Crimson Eyeliner vs. Bright Magenta/Purple Iris**:
   - Compute `iris_interior = binary_dilation(iris_arr[:,:,3] > 45, iterations=2)`.
   - Flag magenta/purple iris glow: `is_magenta_iris = ((B - G > 24) & (R - G > 24) & (lum > 64)) | (iris_interior & (R > 110) & (B > 95) & (R - G > 35))`.
   - Extract deep crimson outer liner **strictly excluding** `sclera_inner` AND `is_magenta_iris`, requiring **low Blue** (`B < 105 & R - B > 42 & R - G > 42`). Prevents magenta iris pixels from baking onto `lash_upper_main` and floating beneath closed eyes!
2. **Clamp Lower Lash Vertically**: Restrict `lash_lower` strictly to `yy <= sclera_y_max + 14px` so it never swallows cheek stickers or beauty marks.
3. **Selective Catchlight Extraction**: Only extract small, low-chroma neutral-white circular catchlights (`lum > 234 & chroma < 42 & area <= 950`) before inpainting `iris_clean`—never chew holes out of glowing lower-iris crescents!
4. **360° Oversized Elliptical Iris (`+28%` vertical)**: Extend `iris_base` past the cropped lash aperture with sampled upper-dome & lower-crescent colors + dark limbal rim, clipped via `clipBy: eye_*_sclera_base`.
5. **Tight Ink Lash Ramp**: Use `lash_w = clip((164 - lum) / 40, 0, 1)` so dark lashes stay ink-black without translucent skin bleed-through.

### Rule 4 — Cheekbone-Apple Blush & Hard Orbital Eye Exclusion
- Center blush on the **cheekbone apple** (`blush_cy ≈ face_y0 + face_h * 0.775`), strictly below the lower lash line—NEVER near eye mid-height (`~0.65`)!
- Build a hard orbital exclusion mask from `binary_dilation(sclera | iris, iterations=12)` unioned with the upper orbital span above the `86th` percentile Y of the eyes, soften (`sigma=7.0`), and multiply every blush layer's alpha by `1 - excl`. Guarantees **0.00% blush contamination** on sclera, iris, or eyelids at `shyBlush = 1.0`.

### Rule 5 — Real-Skin Closed Eyelid Reveal (Zero Pale Patch Seams)
- Keep `eyelid_skin_mask` compact inside sclera bounds for PSD/Cubism compatibility, but set runtime `eyelidCoverOp = 0.0` in WebGL2.
- As the sclera shrinks (`80%` upper down + `20%` lower up), real 4K-shaded `face_skin_base` + dynamic `face_forehead_shadow_mul` cleanly reveal behind the descending upper lash—zero flat-cream oval luminance seams!

### Rule 6 — Compact Sticker Isolation, Bright-White Collar Sealing & Empty-Layer Guard
- **Cheek Stickers/Tattoos**: Isolate via the **single largest high-chroma connected component** inside tight lower-cheek bounds, inpaint out of `face_skin_base`, and exclude a `14px` dilated margin during face 4K lift.
- **Bright-White Collar Ruffles & Lapel Seams**: Use `master_fg_fill = binary_fill_holes(master_fg)` so off-white fabric never develops internal cutouts exposing dark back hair; when cleaning collar components, retain genuine `>= 380px` outer ruffle lobes `> 90%` inside `master_fg_fill` while purging detached background shards.
- **Empty-Layer Guard**: Extract real texture pixels (e.g., `face_nose_dot`) AND skip `bbox.w <= 4 && bbox.h <= 4` in WebGL rendering so wireframes have zero orphan `(0,0)` corner dots.

### Rule 7 — Dual-Z-Order Ink-Crease Splitting, Clean Back-Lining & Zero Cookie-Cutter Hair Carves
- **Dual-Z-Order Props**: When one physical item crosses a neighbor in both directions (e.g., waist ribbon bow with short loops behind cardigan flap and long tails in front; rolled collar lace lip over exposed blouse), split strictly along the real ink crease into distinct back and front layers—never rely on soft blur over the intersection!
- **NEVER Cookie-Cutter Carve Accessories out of Front Hair**: Carving `earring_vis` footprints out of `hair_front_deep` creates hidden spade-shaped caves inside `hime_lock` that stay invisible at 0° but yawn wide open when hair and earrings swing opposite directions on Pitch-Down+Yaw—AND severs `side_braid` tips into detached floating dashes! Keep hair silhouettes intact (natural Z overlap) and scrub stray hair specks (`min_area >= 200`).
- **Collar Back-Lining & Hidden Hardware Details**: Trim `back_collar_inner` strictly to the true rolled collar fold so original rear hair stays naturally visible above it on Pitch-Up/turns (never paint an oversized flat-colored slab!); restore hidden buckle-hole rivets and leather reflections behind removable charms/garters so toggling them off exposes continuous straps.

### Rule 8 — Morphological Wrist Wire-Line Scrubbing & Cast-Shadow Outline Exclusion
- **Hair against a pale matte.** Before separating base color, dye and overlapping strips, save a shared edge solution from the visible source. Compare isolated curls at native and packed scale on dark, light and chroma backgrounds. Follow [hair matte recovery](04_qa_pitfalls_and_cook_gates.md#f-pale-fringes-on-moving-hair) if pale pixels remain opaque or fine tips shimmer.
- **Hands behind the head.** [Verify palm direction](04_qa_pitfalls_and_cook_gates.md#g-palm-direction-behind-the-head) before binding. Skin thresholding can leave original palm ink on the sleeve and cuff overlays. Hide the hand, inspect both hosts, and restrict any cleanup to the confirmed old contour. Scale the filter to the local line width. Protect the cuff seam, fingertips and natural gaps.
- **Cast-Shadow Outline Exclusion**: When extracting cast shadows onto a receiver (e.g., skirt hem pink cast shadow onto thighs, collar fold shadow onto blouse), strictly exclude the receiver's silhouette rim/outline highlight (`~receiver_outline`)—otherwise a razor-thin pale skin line detaches and floats alongside the swinging skirt hem!

### Rule 9 — Separate aligned-layer inspection from packed order checks

First check the flat composite and requested toggles. A matching rest pose can still hide stolen edges or residue. Use `qaGate.preRigInspect` to decide whether to run steps 1–3, and `qaGate.zOrderAudit` to select the packed order audit. Commands below use the skill directory as the working directory. Supply project paths for the inputs and outputs.

1. Launch the inspector on **aligned PNGs** with the same canvas size as the master. Filename order is back-to-front. The stem is the layer ID.
   ```bash
   node scripts/l2d.mjs inspect --layers-dir <aligned_layers_dir> --master <master_image> --serve
   ```
2. For every high-risk boundary from your Stage 1 Interface Map, inspect **3 views** over **light / dark / chroma-green** backdrops:
   - **Front-only isolated**: Does the front layer carry a stolen chunk of the back layer? (e.g., silver waist chain carrying black belt leather; bow loop carrying knit texture → fix front mask!)
   - **Back-only isolated**: Does the back layer retain ghost ink/color residue from the front part? (e.g., second red bow edge baked on knitwear; dark hair carved with collar notches → clean/restore back plate!)
   - **Drag-shifted front**: Temporarily offset the front layer by `15–40px` and toggle **Chroma Green**:
     - **Turns green** → real transparency: compare against `<master_image>` to distinguish an **illegal leak** from an **intentional natural hair/lace gap** (never paint over natural air gaps!).
     - **Stays white / tinted** → opaque pixel bleed baked onto a wrong layer: click the spot (`--pixel X,Y`) to identify the exact owning layer!
3. Before packing, run outlier checks on aligned layers and check ownership where `qa_profile.json` defines `ownershipChecks`.
   ```bash
   node scripts/l2d.mjs inspect --layers-dir <aligned_layers_dir> --master <master_image> --outliers
   node scripts/l2d.mjs inspect --layers-dir <aligned_layers_dir> --master <master_image> --profile <profile_file> --ownership
   ```
4. Validate the PSD if requested. For `cubism_psd_only`, finish here after checking groups, rest and toggles. For animated outputs, generate **static meshes, packed atlases and `rig_v3.json`** before any packed order audit.
5. When `qaGate.zOrderAudit` is enabled, audit the static draw order before binding motion. Use the same source master as the aligned-layer checks.
   ```bash
   python scripts/asset_tools.py zorder-audit --master <master_image> --rig <rig_file> --out <report_file> --strict
   ```
   Read the report. Exit 1 means candidate pairs require review. Exit 2 means no pairs were evaluated or the inputs were invalid. Examine the affected regions and record decisions. An unaudited stack cannot pass by omission.

---

## 3. 300-DPI RLE-Compressed Grouped PSD Writer & Mandatory Validator

Only write a PSD for a plan with `deliverables.cubismPsd300Dpi` enabled. Use the selected layer and folder budget, even for a small portrait.
1. Write valid PSD v1 header (`8BPS`, 4 channels RGBA, 8-bit depth, RGB color mode) + Resolution Info Resource (`0x03ED`, `300 DPI` fixed-point `300 << 16`).
2. Emit Photoshop folder records bottom-to-top using `lsct` additional layer info blocks (`type=3` hidden bounding divider at folder bottom, `type=1/2` open/closed folder header at folder top).
3. Encode every channel with **PackBits RLE** (`compression = 1`) for compact `~40–70 MB` 4K files (vs `> 1.5 GB` raw uncompressed).
4. Map blend modes (`normal → b'norm'`, `multiply → b'mul '`, `add → b'lddg'`) and set clipping byte (`1`) on every layer with `clipBy != None`.
5. **Mandatory Self-Validation**: Parse the exported `.psd` byte stream with a standalone verifier confirming:
   - `valid: true`, exact `[W, H]` dimensions, target `art_layers` count and planned `layerBudget.folders`. Check balanced `lsct` markers, the expected counts for clipping and each blend mode actually used, and clean EOF alignment.
