# 新角色工程 / Character project and Web Studio

For individual locks, tails, ribbon strips, arms or moving seams, see [自动骨骼、蒙皮与接缝](13_skeleton.md). Check the generated chain list before reviewing motion.

Run these commands in the installed `img2live2d` directory. Node.js 22+ and the packages in `requirements.txt` are needed. Each `init` call expects a new or empty output directory. The source illustration may live anywhere. Keep the working files in a separate folder from the installed skill.

## 不用额度，先跑一次 / Offline walkthrough

```sh
node scripts/l2d.mjs init --project ../practice --fixture
node scripts/l2d.mjs psd --project ../practice
node scripts/l2d.mjs validate-psd --project ../practice --file ../practice/export/model.psd
node scripts/l2d.mjs build-web --project ../practice
python -m http.server 0 --bind 127.0.0.1 --directory ../practice/web
```

打开终端打印的本机地址。不按鼠标键，划过画布，观察图层移动。拖动画面平移镜头，滚轮缩放，双击复位。调节滑杆会进入手动模式。练习模型由十个几何图层组成，专门用于测试遮挡和接缝，缺少人脸部件，无法通过角色交付检查。按 Ctrl+C 可停止服务。

Open the printed loopback address in a WebGL2 browser. Start recording from the canvas and export tab. Move across the canvas with no button pressed or adjust a slider, then stop and export the trajectory. Move the downloaded file to `../practice/take.json` and run the following from the skill directory.

```sh
node scripts/l2d.mjs record --rig ../practice/web/rig.json --profile ../practice/qa_profile.json --trajectory ../practice/take.json --out ../practice/qa/take
node scripts/l2d.mjs replay --recording ../practice/qa/take --out ../practice/qa/replay
```

See [motion recording and review](07_motion_recording.md). The supplied practice track `trajectory.json` also works without interactive recording.

## 原版工作台 / Run the archived V3 Studio

Antigravity's original HTML, styles, engine, solver and controls ship in `templates/studio-v3`. To reproduce the complete archived character, supply its matching example directory from the full repository. The command uses a new output folder and includes that character's original assets, license, PSD and VTS download. A small standalone skill installation contains the code. The character art comes from the example.

```sh
node scripts/l2d.mjs studio-original --source ../../examples/little-devil-kouhai --out ../archived-studio
python -m http.server 0 --bind 127.0.0.1 --directory ../archived-studio
```

For a new character, use `build-web`. It uses the Studio shell, the original styles and WebGL renderer plus a character-independent binding adapter. Keep the example solver with its own rig. Do not transfer the example's model, expression IDs or camera offsets to new artwork.

## 从立绘开工 / Start with your own files

Choose **one** command. A new character defaults to T3 (34–37 planned images, 16 expressions). All six tiers default to a layered PSD, Web Studio and VTS package. Use `--deliverable` to narrow the scope. With an image alone, the project starts with a single reference layer and a sample plate request. Update `plates.json` for actual occlusions and review [image editing and recovery](08_plate_generation.md). The API option writes the provider configuration only.

```sh
node scripts/l2d.mjs init --project ../character --image ../portrait.png --tier T3
node scripts/l2d.mjs init --project ../character --image ../portrait.png --tier T3 --route api
node scripts/l2d.mjs init --project ../character --image ../portrait.png --layers-dir ../aligned --tier T1
```

`--layers-dir` imports full-canvas PNGs from a single directory, sorted by filename from back to front. Use a numeric prefix such as `010_body.png` and `020_head.png`. Keep the master outside that directory. Imported copies use RGBA. For cropped cutouts, specify the RGBA files and top-left offsets in `layers.json`. Use the original master coordinate system throughout.

A new character starts with the tier's 6, 10, 16, 16, 20 or 24 editable poses. These are control values for the first binding pass. Inspect how the character actually looks, tune each pose and set the final roster in the saved plan. A custom count above 24 needs additional authored poses. The offline fixture retains three controls.

An explicit override such as `--expressions neutral,wink,laugh` replaces the tier count and seeds those names in both the plan and the Studio manifest. Names without authored controls appear in `unboundPresets`. Set their control values in `layers.json` and rebuild. When specifying only a count, author the actual presets separately.

| File | What to edit |
| --- | --- |
| `rig_spec.json` | Planned tier, deliverables, angle ranges and required checks |
| `assets/master.png` | Original reference normalized to RGBA |
| `plates.json` | Real part IDs, regions, masks and prompts before editing |
| `layers.json` | Stack, folders, paths, transforms, visibility, presets and motion drives |
| `qa_profile.json` | Anchor both cameras on real features and add coverage zones or joints before a sweep |

Each accepted image appears in the plate manifest. Extract the approved surface with its alpha mask before using it as a layer. A clean plate can contain other surfaces. For a ready-to-use transparent crop, set `file` to its accepted project-relative path, `x` and `y` to the crop origin. Remove the reference layer to prevent it from hiding holes. Keep the mastered source separately.

## 绑定和预览 / Bind and preview

Use the [layer manifest format](09_psd.md) for PSD and Web. Set the top-level `name` to the character's name. Keep a project-relative script that reproduces the cutouts and manifest from the master and approved plates. Use plain RGBA PNGs on a consistent canvas, sorted back to front.

For a minimum-cost request use `init --tier T1` with the normal Studio. Its half-body plan includes 14–18 core plates and six expressions. Inspect visible overlaps and check each movable part in isolation. Use Nano Banana 3 through Antigravity or an API for missing artwork when authorized. Record actual requests separately from local mask operations.

Annotate each layer with its anatomical `role`. The binder can infer a role from the ID or name, but explicit roles take precedence. `side` is screen left (`L`) or screen right (`R`). An abbreviated eye group using full-canvas PNGs follows. Mirror the structure for the other side using the character's own artwork.

