# Stage 1–2: 7-Zone ROI Crop-Zoom, Deep NB3 Occlusion Completion & 4K Pixel-Lift

## 1. Why 7-Zone ROI Crop-Zoom Is Mandatory

Image-editing models (Nano Banana 3, Gemini Image Edit, GPT-Image-Edit, etc.) output around `1K–2K` per call. Feeding an entire `2304×3456` vertical full-body illustration directly to extract eyes, mouth, jewelry, or collar ruffles compresses the eyes down to `~70px` wide—destroying catchlights, double-eyelid creases, eyelashes, and metallic hardware.

Always slice `<master_image>` into **7 overlapping high-resolution ROIs** saved with exact `[x0, y0, x1, y1]` pixel boxes in `<project_dir>/assets/rois/roi_map.json`:

| ROI Key | Coverage (Normalized Ratios of Character BBox) | Plates Extracted Here |
| :--- | :--- | :--- |
| `roi_full` | Full character canvas `[0.0, 0.0, 1.0, 1.0]` | Back wings, full twin-tails/back hair, behind-head arms/sleeves, full devil tail |
| `roi_head` | Upper ~44% centered on skull + hair + collar top | Clean face skin, front bangs/sidelocks, crown horns/ribbons/pins, neck/choker/earrings, Tier-2 deep-clean neck/crown/ears/hair strata, + 4 multi-view head angles |
| `roi_eyes` | Tight padded crop around both eyes + brows + cheek stickers | Sclera & lashes, complete irises, closed smile arcs, eyebrows |
| `roi_mouth` | Tight padded crop around lower nose + mouth + chin | Closed smirk line, open Vowel A (teeth/fang/tongue), Vowel I grin, Vowel U/O round |
| `roi_chest_bow` | Upper torso: collar + chest bow + suspenders + shirt | Clean white shirt torso, sailor collar ruffles, plaid bow & suspenders |
| `roi_torso` | Mid body: cardigan flaps + chest badges + cuffs | Cardigan front flaps (+ Tier-2 badge-free clean cardigan) |
| `roi_skirt_legs` | Lower body: waist belt/chain + pleated skirt + thighs/stockings | Waist belt/chain/bow, pleated skirt & lace (+ Tier-2 chain-free skirt), clean thighs/stockings, garters & sock bows |

---

## 2. Two-Tier Generative Occlusion Completion Matrix

### Tier 1 — 24 Core Plates + 4 Multi-View Head Keyforms (Minimum for WebGL2 Rig)
1. **Clean Underlying Base Plates** (strictly instruct the model to **remove foreground occluders and seamlessly paint the missing underlying surface** in identical brushstroke, lighting, and palette):
   - `face_skin_clean`: Remove ALL bangs, sidelocks, eyebrows, eyes, eyelashes, mouth, and stickers; paint smooth continuous forehead, temples, orbital skin, cheeks, nose bridge, and chin.
   - `shirt_torso_clean`: Remove sailor collar, chest bow, suspenders, cardigan flaps, and hair over chest; paint complete clean white/shaded blouse across the entire torso.
   - `legs_thighs_socks_clean`: Remove thigh garters, garter charms, sock bows, and front skirt shadow overhang; paint complete continuous thighs and sheer gradient stockings.
   - `twintails_back_full`: Remove head, neck, torso, arms, wings, and tail; paint continuous back hair & twin-tail flow behind the silhouette.
   - `wings_back`: Remove arms, sleeves, back hair, and cardigan overlapping wing roots; paint complete membrane & bone attachment to upper back.
   - `arms_cardigan_sleeves`: Remove head, hair, ears, and torso occluding wrists/hands/shoulders; paint continuous knit sleeves and behind-head palms/fingers.
2. **Foreground Structural Plates** (exact 1:1 silhouette isolation on clean transparency / uniform removable matte):
   - `hair_front_bangs_locks`, `crown_horns_ribbons_pins`, `neck_choker_earrings`, `eyes_sclera_lashes`, `eyes_irises_full`, `eyes_closed_smile`, `eyebrows_pair`, `mouth_closed_smirk`, `mouth_open_A_full`, `mouth_open_I_grin`, `mouth_open_UO_round`, `sailor_collar_ruffles`, `plaid_bow_and_suspenders`, `cardigan_front_flaps`, `waist_belt_chain_bow`, `skirt_pleated_lace`, `legs_garters_sock_bows`, `devil_tail_full`.
3. **4 Multi-View Head Keyform Plates** (for V3 Farneback dense optical flow):
   - `mv_head_yaw_left` (`-25°`), `mv_head_yaw_right` (`+25°`), `mv_head_pitch_up` (`+20°`), `mv_head_pitch_down` (`-20°`).

### Tier 2 — 6 Cubism Deep-Clean Occlusion Plates (Mandatory for Commercial Cubism Delivery!)
Without Tier-2 deep-clean plates, secondary sub-layers split from a shared Tier-1 plate will show **ghost imprints when accessories are toggled off** or **narrow seam gaps under extreme `±35°` Cubism rigging**. Always generate these 6 deep-clean plates in parallel:

| Deep-Clean Plate | ROI Source | What Must Be Removed & Inpainted by NB3 | Commercial Benefit |
| :--- | :--- | :--- | :--- |
| **`neck_clean_no_choker`** | `roi_head` | Remove choker band, ring, heart charm, earrings, and hair over throat; paint continuous smooth neck cylinder + collarbones + upper chest transition | True choker toggle-off + zero gap on extreme `Pitch +30°` chin lift |
| **`cardigan_clean_no_pins`** | `roi_torso` | Remove ALL pins, badges, safety pins, chest crest, and overlapping hair/collars from the knit cardigan; paint continuous cable-knit texture underneath | 100% toggleable badges/pins in Cubism with zero ghost outline on knitwear |
| **`crown_clean_no_acc`** | `roi_head` | Remove devil horns, horn rings, twin-tail bows, bat hairclip, and X hairpins; paint uninterrupted hair crown strands, part line, and angel-ring gloss | 100% toggleable horns/ribbons/hairpins + intact hair beneath moving horn roots |
| **`front_hair_strata_clean`** | `roi_head` | Generate **independently completed** center bangs plate (no side hime locks) AND side hime locks + thin braids plate (no center bangs, roots extending smoothly upward into crown) | Large opposing hair physics / manual hair parting in Cubism with zero strip overlap artifacts |
| **`ears_and_earless_face`** | `roi_head` | Cleanly complete independent ears with generous `+25–40px` inward skin root bleed + clean cheek silhouette where ears attach | Zero ear-root detachment even at extreme `±35°` Cubism yaw |
| **`skirt_tail_clean_no_acc`** | `roi_skirt_legs` / `roi_full` | Remove waist belt, silver hip chain, bat charm, and waist ribbon from pleated skirt (repaint clean tartan pleats underneath), AND remove tail bow from devil tail stem (repaint continuous sleek tail curve) | Free-swinging waist chain & tail bow physics + toggleable chain/bow with zero imprints |

---

## 3. Prompting Rules for Reference-Preserving Generative Split

When prompting Nano Banana 3 / Gemini Image Edit / GPT-Image-Edit for each plate:
1. **Strict Canvas Lock**: *"Keep the EXACT canvas dimensions, camera angle, pose, proportions, lineart weight, color palette, and shading of the reference ROI. Do NOT re-pose, zoom, crop, shift, or beautify the character."*
2. **Explicit Remove-and-Inpaint List**: Enumerate every foreground item to erase AND explicitly describe the surface texture to reconstruct underneath (e.g., *"Completely erase the white cat pin, red bat pin, and silver safety pin from the left knit cardigan flap, and seamlessly continue the dark charcoal cable-knit ribbing across the erased areas"*).
3. **Clean Background Separation**: Request a pure flat neutral background contrasting cleanly with the extracted subject (or native alpha PNG when supported) so alpha extraction leaves zero halo fringe.
4. **Never Ask for Generic AI Glow**: Ban trigger words (`luminous`, `radiant`, `sparkling`, `HDR`, `cinematic bokeh`, `soft glow`) that shift contrast/saturation away from the 4K master.

---

## 4. `1.0x` Full-Resolution Sub-Pixel Alignment (Ban Coarse `0.25x`!)

AI image editors often introduce subtle `1–6px` translational drift or `0.5%` scale jitter relative to the ROI crop.
- **NEVER** align at `0.25x` downsampled resolution (quantizes error to `4px` steps—causes visible double borders on thin wings, chains, and collar ruffles!).
- **ALWAYS** compute alignment at **`1.0x` native ROI resolution** using Sobel gradient magnitude phase/template correlation (`cv2.matchTemplate(..., cv2.TM_CCOEFF_NORMED)` over Sobel edges in a bounded `±24px` search window) and warp back with `cv2.INTER_LANCZOS4`.

---

## 5. Visible-Only 4K Master RGB Lift (`lift_visible_4k_rgb`)

After placing an AI-generated plate into native `W × H` canvas coordinates:
1. Compute `occluder_mask`: union of alpha masks of ALL layers sitting in front of this layer, dilated outward by a safety margin (`erode_px` / `dilate_px`: `5–14px` depending on boundary sensitivity—e.g. `14px` around high-chroma cheek stickers, `12px` around eyes).
2. Compute smooth blend weight `vis_w = 1.0 - GaussianBlur(occluder_mask, sigma)`.
3. Blend RGB strictly inside the layer's alpha:
   ```python
   out_rgb = ai_rgb * (1.0 - vis_w) + master_4k_rgb * vis_w
   ```
4. **Why this is magic**:
   - Every visible pixel at neutral rest is **pixel-identical to the 4K master** (`0.00` AI drift, crisp original brushwork!).
   - Every occluded pixel behind bangs/collars/eyes/badges stays **100% spotless NB3 generative completion** (zero dark shadow stains, zero sticker ghosting, zero cutout holes when parts move!).
5. **Special Case — Optical Eyes**: Lift visible 4K RGB strictly onto the **open sclera outside `dilate(iris, 5)` & `dilate(lashes, 2)`**, and onto the **open iris outside `dilate(catchlights, 2)` & `dilate(lashes, 2)`**. This restores the master's exact cool mauve sclera corner shading & glassy iris contrast while keeping occluded behind-iris sclera spotless white for `0.64x` Shocked pupil shrink!

---

## 6. Anti-Hallucination Foreground Masking

AI editors frequently hallucinate extra hair volume, wider wing scallops, or thicker sleeves extending past the true outer silhouette of `<master_image>`.
1. Derive `master_fg` directly from `<master_image>` (`mean(|master_rgb - bg_med|) > 10.5`, with `2px` anti-aliasing dilation `master_fg_dil`).
2. Intersect outer silhouette layers (back twin-tails, outer sleeves, outer wings, outer skirt) with `master_fg_dil` so zero phantom blobs inflate the silhouette.
3. **NEVER** stamp arbitrary rectangular `bleed_zone` blocks onto hand/arm/neck layers—any bleed extension must stay strictly behind an opaque occluding foreground layer (`occluder_mask & master_fg_dil`) so zero peach/skin brick ever spills into white negative space beside ears or earrings!
