# 直播说话状态 / Microphone and webcam lip-sync

**说话时嘴唇跟音节开合，短暂停顿能合嘴，脸型保持稳定。** A phrase can span several lip closures. Keep the speech driver active through them. Ordinary speech must not select a laugh, switch the entire mouth drawing on each vowel, or drop the chin on every beat.

## 表情展示正常，开麦却复现旧版大笑

**以已经修好的展示版为准。每条能触发大笑的路径都要带上同一套修正。** In one rig the button set `laughWeight = 1`. Microphone takeover cleared that weight, yet a separate opening threshold could still select `mouth_expr_laugh`. The same drawing appeared without its width, height and jaw corrections. Changing the already-correct button would have affected the wrong path.

Trace the button, shortcuts, microphone, camera and combined input where supported. Log the selection source, visible mouth art, effective expression weight, scale and jaw response on the same frame. Separate the decision to show a laugh from the calculation of its final shape. Apply the accepted calibration once, wherever that expression is selected.

Run two independent checks at the reported head angle and through entry and exit.

- **普通说话** — Replay soft and loud syllables and pauses. Lips should open naturally and meet between syllables. Loudness alone should not force a laugh.
- **明确触发大笑** — Capture the corrected button at a known intensity. For each supported trigger, compare mouth width, opening, corners and chin against that reference at the same pose and intensity. If speech temporarily takes priority, verify the corrected laugh on restoration and record that live overlap was deferred. Mark unsupported triggers as untested. A run with no laughs cannot establish that the laugh looks right.

## Find the failing stage

Reproduce the original angle with the actual device controls. Keep the expression, gaze, body lean, camera and physics history fixed. Compare the same pose with input off, live silence and soft, normal and loud syllables. If the rig looks stretched even with lips at rest, inspect head projection first.

Follow the installed source. In the shared Web template, trace `features.js` → `beforeFrame` → `studio.js` → the normalized `mouth` binding. In a custom Studio, follow the tracker through the resolved frame parameters and solver to the visible layers. Start physical capture only on a user action. Keep a synthetic preview separate from live capture.

| Symptom | Inspect in order |
| --- | --- |
| Room noise opens the mouth or every word reaches full scale | Compare PCM level, speech gate, tracker output and final opening. An FFT display value averaged as loudness or two gain stages can saturate early. |
| A normal syllable turns into 大笑 or lengthens the face | Hold aperture constant and toggle live input. Check whether entry clears jaw damping, a baked smile fires from opening alone, or the lower face follows both jaw and lip shrug. |
| A second lip, tooth flash or pop appears only in motion | Step through near-closure, vowel changes and preset takeover. Inspect effective opacity, clipping, depth and the two corners under diagonal turns. |
| The mouth sticks open, the eyes blink twice or the head drifts on reconnect | Inspect the last **fresh** video frame, face validity, auto-blink, time since detection and which input last wrote the target. |

## Separate speech from expression

- Keep manual values and the selected preset as a base. Resolve a temporary pose each frame. While ordinary speech owns the mouth, cancel pending mouth switches and prevent vowel changes from replacing the speaking mouth. Preserve the character's eyes and expression. Keep speech jaw damping through closure and mid-word disconnects. Restore the intended base with its full calibration on exit.
- Drive one continuous cavity. Bring its edges to the same resting stroke as the lips meet. Keep teeth, fang and tongue attached and clipped. Let vowel shape change width and roundness independently of aperture. Check the character's natural smirk at rest.
- Measure jaw follow separately. For a normalized rig, try `jawTravel = aperture × jawRange × (1 − speechDamping)`. Calibrate against the neutral face at the same pose. A working example used 0.91 damping with speech peaks around half travel. These are starting points for that rig. Do not shrink manual controls or remove a deliberately expressive laugh.
- Let the UI distinguish inactive, speaking and paused states. Show resolved aperture and offer sensitivity adjustment when useful. A silent preview should include varied syllables, a short closure, a longer pause and return to rest. Stop preview on live takeover.

## Resolve input

**Microphone.** Subtract the PCM mean, measure RMS and convert to dBFS with a small positive floor. Estimate room level during non-speech. Use a bounded gate, soft compression and a separate peak limit. Test hum, broadband noise and isolated clicks. For vowel cues, sum linear power (`10^(dB/10)`) in bands computed from the actual sample rate and FFT size. Avoid driving mouth height from byte-spectrum averages.

Use elapsed time for attack and release, with interpolation weight `1 − exp(−dt/τ)`. As an example, try 27 ms attack, 36 ms release and a 145 ms speech hold. The hold reserves the mouth for speech while the aperture can already close. Check combined latency after tracker and Studio smoothing.

