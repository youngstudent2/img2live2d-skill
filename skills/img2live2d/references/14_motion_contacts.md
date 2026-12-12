# Moving contact checks

Use this workflow when a prop drifts, a seam opens, a body looks flat in motion or one renderer differs from the approved pose. Apply it to new characters during planning, then reuse the same checks for repairs. Keep the original illustration and its style.

## Before splitting

Add a row to the interface map for every boundary that can be revealed. Include both ends of an attachment. Name the visible ink owner, receiving surface, hidden backing, shadow caster, draw order, mask, expected motion and camera. Mark intentionally open spaces explicitly.

| Interface | What to author | Check |
| --- | --- | --- |
| Fixed seat, ring, clip, knot | Mark the same physical contact in both local meshes. Use two or three points for orientation. | Measure projected separation, rotation and shape under pitch, roll and a hard stop. |
| Hand to hair, neck to collar | Record the allowed contact zone and the occluder on each side. Complete the skin and garment under each occluder. | Check the wrist and hand separately. Keep the hand behind the intended locks. Check the chin, neck and collar together under opposite rotations. |
| Strap, ribbon or trim split into pieces | Mark both endpoints, rigid hardware and flexible portion. Reserve a shared region across each cut. | Check the signed overlap across the whole cut, including the two outer edges. Verify buckle aspect and the attachment at the far end. |
| Fold, skirt, leg or wing | Identify an actual shaded backing surface, its edge anchors and the silhouette that must remain open. Plan continuous membrane and rim coverage. | Inspect the exposed area on light and dark backgrounds during opposite motion, return and hold. |
| Eye or expression | Assign the eye white, iris edge, upper and lower lid corners, sockets, skin and outlines separately. | Combine gaze, half-closure, smile, wink, speaking and head turns. Measure the outside corner and visible pixels beyond the face. |

Estimate the full reveal from relative motion in the planned input range. Leave bleed for interpolation and the smallest shipped atlas. A global dilation can cover lace openings, ink tips and natural negative space. Restrict extensions to identified material cuts.

## Split and bind

1. Toggle one layer at a time at neutral and a diagonal turn. Inspect RGB, alpha, mask, final order and a solo render. Track every contour and highlight across its neighbors. A layer named “buckle” can contain the strap while the actual metal is painted on a different layer. Check duplicate silhouettes in straps, clothing, hair, charms and lace. Preserve thin intended islands and antialiasing. Save the area changed per layer and verify untouched pixels.
2. Check both packed layouts independently. Resolve regions from the actual UV mapping, page size and origin. Fail if the expected footprint changed. Compare the visible pixels of the unmodified and rebuilt atlas at equal size. Create lower resolutions from the corrected source and check their edges again.
3. Bind rigid seats in material coordinates. For example, record the containing triangle and barycentric weights on the crown and sample that same triangle after deformation. Carry both ring and shadow with the moving attachment. Let only the pendant swing. Share a frame across a bow knot, loops and tail roots. Introduce spring movement after the last shared stroke.
4. For soft contact, solve the shoulder, cuff and wrist first, then allow bounded sliding near the ear. Follow the jaw at the top of the neck and the torso near its base. Keep a real backing between diverging cloth panels, pinned to both panels. Clip multiply shadows to their receivers. A shadow alone cannot close a hole. Draw both legs' base materials before crossing trim.
5. For volume, follow the local tangent of the shirt, separate the front and back panel depths, and reduce movement at the belt and neckline. Compare the near and far panel widths and the signed displacement of a button relative to the belt at both turn directions. Check that hard pins retain their proportions. If a lock causes new folds or separates the next joint, revise the binding and retest the chain.
6. Verify the first faulty stage. With motion frozen, distinguish missing paint from an incomplete mask or wrong draw order. With one driver at a time, distinguish a drifting root from a moving free end. Inspect combined motion after the isolated fix.

## Motion and release review

- For a narrated test, keep timecoded claims, measured observations and planned tests separate. Mark switches to comparison avatars. Preserve the old source, atlas, compiled model, profile and exact control trace by digest. Map each finding to one test and one comparison. See [live speech](./12_live_speech.md) for timing and audio.
- Run slow diagonals, ordinary tracking, independent head and body directions, opposite secondary motion, abrupt stops, a hold through settling and a return. Include combinations within each shipped profile and label over-range stress separately. Check held-out motions, small input, speech while changing expressions, tracking loss and recovery.
- Replay both builds with the same timebase, controls, physics warm-up, zoom and crop. At normal and quarter speed inspect the worst frame, neighboring frames and the full chain. Use contrasting backgrounds or transparent renders. A fixed box that includes the space outside a turned silhouette can count intentional background. Confirm ownership with a following mask or a local crop.
- Measure painted mesh folds as well as raw inversions. Keep the raw counts. A transparent centroid can have visible edges. Inspect texture coverage and final pixels. Record novel folds separately. Check the unmodified neutral, the moving material and the neighboring attachment after each repair.
- Run all checks again on the combined build. Read each compiled drawable table independently and match by ID. Adding vertices anywhere can shift the offsets of unrelated parts. Check expressions, mask order, physics, profile identity, references and texture sizes from the actual archives. Verify both Web and native. Keep device latency, client loading, offline core evaluation and image review as separate results.
- Deliver a ledger with time, defect, cause, correction, evidence path, remaining limits and build identifier. Save reproducible input and a no-label before/after motion comparison. Keep private clips, transcripts, machine paths and character-specific thresholds out of shared skills.

## Trace format

Run from the skill directory with Python 3.10 or newer.

```sh
python scripts/verify_motion_contacts.py --trace trace.json --profile profile.json --out report.json
python scripts/test_motion_contacts.py
```

The project adapter samples the actual renderer or compiled model. Use an identical ordered array of input dictionaries in `poses`. In `before` and `after`, supply one row per pose for every named check. Keep units consistent, for example original canvas pixels. Save the build and input hashes beside the trace. Calibrate the profile from the design, visible seam width and acceptable references before evaluating the candidate. The small example below only exercises the file format.

```json
{
  "poses": [{"turn": -1}, {"turn": 0}, {"turn": 1}],
  "before": {"ring": [[0,0,2,0],[1,0,1,0],[2,0,4,0]]},
  "after": {"ring": [[0,0,0,0],[1,0,1,0],[2,0,2,0]]}
}
```

```json
{
  "minFrames": 3,
  "coverage": {"turn": [-1,1]},
  "checks": {"ring": {"kind": "pin", "limit": 0.25, "reduceMean": true}}
}
```

| Kind | Row | Error tested against limit |
| --- | --- | --- |
| `pin` | `[ax,ay,bx,by]` | Distance between material anchors |
| `slide` | Same as pin | Distance beyond `freeTravel`. This is a joint proxy. Inspect actual exposure separately. |
| `overlap` | `[signedOverlap]` | Shortfall below `minOverlap`. Negative input denotes a hole. Use a zero limit where a minimum is required. |
| `depth` | `[turn,relativeTravel]` | Shortfall below `minTravel` for the declared `axis`, `sign` and `minTurn`. Subtract common torso movement first. Both directions are required. |

The report includes peak error, P95, mean, worst frame, pose and hashes. Positive `limit` allows residual error. Set `reduceMean` only where improvement is required. The tool fails on missing data, nonfinite values, insufficient range and out-of-limit samples. A passing trace verifies the supplied contacts. It cannot establish pixel coverage, source authenticity, temporal continuity or measured device latency on its own.
