# Stage 0 — plan the model before generating artwork

**制作新模型需要 Nano Banana 3。** 自动拆件和补画需要 Antigravity 或已接入助手的图像编辑 API。下面的计划命令只读本地图片尺寸，不上传立绘，也不消耗生成额度。

**New artwork requires Nano Banana 3** through Antigravity or a connected image-editing API. Check the available tools for support editing a supplied image. If neither is available, explain what is missing before generation and continue independent preparation. Never request a key in chat or store credentials in the project. Playback, inspection and rebuilding from archived artwork work without image generation.

For a new project, [`init`](10_project_and_studio.md) also writes `rig_spec.json`. Either preview the plan here before initialization or use the existing project files.

## 1. Generate a draft

Run from the project directory. Replace `<skill>` with the installed `img2live2d` folder. Use the first command to preview JSON. After confirming scope, run the second to save the plan beside the artwork.

```sh
node <skill>/scripts/l2d.mjs plan --image character.png --tier T5 --expressions 16
node <skill>/scripts/l2d.mjs plan --image character.png --tier T5 --expressions 16 --out rig_spec.json
```

The standalone equivalent is `python <skill>/scripts/plan.py` with the same options. Use Python 3.10+ and Pillow for supported image formats. PNG dimensions can also be read from the header with Python alone. The command makes no network requests. `generation.access` stays `unchecked` until you confirm the assistant's tools. A generated spec records intended work, never a passing test or an approval.

- `--out DIR` creates `DIR/rig_spec.json`. `--out FILE.json` writes a specific file. An existing plan is preserved unless you deliberately specify `--force`. Keep artwork under the project root. If the source lies outside, the output suggests a relative path under `assets/`. Copy the image there before proceeding.
- `--expressions 16` sets the count. `--expressions neutral,smile,puff` sets names and derives the count. Alternatively use `--expression-count 16` or `--expression-names neutral smile puff`. Names are exact and unique. Include a selectable default expression once. Exclude accessories and synthetic neutral calibration frames. Replace tier counts with the intended roster before binding. Reconcile the actual export against the saved spec.
- `--deliverable` accepts `psd`, `web`, `vts`, `psd+web` or `all` and their full mode names below. `--cook auto|on|off` controls only the review loop. `--cook-dir PATH` limits detection to `PATH/SKILL.md`.
- Inspect framing, pose, crossings, optional accessories and the original line quality yourself. If important decisions remain open, ask for the tier, deliverables, expression roster and overrides together. Review any warnings. When the user has already specified the scope, use it.

## 2. Six production tiers

[tiers.json](../presets/tiers.json) defines the defaults. Use the resolved `rig_spec.json` for every later stage, including exemptions. Full-body examples in the manuals illustrate detailed work. They do not increase the layer budget, crop count or critic count of smaller projects.

| Tier | Typical use | Layers / folders | Crops | Core + deep-clean plates | Head yaw / pitch / roll | Body / lean | Default presets |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | Head turns, gaze, blink and mouth | 18–35 / 4–5 | 1–2 | 0–4 + 0 | ±15° / 12° / 12° | Breath only | 3 |
| T2 | Bust, gaze and hair motion | 45–80 / 6–7 | 3–4 | 6–10 + 0 | ±22° / 18° / 18° | ±6° / 0 | 4 |
| T3 | Half-body streaming, independent eyes and lip sync | 90–140 / 8 | 5–7 | 14–18 + 0 | ±30° / 25° / 25° | ±10° / 0.4 | 6 |
| T4 | Full body, detailed costume, limb and hair motion | 150–210 / 9–10 | 7 | 20–24 + 2–4 | ±35° / 30° / 30° | ±14° / 0.7 | 10 |
| T5 | Detailed full body and closed-loop arm IK | 220–350 / 10 | 7 | 24 + 6–9 | ±42° / 38° / 34° | ±18° / 1 | 16 |
| T6 | Macro close-ups, secondary motion and optical-flow keyforms | 350–500 / 10 | 7 | 24 + 6–9 | up to ±45° / 40° / 38° | ±18° / 1 | 16 |

