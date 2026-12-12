# Live VTube Studio motion and hair gravity

Use this for VTS 实测, a Studio/VTS mismatch, or hair that feels rigid or springy during a side-to-side shake (左右晃头、急停回弹). For an existing model, start with the installed version and the user's actual tracking mode.

**Test scope.** For diagnosis alone, keep the current model loaded and leave the files, tracking profile, hotkeys and framing unchanged. Observe the user's motion when a passive check is requested. When the task includes driving the test, use temporary inputs and release them at the end. Only apply repairs or switch builds when that work is in scope.

## Identify the running model

1. Use an authorized local VTS Public API session. Match `CurrentModelRequest` against `AvailableModelsRequest` by loaded ID and active `.vtube.json` filename. Resolve its `.model3.json` and compare with the live model reference. Multiple face and mouse profiles can share a display name.
2. Follow the references and compare SHA-256 of the installed and exported moc, physics, atlases and expressions. Record the installed baseline before switching. If the client is stale, report the mismatch. During an authorized repair, test the previous export separately to isolate the change. A matching filename or an export hash alone cannot prove which bytes VTS has in memory.
3. Record framing, expressions, hotkeys, tracking inputs, output ranges and smoothing. Check `GetCurrentModelPhysicsRequest` for enabled physics, legacy mode, external overrides, group IDs, strength, wind and multipliers. Keep these fixed across runs. A stationary control measures idle motion from wind, blinking and breathing.

**Tool limits.** The bundled `scripts/vts_api_client.py verify` loads and reframes the model even without `--deploy`. It counts expressions and injects a short mixed mouse/face sweep, omits explicit face roll and reports the supplied directory's moc hash. It cannot establish settling or toggle coverage. Adding `--deploy` also copies the bundle over the destination. For read-only access, use an existing authenticated session or an existing credential with `AuthenticationRequest` alone. The helper's `authenticate()` may request and save a new token if the existing one is missing or rejected.

## Reproduce the shake

- For scripted motion, drive the active mapping with `InjectParameterDataRequest`. For mouse follow, hold vertical input neutral and vary horizontal input. For face mapping, test yaw and roll separately before combining them. Leave physics outputs to VTS. Check **actual** head and body yaw, pitch and roll in `Live2DParameterListRequest`. Counter-roll can move a root in the opposite direction to the cursor. Mark any pose outside the mapping's reach as untested.
- One repeatable sequence starts with a neutral hold, eases to about 85% left travel, holds, crosses to the right in about half a second, holds, then performs three horizontal cycles near 1 Hz. Stop at center and keep sending neutral for at least two seconds or until settled. Repeat with small slow turns, fast reversals and full-range switches. Adapt travel and speed to the rig.
- Save the requested input, monotonic time, complete returned parameter vector and periodic `StatisticsRequest` FPS. Record the physics rate separately from fresh client logs. Compare the two runs by input and realized angles. If the response differs substantially, isolate smoothing, competing trackers or a different profile before judging the hair. Stop driving if the loaded model changes.
- Capture the actual client composite through a window capture or an already enabled VTS virtual output. Warm up until the model appears and verify that successive frames change during motion. If the first frames are black, keep the stream open and discard the startup frames. Use a bounded timeout. Compare an overview and close-ups of roots, temples, tips and collar at normal speed and in slow motion. Align frames by timestamps and pose. Note approximate alignment and unavoidable idle differences.

## Diagnose and repair

Use the observations to locate the failing stage. Apply changes to a staged copy when a repair is requested.