```json
[
  {"id":"paint12","name":"左眼白","role":"sclera","side":"L","group":"眼睛","file":"layers/12.png"},
  {"id":"paint13","name":"左虹膜","role":"iris","side":"L","clipBy":"paint12","group":"眼睛","file":"layers/13.png"},
  {"id":"paint14","name":"左睫毛","role":"lash","side":"L","group":"眼睛","file":"layers/14.png"}
]
```

| Role | Prepare and check |
| --- | --- |
| `face` | Opaque face base with eyes and mouth removed. Expose the clean skin and verify no duplicate lines before adding moving parts. |
| `sclera`, `iris`, `lash`, `lid` | One eye stack per side. Keep highlights with the corresponding iris. Use the eye white as the mask. An explicit `clipBy` names one unclipped base layer, immediately below the clipped stack in the same PSD folder. The closed arc should follow the original lash ink. |
| `mouth`, `cavity` | Separate the resting mouth line from the clean face. Check the corners stay put and a real opening appears. |
| `brow`, `feature`, `ear`, `hair`, `accessory` | Keep brows separate. Use `feature` for the nose or blush. Follow hair contours and attach roots in head coordinates. Separate removable accessories only when the background is complete. |
| `neck`, `body`, `tail` | Check the jaw, collar, clothing and other attachment points on both diagonal turns. |
| `custom` | Explicit drives for other parts. `drive.pivot` uses a real attachment point in master pixels. `angleX` and `angleY` inside `drive` are full-travel displacement vectors, `angleZ` is a degree limit. |

For an authored lid, keep `visible: true` and use `psdVisible: false` to start the PSD with eyes open. Use the same visibility settings for a mouth cavity hidden at rest. The optional `drive.lidSmile` is the lift of the closed stroke's midpoint as a fraction of sclera height, from 0 to 0.5. Omit it to keep the authored curve. Check [both eyelids and exposed neck surfaces](./16_regression.md) in motion.

Set `presets` using signed `angleX`, `angleY`, `angleZ`, `bodyX`, `bodyY`, `bodyZ`, `bodyLeanZ`, `gazeX`, `gazeY`, `browY`, `browAngle`, `mouthForm` in [−1, 1]; unit `blink`, `blinkL`, `blinkR`, `mouth`, `smile`, `eyeSmile`, `eyeSmileL`, `eyeSmileR`, `cheekPuff`, `blush`, `starry`, `tears`, `gloom`, `jelly`, `seeThrough` in [0, 1]; scaled `eyeScale`, `pupilScale`, `mouthWidth` in [0.3, 2.0]; and optional `vowel` (`"closed"|"A"|"I"|"U"|"E"|"O"`). Use distinct facial shapes for each state and preserve the character's style at every extreme.

### V3 满血通用引擎字段 / Full-blooded V3 universal engine fields

`build-web` defaults to `"solver": "v3"` (set `"solver": "legacy"` in `layers.json` only to reproduce pre-V3 recordings byte-for-byte). Additional optional manifest fields:

- Per-layer: `blend` (`"normal"|"multiply"|"add"|"screen"|"metallic"`), `depth` (`0..2.5` 3D surface relief), `showIn` / `hideIn` (list of expression IDs), `toggleGroup` (one-click accessory switch), `vowel` (`"closed"|"A"|"I"|"U"|"E"|"O"`), `jelly` (`bool` or `0..3` highlight spring gain), `seeThrough` (`0..1` bang-overlay alpha), `tint` (`[r,g,b]`), `specular` (`{gain, tilt, warmth}` for `metallic`, strictly `0.000` at neutral rest), `inverseClipBy`.
- Top-level: `toggles` (`{"beret": {"label": "贝雷帽", "defaultVisible": true}}`), `expressionLayers` (`{"shy_blush": {"show": [...], "hide": [...]}}`), `seeThrough` (`{"enabled": true, "browAlpha": 0.28, "eyeAlpha": 0.0}`), `headOcclusion` (`{"ears": {"L": [...], "R": [...]}, "braids": {"L": [...], "R": [...]}}`), `anchors` (`{"headPivot": [x,y], "waistPivot": [x,y], "shoulderL": [x,y], "shoulderR": [x,y]}`).

The Web binder can derive lid arcs and a cavity when those layers are missing. These runtime layers remain separate from authored PSD layers. Inspect the result and supply artist-drawn layers where the inferred shapes fail. With a transparent cutout matching the master canvas at `assets/master_rgba.png`, the binder can recover small gaps in previously opaque regions. Review `binding.repairs` in `web/rig.json` and use top-level `coverageMaster: false` to disable this repair when needed. Never fill the intended gaps between locks of hair.

After separation, inspect aligned full-canvas PNGs with `inspect --layers-dir ../character/layers --outliers`. For offset crops inspect the packed rig using the commands below. Toggle individual layers and inspect the rest composite over both dark and light backgrounds. A low average pixel error can conceal local holes.

```sh
node scripts/l2d.mjs psd --project ../character
node scripts/l2d.mjs validate-psd --file ../character/export/model.psd --project ../character
node scripts/l2d.mjs build-web --project ../character
node scripts/l2d.mjs inspect --rig ../character/web/rig.json --outliers --out ../character/qa/outliers.json
python -m http.server 0 --bind 127.0.0.1 --directory ../character/web
```

Skip the two PSD commands for Web-only work. Review `bindingWarnings`, unbound presets and the generated layer order. Make fixes in the source assets and manifest. Rebuild the PSD first if its download should be included. Keep hand edits outside `web/`. If the output has local edits, preserve it under another name before building. Complete the [browser and visual delivery checks](11_studio_delivery.md) before handing off a moving model. The Studio build creates no `.moc3` or editable Cubism project.
