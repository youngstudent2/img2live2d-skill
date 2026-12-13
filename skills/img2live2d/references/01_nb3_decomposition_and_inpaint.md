# Stages 1–2 — Plan moving boundaries, crop regions and complete hidden surfaces

Read the [Stage 0 plan](00_presets_and_spec_matrix.md) first. Follow `rig_spec.json` for the number of regions, core plates, clean plates, head views and expression references. Apply pixel restoration at the source resolution. The 4K full-body examples below are optional when the character or planned scope differs.

Use [the plate commands](08_plate_generation.md) for Antigravity handoff or the Gemini API, review, caching and retry.

## 1. Pre-Split Interface & Dual-Z-Order Map (Character-Agnostic!)

Before splitting a single pixel or writing one inpaint prompt, **map every moving boundary directly on `<master_image>`**. A rest composite matching `<master_image>` (`MAE ≈ 0`) can still hide catastrophic layering errors that only explode once adjacent parts move relative to one another.

For **every** boundary where adjacent parts will shift, swing, or toggle (whether twintails/bows, armor pauldrons, capes, glasses, scarves, or coats), record 5 facts:

| Column | Question to Answer Before Splitting | Example |
| :--- | :--- | :--- |
| **Front / Back** | Which part visually sits in front, and which sits behind? | Sailor collar sits in front of back hair; chest bow sits in front of blouse |
| **Pivot / Anchor** | Where do the two parts attach physically so motion stays joined? | Waist-chain ends lock to real belt fasteners; earring hooks lock to earlobe ring |
| **Expected Reveal** | What material MUST appear when the front part shifts away or hides? | Clean back hair behind collar; continuous belt leather + buckle rivets behind waist charm |
| **Natural Air Gaps** | Which background gaps inside the region are *intentional* in `<master_image>`? | Narrow translucent slits between side hair locks; eyelet holes inside scalloped lace |
| **Dual-Z-Order Crossings** | Does ONE physical prop pass **behind** a neighbor in one spot and **in front of** it in another? | A ribbon bow whose short loops tuck *behind* a cardigan flap while its long tails drape *in front of* the flap; a rolled collar lace lip turning over an exposed inner blouse |

> **Dual-Z-Order Iron Law**: Never solve a dual-Z-order crossing by moving the whole prop up/down in Z or blurring across the overlap. Split the prop strictly along the real ink crease (e.g., knot-to-tail seam) into separate `back` and `front` layers during Stage 3, and encode BOTH `z_order` checks in `qa_profile.json`!

---

## 2. Select overlapping regions of interest

Use Nano Banana 3 through Antigravity or an API that supports editing a supplied illustration. With a `1K–2K` output, fitting an entire `2304×3456` full-body illustration into one edit can reduce each eye to roughly `70px` across. Crop the region first to preserve catchlights, eyelid creases, eyelashes and fine metalwork.

Choose overlapping regions within `inpaintDepth.roiRange` for the actual framing. T1 uses 5–7 regions for a half body, such as head, eyes, mouth, collar and torso. T2–T6 use seven. Replace absent parts with relevant moving boundaries. Record exact `[x0, y0, x1, y1]` boxes in `<project_dir>/assets/rois/roi_map.json`.

| ROI Key | Coverage (Normalized Ratios of Character BBox) | Plates Extracted Here |
| :--- | :--- | :--- |
| `roi_full` | Full character canvas `[0.0, 0.0, 1.0, 1.0]` | Back wings/capes, full back hair/twintails, arms/sleeves, tail |
| `roi_head` | Upper ~44% centered on skull + hair + collar top | Clean face skin, front bangs/sidelocks, crown accessories, neck/choker/earrings, Tier-2 deep-clean neck/crown/ears/hair strata, planned head views and 1:1 expression references |
| `roi_eyes` | Tight padded crop around both eyes + brows + cheek stickers | Sclera & lashes, complete irises, closed smile arcs, eyebrows |
| `roi_mouth` | Tight padded crop around lower nose + mouth + chin | Closed smirk line, open Vowel A (teeth/fang/tongue), Vowel I grin, Vowel U/O round |
| `roi_chest_bow` | Upper torso: collar + chest bow + suspenders + shirt | Clean white shirt torso, sailor collar ruffles, chest bow & straps |
| `roi_torso` | Mid body: outerwear flaps + chest badges + cuffs | Outerwear front flaps (+ Tier-2 badge-free clean outerwear) |
| `roi_skirt_legs` | Lower body: waist belt/chain + skirt + thighs/stockings | Waist belt/chain/bow, pleated skirt & lace (+ Tier-2 chain-free skirt), clean thighs/stockings, garters & sock bows |