| Observation | Check and action |
| --- | --- |
| Web Studio drapes correctly, native hair rotates with the skull at held tilt | In an offline copy, hold both tilt signs with only the hair dynamics at rest. Trace the exported physics destinations to the native keyforms. If the static bend is absent, re-bake the relevant head/body roll and combined poses in the parent coordinate frame. Apply gravity once. |
| A highlight or adjacent strip pulls away from the same curl | Bind corresponding painted points on every contributing mesh. Use the [shared lock curve](03_pro_rigging_and_synergy.md#face-framing-hair) and the same tip driver across the intersection. Pin the root and clip. Keep unrelated short curls free. Check the sparse edge triangles through the reversal. |
| The head settles but the tip lashes back across center | Inspect each `Angle` output's `VertexIndex`. A later link can measure the bend **between** segments. Using that local bend for an entire long lock can amplify the second swing. Where the mesh expects an overall deflection, try a first-link angle. For long tails with separate controls, use independent near and far responses and blend their influence along the length. Retain relative angles where the rig expects local bends. |
| All hair starts and stops together, or the fix immobilizes it | Keep the roots attached. Give the fringe a short response, the sidelocks and braids a distinct follow-through and the longer tips a later, softer peak. Tune radius, mobility, delay and acceleration for timing, then input normalization and gain for amplitude. Change one group at a time. Recheck that moving tips still lag naturally and do not repeatedly hit parameter limits. |

Persist the fix in the exporter or the project's reproducible bake. In the bundled exporter, `physicsZones` replaces the default list. Preserve unrelated groups and check the generated destinations and link indices. The exporter derives particle settings from spring inputs. Direct particle overrides or custom normalization require an exporter change or a reproducible post-process. Rebuild and inspect the actual files used at runtime.

## Measure the result

1. Pick opaque root and tip landmarks and a matching pair across each shared seam. Bind them by barycentric coordinates in the rest mesh. Record side and resting strand length. Measure static drape after removing rigid head motion.
2. For each recorded sample, evaluate the matching moc offline with the returned parameters. Evaluate it again with only the hair dynamics at their rest values, preserving the same pose, expression and baked gravity. Use a settled same-pose reference if the physics channel itself supplies static drape. Track signed lateral displacement and total distance between these two tips. Measure seam separation between corresponding points in the live pose independently.
3. Mark the input stop and the time the head actually returns to its neutral band. Compare peak remaining displacement, the next opposite swing, settling time relative to idle noise and maximum seam separation over the whole sweep. Report both sides, units and the chosen window. Normalize by rest length across rigs. A smaller peak only counts as an improvement if held drape, natural lag, roots and the visible silhouette also pass.
4. Check frozen neutral, unchanged parts, draw order, opacity and triangle inversions over painted material. Inspect the visible composite at the worst frames. A mesh discrepancy can be hidden by another layer. Record direct API readings, offline reconstructed model distances and captured screen pixels separately.

**Worked example.** Two runs matched all 286 horizontal inputs and yaw readings. Starting when yaw returned within 1° of center, peak left/right tip displacement over the next 27 samples fell from about 221/240 to 48/53 model pixels. The values came from offline replay of live parameters. A repeat run and rapid reversals confirmed the reduced second swing. Choose a fresh baseline and tolerances for each rig.

## Reload and hand back

- For an authorized update, back up the installation and save the active settings. Record the log offset, unload, respect the model-load cooldown and recheck for edits after VTS auto-saves. Replace only intended assets, including the tested physics file if it changed. Preserve local profiles, IDs, pinned items, smoothing and hotkeys. Reload the selected ID and confirm it is active. On failure, restore the saved assets without overwriting concurrent changes.
- After a reload, confirm a fresh consistency pass, masks and expected mesh, parameter, texture and physics counts. For expression coverage, activate the requested expressions and accessory combinations, read back their active state, inspect the composite and clear only test changes. Release temporary inputs in a cleanup handler. If the same model is still loaded, restore any test changes to framing and active expressions even on interruption.
- Compare installed, exported and packaged runtime assets and verify ZIP CRC when shipping. Keep local configuration differences intentional. Exclude credentials, personal settings and unrelated log content from shared artifacts.
- Deliver matched before/after frames or a scrubber with a short result and residual limitations. Distinguish mouse input, simulated face input, live human tracking and offline evaluation. If VTS was unavailable, report live verification as pending.
