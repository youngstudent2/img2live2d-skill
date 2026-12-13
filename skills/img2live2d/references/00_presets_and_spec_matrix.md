# Stage 0 — plan the model before generating artwork

**制作新模型需要 Nano Banana 3。** 自动拆件和补画需要 Antigravity 或已接入助手的图像编辑 API。下面的计划命令只读本地图片尺寸，不上传立绘，也不消耗生成额度。

**New artwork requires Nano Banana 3** through Antigravity or a connected image-editing API. Check the available tools for support editing a supplied image. If neither is available, explain what is missing before generation and continue independent preparation. Never request a key in chat or store credentials in the project. Playback, inspection and rebuilding from archived artwork work without image generation.

For a new project, [`init`](10_project_and_studio.md) also writes `rig_spec.json`. Either preview the plan here before initialization or use the existing project files.

[试用 T1 · Q版 Gemini娘](https://youngstudent2.github.io/img2live2d-skill/t1/) · 103 层、8 组、6 个表情。试试左右跟随、笑眼和抬头，再对照[逐帧检查](16_regression.md)。该示例复用旧 T3 素材，按新版 T1 整理。

## 1. Generate a draft

Run from the project directory. Replace `<skill>` with the installed `img2live2d` folder. Use the first command to preview JSON. After confirming scope, run the second to save the plan beside the artwork.

```sh
node <skill>/scripts/l2d.mjs plan --image character.png --tier T3 --expressions 16
node <skill>/scripts/l2d.mjs plan --image character.png --tier T3 --expressions 16 --out rig_spec.json
```

The standalone equivalent is `python <skill>/scripts/plan.py` with the same options. Use Python 3.10+ and Pillow for supported image formats. PNG dimensions can also be read from the header with Python alone. The command makes no network requests. `generation.access` stays `unchecked` until you confirm the assistant's tools. A generated spec records intended work, never a passing test or an approval.

- `--out DIR` creates `DIR/rig_spec.json`. `--out FILE.json` writes a specific file. An existing plan is preserved unless you deliberately specify `--force`. Keep artwork under the project root. If the source lies outside, the output suggests a relative path under `assets/`. Copy the image there before proceeding.
- `--expressions 16` sets the count. `--expressions neutral,smile,puff` sets names and derives the count. Alternatively use `--expression-count 16` or `--expression-names neutral smile puff`. Names are exact and unique. Include a selectable default expression once. Exclude accessories and synthetic neutral calibration frames. Replace tier counts with the intended roster before binding. Reconcile the actual export against the saved spec.
- `--deliverable` accepts `psd`, `web`, `vts`, `psd+web` or `all` and their full mode names below. `--cook auto|on|off` controls only the review loop. `--cook-dir PATH` limits detection to `PATH/SKILL.md`.
- Inspect framing, pose, crossings, optional accessories and the original line quality yourself. If important decisions remain open, ask for the tier, deliverables, expression roster and overrides together. Review any warnings. When the user has already specified the scope, use it.

## 2. Six production tiers · catalog v2

旧 T3、T4、T5、T6 依次对应新 T1、T2、T3、T4。新 T5、T6 增加遮挡补全、多视角和表情复查，头部最大转角与新 T4 一致。新项目默认 T3。预算有限选 T1。所有档位默认包含 PSD、Web Studio 与面捕 VTS 包。

[tiers.json](../presets/tiers.json) governs **new** plans. `init` defaults to T3, preserving the previous implicit T5 scope. The new T1–T4 carry the previous T3–T6 settings in order. The previous preview-only T1 and T2 have no direct equivalent. Use the original `rig_spec.json` for repairs and resumes, including projects without `tierCatalogVersion`. Do not reinterpret their tier labels, rewrite their budgets, regenerate accepted art or reset `plate_jobs`. If a user requests a new plan for a legacy project, compare a separate draft before replacing anything.

| Tier | Recommended source (long / short edge) | Layers / folders | Crops | Core + deep clean | Head views + expression refs | Planned images | Presets |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | 2048 / — | 90–140 / 8 | 5–7 | 14–18 + 0 | 0 + 0 | 14–18 | 6 |
| T2 | 3072 / — | 150–210 / 9–10 | 7 | 20–24 + 2–4 | 0 + 0 | 22–28 | 10 |
| T3 | 3072 / 2048 | 220–350 / 10 | 7 | 24 + 6–9 | 0 + 4 | 34–37 | 16 |
| T4 | 4096 / 2048 | 350–500 / 10 | 7 | 24 + 6–9 | 4 + 5 | 39–42 | 16 |
| T5 | 4096 / 3072 | 500–650 / 10 | 7 | 24 + 10–13 | 6 + 6 | 46–49 | 20 |
| T6 | 5120 / 3072 | 650–800 / 10 | 7 | 24 + 14–17 | 8 + 8 | 54–57 | 24 |

`generation.plannedImages` counts core edits, clean plates, additional head views and expression references. PSD-only plans skip views and expression references. Actual cost depends on reuse, retries and the provider. Initial plans use the upper ROI and folder counts and the lower plate counts. Count attempts in `plate_jobs`. A total of 14 accepted results after four failed attempts already uses T1's 18-call ceiling.

| Tier | Motion | Head yaw / pitch / roll | Body / lean | Chains | VTS atlas | Changes per camera |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | Half body, gaze and lip sync | ±30° / 25° / 25° | ±10° / 0.4 | 3 | 2048 | 30 |
| T2 | Full body, costume, limbs and hair | ±35° / 30° / 30° | ±14° / 0.7 | 5 | 4096 | 90 |
| T3 | Detailed full body and closed-loop arm IK | ±42° / 38° / 34° | ±18° / 1 | 5 | 4096 | 240 |
| T4 | Multi-view head, optical flow keyforms | ±45° / 40° / 38° | ±18° / 1 | 5 | 4096 | 240 |
| T5 | Extra diagonal occlusions and expression pairs | ±45° / 40° / 38° | ±18° / 1 | 6 | 4096 | 380 |
| T6 | Moving accessories and overlapping secondary motion | ±45° / 40° / 38° | ±18° / 1 | 7 | 4096 | 552 |

For four head views cover left, right, up and down. For six add both downward diagonals. For eight add the upward diagonals too. Select clean plates from actual reveal areas. More layers must serve independent movement or occlusion. Avoid cutting a continuous contour solely to meet a number. Tune the seeded expressions to the character and verify their visible differences at a fixed head pose. Named custom expressions and the offline fixture keep their own roster.

**Every Studio delivery** uses [browser checks](11_studio_delivery.md) in `qaGate.studioChecks`, including mouse following, two cameras, at least 15 seconds per camera at 24 fps, all directed expression changes and review at 1× and 0.25×. The additional high-tier video suite uses `videoRegression`. For N actual presets each camera covers N × (N − 1) transitions. With 24 presets that is 552 per camera or 1,104 across both. Report missing evidence, including unavailable cameras or reviewers.

| Tier | Additional moving-model checks | Boards / blind critics | Cook auto if installed |
| --- | --- | --- | --- |
| T1 | Layer inspection, sweep, one math check, four corners | 6 / 1 | Off, optional |
| T2 | Add static order, ten math checks and 12 boundary poses | 8 / 1 | Bounded, at most 5 rounds |
| T3 | Add alpha/halo checks, HUD and full video suite | 10 / 2 | Full, at most 10 rounds |
| T4 | Add multi-view boundaries, body-fixed head limits and accessory toggles | 10 / 2 | Resumable |
| T5 | S11 diagonal occlusion sequence and S12 expression comparison with head locked | 12 / 2 | Resumable |
| T6 | Also S13 multi-view alignment and S14 accessory reversals and settling | 14 / 3 | Resumable |

Keep the initial [blind review](04_qa_pitfalls_and_cook_gates.md) separate from targeted retests. Reviewers should receive an unmarked candidate and a common rubric without repair history. Preserve prior examples for separate before/after checks. Record issues by camera and frame. Count a reviewer once per candidate and resolve all P0/P1 findings before declaring the tier complete.

## 3. Deliverables and overrides

- All tiers default to `psd_studio_and_vts` with face tracking. Use `--deliverable psd+web` to omit native export. The VTS atlas size follows the CLI override, the manifest, the saved plan, then 4096 for legacy projects without a size.
- `cubism_psd_only` stops after Stage 3, including isolation of aligned layers, group and binary validation, rest composite and visual toggle checks. No atlas, Studio, motion checks, VTS or Cook loop is required.
- `webgl_studio_only` skips the PSD writer and native export. `vts_moc3_package` omits the PSD and public Studio, retaining the internal rig, preview, QA and export.
- `stages` lists the required steps after planning. `tasks` gives their order. For an order audit, build the static rig and packed atlases first. Only then run `zorder-audit` before animation. Read `qaGate` for review counts and video requirements.
- `masterImage` records the relative path, size and resolution guidance. Confirm the framing and set `source` to `agent_generated` for a separately generated master. T2–T6 need detailed linework. Inspect any image with a short side below 1500 px before committing to close-up QA. A resolution warning does not automatically change the tier.
- `layerBudget`, `motionScope`, `motionRange`, `features` and `inpaintDepth` can be refined with the user's constraints. Record changes before spending credits. With fewer than ten core plates, flag requested yaw above 25° or pitch above 20°. Recommend a smaller range or deeper completion. A positive motion range commits the rig to actual motion on that axis.
- Each `toggleableParts` entry needs a corresponding clean under-layer, even at lower tiers. Include the cost in the plan. For crossed arms, hands behind the head or other closed loops in T1/T2, consider smaller head-only movements or T3–T6 dual-anchor rigging.
- `cookMode.detected` looks for a `cook/SKILL.md` file under the project or home skill directories, including Antigravity, Codex, Claude Code and `.agents`. Set `--cook-dir` to the current installation if it lives elsewhere. Missing Cook disables only the loop. Keep exactly the planned QA requirements. If enabled, read Cook's instructions and prepare `cook/BRIEF.md`, `cook/SHOTS.md` and `cook/ROUNDS.md` from the same intake. Resume an unfinished run from the saved spec and ledger. No second intake is needed.

Use `python -B tests/test_plan.py` in a full checkout to verify the six presets, Cook fallback, PSD-only plans and camera counts without image generation.