---

## 3. Two-Tier Generative Occlusion Completion Matrix

Here, **Tier 1** and **Tier 2** refer to two kinds of plates, independent of production presets T1 through T6. Generate only the core plates, deep cleans, extra head views and expression references in the resolved plan. Their combined `generation.plannedImages` ranges for T1 through T6 are 14–18, 22–28, 34–37, 39–42, 46–49 and 54–57. Reuse approved inputs on subsequent runs.

### Tier 1 — core plates
T1 budgets 14–18 core plates, T2 budgets 20–24 and T3–T6 each budget 24. Adapt this example to the illustration.

1. **Clean Underlying Base Plates** (strictly instruct the model to **remove foreground occluders and seamlessly paint the missing underlying surface** in identical brushstroke, lighting, and palette):
   - `face_skin_clean` *(earless plump-cheek base)*: Remove ALL bangs, sidelocks, eyebrows, eyes, eyelashes, mouth, and stickers; paint smooth continuous forehead, temples, orbital skin, full convex cheeks, nose bridge, and chin.
   - `shirt_torso_clean`: Remove sailor collar, chest bow, suspenders, outerwear flaps, and hair over chest; paint complete clean blouse across the entire torso.
   - `legs_thighs_socks_clean`: Remove thigh garters, charms, sock bows, and front skirt shadow overhang; paint complete continuous thighs and stockings.
   - `twintails_back_full` / `hair_back_full`: Remove head, neck, torso, arms, wings, and tail; paint continuous back hair behind the entire upper silhouette and collar.
   - `wings_back` *(if present)*: Remove arms, sleeves, back hair, and outerwear overlapping wing roots; paint complete membrane & bone attachment to upper back.
   - `arms_cardigan_sleeves`: Remove head, hair, ears, and torso occluding wrists/hands/shoulders; paint continuous sleeves and behind-head palms/fingers (with clean anatomy and zero stray wire-lines).
2. **Foreground Structural Plates** (exact 1:1 silhouette isolation on clean transparency / uniform removable matte):
   - `hair_front_bangs_locks`, `crown_horns_ribbons_pins`, `neck_choker_earrings`, `eyes_sclera_lashes`, `eyes_irises_full`, `eyes_closed_smile`, `eyebrows_pair`, `mouth_closed_smirk`, `mouth_open_A_full`, `mouth_open_I_grin`, `mouth_open_UO_round`, `sailor_collar_ruffles`, `plaid_bow_and_suspenders`, `cardigan_front_flaps`, `waist_belt_chain_bow`, `skirt_pleated_lace`, `legs_garters_sock_bows`, `devil_tail_full`.

### Extra head views and expression references

1. **Head keyforms** for optical flow follow `multiViewHeadAngles`. T1–T3 use none. T4, T5 and T6 use 4, 6 and 8 respectively. Start with the four axial views below and use additional views for oblique occlusions within the same motion limits.
   - `mv_head_yaw_left` (`-25°`), `mv_head_yaw_right` (`+25°`), `mv_head_pitch_up` (`+20°`), `mv_head_pitch_down` (`-20°`).
2. **Expression references** follow `referenceExpressions`. T1 and T2 use none. T3 through T6 use 4, 5, 6 and 8 respectively.
   - Generate `1:1` `roi_head` reference plates for extreme non-neutral expressions (e.g. `laugh`, `tooth_grin`, `pout`, `closed_smile_arcs`) locked strictly to `<master_image>` canvas and art style.

