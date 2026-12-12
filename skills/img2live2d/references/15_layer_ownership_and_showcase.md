# Isolated layers and automatic expression playback

Use these checks when the reference still looks good but the assembled model loses a small detail or a demonstration brings back an old expression. Keep the approved art, presets and motion inputs frozen for the comparison.

## Locate the first bad stage

1. Register the reference crop, mesh coordinates, source UVs and the released texture page. Check the crop at display size and at 2–4×. Record camera, side as seen on screen, pose, time, texture size and model hash.
2. Render the suspected owner alone, its neighbor alone, and the stack with each one disabled in turn. Use transparent RGBA for measurement. Inspect light, dark and saturated backgrounds for halos. Hide additive highlights too. A bright shirt behind a hole can look like silver until the underlayer moves.
3. With transforms held fixed, look for missing solid interiors, extra hair tips in negative space, duplicate ink under translucent seams, old silhouettes and fixed shadows exposed by moving jewelry. Change one transform at a time. A mark that stays with the base after its pendant moves needs a layer correction. A contact shadow that belongs to the base may be intentional.
4. Restore missing art from the registered source. Assign each moving outline once, keep coverage underneath, and retain the anti-aliased edge. Verify the mapping by matching interior pixels before copying. Avoid global color keys, erosion of fine tips and broad opaque patches. A thin strand is allowed to leave real negative space.
5. If the split passes but poses fail, test relative motion. Anchor both ends of a neckband to corresponding points on the neck, keep its front hardware attached, and let the free tip swing. Follow the supporting sleeve with the shirt allowance under the seam. Check every old anchor plus the new one. Compare signed triangle areas on the painted part of the mesh, reporting any folds in transparent margins separately.
6. Reassemble from the frozen baseline in a new directory. Check the actual Web pages, packed textures and both native resolutions. Re-run turns, tilt, opposing head and body motion, stops and reverse motion. Use [contact traces](14_motion_contacts.md) for separation in motion. Inspect worst frames and neighbors as well as the full image.

## Braids and ribbon crossings

Trace a single weave from its attachment to the first free strand. Check each side separately. Small differences in mesh density, atlas scale and sorting can hide a fault on one side.

1. Match a user crop by fitting the pose and camera to a rigid point such as the knot. Save the old render at that pose before tuning. Confirm the old model reproduces the problem, then reuse the same controls and framing.
2. Compare the original isolated hair and fabric, the split after restoring high-resolution detail, and the packed layers. A color match against the finished illustration can put the visible braid back onto the ribbon underneath. A dark-edge cleanup can also copy ribbon color into the hair. Recover the hidden cloth from its own source, retaining the edge and backing. Check small transparent pinholes against both backgrounds.
3. Follow shared material points in the final deformed meshes. Give the braid root and crown the same motion through the overlap. Release gradually into the independent braid and lock physics. If a point lies beyond a sloped crown boundary, use an interior tangent or stable local affine fit. Check signed triangle areas after the last correction. Clamping extrapolated barycentric weights can fold a neighboring triangle.
4. Sweep through the angle at which the far braid is sent behind the cheek. Verify the relative positions of hand, ribbon, braid, face and foreground hair with final draw indices and visible pixels. Check for a jump on the way back. Move the ribbon knot, tails and fastener together when the whole group belongs behind a braid. Keep the joint covered as the free ribbon swings.
5. Record peak and 95th percentile root slip, free tip travel, fold counts in painted and transparent regions and the worst frames. Inspect corners with opposite roll, pitch, lean and full ribbon swing. Repeat against compiled drawables and their own UVs. A clean upper seam does not certify the lower strand.

## A repeatable pixel test

Make independent masks from approved art or hand-checked material points. Keep them with the failed baseline. Never derive the expected silhouette from the candidate alpha. Register all three images for each frame to one size and origin. For a static split use UV crops. For moving checks use the renderer to export isolated layers with identical transforms, clipping, time and physics. Update the mask in the same coordinates from an independent reference.

Use straight RGBA PNGs and a single-channel 8-bit grayscale mask with integer values. The labels are categorical. Use nearest-neighbor resampling only.

| Mask value | Test |
| --- | --- |
| 0 | Ignore unmeasured areas and uncertain edge antialiasing |
| 1 | The owner must cover a solid interior at or above minAlpha |
| 2 | The owner's alpha must stay below traceAlpha in clear space |
| 3 | Both layers reaching traceAlpha at the same point signals forbidden duplicate coverage |

Use 3 only where a second copy is explicitly forbidden. Exclude backing, ordinary overlap, cast shadows, transparent lace and intentional blends. If an area needs two tests, submit two masks. The script measures coverage. It cannot tell whether two pieces of ink have the same color or meaning. Inspect actual RGB and the composite as well.

Example manifest for one registered pose. Thresholds and pixel budgets are examples. Choose them for the intended texture scale and lock them before evaluating candidates. List the required frames independently of the files produced.

```json
{
  "checks": [{
    "name": "pin-vs-knot",
    "minAlpha": 245,
    "traceAlpha": 12,
    "limits": {"missing": 0, "stray": 0, "duplicate": 0},
    "requiredFrames": [0],
    "frames": [
      {"id": 0, "owner": "pin.png", "other": "knot.png", "mask": "zones.png"}
    ]
  }]
}
```

Run from the skill folder with Pillow and NumPy available.

```sh
python -B scripts/test_layer_ownership.py
python -B scripts/verify_layer_ownership.py --manifest review/plates.json --out review/report.json
```

Use distinct names per view, resolution and variant. Only declare budgets for labels present in every frame of that check. Paths are relative to the manifest. A failed measurement returns a nonzero exit code and records the frame, pixel count, checked area, half-open bounding box and hashes. Treat a missing frame or empty test area as invalid. Prove the old defect fails and inspect the result on the new release. A static UV check alone covers no movement.

## Keep automatic playback consistent with selected expressions

- List all routes to the same face. Include the expression panel, automatic demo or idle mode, mic, camera, combined tracking, shortcuts, preview clips and shipped motion files where available. Route each through the approved preset or a shared expression resolver. Keep event timing, breathing and head motion separate. Avoid a second set of literal face values in the demo.
- Exercise the actual mode controls, interpolation, solver and draw list. Enter from every preset, including tears, asymmetric eyes, tongue, puff and large vowels. Inspect residual effects after settling. Exit to the previous selection and verify that manual settings survive. Test both a live overlay and its release while the demo is playing.
- At each peak solve the approved preset at the **same** head and body pose, gaze, camera and physics state. Compare effective jaw, lip family, mouth offset and shrug, cheek inflation, eye symmetry, final face contour and lip vertices. Compare the ordinary panel angle separately. A mouth can match at a bad head angle. Inspect intermediate frames for doubled mouths or a sudden change of silhouette.
- Sample before onset, peak, release and the first frame after wrapping. Remain in the mode through a second pass at a different frame rate. Save a continuous preview with the worst poses, neutral return and loop boundary. Keep a test that fails when old jaw weights or stale tears are deliberately replayed. A comparison of raw parameter tables alone misses late overrides.
- Report which paths used a real renderer, replayed inputs, offline native evaluation or an actual tracking device. Keep release hashes and previous results. Recheck earlier seams after combining changes, especially on opposite twists where matching one anchor can pull another loose.