T5 and T6 also budget for reference expressions. T6 includes four alternate head views and dedicated extreme mouth references. `generation.plannedImages` counts core and clean plates, alternate head views and reference images. Actual API charges depend on reuse, retries and the provider. `roiRange`, `coreRange` and `cleanRange` record the adaptable limits. Initial plans use the upper ROI and folder counts and the lower plate counts. Adjust these to the actual visible regions. T1 can reach zero edits when its small motion reveals no missing surfaces.

**Every Studio delivery** includes [the browser checks](11_studio_delivery.md) in `qaGate.studioChecks`. Keep these checks when resuming an older spec. T1 includes normal pointer following, eye and mouth motion, 15 seconds per camera with at least 24 samples per second, directional switches and a visual review. The `videoRegression` field controls the additional high-tier regression suite. PSD-only plans omit Studio checks.

| Tier | Additional checks for a moving model | Review boards / critics | Cook in auto mode if installed |
| --- | --- | --- | --- |
| T1 | Syntax, aligned-layer inspection and rest alignment | 0 / 0 | Off |
| T2 | Rest drift, aligned-layer inspection and four corners | 0 / 0 | Off |
| T3 | T2, sweep and basic math checks | 6 / 1 | Off, optional |
| T4 | Inspection, static order audit, sweep, ten math checks and 12 corners | 8 / 1 | Bounded, 3–5 rounds |
| T5 | T4 plus alpha/halo checks, two cameras and all directed expression changes | 10 / 2 | Full review |
| T6 | T5 plus full-resolution boundaries, body-fixed head limits and every accessory toggle | 10 / 2 | Extended review with resumable notes |

For T5 and T6 include the live HUD check alongside the ten boards. Both independent reviewers must approve with no unresolved P0/P1. Both tiers run 24 fps motion checks in `close-up` and `full-body`. For `N` actual presets, run `N × (N − 1)` transitions **in each camera**. For instance, 16 presets require 240 directed transitions per camera and 480 in total, plus the single-preset clips. Record actual coverage separately. Missing tools, cameras, checks or reviewers are unresolved work.

## 3. Deliverables and overrides

- T1 and T2 default to `psd_and_studio`. T3 through T6 default to `psd_studio_and_vts`. The share package defaults to face tracking. Keep T1 and T2 within their limited head ranges even if VTS is requested.
- `cubism_psd_only` stops after Stage 3, including isolation of aligned layers, group and binary validation, rest composite and visual toggle checks. No atlas, Studio, motion checks, VTS or Cook loop is required.
- `webgl_studio_only` skips the PSD writer and native export. `vts_moc3_package` omits the PSD and public Studio, retaining the internal rig, preview, QA and export.
- `stages` lists the required steps after planning. `tasks` gives their order. For an order audit, build the static rig and packed atlases first. Only then run `zorder-audit` before animation. Read `qaGate` for review counts and video requirements.
- `masterImage` records the relative path, size and resolution guidance. Confirm the framing and set `source` to `agent_generated` for a separately generated master. T4–T6 need detailed linework. Inspect any image with a short side below 1500 px before committing to close-up QA. A resolution warning does not automatically change the tier.
- `layerBudget`, `motionScope`, `motionRange`, `features` and `inpaintDepth` can be refined with the user's constraints. Record changes before spending credits. With fewer than ten core plates, flag requested yaw above 25° or pitch above 20°. Recommend a smaller range or deeper completion. A positive motion range commits the rig to actual motion on that axis.
- Each `toggleableParts` entry needs a corresponding clean under-layer, even at lower tiers. Include the cost in the plan. For crossed arms, hands behind the head or other closed loops in T1/T2, consider smaller head-only movements or T4/T5 dual-anchor rigging.
- `cookMode.detected` looks for a `cook/SKILL.md` file under the project or home skill directories, including Antigravity, Codex, Claude Code and `.agents`. Set `--cook-dir` to the current installation if it lives elsewhere. Missing Cook disables only the loop. Keep exactly the planned QA requirements. If enabled, read Cook's instructions and prepare `cook/BRIEF.md`, `cook/SHOTS.md` and `cook/ROUNDS.md` from the same intake. Resume an unfinished run from the saved spec and ledger. No second intake is needed.

Use `python -B tests/test_plan.py` in a full checkout to verify the six presets, Cook fallback, PSD-only plans and camera counts without image generation.