### Tier 2 — deep-clean occlusion plates
Each removable accessory needs a clean underlying surface at every tier. Without it, a shared plate may leave ghost imprints when accessories toggle off or seam gaps at large angles. T1 covers these surfaces in its core plates. T2 adds 2–4 dedicated deep cleans, T3 and T4 add 6–9 each, T5 adds 10–13 and T6 adds 14–17. The six examples below apply to the sample character. Select equivalents for the actual project, including any toggle-specific additions to the base budget.

| Deep-Clean Plate | ROI Source | What Must Be Removed & Inpainted | Commercial Benefit |
| :--- | :--- | :--- | :--- |
| **`neck_clean_no_choker`** | `roi_head` | Remove choker band, ring, heart charm, earrings, and hair over throat; paint smooth continuous neck cylinder + collarbones + upper chest transition | True choker toggle-off + zero gap on extreme `Pitch +38°` chin lift |
| **`cardigan_clean_no_pins`** | `roi_torso` | Remove ALL pins, badges, safety pins, chest crest, and overlapping hair/collars from outerwear; paint continuous fabric/knit texture underneath | 100% toggleable badges/pins in Cubism with zero ghost outline |
| **`crown_clean_no_acc`** | `roi_head` | Remove horns, horn rings, twin-tail bows, bat hairclip, and X hairpins; paint uninterrupted hair crown strands, part line, and angel-ring gloss | 100% toggleable horns/ribbons/hairpins + intact hair beneath moving roots |
| **`front_hair_strata_clean`** | `roi_head` | Independently completed center bangs (no side hime locks) AND side hime locks + thin braids (no center bangs, roots extending smoothly into crown) | Large opposing hair physics in Cubism with zero strip-overlap holes |
| **`ears_and_earless_face`** | `roi_head` | Independent ears with generous `+25–50px` inward skin root bleed + earless full-convex cheek base | Zero ear-root detachment or hollow cheek notches at extreme `±42°` yaw |
| **`skirt_tail_clean_no_acc`** | `roi_skirt_legs` / `roi_full` | Remove waist belt, silver hip chain, bat charm, and waist ribbon from pleated skirt (repaint clean pleats), AND remove tail bow from tail stem (repaint continuous tail curve) | Free-swinging waist chain & tail bow physics + zero imprints when hidden |

---

## 4. Prompting Rules & Art-Style Faithfulness

Use these instructions for each Nano Banana 3 edit.
1. **Strict Canvas Lock**: *"Keep the EXACT canvas dimensions, camera angle, pose, proportions, lineart weight, color palette, and shading of the reference ROI. Do NOT re-pose, zoom, crop, shift, or beautify the character."*
2. **Explicit Remove-and-Inpaint List**: Enumerate every foreground item to erase AND describe the exact underlying texture to continue (e.g., *"Erase the pins and crest from the knit flap, and seamlessly continue the dark charcoal cable-knit ribbing across the erased areas"*).
3. **Clean Background Separation**: Request a pure flat neutral background contrasting cleanly with the extracted subject (or native alpha PNG when supported) so alpha extraction leaves zero halo fringe.
4. **Art-Style Anchoring (No AI Gloss / No Greasy Drift)**:
   - Ban generic HDR/gloss trigger words (`luminous`, `radiant`, `sparkling`, `shimmering`, `HDR`, `cinematic bokeh`, `soft glow`).
   - For **expression reference plates** (`laugh`, `grin`, `pout`, `shy`, `puff`): use the generated image to verify **expression intent & facial geometry only**—preserve the master's exact lineart ink weight, iris color, specular restraint, and moderate blush opacity so the VTuber never looks greasy or switches art styles between presets!

---

## 5. `1.0x` Full-Resolution Sub-Pixel Alignment (Ban Coarse `0.25x`!)

AI image editors routinely introduce `1–6px` translational drift or `0.5%` scale jitter relative to the ROI crop.
- **NEVER** align at `0.25x` downsampled resolution (quantizes error to `4px` steps—causes visible double borders on thin wings, chains, and collar ruffles!).
- **ALWAYS** compute alignment at **`1.0x` native ROI resolution** using Sobel gradient magnitude template correlation (`cv2.matchTemplate(..., cv2.TM_CCOEFF_NORMED)` over Sobel edges in a bounded `±24px` search window) and warp back with `cv2.INTER_LANCZOS4`.