**Camera.** Compare jaw opening and lip closure with the inner-lip gap measured perpendicular to the corner line in image pixels, divided by corner span. Guard short or invalid spans. Sealed lips should close even with a lowered jaw. Check left and right with a single wink in the mirrored preview. Apply blinking and brow-to-mouth coupling once. Process each new frame once. After a brief dropout allowance, ease stale values to rest, clear the depth baseline and reacquire without a jump.

For offline MediaPipe projects, pin compatible JS, WASM and model files, verify their hashes and serve WASM as `application/wasm`. Test a cold start with external requests blocked. Check CPU fallback if GPU initialization fails. A moving camera preview alone does not prove that fresh face landmarks reach the solver.

**Together.** Keep the camera's expression and lip shape. Blend bounded aperture toward the microphone during speech, let valid facial articulation lead in silence, and allow audio alone after face loss. Avoid taking the larger opening each frame or letting a silent microphone erase valid camera motion. On cancellation, late permission, denial or disconnect, release any acquired tracks, callbacks and audio resources. Keep the other input working.

## Verify the actual build

1. Replay the same timed input before and after. Use a short synthesized phrase with distinct syllables, pauses and A/I/U, plus a loud transient and a quiet tail. Test several frame and sample rates. Inspect onset, closure time, peak opening, time at the limit and unintended painted-mouth frames. Test at normal speed and slow motion. A permanently closed mouth also fails.
2. Exercise the real controls with microphone alone, camera alone and both together. Use a controlled audio stream and a permitted test image on a canvas for device-free testing. Include a blank frame sequence, a frozen frame, return of the face, interrupted speech, switching presets and stopping each input. Verify the final pose, released tracks and intact manual settings.
3. Repeat the reported tilt, frontal view, yaw extremes, pitch-down with roll, blink and return. Use the [same-pose neutral reference](04_qa_pitfalls_and_cook_gates.md#d-existing-expression-repairs). Track projected eye-to-chin length change, separate chin displacement, painted opening and lower-lip clearance. Check visible mouth triangles for inversion and look for doubled outlines. Compare the live result with the agreed face tolerance and verify that non-live controls still work.
4. Save the build identity, test conditions, first and worst frames, and matched crops. Log timestamp, active input, face validity, speech gate, target and applied opening, expression source and weight, mouth scale, jaw damping and visible mouth layers together. Keep personal audio and camera frames out of portable reports. Distinguish synthetic replay, real tracker inference on test images, physical devices and [native VTS](06_live_vts_motion.md). Studio preset audits alone cannot establish live speech quality.

**Ordinary speech replay only.** In a tilted 635-frame synthetic speech replay, the maximum eye-to-chin increase fell from 17.13% to 0.69%. The painted laugh dominated 303 frames before repair and none afterward. Opening still varied between soft and loud sounds and returned to rest. This measures accidental activation during speech. Verify intentional laughter separately against the corrected preset.

## Review a narrated tracking test

1. Preserve the original recording and time base. Use local speech recognition for a first pass, then listen and look again around each defect. Check tracking product names, left and right, gestures, short laughter, music and model switches. Store raw and corrected transcripts separately. Give each issue a start and end, a visible symptom, a way to reproduce it and its verification status. A comparison character can illustrate the intended motion. Keep defects on that character out of the target's issue count.
2. If the recording shows a tracker preview beside the avatar, select a fixed crop for each mouth during several clean opening cycles. Exclude zooms, cuts, missing faces and occlusion. Normalize each aperture trace independently. Compare zero-lag correlation and the best alignment across a bounded range of shifts. Check the shift direction visually on both opening and closing edges. Repeat on a longer speech passage. Convert frames to time with the actual presentation timestamps. This estimates the relative timing of two rendered views. To attribute delay, log the source audio, tracking outputs, applied rig parameters and render timestamps separately.
3. Check low-amplitude input before changing face art. Measure resting, small and full openings for eyes and lips. Inspect mapping bounds and smoothing separately. Preserve full closure and blinks. Compare one parameter at a time against a standard profile, keeping the installed model intact. Test cheek puff into speech, fang position against the upper lip, and a happy laugh against an intentional smirk at matched head angles.

## Verify automatic expressions

- Treat continuous face motion, automatic laughter, and manually selected effects as separate behaviors. A sustained smile with compatible cheek and lip motion can drive the corrected laugh. Test a loud vowel, a tense grimace, a wink, smiling speech, genuine laughter and release. Keep deliberate tears and shading under explicit control unless the design specifies a trigger.
- Replay real speech and turning clips through the actual tracker and the application buttons. Log fresh, held and lost tracking frames separately. Test every preset during silence and speech with each supported input combination. Include switches in both directions. Inspect the final native export separately from the web preview.
- For an audio classifier, reserve unseen laughs and non-laugh sounds before tuning. Report detections and false triggers with denominators. Include brief laughs under music as a separate stress case. Keep recordings, extracted voices and personal telemetry out of skills and model archives.