---

## 6. Visible-Only 4K Master RGB Lift vs. Unlifted Clean Plates (CRITICAL!)

After placing an AI-generated plate into native `W × H` canvas coordinates, **explicitly classify whether the layer is a *Visible Surface* (`lift_4k=True`) or an *Occluded Backing Plate* (`lift_4k=False`)**:

### A. Visible Surfaces (`lift_visible_4k_rgb`)
1. Compute `occluder_mask`: union of alpha masks of ALL layers sitting in front of this layer, dilated outward by a safety margin (`5–18px` depending on boundary sensitivity—e.g., `14px` around high-chroma cheek stickers, `12px` around eyes, `18px` around chin jawline on `neck_cylinder_bleed`).
2. Compute smooth blend weight `vis_w = 1.0 - GaussianBlur(occluder_mask, sigma)` and blend strictly inside the layer's alpha:
   ```python
   out_rgb = ai_rgb * (1.0 - vis_w) + master_4k_rgb * vis_w
   ```
3. **Why this works**: Every visible pixel at neutral rest is **1:1 identical to the 4K master** (`0.00` AI drift), while occluded pixels underneath remain spotless generative completion.
4. **Special Case — Optical Eyes**: Lift visible 4K RGB strictly onto open sclera outside `dilate(iris, 5) | dilate(lashes, 2)`, and onto open iris outside `dilate(catchlights, 2) | dilate(lashes, 2)`—restoring exact 4K shading while keeping behind-iris sclera spotless white for `0.64x` Shocked pupil shrink.

### B. Unlifted Clean Backing Plates (`lift_4k=False`)
**NEVER** blindly run 4K visible lift over newly completed occluded surfaces—any mask misalignment of even `2–4px` immediately stamps dark foreground knitwear, hair, earrings, choker rings, or wrist ink back onto the hidden layer! Keep explicit `lift_4k=False` (or strictly mask-verified via `asset_tools.py detect-outline`) for:
- Clean back hair revealed behind sailor collars / necklines during head turns
- Clean sailor collar / blouse fabric revealed beneath moving side hair or rolled lace
- Clean pleated skirt revealed behind moving waist belt / silver chain / bow tails
- Clean thighs/stockings revealed behind moving skirt lace & cast shadows
- Clean bare neck revealed behind choker / earrings
- Completed behind-head palms revealed behind cuffs / hair strands

---

## 7. Anti-Hallucination Foreground Masking & Bright-White Fabric Protection

AI editors frequently hallucinate extra hair volume, wider wing scallops, or thicker sleeves extending past `<master_image>`'s outer silhouette.
1. **Raw vs. Interior-Filled Foreground Hull (CRITICAL for Bright-White Cloth!)**:
   - Compute raw `master_fg` from `<master_image>` (`mean(|master_rgb - bg_med|) > thr`, plus `2px` anti-aliasing dilation).
   - **TRAP**: Bright off-white fabrics (e.g., sailor collars or blouses at `RGB [251, 241, 250]` against `#F0F2F8` canvas) sit only `5–14` RGB levels from background—so raw `master_fg` punches internal holes right through white clothing, letting dark back hair or crimson twintails poke straight through!
   - **FIX**: Always compute **`master_fg_fill = scipy.ndimage.binary_fill_holes(master_fg)`** for interior cloth retention and outer ruffle recovery, while using fast `cv2.dilate(..., cv2.getStructuringElement(cv2.MORPH_ELLIPSE, ...))` instead of slow multi-iteration SciPy dilations.
2. Intersect outer silhouette layers (back hair, sleeves, wings, skirt, outer collar ruffles) with `master_fg_fill` via `scripts/asset_tools.py guard` so zero phantom blobs inflate the silhouette and zero off-white canvas triangles paste onto outer ruffles.
3. **NEVER** stamp arbitrary rectangular `bleed_zone` blocks onto hand/arm/neck layers—any bleed extension must stay strictly behind an opaque occluding foreground layer (`occluder_mask & master_fg_fill`) so zero skin brick ever spills into white negative space beside ears or earrings!
